//! AWS Signature Version 4 for S3 object requests with no query parameters.
use super::{invalid, AppResult};
use chrono::{DateTime, Utc};
use hmac::{Hmac, Mac};
use percent_encoding::{percent_decode_str, percent_encode, AsciiSet, NON_ALPHANUMERIC};
use reqwest::{header, Request, Url};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

pub(super) fn canonicalize(url: &mut Url) {
    const ENCODE: &AsciiSet = &NON_ALPHANUMERIC
        .remove(b'-')
        .remove(b'.')
        .remove(b'_')
        .remove(b'~');
    // Encode each byte once and keep the exact separators, including repeated slashes.
    let path = url
        .path()
        .split('/')
        .map(|part| {
            let decoded = percent_decode_str(part).collect::<Vec<_>>();
            percent_encode(&decoded, ENCODE).to_string()
        })
        .collect::<Vec<_>>()
        .join("/");
    url.set_path(&path);
}

fn mac(key: &[u8], message: &str) -> Zeroizing<[u8; 32]> {
    let mut hmac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC accepts any key size");
    hmac.update(message.as_bytes());
    Zeroizing::new(hmac.finalize().into_bytes().into())
}

pub(super) fn sign(
    request: &mut Request,
    region: &str,
    access: &str,
    secret: &str,
    body: &[u8],
    now: DateTime<Utc>,
) -> AppResult<()> {
    let date = now.format("%Y%m%d").to_string();
    let timestamp = now.format("%Y%m%dT%H%M%SZ").to_string();
    let hash = format!("{:x}", Sha256::digest(body));
    let url = request.url();
    let host = url.host().ok_or_else(invalid)?.to_string();
    let host = url
        .port()
        .map_or_else(|| host.clone(), |port| format!("{host}:{port}"));
    let mut headers = format!("host:{host}\n");
    let mut names = "host".to_owned();
    for name in [header::IF_MATCH, header::IF_NONE_MATCH, header::RANGE] {
        if let Some(value) = request.headers().get(&name) {
            headers.push_str(&format!(
                "{}:{}\n",
                name,
                value.to_str().map_err(|_| invalid())?
            ));
            names.push(';');
            names.push_str(name.as_str());
        }
    }
    headers.push_str(&format!(
        "x-amz-content-sha256:{hash}\nx-amz-date:{timestamp}\n"
    ));
    names.push_str(";x-amz-content-sha256;x-amz-date");
    let canonical = format!(
        "{}\n{}\n\n{headers}\n{names}\n{hash}",
        request.method(),
        url.path()
    );
    let scope = format!("{date}/{region}/s3/aws4_request");
    let to_sign = format!(
        "AWS4-HMAC-SHA256\n{timestamp}\n{scope}\n{:x}",
        Sha256::digest(canonical)
    );
    let root = Zeroizing::new(format!("AWS4{secret}"));
    let day = mac(root.as_bytes(), &date);
    let regional = mac(day.as_ref(), region);
    let service = mac(regional.as_ref(), "s3");
    let signing = mac(service.as_ref(), "aws4_request");
    let signature = data_encoding::HEXLOWER.encode(mac(signing.as_ref(), &to_sign).as_ref());
    let mut authorization = header::HeaderValue::from_str(&format!(
        "AWS4-HMAC-SHA256 Credential={access}/{scope}, SignedHeaders={names}, Signature={signature}"
    ))
    .map_err(|_| invalid())?;
    authorization.set_sensitive(true);
    let headers = request.headers_mut();
    headers.insert(header::AUTHORIZATION, authorization);
    headers.insert("x-amz-content-sha256", hash.parse().map_err(|_| invalid())?);
    headers.insert("x-amz-date", timestamp.parse().map_err(|_| invalid())?);
    Ok(())
}
