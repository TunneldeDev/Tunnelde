use crate::error::{AppError, AppResult};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD, Engine};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    XChaCha20Poly1305, XNonce,
};
use rand::RngExt;
use zeroize::Zeroizing;

pub(super) type Key = Zeroizing<[u8; 32]>;

pub(super) fn invalid() -> AppError {
    AppError::validation("appSecurity.invalid")
}

pub(super) fn random_key() -> Key {
    Zeroizing::new(rand::rng().random())
}

pub(super) fn encode(bytes: &[u8]) -> String {
    STANDARD.encode(bytes)
}

pub(super) fn decode(value: &str) -> AppResult<Zeroizing<Vec<u8>>> {
    STANDARD
        .decode(value)
        .map(Zeroizing::new)
        .map_err(|_| invalid())
}

pub(super) fn derive(password: &str, salt: &[u8]) -> AppResult<Key> {
    if password.is_empty() || password.len() > 4096 || salt.len() != 16 {
        return Err(invalid());
    }
    let mut key = Zeroizing::new([0; 32]);
    Argon2::new(
        Algorithm::Argon2id,
        Version::V0x13,
        Params::new(65536, 3, 1, Some(32)).map_err(|_| invalid())?,
    )
    .hash_password_into(password.as_bytes(), salt, key.as_mut())
    .map_err(|_| invalid())?;
    Ok(key)
}

pub(super) fn seal(key: &[u8], bytes: &[u8], context: &str) -> AppResult<String> {
    let nonce: [u8; 24] = rand::rng().random();
    let encrypted = XChaCha20Poly1305::new_from_slice(key)
        .map_err(|_| invalid())?
        .encrypt(
            XNonce::from_slice(&nonce),
            Payload {
                msg: bytes,
                aad: context.as_bytes(),
            },
        )
        .map_err(|_| invalid())?;
    let mut result = nonce.to_vec();
    result.extend(encrypted);
    Ok(encode(&result))
}

pub(super) fn open(key: &[u8], value: &str, context: &str) -> AppResult<Zeroizing<Vec<u8>>> {
    if value.len() > 24 * 1024 * 1024 {
        return Err(invalid());
    }
    let bytes = decode(value)?;
    if bytes.len() < 40 {
        return Err(invalid());
    }
    XChaCha20Poly1305::new_from_slice(key)
        .map_err(|_| invalid())?
        .decrypt(
            XNonce::from_slice(&bytes[..24]),
            Payload {
                msg: &bytes[24..],
                aad: context.as_bytes(),
            },
        )
        .map(Zeroizing::new)
        .map_err(|_| AppError::validation("appSecurity.authenticationFailed"))
}
