use super::*;
use serde_json::json;
#[test]
fn open_retains_endpoint_authority_and_rejects_ambiguous_or_invalid_coordinates() {
    let good =
        json!({"source":{"kind":"remote","sessionId":"ssh-one"},"path":"/资料/a.pdf","line":2});
    let parsed: Open = serde_json::from_value(good.clone()).unwrap();
    parsed.validate().unwrap();
    assert_eq!(parsed.permissions(), &["filePreview.write", "sftp.read"]);
    for value in [
        json!({"source":{"kind":"remote","sessionId":""},"path":"/a"}),
        json!({"source":{"kind":"remote","sessionId":"ssh\n"},"path":"/a"}),
        json!({"source":{"kind":"remote","sessionId":"ssh"},"path":"relative"}),
        json!({"source":{"kind":"remote","sessionId":"ssh"},"path":"/a","column":9007199254740992_u64}),
        json!({"source":{"kind":"remote","sessionId":"ssh"},"path":"/a","line":null}),
        json!({"source":{"kind":"local","sessionId":"ssh"},"path":"/a"}),
        json!({"source":{"kind":"remote","sessionId":"ssh"},"path":"/a","unknown":true}),
    ] {
        assert!(serde_json::from_value::<Open>(value)
            .and_then(|request| request.validate().map_err(serde::de::Error::custom))
            .is_err());
    }
}
