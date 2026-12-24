use super::*;
use crate::settings::Settings;

const PASSWORD: &str = "fixture local passphrase";
const URL: &str = "https://storage.example/backup";

fn local() -> Value {
    portable(&Settings::default()).unwrap()
}

#[test]
fn private_ipc_accepts_both_forms_and_returns_only_the_review_summary() {
    for credentials in [
        serde_json::json!({"provider":"webdav","username":"test","password":"fixture-secret"}),
        serde_json::json!({"provider":"s3","access":"test","secret":"fixture-secret","region":"us-east-1"}),
    ] {
        let request: Request = serde_json::from_value(serde_json::json!({
            "scope":"hosts", "url":URL, "credentials":credentials,
            "passphrase":PASSWORD, "action":{"kind":"review"}
        }))
        .unwrap();
        assert!(matches!(request.scope, Scope::Hosts));
        Target::new(&request.url, request.credentials, &request.passphrase).unwrap();
        let Plan::Review(reply) = plan(
            request.action,
            &request.url,
            "r1",
            Data::Hosts(None),
            None,
            &request.passphrase,
        )
        .unwrap() else {
            panic!()
        };
        let summary = serde_json::to_value(reply).unwrap();
        assert_eq!(summary["kind"], "review");
        assert_eq!(summary["localHosts"], 0);
        assert_eq!(summary["canReplace"], false);
        assert_eq!(summary.as_object().unwrap().len(), 7);
        for private in [URL, PASSWORD, "fixture-secret"] {
            assert!(!summary.to_string().contains(private));
        }
    }
}

#[test]
fn review_binds_both_sides_and_never_authorizes_a_different_direction() {
    let Plan::Review(Reply::Review {
        token,
        backup_at: None,
        can_replace: false,
        ..
    }) = plan(
        Action::Review,
        URL,
        "r1",
        Data::Settings(local()),
        None,
        PASSWORD,
    )
    .unwrap()
    else {
        panic!()
    };
    for (url, revision, object) in [
        (URL, "r2", None),
        ("https://storage.example/elsewhere", "r1", None),
        (
            URL,
            "r1",
            Some(Object {
                bytes: vec![1],
                etag: None,
            }),
        ),
    ] {
        assert!(matches!(
            plan(Action::Create { token: token.clone() }, url, revision, Data::Settings(local()), object, PASSWORD),
            Err(AppError::Validation(key)) if key == "backup.conflict"
        ));
    }
    let mut changed = local();
    changed["network"]["defaultProxy"] = "changed".into();
    assert!(matches!(
        plan(Action::Create { token: token.clone() }, URL, "r1", Data::Settings(changed), None, PASSWORD),
        Err(AppError::Validation(key)) if key == "backup.conflict"
    ));
    assert!(plan(
        Action::Replace { token },
        URL,
        "r1",
        Data::Settings(local()),
        None,
        PASSWORD
    )
    .is_err());
}

#[test]
fn rejects_foreign_objects_wrong_password_and_corruption_without_fallback() {
    let mut bytes = seal(local(), PASSWORD).unwrap();
    assert!(!String::from_utf8_lossy(&bytes).contains("terminalScrollback"));
    assert!(crypto::parse_for("tunnelde-hosts-encrypted", &bytes).is_err());
    assert!(open(&bytes, "different password").is_err());
    let index = bytes.len() - 12;
    bytes[index] = if bytes[index] == b'a' { b'b' } else { b'a' };
    assert!(open(&bytes, PASSWORD).is_err());
    assert!(open(br#"{"format":"tunnelde-settings","version":1}"#, PASSWORD).is_err());
    assert!(seal(serde_json::json!({"password":"never export"}), PASSWORD).is_err());
    assert_eq!(
        safe_error(AppError::internal("sensitive detail")).to_string(),
        "backup.failed"
    );
}

#[test]
fn authenticated_snapshot_supports_restore_without_granting_blind_replacement() {
    let mut snapshot = local();
    snapshot["theme"] = "light".into();
    let bytes = seal(snapshot.clone(), PASSWORD).unwrap();
    let object = || {
        Some(Object {
            bytes: bytes.clone(),
            etag: None,
        })
    };
    let mut current = local();
    current["theme"] = "dark".into();
    let Plan::Review(Reply::Review {
        token,
        backup_at: Some(_),
        can_replace: false,
        changed,
        ..
    }) = plan(
        Action::Review,
        URL,
        "r1",
        Data::Settings(current.clone()),
        object(),
        PASSWORD,
    )
    .unwrap()
    else {
        panic!()
    };
    assert_eq!(changed, ["theme"]);
    assert!(matches!(
        plan(Action::Replace { token: token.clone() }, URL, "r1", Data::Settings(current.clone()), object(), PASSWORD),
        Err(AppError::Validation(key)) if key == "backup.noEtag"
    ));
    let Plan::Restore(restored) = plan(
        Action::Restore { token },
        URL,
        "r1",
        Data::Settings(current),
        object(),
        PASSWORD,
    )
    .unwrap() else {
        panic!()
    };
    assert_eq!(restored, snapshot);
    assert!(restored.get("lastUpdateCheck").is_none());
    assert!(restored.get("password").is_none());
}
