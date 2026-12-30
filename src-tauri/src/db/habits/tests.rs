use super::*;
#[test]
fn keeps_unrelated_settings_and_explicit_empty_reset() {
    let db = crate::db::Database::in_memory().unwrap();
    db.with(|c| {
        assert!(load(c)?.is_none());
        crate::db::settings::save(c, &Default::default())?;
        let data = Habits::from([(
            "tunnelde.panels.tasks.bounds".into(),
            r#"{"x":100,"y":200,"width":400,"height":300}"#.into(),
        )]);
        save(c, &data)?;
        assert_eq!(load(c)?, Some(data));
        save(c, &Habits::new())?;
        assert_eq!(load(c)?, Some(Habits::new()));
        assert_eq!(crate::db::settings::load(c)?.update_channel, "stable");
        Ok(())
    })
    .unwrap();
}
#[test]
fn survives_database_reopen_without_browser_cache() {
    let directory =
        std::env::temp_dir().join(format!("tunnelde-habits-test-{}", uuid::Uuid::new_v4()));
    let path = directory.join("habits.db");
    let values = Habits::from([
        ("tunnelde.panels.tasks.pinned".into(), "true".into()),
        ("tunnelde.forwarding.sources".into(), r#"["ssh-a"]"#.into()),
        (
            "tunnelde.forwarding.sourceMap".into(),
            r#"{"ssh-a":"forward-a"}"#.into(),
        ),
    ]);
    {
        let database = crate::db::Database::open(&path).unwrap();
        database.with(|conn| save(conn, &values)).unwrap();
    }
    let reopened = crate::db::Database::open(&path).unwrap();
    assert_eq!(reopened.with(load).unwrap(), Some(values));
    drop(reopened);
    std::fs::remove_dir_all(directory).unwrap();
}
#[test]
fn rejects_unrelated_and_oversized_data() {
    assert!(validate(&Habits::from([("password".into(), "secret".into())])).is_err());
    assert!(validate(&Habits::from([(
        "tunnelde.forwarding.password".into(),
        "secret".into()
    )]))
    .is_err());
    assert!(validate(&Habits::from([(
        "tunnelde.navigation".into(),
        "x".repeat(65537)
    )]))
    .is_err());
}
