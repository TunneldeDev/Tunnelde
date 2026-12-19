//! One exact object URL. No discovery, redirects, listings, deletes or unconditional PUT.
use super::{error, AppResult};
use reqwest::{header, Client, Method, Request, StatusCode, Url};
use serde::Deserialize;
use std::time::Duration;
use zeroize::Zeroizing;

mod signature;

// Includes base64 overhead for a 4 MiB host configuration and its envelope.
const MAX_OBJECT: usize = 5_600_000;

#[derive(Deserialize)]
#[serde(tag = "provider", rename_all = "camelCase", deny_unknown_fields)]
pub(super) enum Credentials {
    Webdav {
        username: String,
        password: Zeroizing<String>,
    },
    S3 {
        region: String,
        access: String,
        secret: Zeroizing<String>,
    },
}

pub(super) struct Target {
    url: Url,
    auth: Credentials,
}

pub(super) struct Object {
    pub bytes: Vec<u8>,
    pub etag: Option<String>,
}

pub(super) enum Condition<'a> {
    Create,
    Replace(&'a str),
}

fn valid_tag(tag: &str) -> bool {
    (3..=256).contains(&tag.len())
        && tag.starts_with('"')
        && tag.ends_with('"')
        && tag.as_bytes()[1..tag.len() - 1]
            .iter()
            .all(|&b| b.is_ascii_graphic() && b != b'"')
}

fn invalid() -> crate::error::AppError {
    error("invalid")
}

impl Target {
    pub fn new(input: &str, auth: Credentials, passphrase: &str) -> AppResult<Self> {
        let url = Url::parse(input).map_err(|_| invalid())?;
        let Some((authority, path)) = input
            .strip_prefix("https://")
            .and_then(|s| s.split_once('/'))
        else {
            return Err(invalid());
        };
        if input.len() > 4096
            || input.trim() != input
            || input.contains('\\')
            || input.chars().any(char::is_control)
            || authority.is_empty()
            || authority.contains('@')
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || url.path().ends_with('/')
            || path.split('/').any(|part| {
                let decoded = percent_encoding::percent_decode_str(part).decode_utf8();
                decoded.is_err()
                    || decoded.is_ok_and(|s| {
                        matches!(s.as_ref(), "." | "..")
                            || s.contains(['/', '\\'])
                            || s.chars().any(char::is_control)
                    })
            })
        {
            return Err(invalid());
        }
        let secret = match &auth {
            Credentials::Webdav { username, password } => {
                if username.trim().is_empty()
                    || username.len() > 1024
                    || username.contains(':')
                    || username.chars().any(char::is_control)
                {
                    return Err(invalid());
                }
                password
            }
            Credentials::S3 {
                access,
                secret,
                region,
            } => {
                if access.is_empty()
                    || access.len() > 128
                    || !access
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
                    || region.is_empty()
                    || region.len() > 64
                    || !region
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
                {
                    return Err(invalid());
                }
                secret
            }
        };
        if secret.is_empty() || secret.len() > 4096 {
            return Err(invalid());
        }
        if passphrase.trim().chars().count() < 12
            || passphrase.len() > 4096
            || passphrase == secret.as_str()
        {
            return Err(error("passwordRule"));
        }
        let mut target = Self { url, auth };
        if matches!(target.auth, Credentials::S3 { .. }) {
            signature::canonicalize(&mut target.url);
        }
        Ok(target)
    }

    fn request(
        &self,
        client: &Client,
        method: Method,
        condition: Option<Condition>,
        body: Vec<u8>,
    ) -> AppResult<Request> {
        let mut builder = client
            .request(method, self.url.clone())
            .timeout(Duration::from_secs(45));
        match condition {
            Some(Condition::Create) => builder = builder.header(header::IF_NONE_MATCH, "*"),
            Some(Condition::Replace(tag)) if valid_tag(tag) => {
                builder = builder.header(header::IF_MATCH, tag)
            }
            Some(Condition::Replace(_)) => return Err(error("noEtag")),
            None => builder = builder.header(header::CACHE_CONTROL, "no-cache"),
        }
        if let Credentials::Webdav { username, password } = &self.auth {
            builder = builder.basic_auth(username, Some(password.as_str()));
        }
        let mut request = builder.build().map_err(|_| invalid())?;
        if let Credentials::S3 {
            region,
            access,
            secret,
        } = &self.auth
        {
            signature::sign(
                &mut request,
                region,
                access,
                secret,
                &body,
                chrono::Utc::now(),
            )?;
        }
        if !body.is_empty() {
            *request.body_mut() = Some(body.into());
        }
        Ok(request)
    }

    pub async fn get(&self, client: &Client) -> AppResult<Option<Object>> {
        let request = self.request(client, Method::GET, None, vec![])?;
        let mut response = client
            .execute(request)
            .await
            .map_err(|_| error("network"))?;
        match response.status() {
            StatusCode::NOT_FOUND => return Ok(None),
            StatusCode::OK => (),
            status => return Err(response_error(status)),
        }
        if response
            .content_length()
            .is_some_and(|n| n > MAX_OBJECT as u64)
        {
            return Err(error("tooLarge"));
        }
        let etag = response
            .headers()
            .get(header::ETAG)
            .and_then(|value| value.to_str().ok())
            .filter(|tag| valid_tag(tag))
            .map(str::to_owned);
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| error("network"))? {
            if chunk.len() > MAX_OBJECT - bytes.len() {
                return Err(error("tooLarge"));
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(Some(Object { bytes, etag }))
    }

    pub async fn put(
        &self,
        client: &Client,
        condition: Condition<'_>,
        body: Vec<u8>,
    ) -> AppResult<()> {
        if body.is_empty() || body.len() > MAX_OBJECT {
            return Err(error("tooLarge"));
        }
        let request = self.request(client, Method::PUT, Some(condition), body)?;
        let response = client
            .execute(request)
            .await
            .map_err(|_| error("uncertain"))?;
        match response.status() {
            StatusCode::OK | StatusCode::CREATED | StatusCode::NO_CONTENT => Ok(()),
            status if status.is_server_error() || status.is_success() => Err(error("uncertain")),
            status => Err(response_error(status)),
        }
    }
}

fn response_error(status: StatusCode) -> crate::error::AppError {
    error(match status {
        StatusCode::CONFLICT | StatusCode::PRECONDITION_FAILED => "conflict",
        StatusCode::FORBIDDEN | StatusCode::UNAUTHORIZED => "denied",
        _ => "network",
    })
}

#[cfg(test)]
mod tests;
