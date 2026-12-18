use super::*;
use std::collections::HashMap;
use std::sync::atomic::AtomicUsize;

#[derive(Default)]
struct MemoryStore {
    values: Mutex<HashMap<String, String>>,
    reads: AtomicUsize,
    corrupt_writes: AtomicBool,
}

impl Store for MemoryStore {
    fn read(&self, identity: &str) -> AppResult<Option<String>> {
        self.reads.fetch_add(1, Ordering::Relaxed);
        Ok(self.values.lock().unwrap().get(identity).cloned())
    }

    fn write(&self, identity: &str, value: &str) -> AppResult<()> {
        let stored = if self.corrupt_writes.load(Ordering::Relaxed) {
            "wrong-value"
        } else {
            value
        };
        self.values
            .lock()
            .unwrap()
            .insert(identity.into(), stored.into());
        Ok(())
    }

    fn delete(&self, identity: &str) -> AppResult<()> {
        self.values.lock().unwrap().remove(identity);
        Ok(())
    }

    fn identities(&self) -> AppResult<Vec<String>> {
        Ok(self
            .values
            .lock()
            .unwrap()
            .keys()
            .filter(|id| !id.starts_with("tunnelde.vault.device.v1:"))
            .cloned()
            .collect())
    }
}

fn engine(db: &Database, store: &Arc<MemoryStore>, fresh: bool) -> Arc<Engine> {
    Engine::initialize(db.clone(), store.clone(), "test.app".into(), fresh).unwrap()
}

#[test]
fn unified_uses_one_device_key_read_for_all_credentials() {
    let db = Database::in_memory().unwrap();
    let store = Arc::new(MemoryStore::default());
    let vault = engine(&db, &store, true);
    assert!(!vault.configuration().enabled);
    assert_eq!(vault.configuration().mode, Mode::Unified);
    vault.write("host:alpha", "alpha-password").unwrap();
    vault.write("proxy:beta", "beta-password").unwrap();
    assert_eq!(store.values.lock().unwrap().len(), 1);
    let ciphertext = db
        .with(|conn| {
            Ok(conn.query_row(
                "SELECT ciphertext FROM vault_records WHERE identity='host:alpha'",
                [],
                |row| row.get::<_, String>(0),
            )?)
        })
        .unwrap();
    assert!(!ciphertext.contains("alpha-password"));
    let key = vault.data_key().unwrap();
    assert!(open(key.as_ref(), &ciphertext, &vault.context("proxy:beta")).is_err());
    drop(vault);

    store.reads.store(0, Ordering::Relaxed);
    let vault = engine(&db, &store, false);
    assert_eq!(
        vault.read("host:alpha").unwrap().as_deref(),
        Some("alpha-password")
    );
    assert_eq!(
        vault.read("proxy:beta").unwrap().as_deref(),
        Some("beta-password")
    );
    assert_eq!(store.reads.load(Ordering::Relaxed), 1);
}

#[test]
fn migration_resumes_and_keeps_source_until_destination_is_verified() {
    let db = Database::in_memory().unwrap();
    let store = Arc::new(MemoryStore::default());
    store.write("legacy-host", "saved").unwrap();
    let vault = engine(&db, &store, false);
    assert_eq!(vault.configuration().mode, Mode::Original);
    assert_eq!(vault.migration_preview(Mode::Unified).unwrap(), 1);
    vault.migration_start(Mode::Unified).unwrap();
    assert!(vault.write("another", "new").is_err());
    assert!(!vault.migration_step().unwrap()); // Verified copy, source cleanup pending.
    assert_eq!(store.read("legacy-host").unwrap().as_deref(), Some("saved"));
    drop(vault);

    let vault = engine(&db, &store, false);
    assert!(vault.migration_step().unwrap());
    assert!(store.read("legacy-host").unwrap().is_none());
    vault.migration_start(Mode::Original).unwrap();
    store.corrupt_writes.store(true, Ordering::Relaxed);
    assert!(vault.migration_step().is_err());
    assert_eq!(vault.configuration().mode, Mode::Unified);
    assert_eq!(vault.read("legacy-host").unwrap().as_deref(), Some("saved"));
    store.corrupt_writes.store(false, Ordering::Relaxed);
    while !vault.migration_step().unwrap() {}
    assert_eq!(vault.configuration().mode, Mode::Original);
    assert_eq!(store.read("legacy-host").unwrap().as_deref(), Some("saved"));
}

fn proof() -> auth::Proof {
    auth::Proof {
        password: Zeroizing::new("test password".to_owned()),
        ..Default::default()
    }
}

#[test]
fn locked_workspace_rejects_old_leases_and_reused_backup_codes() {
    let db = Database::in_memory().unwrap();
    let store = Arc::new(MemoryStore::default());
    let vault = engine(&db, &store, true);
    vault.write("host:alpha", "saved").unwrap();
    let protection = vault
        .prepare_protection(Default::default(), proof().password, Policy::default())
        .unwrap();
    vault.confirm(&protection.id, "").unwrap();
    assert!(store.values.lock().unwrap().is_empty());
    let setup = vault.prepare_totp(proof(), 7, 60, 5).unwrap();
    let totp = Totp {
        secret: setup.secret.unwrap(),
        digits: 7,
        period: 60,
        last_step: None,
    };
    assert!(vault.confirm(&setup.id, &setup.backup_codes[0]).is_err());
    vault
        .confirm(&setup.id, &totp::code(&totp, auth::now() / 60).unwrap())
        .unwrap();
    let authorization = vault.admit().unwrap();
    assert!(vault.lock());
    assert!(vault.read("host:alpha").is_err());
    assert!(vault.unlock(proof()).is_err());
    let mut supplied = proof();
    supplied.code = Zeroizing::new(setup.backup_codes[0].clone());
    vault.unlock(supplied).unwrap();
    assert!(vault.verify(authorization).is_err());
    assert_eq!(vault.read("host:alpha").unwrap().as_deref(), Some("saved"));

    let restarted = engine(&db, &store, false);
    assert!(restarted.is_locked());
    let mut reused = proof();
    reused.code = Zeroizing::new(setup.backup_codes[0].clone());
    assert!(restarted.unlock(reused).is_err());
    let recovery = auth::Proof {
        recovery: Zeroizing::new(protection.recovery_key.unwrap()),
        ..Default::default()
    };
    let reset = restarted
        .prepare_protection(recovery, proof().password, Policy::default())
        .unwrap();
    restarted.confirm(&reset.id, "").unwrap();
    assert!(!restarted.configuration().totp_enabled);
    assert_eq!(
        restarted.read("host:alpha").unwrap().as_deref(),
        Some("saved")
    );
}

