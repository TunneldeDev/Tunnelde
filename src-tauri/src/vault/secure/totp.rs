use super::{
    config::{Authorization, Totp},
    crypto::*,
};
use crate::error::{AppError, AppResult};
use data_encoding::BASE32_NOPAD;
use hmac::{Hmac, Mac};
use sha1::Sha1;
use sha2::{Digest, Sha256};

pub(super) fn hash(value: &str) -> String {
    encode(&Sha256::digest(value.as_bytes()))
}

pub(super) fn equal(first: &[u8], second: &[u8]) -> bool {
    if first.len() != second.len() {
        return false;
    }
    first
        .iter()
        .zip(second)
        .fold(0u8, |sum, (a, b)| sum | (a ^ b))
        == 0
}

pub(super) fn code(totp: &Totp, step: u64) -> AppResult<String> {
    if !(6..=8).contains(&totp.digits) || !(1..=3600).contains(&totp.period) {
        return Err(invalid());
    }
    let secret = BASE32_NOPAD
        .decode(totp.secret.as_bytes())
        .map_err(|_| invalid())?;
    let mut mac = Hmac::<Sha1>::new_from_slice(&secret).map_err(|_| invalid())?;
    mac.update(&step.to_be_bytes());
    let result = mac.finalize().into_bytes();
    let offset = usize::from(result[19] & 15);
    let binary = u32::from_be_bytes(
        result[offset..offset + 4]
            .try_into()
            .map_err(|_| invalid())?,
    ) & 0x7fff_ffff;
    Ok(format!(
        "{:0width$}",
        binary % 10u32.pow(totp.digits),
        width = totp.digits as usize
    ))
}

pub(super) fn verify(auth: &mut Authorization, supplied: &str, now: u64) -> AppResult<()> {
    let Some(totp) = &mut auth.totp else {
        return Ok(());
    };
    let supplied = supplied.trim();
    let digest = hash(supplied);
    if let Some(index) = auth
        .backup_hashes
        .iter()
        .position(|saved| equal(saved.as_bytes(), digest.as_bytes()))
    {
        auth.backup_hashes.remove(index);
        return Ok(());
    }
    if supplied.len() == totp.digits as usize && supplied.bytes().all(|n| n.is_ascii_digit()) {
        let current = now / u64::from(totp.period);
        for step in [
            current.checked_sub(1),
            Some(current),
            current.checked_add(1),
        ]
        .into_iter()
        .flatten()
        {
            if totp.last_step.is_none_or(|previous| step > previous)
                && equal(code(totp, step)?.as_bytes(), supplied.as_bytes())
            {
                totp.last_step = Some(step);
                return Ok(());
            }
        }
    }
    Err(AppError::validation("appSecurity.invalidCode"))
}
