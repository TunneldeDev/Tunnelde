use super::*;
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
};
use tokio::sync::Mutex as AsyncMutex;
static TEST_LOCK: AsyncMutex<()> = AsyncMutex::const_new(());
#[derive(Clone, Default)]
struct Memory {
    files: Arc<Mutex<BTreeMap<String, bool>>>,
    fail: Arc<Mutex<Option<String>>>,
}
impl Memory {
    fn with(files: &[(&str, bool)]) -> Self {
        Self {
            files: Arc::new(Mutex::new(
                files.iter().map(|(p, d)| (p.to_string(), *d)).collect(),
            )),
            ..Default::default()
        }
    }
}
impl Backend for Memory {
    async fn remove(&self, path: &str) -> AppResult<()> {
        self.files
            .lock()
            .unwrap()
            .retain(|key, _| key != path && !key.starts_with(&format!("{path}/")));
        Ok(())
    }
    async fn rename(&self, from: &str, to: &str) -> Result<(), backend::Failure> {
        if self.fail.lock().unwrap().as_deref() == Some(from) {
            return Err(backend::Failure {
                error: failed("test.lostReply"),
                uncertain: true,
            });
        }
        let mut files = self.files.lock().unwrap();
        if files.contains_key(to) {
            return Err(backend::Failure {
                error: failed("sftp.alreadyExists"),
                uncertain: false,
            });
        }
        let directory = files.remove(from).ok_or_else(|| backend::Failure {
            error: failed("sftp.fileChanged"),
            uncertain: false,
        })?;
        let prefix = format!("{from}/");
        let children: Vec<_> = files
            .keys()
            .filter(|p| p.starts_with(&prefix))
            .cloned()
            .collect();
        for child in children {
            let value = files.remove(&child).unwrap();
            files.insert(format!("{to}/{}", &child[prefix.len()..]), value);
        }
        files.insert(to.into(), directory);
        Ok(())
    }
    async fn directory(&self, path: &str) -> AppResult<Option<bool>> {
        Ok(self.files.lock().unwrap().get(path).copied())
    }
    async fn children(&self, path: &str) -> AppResult<Vec<(String, String)>> {
        let prefix = format!("{path}/");
        Ok(self
            .files
            .lock()
            .unwrap()
            .keys()
            .filter_map(|p| {
                let name = p.strip_prefix(&prefix)?;
                (!name.contains('/')).then(|| (name.to_string(), p.clone()))
            })
            .collect())
    }
}
fn record(steps: Vec<Step>) -> Record {
    Record {
        id: "id".into(),
        source: None,
        kind: "move".into(),
        original: "/from".into(),
        current: "/to".into(),
        created_at: 1,
        steps,
        completed: 0,
        pending: false,
        undoing: false,
        forgetting: false,
    }
}
#[tokio::test]
async fn nested_overwrite_merge_reverses_every_file_and_empty_directory() {
    let _guard = TEST_LOCK.lock().await;
    let native = Memory::with(&[
        ("/from", true),
        ("/from/a", false),
        ("/from/sub", true),
        ("/from/sub/b", false),
        ("/to", true),
        ("/to/a", false),
        ("/to/keep", false),
        ("/to/sub", true),
    ]);
    let before = native.files.lock().unwrap().clone();
    let steps = plan(
        &native,
        "/from".into(),
        "/to".into(),
        true,
        "id",
        true,
        "/retention",
    )
    .await
    .unwrap();
    let store = Store(crate::db::Database::in_memory().unwrap());
    let mut records = vec![record(steps)];
    store.save(&records).await.unwrap();
    apply(&store, &mut records, 0, &native).await.unwrap();
    assert!(!native.files.lock().unwrap().contains_key("/from"));
    assert!(native.files.lock().unwrap().contains_key("/to/keep"));
    // The persisted journal, rather than the initiating view, owns restoration.
    let mut reopened = store.load().await.unwrap();
    revert(&store, &mut reopened, 0, &native).await.unwrap();
    assert_eq!(*native.files.lock().unwrap(), before);
    assert_eq!(store.load().await.unwrap()[0].completed, 0);
}
#[tokio::test]
async fn failed_restore_keeps_new_file_and_retryable_stack_entry() {
    let _guard = TEST_LOCK.lock().await;
    let native = Memory::with(&[("/original", false)]);
    let store = Store(crate::db::Database::in_memory().unwrap());
    let mut records = vec![record(vec![Step {
        from: "/original".into(),
        to: "/.tunnelde-undo-id-0".into(),
        identity: None,
        retained: false,
    }])];
    apply(&store, &mut records, 0, &native).await.unwrap();
    native
        .files
        .lock()
        .unwrap()
        .insert("/original".into(), false);
    assert!(revert(&store, &mut records, 0, &native).await.is_err());
    assert_eq!(records[0].completed, 1);
    assert!(!records[0].pending);
    assert_eq!(native.files.lock().unwrap().len(), 2);
    native.files.lock().unwrap().remove("/original");
    revert(&store, &mut records, 0, &native).await.unwrap();
    assert_eq!(records[0].completed, 0);
    assert!(native.files.lock().unwrap().contains_key("/original"));
}
#[tokio::test]
async fn lost_mutation_reply_never_replays_and_retains_durable_intent() {
    let _guard = TEST_LOCK.lock().await;
    let native = Memory::with(&[("/from", false)]);
    *native.fail.lock().unwrap() = Some("/from".into());
    let store = Store(crate::db::Database::in_memory().unwrap());
    let mut records = vec![record(vec![Step {
        from: "/from".into(),
        to: "/to".into(),
        identity: None,
        retained: false,
    }])];
    assert!(apply(&store, &mut records, 0, &native).await.is_err());
    let mut reopened = store.load().await.unwrap();
    assert!(reopened[0].pending);
    assert!(revert(&store, &mut reopened, 0, &native).await.is_err());
    assert_eq!(native.files.lock().unwrap().len(), 1);
}
#[test]
fn stack_source_requires_exact_host_address_and_server_identity() {
    let mut row = record(vec![]);
    let source = SessionIdentity {
        host_id: "host".into(),
        address: "u@host:22".into(),
        server_key: "key".into(),
    };
    row.source = Some(source.clone());
    assert!(matching(&row, &Some(source.clone())));
    let mut changed = source;
    changed.server_key = "new-key".into();
    assert!(!matching(&row, &Some(changed)));
    assert!(!matching(&row, &None));
}

