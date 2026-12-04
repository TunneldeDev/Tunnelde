use super::*;
#[test]
fn authenticated_randomized_roundtrip() {
    let a = encrypt(b"private secret", "密码 test").unwrap();
    let b = encrypt(b"private secret", "密码 test").unwrap();
    assert_ne!(a, b);
    assert!(!String::from_utf8_lossy(&a).contains("private secret"));
    let mut envelope = parse(&a).unwrap();
    assert_eq!(
        decrypt(&envelope, "密码 test").unwrap().as_slice(),
        b"private secret"
    );
    assert!(decrypt(&envelope, "wrong").is_err());
    envelope.header.salt = STANDARD.encode([1u8; 16]);
    assert!(decrypt(&envelope, "密码 test").is_err());
}
#[test]
fn rejects_hostile_parameters_before_derivation() {
    let raw = encrypt(b"{}", "password").unwrap();
    for (field, value) in [
        ("memoryKib", serde_json::json!(u32::MAX)),
        ("version", serde_json::json!(2)),
        ("nonce", serde_json::json!("")),
    ] {
        let mut document: serde_json::Value = serde_json::from_slice(&raw).unwrap();
        document["header"][field] = value;
        assert!(parse(&serde_json::to_vec(&document).unwrap()).is_err());
    }
    assert!(parse(b"{}").is_err());
    assert!(parse(&raw[..raw.len() - 1]).is_err());
    assert!(encrypt(b"x", "").is_err());
}
