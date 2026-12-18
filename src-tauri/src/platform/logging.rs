use std::io::{self, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::OnceLock;
use std::{backtrace::Backtrace, fmt};

use tracing::Subscriber;
use tracing_appender::non_blocking::{ErrorCounter, WorkerGuard};
use tracing_subscriber::prelude::*;
use tracing_subscriber::EnvFilter;
use tracing_subscriber::{
    fmt::{
        format::{FormatEvent, FormatFields, Writer},
        FmtContext,
    },
    registry::LookupSpan,
};

use crate::diagnostics::{self, failure, LogEntry, LogLevel, LogOrigin};

static INITIALIZED: AtomicBool = AtomicBool::new(false);
static DISK_FAILED: AtomicBool = AtomicBool::new(false);
static DROPPED: OnceLock<ErrorCounter> = OnceLock::new();
const MAX_STACK_LENGTH: usize = 64 * 1024;

struct StackFormat<F> {
    inner: F,
    json: bool,
}

struct ExistingNativeStack(bool);

impl tracing::field::Visit for ExistingNativeStack {
    fn record_str(&mut self, field: &tracing::field::Field, value: &str) {
        if field.name() == "stack" && value.contains("Native logging backtrace:") {
            self.0 = true;
        }
    }

    fn record_debug(&mut self, field: &tracing::field::Field, value: &dyn fmt::Debug) {
        if field.name() == "stack" && format!("{value:?}").contains("Native logging backtrace:") {
            self.0 = true;
        }
    }
}

impl<F> StackFormat<F> {
    fn new(inner: F, json: bool) -> Self {
        Self { inner, json }
    }
}

impl<S, N, F> FormatEvent<S, N> for StackFormat<F>
where
    S: Subscriber + for<'a> LookupSpan<'a>,
    N: for<'a> FormatFields<'a> + 'static,
    F: FormatEvent<S, N>,
{
    fn format_event(
        &self,
        context: &FmtContext<'_, S, N>,
        mut writer: Writer<'_>,
        event: &tracing::Event<'_>,
    ) -> fmt::Result {
        let mut line = String::new();
        self.inner
            .format_event(context, Writer::new(&mut line), event)?;
        let level = event.metadata().level();
        if *level != tracing::Level::WARN && *level != tracing::Level::ERROR {
            return writer.write_str(&line);
        }
        let mut existing_native_stack = ExistingNativeStack(false);
        event.record(&mut existing_native_stack);
        if existing_native_stack.0 && !self.json {
            return writer.write_str(&line);
        }

        let stack = Backtrace::force_capture().to_string();
        let stack = bounded_stack(&stack);
        if self.json {
            let mut record: serde_json::Value =
                serde_json::from_str(&line).map_err(|_| fmt::Error)?;
            let fields = record
                .as_object_mut()
                .and_then(|record| record.get_mut("fields"))
                .and_then(serde_json::Value::as_object_mut)
                .ok_or(fmt::Error)?;
            let existing = fields
                .get("stack")
                .and_then(serde_json::Value::as_str)
                .unwrap_or_default();
            fields.insert(
                "stack".into(),
                serde_json::Value::String(merge_stack(existing, &stack)),
            );
            writeln!(writer, "{}", record).map_err(|_| fmt::Error)
        } else {
            write!(writer, "{}\nstack:\n{}\n", line.trim_end(), stack)
        }
    }
}

fn bounded_stack(stack: &str) -> String {
    let mut end = stack.len().min(MAX_STACK_LENGTH);
    while !stack.is_char_boundary(end) {
        end -= 1;
    }
    stack[..end].to_owned()
}

fn merge_stack(existing: &str, backtrace: &str) -> String {
    if existing.contains("Native logging backtrace:") {
        return bounded_stack(existing);
    }
    let combined = if existing.is_empty() {
        backtrace.to_owned()
    } else {
        format!("{existing}\n\nNative logging backtrace:\n{backtrace}")
    };
    bounded_stack(&combined)
}

#[cfg(test)]
mod stack_tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[derive(Clone)]
    struct SharedBuffer(Arc<Mutex<Vec<u8>>>);

    impl io::Write for SharedBuffer {
        fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
            self.0
                .lock()
                .unwrap_or_else(|poison| poison.into_inner())
                .extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn appends_native_backtrace_to_frontend_stack_and_bounds_the_result() {
        assert_eq!(
            merge_stack("Error: failed\n at src/App.tsx:2:1", "native frame"),
            "Error: failed\n at src/App.tsx:2:1\n\nNative logging backtrace:\nnative frame"
        );
        assert_eq!(merge_stack("", "native frame"), "native frame");
        assert_eq!(
            merge_stack(&"x".repeat(MAX_STACK_LENGTH), "native"),
            "x".repeat(MAX_STACK_LENGTH)
        );
    }

    #[test]
    fn json_formatter_adds_backtrace_to_direct_warning_events() {
        let output = Arc::new(Mutex::new(Vec::new()));
        let writer = output.clone();
        let format = tracing_subscriber::fmt::format()
            .json()
            .with_current_span(false);
        let subscriber = tracing_subscriber::registry().with(
            tracing_subscriber::fmt::layer()
                .json()
                .event_format(StackFormat::new(format, true))
                .with_writer(move || SharedBuffer(writer.clone())),
        );

        tracing::subscriber::with_default(subscriber, || {
            tracing::warn!(reason = "test", "test warning");
        });

        let output = output.lock().unwrap_or_else(|poison| poison.into_inner());
        let record: serde_json::Value = serde_json::from_slice(&output).unwrap();
        let fields = record["fields"].as_object().unwrap();
        let stack = fields["stack"].as_str().unwrap();
        assert!(!stack.is_empty());
        assert_eq!(fields["reason"], "test");
    }
}

pub(crate) fn initialized() -> bool {
    INITIALIZED.load(Relaxed)
}

// Once an event has been lost, keep the warning visible for the session.
pub(crate) fn disk_available() -> bool {
    if DROPPED
        .get()
        .is_some_and(|counter| counter.dropped_lines() > 0)
    {
        disk_failed();
    }
    initialized() && !DISK_FAILED.load(Relaxed) && DROPPED.get().is_some()
}

fn disk_failed() {
    if !DISK_FAILED.swap(true, Relaxed) {
        eprintln!(
            "Tunnelde diagnostic log is unavailable. Recent error records are held in memory."
        );
    }
}

struct ReportWriteFailure<W>(W);
impl<W: Write> Write for ReportWriteFailure<W> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.write(bytes).inspect_err(|_| disk_failed())
    }

    fn flush(&mut self) -> io::Result<()> {
        self.0.flush().inspect_err(|_| disk_failed())
    }
}

