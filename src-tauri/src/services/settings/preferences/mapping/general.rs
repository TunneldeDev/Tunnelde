//! Explicit public field to private preference mapping.
pub(super) const FIELDS: &[(&str, &str)] = &[
    ("language", "language"),
    ("settingsNavigationDepth", "settingsNavigationDepth"),
    ("closeToTray", "closeToTray"),
    ("releaseWebviewInTray", "releaseWebviewInTray"),
    ("lightweightMode", "lightweightMode"),
    ("showDockIconInBackground", "showDockIconInBackground"),
];
