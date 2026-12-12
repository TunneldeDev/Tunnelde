use super::*;

pub(crate) fn retire(app: &AppHandle, plugin: &str, before: u64) {
    let (tokens, changed) = {
        let registry = app.state::<native::Registry>();
        let mut ownership = native::lock(&registry);
        let changed = ownership.retire_plugin_adapters(|source| {
            source.lease.id == plugin && source.lease.generation < before
        }) | ownership.retire_declarative_adapters(|lease, _| {
            lease.id == plugin && lease.generation < before
        });
        (ownership.retire_native_views(plugin, before), changed)
    };
    frontend::close(app, tokens);
    if changed {
        native::changed(app);
    }
}

/// Synchronous immutable module reads share the ownership transaction with
/// document reload and handoff. The native protocol supplies the caller label.
pub(crate) fn read_asset<T>(
    app: &AppHandle,
    window: &str,
    token: &str,
    read: impl FnOnce() -> T,
) -> Option<T> {
    let registry = app.state::<native::Registry>();
    let ownership = native::lock(&registry);
    let document = ownership.document(window)?;
    current(app, &ownership, window, document, token).ok()?;
    Some(read())
}