/// Keep console and in-memory diagnostics running even if the configured log
/// directory is unavailable. The returned guard drains the file queue on exit.
pub fn init(log_dir: &Path) -> Option<WorkerGuard> {
    let mut guard = None;
    let writer = std::fs::create_dir_all(log_dir)
        .ok()
        .and_then(|()| {
            tracing_appender::rolling::RollingFileAppender::builder()
                .rotation(tracing_appender::rolling::Rotation::DAILY)
                .filename_suffix("tunnelde.jsonl.log")
                .build(log_dir)
                .ok()
        })
        .map(|file| {
            let (writer, worker) = tracing_appender::non_blocking(ReportWriteFailure(file));
            let _ = DROPPED.set(writer.error_counter());
            guard = Some(worker);
            writer
        });
    if writer.is_none() {
        disk_failed();
    }

    let filter = EnvFilter::try_from_env("TUNNELDE_LOG")
        .unwrap_or_else(|_| EnvFilter::new("info,tunnelde_lib=debug"));
    let file_layer = writer.map(|writer| {
        let format = tracing_subscriber::fmt::format()
            .json()
            .with_current_span(false);
        tracing_subscriber::fmt::layer()
            .json()
            .event_format(StackFormat::new(format, true))
            .with_ansi(false)
            .with_writer(writer)
    });
    let console_format = tracing_subscriber::fmt::format().with_target(false);
    let console_layer = tracing_subscriber::fmt::layer()
        .event_format(StackFormat::new(console_format, false))
        .with_writer(io::stderr);
    if tracing_subscriber::registry()
        .with(filter)
        .with(file_layer)
        .with(console_layer)
        .try_init()
        .is_ok()
    {
        INITIALIZED.store(true, Relaxed);
    } else {
        disk_failed();
    }

    std::panic::set_hook(Box::new(|info| {
        let frames = info
            .location()
            .and_then(|location| {
                failure::source_location(location.file(), location.line(), location.column())
            })
            .into_iter()
            .collect();
        failure::native_event(
            "runtime",
            "panic",
            "internal",
            "Unhandled native panic",
            LogLevel::Error,
            frames,
        );
    }));
    if disk_available() {
        // This record is a simple check that the rotating sink was configured.
        let _ = diagnostics::write(
            LogOrigin::Native,
            LogEntry {
                domain: Some("diagnostics".into()),
                operation: Some("initialize".into()),
                message: "Diagnostic log initialized".into(),
                ..Default::default()
            },
        );
    } else {
        failure::native_event(
            "diagnostics",
            "initialize",
            "io",
            "Diagnostic log unavailable",
            LogLevel::Warn,
            Vec::new(),
        );
    }
    guard
}

#[cfg(test)]
mod tests;
