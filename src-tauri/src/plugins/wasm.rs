use wasmi::{Caller, Config, Engine, Linker, Module, Store, StoreLimits, StoreLimitsBuilder};

use crate::error::{AppError, AppResult};

/// Offset where the host writes the request JSON.
const REQUEST_OFFSET: usize = 1024;
/// Offset of the response buffer the guest writes into.
const RESPONSE_OFFSET: usize = 65536;
/// Capacity the host promises to the guest for its response.
const RESPONSE_CAPACITY: usize = 262144;
/// Hard cap for a single response, independent of the guest's declared size.
const MAX_RESPONSE: usize = 1024 * 1024;
/// Guest logs longer than this are truncated.
const MAX_LOG_BYTES: usize = 8 * 1024;

/// A compiled WebAssembly plugin. Each call instantiates the module afresh so
/// state never leaks between invocations.
pub struct WasmPlugin {
    engine: Engine,
    module: Module,
}

struct GuestState {
    limits: StoreLimits,
    authority: Option<(
        std::sync::Arc<super::security::PluginSecurity>,
        super::security::Lease,
    )>,
}

impl WasmPlugin {
    pub fn load(bytes: &[u8]) -> AppResult<Self> {
        let mut config = Config::default();
        config.consume_fuel(true);
        let engine = Engine::new(&config);
        let module = Module::new(&engine, bytes)
            .map_err(|error| AppError::validation(format!("plugin.wasm.invalid: {error}")))?;
        Ok(Self { engine, module })
    }

    #[cfg(test)]
    pub fn call(&self, request: &str) -> AppResult<String> {
        self.call_with_security(request, None)
    }

    pub fn call_with_security(
        &self,
        request: &str,
        authority: Option<(
            std::sync::Arc<super::security::PluginSecurity>,
            super::security::Lease,
        )>,
    ) -> AppResult<String> {
        let limits = StoreLimitsBuilder::new()
            .memory_size(64 * 1024 * 1024)
            .instances(1)
            .memories(1)
            .tables(2)
            .table_elements(65536)
            .build();
        let mut store = Store::new(&self.engine, GuestState { limits, authority });
        store.limiter(|state| &mut state.limits);
        store
            .set_fuel(10_000_000)
            .map_err(|error| AppError::validation(format!("plugin.wasm.trap: {error}")))?;
        let mut linker = Linker::new(&self.engine);
        linker
            .func_wrap(
                "env",
                "log",
                |mut caller: Caller<'_, GuestState>, level: i32, ptr: i32, len: i32| {
                    let allowed =
                        caller
                            .data()
                            .authority
                            .as_ref()
                            .is_some_and(|(security, lease)| {
                                security
                                    .authorize(
                                        &lease.id,
                                        &lease.fingerprint,
                                        &lease.permissions,
                                        Some("log"),
                                        Some(lease.generation),
                                    )
                                    .is_ok()
                            });
                    if !allowed {
                        return;
                    }
                    log_from_guest(&mut caller, level, ptr, len);
                },
            )
            .map_err(|error| AppError::validation(format!("plugin.wasm.link: {error}")))?;

        let instance = linker
            .instantiate(&mut store, &self.module)
            .map_err(|error| AppError::validation(format!("plugin.wasm.instantiate: {error}")))?
            .start(&mut store)
            .map_err(|error| AppError::validation(format!("plugin.wasm.instantiate: {error}")))?;

        let memory = instance
            .get_memory(&store, "memory")
            .ok_or_else(|| AppError::validation("plugin.wasm.noMemory"))?;
        if memory.data_size(&store) < RESPONSE_OFFSET + RESPONSE_CAPACITY {
            return Err(AppError::validation("plugin.wasm.memory"));
        }

        let entry = instance
            .get_typed_func::<(i32, i32, i32, i32), i32>(&store, "tunnelde_call")
            .map_err(|_| AppError::validation("plugin.wasm.noEntry"))?;

        let input = request.as_bytes();
        memory
            .write(&mut store, REQUEST_OFFSET, input)
            .map_err(|error| AppError::validation(format!("plugin.wasm.memory: {error}")))?;

        let written = entry
            .call(
                &mut store,
                (
                    REQUEST_OFFSET as i32,
                    input.len() as i32,
                    RESPONSE_OFFSET as i32,
                    RESPONSE_CAPACITY as i32,
                ),
            )
            .map_err(|error| AppError::validation(format!("plugin.wasm.trap: {error}")))?;
        if written < 0 {
            return Err(AppError::validation(
                "plugin.wasm.trap: negative response length",
            ));
        }

        let length = (written as usize).min(RESPONSE_CAPACITY).min(MAX_RESPONSE);
        let mut response = vec![0_u8; length];
        memory
            .read(&store, RESPONSE_OFFSET, &mut response)
            .map_err(|error| AppError::validation(format!("plugin.wasm.memory: {error}")))?;
        String::from_utf8(response)
            .map_err(|error| AppError::validation(format!("plugin.wasm.response: {error}")))
    }
}

/// Forwards a guest log line to `tracing`, tolerating any malformed arguments.
fn log_from_guest(caller: &mut Caller<'_, GuestState>, level: i32, ptr: i32, len: i32) {
    let Some(memory) = caller
        .get_export("memory")
        .and_then(|export| export.into_memory())
    else {
        return;
    };
    if ptr < 0 || len <= 0 {
        return;
    }
    let length = (len as usize).min(MAX_LOG_BYTES);
    let mut buffer = vec![0_u8; length];
    if memory.read(&*caller, ptr as usize, &mut buffer).is_err() {
        return;
    }
    let message = String::from_utf8_lossy(&buffer);
    let Some((_, lease)) = &caller.data().authority else {
        return;
    };
    // Preserve the existing numeric WASM logging ABI while sharing ownership,
    // local persistence and filtering with stdio plugins.
    let _ = crate::diagnostics::write(
        crate::diagnostics::LogOrigin::Plugin {
            id: &lease.id,
            generation: lease.generation,
        },
        crate::diagnostics::LogEntry {
            message: message.into_owned(),
            domain: Some("wasm".into()),
            level: if level >= 2 {
                crate::diagnostics::LogLevel::Warn
            } else {
                crate::diagnostics::LogLevel::Info
            },
            ..Default::default()
        },
    );
}

#[cfg(test)]
mod tests;
