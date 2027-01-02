use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
pub mod host_list;

pub use crate::platform::locale::LANGUAGES;
pub const THEMES: [&str; 3] = ["dark", "light", "system"];
pub const ACCENTS: [&str; 5] = ["blue", "cyan", "green", "orange", "violet"];
pub const DENSITIES: [&str; 2] = ["comfortable", "compact"];
pub const MONO_FONTS: [&str; 4] = ["fira-code", "jetbrains-mono", "plex-mono", "system"];
pub const TITLE_BAR_STYLES: [&str; 2] = ["system", "compact"];

pub(crate) const LEGACY_COLOR_REGIONS: [&str; 11] = [
    "background",
    "activityBar",
    "sidebar",
    "titleBar",
    "tabBar",
    "editor",
    "panel",
    "statusBar",
    "terminalBackground",
    "terminalForeground",
    "terminalCursor",
];

const SEMANTIC_COLOR_REGIONS: [&str; 14] = [
    "text",
    "muted",
    "faint",
    "border",
    "borderStrong",
    "elevated",
    "raised",
    "hover",
    "active",
    "info",
    "success",
    "warning",
    "error",
    "updateAvailable",
];

pub(crate) fn is_color_region(region: &str) -> bool {
    LEGACY_COLOR_REGIONS.contains(&region) || SEMANTIC_COLOR_REGIONS.contains(&region)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ShortcutRule {
    pub priority: i32,
    pub propagation: ShortcutPropagation,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ShortcutPropagation {
    #[default]
    Consume,
    Continue,
    Block,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UiProviderSelection {
    pub plugin_id: String,
    pub view_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub host_list: host_list::HostListPreferences,
    pub ui_providers: BTreeMap<String, UiProviderSelection>,
    pub mount_host_details_selection:
        Option<crate::plugins::host_details::MountHostDetailsSelection>,
    pub network: crate::network::NetworkSettings,
    pub keyboard_shortcuts: BTreeMap<String, Vec<String>>,
    pub shortcut_rules: BTreeMap<String, BTreeMap<String, ShortcutRule>>,
    pub show_shortcut_details: bool,
    /// A registered application locale or "system".
    pub language: String,
    /// Maximum settings navigation level, or "full" for every level.
    pub settings_navigation_depth: String,
    /// "dark" | "light" | "system"
    pub theme: String,
    /// Preset id from [`ACCENTS`] or an opaque six-digit HEX color.
    pub accent: String,
    pub colors: BTreeMap<String, String>,
    /// "comfortable" | "compact"
    pub density: String,
    pub ui_font_size: u16,
    pub mono_font_size: u16,
    /// Font stack id from [`MONO_FONTS`].
    pub mono_font: String,
    pub font_selections: crate::fonts::FontSelections,
    pub sidebar_width: u16,
    pub right_panel: bool,
    pub right_panel_width: u16,
    pub user_css: String,
    pub auto_check_updates: bool,
    pub update_channel: String,
    pub update_source: String,
    pub update_source_url: String,
    pub update_check_interval: String,
    pub skipped_version: Option<String>,
    pub last_update_check: Option<i64>,
    pub close_to_tray: bool,
    /// Destroy the hidden WebView after a successful in-memory checkpoint.
    pub release_webview_in_tray: bool,
    /// Prefer the CPU terminal renderer and avoid speculative file preloading.
    pub lightweight_mode: bool,
    /// macOS: keep the Dock icon after closing the main window.
    pub show_dock_icon_in_background: bool,
    /// "system" uses native chrome; "compact" integrates the window controls.
    pub title_bar_style: String,
    pub record_terminal_history: bool,
    /// Warm the parent and neighbouring folders of an open file panel.
    pub preload_dirs: bool,
    /// How many child folders to warm per listing.
    pub preload_count: u16,
    pub motion: String,
    pub show_status_bar: bool,
    pub restore_workspace: bool,
    /// Release a connection after its last live session panel is explicitly closed.
    pub disconnect_on_panel_close: bool,
    pub host_activation: String,
    pub host_direct_connect: bool,
    pub terminal_scrollback: u32,
    pub terminal_line_height: f64,
    pub terminal_cursor_style: String,
    pub terminal_cursor_blink: bool,
    pub terminal_inactive_cursor_style: String,
    pub terminal_scroll_sensitivity: u16,
    pub terminal_smooth_scrolling: bool,
    pub terminal_scroll_on_input: bool,
    pub terminal_command_suggestions: bool,
    pub terminal_copy_on_select: bool,
    pub terminal_application_clipboard: bool,
    pub terminal_enhanced_clipboard: bool,
    pub terminal_clipboard_upload_directory: String,
    pub terminal_right_click: String,
    pub terminal_renderer: String,
    pub file_icon_theme: String,
    pub application_icon: String,
    pub files_show_hidden: bool,
    pub files_folders_first: bool,
    pub files_sort_by: String,
    pub files_sort_direction: String,
    pub transfer_optimization: bool,
    pub transfer_link_prompt: String,
    pub transfer_compression: bool,
    /// Zero chooses concurrency and block size automatically.
    pub transfer_concurrency: u16,
    pub transfer_chunk_kib: u32,
    pub transfer_requests: u16,
    /// KiB/s shared across tasks; zero is unlimited.
    pub transfer_upload_limit_kib: u32,
    pub transfer_download_limit_kib: u32,
    pub editor_word_wrap: bool,
    pub editor_tab_size: u16,
    pub editor_spell_check: bool,
    /// Per-device preference to retain unsaved file text, enabled by default.
    pub editor_draft_recovery: bool,
    pub monitor_interval_ms: u32,
    pub monitor_background: bool,
    /// "panel" | "keep" | "connection". Retain the choice while background sampling is off.
    pub monitor_mode: String,
    /// Zero follows the foreground interval. Other choices can only slow sampling.
    pub monitor_background_interval_ms: u32,
    pub monitor_window_minutes: u32,
    pub monitor_history_minutes: u32,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            host_list: host_list::HostListPreferences::default(),
            ui_providers: BTreeMap::new(),
            mount_host_details_selection: None,
            network: crate::network::NetworkSettings::default(),
            keyboard_shortcuts: BTreeMap::new(),
            shortcut_rules: BTreeMap::new(),
            show_shortcut_details: false,
            language: "system".into(),
            settings_navigation_depth: "2".into(),
            theme: "system".into(),
            accent: "blue".into(),
            colors: BTreeMap::new(),
            density: "comfortable".into(),
            ui_font_size: 13,
            mono_font_size: 14,
            mono_font: "fira-code".into(),
            font_selections: Default::default(),
            sidebar_width: 272,
            right_panel: false,
            right_panel_width: 296,
            user_css: String::new(),
            auto_check_updates: true,
            update_channel: "stable".into(),
            update_source: "github".into(),
            update_source_url: String::new(),
            update_check_interval: "daily".into(),
            skipped_version: None,
            last_update_check: None,
            close_to_tray: false,
            release_webview_in_tray: true,
            lightweight_mode: false,
            show_dock_icon_in_background: false,
            title_bar_style: if cfg!(target_os = "windows") {
                "compact"
            } else {
                "system"
            }
            .into(),
            record_terminal_history: false,
            preload_dirs: true,
            preload_count: 4,
            motion: "system".into(),
            show_status_bar: true,
            restore_workspace: true,
            disconnect_on_panel_close: true,
            host_activation: "details".into(),
            host_direct_connect: true,
            terminal_scrollback: 10_000,
            terminal_line_height: 1.2,
            terminal_cursor_style: "block".into(),
            terminal_cursor_blink: true,
            terminal_inactive_cursor_style: "outline".into(),
            terminal_scroll_sensitivity: 1,
            terminal_smooth_scrolling: false,
            terminal_scroll_on_input: true,
            terminal_command_suggestions: true,
            terminal_copy_on_select: false,
            terminal_application_clipboard: true,
            terminal_enhanced_clipboard: true,
            terminal_clipboard_upload_directory: CLIPBOARD_DIRECTORY.into(),
            terminal_right_click: "menu".into(),
            terminal_renderer: "auto".into(),
            file_icon_theme: "auto".into(),
            application_icon: crate::plugins::application_icons::DEFAULT_SELECTION.into(),
            files_show_hidden: false,
            files_folders_first: true,
            files_sort_by: "name".into(),
            files_sort_direction: "asc".into(),
            transfer_optimization: true,
            transfer_link_prompt: "beforeCopy".into(),
            transfer_compression: true,
            transfer_concurrency: 0,
            transfer_chunk_kib: 0,
            transfer_requests: 0,
            transfer_upload_limit_kib: 0,
            transfer_download_limit_kib: 0,
            editor_word_wrap: false,
            editor_tab_size: 4,
            editor_spell_check: false,
            editor_draft_recovery: true,
            monitor_interval_ms: 3000,
            monitor_background: true,
            monitor_mode: "panel".into(),
            monitor_background_interval_ms: 0,
            monitor_window_minutes: 15,
            monitor_history_minutes: 1440,
        }
    }
}

pub(crate) fn is_hex_color(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(|b| b.is_ascii_hexdigit())
}

fn is_keyboard_shortcut(value: &str) -> bool {
    if value.is_empty() || value.len() > 64 || !value.is_ascii() {
        return false;
    }
    let mut parts: Vec<&str> = value.split('+').collect();
    let key = parts.pop().unwrap_or_default();
    let allowed = ["Mod", "Ctrl", "Meta", "Alt", "Shift"];
    if parts.iter().any(|part| !allowed.contains(part))
        || parts
            .iter()
            .enumerate()
            .any(|(index, part)| parts[..index].contains(part))
        || (parts.contains(&"Mod") && (parts.contains(&"Ctrl") || parts.contains(&"Meta")))
        || (parts.contains(&"Ctrl") && parts.contains(&"Meta"))
    {
        return false;
    }
    (key.len() == 1 && key.bytes().all(|byte| byte.is_ascii_alphanumeric()))
        || key
            .strip_prefix('F')
            .and_then(|suffix| suffix.parse::<u8>().ok())
            .is_some_and(|number| (1..=24).contains(&number))
        || [
            "Comma",
            "Period",
            "Backslash",
            "Equal",
            "Plus",
            "Minus",
            "Space",
            "Escape",
            "Tab",
            "Enter",
            "Backspace",
            "Delete",
            "Insert",
            "Home",
            "End",
            "PageUp",
            "PageDown",
            "ArrowUp",
            "ArrowDown",
            "ArrowLeft",
            "ArrowRight",
        ]
        .contains(&key)
}

pub(crate) const CLIPBOARD_DIRECTORY: &str = "/tmp/tunnelde-clipboard";

pub(crate) fn valid_clipboard_directory(value: &str) -> bool {
    value.starts_with('/')
        && value.len() <= 4096
        && value.trim() == value
        && !value
            .chars()
            .any(|ch| ch.is_control() || matches!(ch, '\\' | '\u{2028}' | '\u{2029}'))
        && !value.split('/').any(|part| matches!(part, "." | ".."))
}

impl Settings {
    /// Clamp and whitelist every field so a bad patch can never persist
    /// values that break the layout or the update state machine.
    pub fn sanitize(&mut self) {
        self.host_list.sanitize();
        if self
            .mount_host_details_selection
            .as_ref()
            .is_some_and(|selection| {
                !crate::plugins::manifest::valid_id(&selection.plugin_id)
                    || !crate::plugins::manifest::valid_id(&selection.contribution_id)
            })
        {
            self.mount_host_details_selection = None;
        }
        self.ui_providers.retain(|target, selection| {
            matches!(
                target.as_str(),
                "hostList"
                    | "workbench"
                    | "fileBrowser"
                    | "filePreview"
                    | "terminal"
                    | "history"
                    | "forwarding"
                    | "monitor"
                    | "backgroundTasks"
                    | "processes"
                    | "quickAccess"
                    | "preferences"
            ) && [&selection.plugin_id, &selection.view_id].iter().all(|id| {
                !id.is_empty()
                    && id.len() <= 128
                    && id.bytes().all(|b| {
                        b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':')
                    })
            })
        });
        let mut rule_count = 0;
        self.shortcut_rules.retain(|id, bindings| {
            if id.is_empty()
                || id.len() > 256
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
            {
                return false;
            }
            bindings.retain(|binding, rule| {
                rule.priority = rule.priority.clamp(-1000, 1000);
                rule_count += 1;
                is_keyboard_shortcut(binding) && rule_count <= 512
            });
            !bindings.is_empty()
        });
        let mut shortcut_count = 0;
        self.keyboard_shortcuts.retain(|id, bindings| {
            let valid = id.len() <= 256
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
                && [
                    "palette.",
                    "page.",
                    "keyboard.",
                    "host.",
                    "sidebar.",
                    "update.",
                    "panel.",
                    "theme.",
                    "font.",
                    "tab.",
                    "pane.",
                    "editor.",
                    "terminal.",
                    "files.",
                    "plugin.",
                ]
                .iter()
                .any(|prefix| id.starts_with(prefix))
                && bindings.len() <= 4
                && bindings.iter().all(|binding| is_keyboard_shortcut(binding));
            if valid {
                shortcut_count += 1;
            }
            valid && shortcut_count <= 128
        });
        if self.file_icon_theme.is_empty()
            || self.file_icon_theme.len() > 129
            || !self
                .file_icon_theme
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b':' | b'.'))
        {
            self.file_icon_theme = "auto".into();
        }
        use crate::plugins::application_icons::{parse_selection, DEFAULT_SELECTION};
        if self.application_icon != DEFAULT_SELECTION
            && parse_selection(&self.application_icon).is_none()
        {
            self.application_icon = DEFAULT_SELECTION.into();
        }
        let defaults = Self::default();
        if self.transfer_concurrency > 8 {
            self.transfer_concurrency = 0;
        }
        if self.transfer_chunk_kib != 0 && !(256..=16384).contains(&self.transfer_chunk_kib) {
            self.transfer_chunk_kib = 0;
        }
        if !matches!(
            self.transfer_link_prompt.as_str(),
            "beforeCopy" | "duringCopy"
        ) {
            self.transfer_link_prompt = "beforeCopy".into();
        }
        if self.transfer_requests > 64 {
            self.transfer_requests = 0;
        }
        self.transfer_upload_limit_kib = self.transfer_upload_limit_kib.min(1_048_576);
        self.transfer_download_limit_kib = self.transfer_download_limit_kib.min(1_048_576);
        if !["stable", "beta"].contains(&self.update_channel.as_str()) {
            self.update_channel = defaults.update_channel.clone();
        }
        if !["github", "custom"].contains(&self.update_source.as_str()) {
            self.update_source = "github".into();
        }
        if !["startup", "daily", "weekly"].contains(&self.update_check_interval.as_str()) {
            self.update_check_interval = "daily".into();
        }
        if !TITLE_BAR_STYLES.contains(&self.title_bar_style.as_str()) {
            self.title_bar_style = defaults.title_bar_style;
        }
        if !["1", "2", "3", "full"].contains(&self.settings_navigation_depth.as_str()) {
            self.settings_navigation_depth = "2".into();
        }
        if !LANGUAGES.contains(&self.language.as_str()) {
            self.language = "system".into();
        }
        if !THEMES.contains(&self.theme.as_str()) {
            self.theme = "system".into();
        }
        if !ACCENTS.contains(&self.accent.as_str()) && !is_hex_color(&self.accent) {
            self.accent = "blue".into();
        }
        self.colors
            .retain(|region, value| is_color_region(region) && is_hex_color(value));
        for value in self.colors.values_mut() {
            *value = value.to_ascii_lowercase();
        }
        if !DENSITIES.contains(&self.density.as_str()) {
            self.density = "comfortable".into();
        }
        self.font_selections.sanitize();
        self.ui_font_size = self.ui_font_size.clamp(11, 20);
        self.mono_font_size = self.mono_font_size.clamp(10, 32);
        self.preload_count = self.preload_count.min(32);
        if !MONO_FONTS.contains(&self.mono_font.as_str()) {
            self.mono_font = "fira-code".into();
        }
        self.sidebar_width = self.sidebar_width.clamp(220, 420);
        self.right_panel_width = self.right_panel_width.clamp(240, 460);
        for (value, allowed, fallback) in [
            (
                &mut self.motion,
                &["system", "reduced", "full"][..],
                "system",
            ),
            (
                &mut self.host_activation,
                &["terminal", "details", "edit"][..],
                "details",
            ),
            (
                &mut self.terminal_cursor_style,
                &["block", "bar", "underline"][..],
                "block",
            ),
            (
                &mut self.terminal_inactive_cursor_style,
                &["outline", "block", "bar", "underline", "none"][..],
                "outline",
            ),
            (
                &mut self.terminal_right_click,
                &["menu", "copyPaste", "paste"][..],
                "menu",
            ),
            (&mut self.terminal_renderer, &["auto", "dom"][..], "auto"),
            (
                &mut self.files_sort_by,
                &["name", "size", "modified"][..],
                "name",
            ),
            (&mut self.files_sort_direction, &["asc", "desc"][..], "asc"),
            (
                &mut self.monitor_mode,
                &["panel", "keep", "connection"][..],
                "panel",
            ),
        ] {
            if !allowed.contains(&value.as_str()) {
                *value = fallback.into();
            }
        }
        if !valid_clipboard_directory(&self.terminal_clipboard_upload_directory) {
            self.terminal_clipboard_upload_directory = CLIPBOARD_DIRECTORY.into();
            self.terminal_enhanced_clipboard = false;
        }
        self.terminal_scrollback = self.terminal_scrollback.clamp(1000, 100_000);
        self.terminal_scroll_sensitivity = self.terminal_scroll_sensitivity.clamp(1, 5);
        self.terminal_line_height = if self.terminal_line_height.is_finite() {
            (self.terminal_line_height.clamp(1.0, 1.8) * 10.0).round() / 10.0
        } else {
            1.2
        };
        if !(1..=16).contains(&self.editor_tab_size) {
            self.editor_tab_size = 4;
        }
        if !(1000..=30000).contains(&self.monitor_interval_ms) {
            self.monitor_interval_ms = 3000;
        }
        if ![0, 5000, 10_000, 30_000, 60_000].contains(&self.monitor_background_interval_ms) {
            self.monitor_background_interval_ms = defaults.monitor_background_interval_ms;
        }
        if ![60, 360, 1440].contains(&self.monitor_history_minutes) {
            self.monitor_history_minutes = defaults.monitor_history_minutes;
        }
        if ![1, 5, 15, 30, 60, 360, 720, 1440].contains(&self.monitor_window_minutes) {
            self.monitor_window_minutes = defaults.monitor_window_minutes;
        }
        self.monitor_window_minutes = self
            .monitor_window_minutes
            .min(self.monitor_history_minutes);
        if self.user_css.len() > 200_000 {
            let mut end = 200_000;
            while !self.user_css.is_char_boundary(end) {
                end -= 1;
            }
            self.user_css.truncate(end);
        }
        if let Some(version) = &self.skipped_version {
            if version.trim().is_empty() {
                self.skipped_version = None;
            }
        }
    }
}

#[cfg(test)]
mod tests;
