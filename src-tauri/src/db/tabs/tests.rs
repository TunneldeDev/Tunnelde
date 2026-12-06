use super::*;
use crate::db::Database;

fn record(id: &str, kind: &str) -> TabRecord {
    TabRecord {
        id: id.into(),
        kind: kind.into(),
        title: id.into(),
        host_id: None,
        sort_order: 0,
        pinned: false,
        state: None,
    }
}

#[test]
fn saves_and_replaces_tabs() {
    let db = Database::in_memory().expect("database");
    db.with(|conn| {
        save_all(
            conn,
            &[
                record("page:welcome", "welcome"),
                record("page:settings", "settings"),
            ],
        )?;
        let tabs = list(conn)?;
        assert_eq!(
            tabs.iter().map(|tab| tab.id.as_str()).collect::<Vec<_>>(),
            vec!["page:welcome", "page:settings"]
        );

        save_all(conn, &[])?;
        assert!(list(conn)?.is_empty());
        Ok(())
    })
    .expect("tabs round trip");
}
