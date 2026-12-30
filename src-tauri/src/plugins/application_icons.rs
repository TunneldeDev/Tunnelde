use std::{fs::File, io::Read, path::Path};
use tauri::image::Image;

use super::{manifest, PluginsManager};

const MAX_BYTES: u64 = 4 * 1024 * 1024;
const MAX_SIDE: u32 = 1024;
pub const DEFAULT_SELECTION: &str = "auto";

pub fn parse_selection(selection: &str) -> Option<(&str, &str)> {
    let (plugin, icon) = selection.split_once(':')?;
    (manifest::valid_id(plugin) && manifest::valid_id(icon)).then_some((plugin, icon))
}

pub struct Png {
    pub bytes: Vec<u8>,
    pub image: Image<'static>,
}

pub(super) fn read(root: &Path, relative: &str) -> Option<Png> {
    if relative.len() > 240
        || !relative.to_ascii_lowercase().ends_with(".png")
        || relative.split('/').any(|part| {
            part.is_empty()
                || matches!(part, "." | "..")
                || !part
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
        })
    {
        return None;
    }
    let path = manifest::resource_path(
        root,
        relative,
        "plugin.applicationIcons.missing",
        "plugin.applicationIcons.outside",
    )
    .ok()?;
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > MAX_BYTES || !bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR") {
        return None;
    }
    for start in [16, 20] {
        let side = u32::from_be_bytes(bytes.get(start..start + 4)?.try_into().ok()?);
        if !(1..=MAX_SIDE).contains(&side) {
            return None;
        }
    }
    let image = Image::from_bytes(&bytes).ok()?.to_owned();
    Some(Png { bytes, image })
}

pub struct IconGroup {
    pub renderer: Png,
    root: String,
    declaration: manifest::PluginApplicationIcon,
}

impl IconGroup {
    pub fn window(&self) -> Image<'static> {
        self.image(self.declaration.window.as_deref())
    }

    pub fn tray(&self) -> Image<'static> {
        #[cfg(target_os = "macos")]
        let resource = self.declaration.macos_template.as_deref();
        #[cfg(not(target_os = "macos"))]
        let resource = self.declaration.tray.as_deref();
        self.image(resource)
    }

    fn image(&self, resource: Option<&str>) -> Image<'static> {
        resource
            .and_then(|path| read(Path::new(&self.root), path))
            .map_or_else(|| self.renderer.image.clone(), |png| png.image)
    }
}

impl PluginsManager {
    pub fn application_icon(&self, plugin_id: &str, icon_id: &str) -> Option<IconGroup> {
        let (root, declaration) = {
            let snapshots = self
                .snapshots
                .read()
                .unwrap_or_else(|error| error.into_inner());
            let plugin = snapshots.get(plugin_id).filter(|plugin| plugin.enabled)?;
            let declaration = plugin
                .application_icons
                .iter()
                .find(|icon| icon.id == icon_id)?;
            (plugin.path.clone(), declaration.clone())
        };
        let renderer = read(Path::new(&root), &declaration.renderer)?;
        Some(IconGroup {
            renderer,
            root,
            declaration,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_only_plugin_icon_selections() {
        assert_eq!(parse_selection("auto"), None);
        assert_eq!(
            parse_selection("legacy:classic"),
            Some(("legacy", "classic"))
        );
        for malformed in [
            "legacy",
            ":classic",
            "legacy:classic:extra",
            "legacy:../classic",
        ] {
            assert_eq!(parse_selection(malformed), None);
        }
    }
}