#[test]
fn only_the_latest_entry_for_a_source_can_be_restored_or_forgotten() {
    let first = record(vec![]);
    let mut second = first.clone();
    second.id = "second".into();
    let rows = vec![first, second];
    assert!(head(&rows, &None, "id").is_err());
    assert_eq!(head(&rows, &None, "second").unwrap(), 1);
}

#[test]
fn uncertain_entries_cannot_be_forgotten() {
    let mut row = record(vec![]);
    row.pending = true;
    let error = ensure_settled(&row).unwrap_err();
    assert!(matches!(error, AppError::Validation(message) if message == "sftp.historyUncertain"));
}

#[tokio::test]
async fn failed_receipt_write_keeps_uncertain_intent_in_memory_and_database() {
    let _guard = TEST_LOCK.lock().await;
    let native = Memory::with(&[("/from", false)]);
    let store = Store(crate::db::Database::in_memory().unwrap());
    let mut records = vec![record(vec![Step {
        from: "/from".into(),
        to: "/to".into(),
        identity: None,
        retained: false,
    }])];
    store.save(&records).await.unwrap();
    store.0.with(|conn| {
        conn.execute_batch("CREATE TRIGGER refuse_receipt BEFORE UPDATE ON settings WHEN json_extract(NEW.value, '$[0].completed') = 1 BEGIN SELECT RAISE(ABORT, 'receipt unavailable'); END;")?;
        Ok(())
    }).unwrap();
    assert!(apply(&store, &mut records, 0, &native).await.is_err());
    assert!(records[0].pending);
    assert!(native.files.lock().unwrap().contains_key("/to"));
    let mut reopened = store.load().await.unwrap();
    assert!(reopened[0].pending);
    assert_eq!(reopened[0].completed, 0);
    assert!(revert(&store, &mut reopened, 0, &native).await.is_err());
}
