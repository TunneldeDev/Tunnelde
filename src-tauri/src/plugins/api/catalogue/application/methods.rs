use super::ApiMethod;

pub const METHODS: &[ApiMethod] = &[
    method!(
        "app.info",
        ["app.read"],
        "{}",
        "Read application metadata, platform and preference schema; no credentials."
    ),
    method!(
        "app.openExternal",
        ["app.openExternal"],
        "{url:string}",
        "Open an http/https URL with the system browser."
    ),
    method!(
        "app.icons",
        ["app.read"],
        "{}",
        "List installed application icon groups and the current selection."
    ),
    method!(
        "app.setIcon",
        ["app.write"],
        "{pluginId:string,iconId:string}",
        "Select an installed plugin application icon group for the renderer, windows, tray and Dock."
    ),
    method!(
        "app.resetIcon",
        ["app.write"],
        "{}",
        "Restore the built-in application icon selection."
    ),
];
