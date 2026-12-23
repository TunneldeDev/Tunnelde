use quick_xml::{events::Event, Reader};
use semver::Version;

use super::channels::channel_accepts;
use super::feeds::{manifest_response, read_response, request, Feed};
use crate::error::{AppError, AppResult};

const RELEASES: &str = "https://github.com/TunneldeDev/Tunnelde/releases";

fn invalid() -> AppError {
    AppError::Update("updates.invalidFeed".into())
}

/// GitHub's public feed is a bounded list of recent published releases. Never use
/// titles, embedded HTML, or external links as executable update endpoints.
fn candidates(bytes: &[u8], channel: &str) -> AppResult<Vec<Feed>> {
    let mut reader = Reader::from_reader(bytes);
    reader.config_mut().expand_empty_elements = true;
    let mut path = Vec::<String>::new();
    let mut saw_root = false;
    let mut versions = Vec::new();
    loop {
        match reader.read_event().map_err(|_| invalid())? {
            Event::Start(start) => {
                if path.is_empty() {
                    if saw_root || start.name().as_ref() != "feed" {
                        return Err(invalid());
                    }
                    saw_root = true;
                }
                if path.len() > 32 {
                    return Err(invalid());
                }
                if path.len() == 2
                    && path[0] == "feed"
                    && path[1] == "entry"
                    && start.name().as_ref() == "link"
                {
                    let mut href = None;
                    let mut alternate = false;
                    for attribute in start.attributes() {
                        let attribute = attribute.map_err(|_| invalid())?;
                        let value = attribute
                            .normalized_value(quick_xml::XmlVersion::Implicit1_0)
                            .map_err(|_| invalid())?;
                        match attribute.key.as_ref() {
                            "href" => href = Some(value.into_owned()),
                            "rel" => alternate = value == "alternate",
                            _ => {}
                        }
                    }
                    if alternate {
                        if let Some(version) = href
                            .as_deref()
                            .and_then(|href| href.strip_prefix(RELEASES))
                            .and_then(|path| path.strip_prefix("/tag/v"))
                            .and_then(|tag| Version::parse(tag).ok())
                            .filter(|version| channel_accepts(version, channel))
                        {
                            versions.push(version);
                        }
                    }
                }
                path.push(start.name().as_ref().to_owned());
            }
            Event::End(_) => {
                path.pop().ok_or_else(invalid)?;
            }
            Event::DocType(_) => return Err(invalid()),
            Event::Eof => break,
            _ => {}
        }
    }
    if !saw_root || !path.is_empty() {
        return Err(invalid());
    }
    versions.sort_by(|a, b| b.cmp(a));
    versions.dedup();
    if versions.is_empty() {
        return Err(AppError::Update("updates.noFeed".into()));
    }
    Ok(versions
        .into_iter()
        .take(10)
        .map(|version| Feed {
            url: format!("{RELEASES}/download/v{version}/latest.json")
                .parse()
                .expect("validated SemVer release URL"),
            channel: channel.into(),
            page: format!("{RELEASES}/tag/v{version}"),
            version: Some(version),
            notes: None,
            manifest: None,
            authoritative: false,
        })
        .collect())
}

fn validate_manifest(bytes: &[u8], expected: &Version) -> AppResult<serde_json::Value> {
    let raw: serde_json::Value = serde_json::from_slice(bytes).map_err(|_| invalid())?;
    let manifest: tauri_plugin_updater::RemoteRelease =
        serde_json::from_value(raw.clone()).map_err(|_| invalid())?;
    if &manifest.version != expected {
        return Err(invalid());
    }
    Ok(raw)
}

pub(super) async fn fallback(client: &reqwest::Client, channel: &str) -> AppResult<Feed> {
    let response = request(client, &format!("{RELEASES}.atom")).await?;
    let bytes = read_response(response).await?;
    let feeds = candidates(&bytes, channel)?;
    first_available(client, feeds).await
}

async fn first_available(client: &reqwest::Client, feeds: Vec<Feed>) -> AppResult<Feed> {
    for mut feed in feeds {
        let response = manifest_response(client, &feed.url).await?;
        // GitHub's Atom cache can retain a recently deleted release. An absent
        // manifest is ineligible, but a network failure must not mean up-to-date.
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            continue;
        }
        let bytes = read_response(response).await?;
        feed.manifest = Some(
            validate_manifest(&bytes, feed.version.as_ref().unwrap())
                .map_err(|_| super::feeds::manifest_error(&feed.url, "updates.invalidFeed"))?,
        );
        return Ok(feed);
    }
    Err(AppError::Update("updates.noFeed".into()))
}

#[cfg(test)]
mod tests;