#[test]
fn totp_matches_rfc6238_and_rejects_replay() {
    let totp = Totp {
        secret: data_encoding::BASE32_NOPAD.encode(b"12345678901234567890"),
        digits: 8,
        period: 30,
        last_step: None,
    };
    assert_eq!(totp::code(&totp, 1).unwrap(), "94287082");
    let mut auth = Authorization {
        totp: Some(totp),
        backup_hashes: Vec::new(),
    };
    assert!(totp::verify(&mut auth, "94287082", 59).is_ok());
    assert!(totp::verify(&mut auth, "94287082", 59).is_err());
}

#[test]
fn policy_rejects_out_of_range_custom_values() {
    let mut policy = Policy {
        digits: 7,
        period: 123,
        backup_count: 777,
        idle_seconds: Some(12345),
        ..Policy::default()
    };
    assert!(policy.validate().is_ok());
    policy.period = 0;
    assert!(policy.validate().is_err());
    policy.period = 3600;
    policy.backup_count = 1001;
    assert!(policy.validate().is_err());
    policy.backup_count = 1000;
    policy.idle_seconds = Some(31536001);
    assert!(policy.validate().is_err());
}

#[test]
fn managed_key_reference_reads_encrypted_content_and_cleans_failed_publication() {
    let db = Database::in_memory().unwrap();
    let store = Arc::new(MemoryStore::default());
    let vault = engine(&db, &store, false);
    let content = b"test managed key";
    struct Scratch(std::path::PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    let directory =
        Scratch(std::env::temp_dir().join(format!("tunnelde-vault-{}", uuid::Uuid::new_v4())));
    std::fs::create_dir(&directory.0).unwrap();
    let path = directory.0.join("key");
    {
        let staged = private_keys::reference(&vault, content).unwrap();
        std::fs::write(&path, staged.content()).unwrap();
        assert_eq!(&*private_keys::bytes(&vault, &path).unwrap(), content);
    }
    assert!(private_keys::bytes(&vault, &path).is_err());
    let mut published = private_keys::reference(&vault, content).unwrap();
    std::fs::write(&path, published.content()).unwrap();
    published.keep();
    drop(published);
    assert_eq!(&*private_keys::bytes(&vault, &path).unwrap(), content);
    assert_eq!(store.values.lock().unwrap().len(), 1);
}

#[test]
fn migration_protects_existing_managed_key_and_keeps_it_readable() {
    let db = Database::in_memory().unwrap();
    let store = Arc::new(MemoryStore::default());
    let vault = engine(&db, &store, false);
    struct Scratch(std::path::PathBuf);
    impl Drop for Scratch {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    let directory =
        Scratch(std::env::temp_dir().join(format!("tunnelde-vault-{}", uuid::Uuid::new_v4())));
    std::fs::create_dir(&directory.0).unwrap();
    let path = directory.0.join("tunnelde_ed25519");
    let original = [
        b"-----BEGIN OPENSSH ".as_slice(),
        b"PRIVATE KEY-----\nfixture\n",
    ]
    .concat();
    std::fs::write(&path, &original).unwrap();

    // The same preflight used by the migration command must succeed before the mode changes.
    private_keys::protect_existing(&vault, &directory.0).unwrap();
    let reference = std::fs::read_to_string(&path).unwrap();
    assert!(reference.starts_with("tunnelde-managed-key-v1\n"));
    assert_eq!(std::fs::read_dir(&directory.0).unwrap().count(), 1);
    vault.migration_start(Mode::Unified).unwrap();
    assert!(vault.migration_step().unwrap());
    assert_eq!(vault.configuration().mode, Mode::Unified);
    assert_eq!(
        &*private_keys::bytes(&vault, &path).unwrap(),
        original.as_slice()
    );

    private_keys::protect_existing(&vault, &directory.0).unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), reference);
}

#[test]
fn captured_security_generation_expires_across_a_complete_lock_unlock_cycle() {
    let db = Database::in_memory().unwrap();
    let store = Arc::new(MemoryStore::default());
    let vault = engine(&db, &store, true);
    let setup = vault
        .prepare_protection(
            auth::Proof::default(),
            String::from("password").into(),
            Policy::default(),
        )
        .unwrap();
    vault.confirm(&setup.id, "").unwrap();
    let queued_generation = vault.admit().unwrap();
    assert!(vault.lock());
    assert!(vault.verify(queued_generation).is_err());
    let proof = auth::Proof {
        password: String::from("password").into(),
        ..Default::default()
    };
    vault.unlock(proof).unwrap();
    assert!(!vault.is_locked());
    assert!(vault.verify(queued_generation).is_err());
    assert!(vault.verify(vault.admit().unwrap()).is_ok());
}
