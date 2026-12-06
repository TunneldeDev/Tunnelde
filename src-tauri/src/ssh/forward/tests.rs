use super::*;
use crate::services::forwarding::contract::validate;
fn rule() -> ForwardRule {
    ForwardRule {
        id: "a".into(),
        host_id: "h".into(),
        name: "Database".into(),
        mode: "local".into(),
        bind_host: "127.0.0.1".into(),
        bind_port: 5433,
        target_host: "127.0.0.1".into(),
        target_port: 5432,
    }
}
#[test]
fn validates_endpoints() {
    let mut r = rule();
    assert!(validate(&r).is_ok());
    r.target_host = "x\r\ninvalid".into();
    assert!(validate(&r).is_err());
    r.target_host = "::1".into();
    assert!(validate(&r).is_ok());
    r.bind_port = 0;
    assert!(validate(&r).is_err());
}
#[tokio::test]
async fn stopping_session_signals_all_connections() {
    let reg = ForwardRegistry::default();
    let (tx, mut rx) = watch::channel(false);
    reg.active.lock().unwrap().insert(
        "rule".into(),
        ActiveForward {
            work: crate::services::operations::WorkLifetime::current(),
            lifetime: None,
            admitted: Arc::new(AtomicBool::new(true)),
            identity: uuid::Uuid::new_v4().to_string(),
            session: "session".into(),
            owner: None,
            generation: None,
            cancel: tx,
            listener: None,
            remote: None,
        },
    );
    reg.stop_session("other");
    assert!(!*rx.borrow());
    reg.stop_session("session");
    rx.changed().await.unwrap();
    assert!(*rx.borrow());
}
