use super::*;
use crate::db::Database;

#[test]
fn conditional_forget_rejects_replaced_keys_and_rolls_back_lifecycle_failure() {
    Database::in_memory().unwrap().with(|conn| {
        upsert(conn, "one.example", 22, "ssh-ed25519", "SHA256:one")?;
        let old = list(conn)?.remove(0);
        upsert(conn, "one.example", 22, "ssh-ed25519", "SHA256:two")?;
        assert_eq!(forget_expected(conn, &old).unwrap_err().to_string(), "settings.knownHostsChanged");
        assert_eq!(find(conn, "one.example", 22)?.unwrap().fingerprint, "SHA256:two");
        let current = list(conn)?.remove(0);
        let mut wrong = current.clone(); wrong.algorithm = "other".into();
        assert!(forget_expected(conn, &wrong).is_err());
        wrong = current.clone(); wrong.updated_at += 1;
        assert!(forget_expected(conn, &wrong).is_err());
        conn.execute_batch("CREATE TRIGGER refuse_trust BEFORE UPDATE ON settings WHEN NEW.key LIKE 'credentials.trust.%' BEGIN SELECT RAISE(ABORT,'controlled trust metadata failure'); END;")?;
        assert!(forget_expected(conn, &current).is_err());
        assert!(find(conn, "one.example", 22)?.is_some());
        conn.execute_batch("DROP TRIGGER refuse_trust;")?;
        assert!(forget_expected(conn, &current)?);
        assert!(!forget_expected(conn, &current)?);
        Ok(())
    }).unwrap();
}

#[test]
fn trust_metadata_failure_rolls_back_update_and_forget_even_in_outer_transactions() {
    Database::in_memory().unwrap().with(|conn| {
        upsert(conn,"qa.example",22,"ssh-ed25519","SHA256:original")?;
        conn.execute_batch("CREATE TRIGGER refuse_trust BEFORE UPDATE ON settings WHEN NEW.key LIKE 'credentials.trust.%' BEGIN SELECT RAISE(ABORT,'controlled trust metadata failure'); END;")?;
        let tx=conn.unchecked_transaction()?;
        assert!(upsert(&tx,"qa.example",22,"ssh-ed25519","SHA256:changed").is_err());
        assert!(forget(&tx,"qa.example",22).is_err());
        assert_eq!(find(&tx,"qa.example",22)?.unwrap().fingerprint,"SHA256:original");
        tx.commit()?; Ok(())
    }).unwrap();
}

#[test]
fn lists_and_forgets_trusted_hosts() {
    let db = Database::in_memory().expect("database");
    db.with(|conn| {
        upsert(conn, "one.example", 22, "ssh-ed25519", "SHA256:one")?;
        upsert(conn, "two.example", 2222, "ssh-rsa", "SHA256:two")?;

        let entries = list(conn)?;
        assert_eq!(entries.len(), 2);

        assert!(forget(conn, "one.example", 22)?);
        assert!(!forget(conn, "one.example", 22)?);
        let remaining = list(conn)?;
        assert_eq!(remaining.len(), 1);
        assert_eq!(remaining[0].host, "two.example");
        Ok(())
    })
    .expect("known hosts list");
}
#[test]
fn stores_and_replaces_fingerprints() {
    let db = Database::in_memory().expect("database");
    db.with(|conn| {
        assert!(find(conn, "example.com", 22)?.is_none());

        upsert(conn, "example.com", 22, "ssh-ed25519", "SHA256:aaa")?;
        assert_eq!(
            find(conn, "example.com", 22)?.map(|entry| entry.fingerprint),
            Some("SHA256:aaa".to_string())
        );

        upsert(conn, "example.com", 22, "ssh-ed25519", "SHA256:bbb")?;
        let stored = find(conn, "example.com", 22)?.expect("known host");
        assert_eq!(stored.fingerprint, "SHA256:bbb");
        Ok(())
    })
    .expect("known hosts");
}
