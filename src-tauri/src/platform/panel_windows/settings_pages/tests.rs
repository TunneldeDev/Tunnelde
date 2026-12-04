use super::*;
#[test]
fn private_draft_follows_exact_transfer_but_never_public_state() {
    let mut owner = Ownership::default();
    let main = owner.register(MAIN).unwrap();
    let child = owner.register("child").unwrap();
    let stranger = owner.register("stranger").unwrap();
    owner.ready(MAIN, &main).unwrap();
    owner.ready("child", &child).unwrap();
    let id = format!("settings-view:{}", uuid::Uuid::new_v4());
    assert!(!owner.transferable(&id));
    assert!(owner
        .bind_settings_page("child", &child, &id, true)
        .is_err());
    let lease = owner.bind_settings_page(MAIN, &main, &id, true).unwrap();
    assert!(owner.transferable(&id));
    owner
        .write_settings_password(MAIN, &main, &lease, "private-draft".into())
        .unwrap();
    owner.bind_settings_page(MAIN, &main, &id, false).unwrap();
    assert!(owner.settings_page_move_allowed(&id, "child").is_err());
    owner.bind_settings_page(MAIN, &main, &id, true).unwrap();
    let now = Instant::now();
    let offer = owner
        .prepare(MAIN, &main, &lease, "child", json!({"draft":"public"}), now)
        .unwrap();
    assert!(owner
        .write_settings_password(MAIN, &main, &lease, "late".into())
        .is_err());
    let target = Target::Staged {
        id: offer.id.clone(),
    };
    assert_eq!(
        owner
            .read_settings_password("child", &child, &target, now)
            .unwrap(),
        "private-draft"
    );
    assert!(owner
        .read_settings_password("stranger", &stranger, &target, now)
        .is_err());
    assert!(!serde_json::to_string(&owner.settings_page_descriptors())
        .unwrap()
        .contains("private-draft"));
    assert!(!owner
        .staged("child", &child, &offer.id, now)
        .unwrap()
        .state
        .to_string()
        .contains("private-draft"));
    owner.acknowledge("child", &child, &offer.id, now).unwrap();
    let promoted = owner.commit(MAIN, &main, &offer.id, now).unwrap();
    assert!(owner
        .read_settings_password(MAIN, &main, &Target::Owned { lease }, now)
        .is_err());
    assert_eq!(
        owner
            .read_settings_password(
                "child",
                &child,
                &Target::Owned {
                    lease: promoted.clone()
                },
                now
            )
            .unwrap(),
        "private-draft"
    );
    owner
        .write_settings_password("child", &child, &promoted, String::new())
        .unwrap();
    owner.remove_panel(MAIN, &main, &id).unwrap();
    assert!(owner
        .read_settings_password("child", &child, &Target::Owned { lease: promoted }, now)
        .is_err());
}
#[test]
fn bounds_reload_and_non_settings_leases_cannot_expose_credentials() {
    let mut owner = Ownership::default();
    let main = owner.register(MAIN).unwrap();
    owner.ready(MAIN, &main).unwrap();
    let id = format!("settings-view:{}", uuid::Uuid::new_v4());
    let lease = owner.bind_settings_page(MAIN, &main, &id, true).unwrap();
    assert!(owner
        .write_settings_password(MAIN, &main, &lease, "x".repeat(8193))
        .is_err());
    owner
        .write_settings_password(MAIN, &main, &lease, "erase-on-reload".into())
        .unwrap();
    let other = owner.add_panel(MAIN, &main, "connections").unwrap();
    assert!(owner
        .read_settings_password(
            MAIN,
            &main,
            &Target::Owned {
                lease: other.clone()
            },
            Instant::now()
        )
        .is_err());
    assert!(owner
        .write_settings_password(MAIN, &main, &other, "no".into())
        .is_err());
    let next = owner.register(MAIN).unwrap();
    assert!(!owner.settings_page_registered(&id));
    let lease = owner.bind_settings_page(MAIN, &next, &id, true).unwrap();
    assert_eq!(
        owner
            .read_settings_password(MAIN, &next, &Target::Owned { lease }, Instant::now())
            .unwrap(),
        ""
    );
}
#[test]
fn main_secret_reader_requires_main_document_and_current_registered_owner() {
    use super::super::protocol::Command;
    let mut owner = Ownership::default();
    let main = owner.register(MAIN).unwrap();
    let child = owner.register("child").unwrap();
    owner.ready(MAIN, &main).unwrap();
    owner.ready("child", &child).unwrap();
    let id = format!("settings-view:{}", uuid::Uuid::new_v4());
    let lease = owner.bind_settings_page(MAIN, &main, &id, true).unwrap();
    owner
        .write_settings_password(MAIN, &main, &lease, "private".into())
        .unwrap();
    let now = Instant::now();
    assert!(owner
        .dispatch(
            "child",
            &child,
            Command::ReadSettingsPasswordForOwner {
                lease: lease.clone()
            },
            now
        )
        .is_err());
    let offer = owner
        .prepare(MAIN, &main, &lease, "child", Value::Null, now)
        .unwrap();
    owner.acknowledge("child", &child, &offer.id, now).unwrap();
    let moved = owner.commit(MAIN, &main, &offer.id, now).unwrap();
    assert!(owner
        .dispatch(
            MAIN,
            &main,
            Command::ReadSettingsPasswordForOwner { lease },
            now
        )
        .is_err());
    assert_eq!(
        owner
            .dispatch(
                MAIN,
                &main,
                Command::ReadSettingsPasswordForOwner {
                    lease: moved.clone()
                },
                now
            )
            .unwrap(),
        json!("private")
    );
    assert!(owner
        .dispatch(
            "child",
            &child,
            Command::ReadSettingsPasswordForOwner {
                lease: moved.clone()
            },
            now
        )
        .is_err());
    owner.register("child").unwrap();
    assert!(owner
        .dispatch(
            MAIN,
            &main,
            Command::ReadSettingsPasswordForOwner { lease: moved },
            now
        )
        .is_err());
}
