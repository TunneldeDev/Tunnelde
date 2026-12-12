use super::*;

#[test]
fn coordinator_preview_actions_use_real_source_authority_but_main_receives() {
    let mut f = preview_fixture();
    let request = preview_request(PreviewCommand::Retry {});
    assert!(f
        .registry
        .request_coordinator_preview_action("source", &f.source, &f.lease, request.clone(), f.now)
        .is_err());
    for invalid in [
        preview_request(PreviewCommand::Ready {}),
        preview_request(PreviewCommand::Edit {}),
        ViewAction::ClearTasks {},
    ] {
        assert!(f
            .registry
            .request_coordinator_preview_action(MAIN, &f.main, &f.lease, invalid, f.now)
            .is_err());
    }
    let id = f
        .registry
        .request_coordinator_preview_action(MAIN, &f.main, &f.lease, request, f.now)
        .unwrap();
    assert!(f
        .registry
        .prepare("source", &f.source, &f.lease, "other", Value::Null, f.now)
        .is_err());
    let jobs = f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
    assert_eq!(jobs.len(), 1);
    assert_eq!(jobs[0].lease, f.lease);
    f.finish(&id);
    assert!(f
        .registry
        .action_result("source", &f.source, &id, f.now)
        .is_err());
    assert!(f
        .registry
        .action_result("other", &f.other, &id, f.now)
        .is_err());
    assert!(matches!(
        f.registry.action_result(MAIN, &f.main, &id, f.now),
        Ok(Some(ActionResult::Done { .. }))
    ));
    assert!(f.registry.action_result(MAIN, &f.main, &id, f.now).is_err());
}

#[test]
fn coordinator_preview_actions_cannot_bypass_transfer_or_source_reload() {
    let mut f = preview_fixture();
    let offer = f
        .registry
        .prepare("source", &f.source, &f.lease, "other", Value::Null, f.now)
        .unwrap();
    assert!(f
        .registry
        .request_coordinator_preview_action(
            MAIN,
            &f.main,
            &f.lease,
            preview_request(PreviewCommand::Retry {}),
            f.now
        )
        .is_err());
    f.registry.cancel("source", &f.source, &offer.id).unwrap();
    let id = f
        .registry
        .request_coordinator_preview_action(
            MAIN,
            &f.main,
            &f.lease,
            preview_request(PreviewCommand::Retry {}),
            f.now,
        )
        .unwrap();
    f.registry.register("source").unwrap();
    assert!(f
        .registry
        .claim_actions(MAIN, &f.main, f.now)
        .unwrap()
        .is_empty());
    assert!(f.registry.action_result(MAIN, &f.main, &id, f.now).is_err());
}

#[test]
fn preview_close_receipt_survives_only_its_own_removal_not_replacement_or_reload() {
    for mode in ["close", "edit", "retry", "payload", "replacement", "reload"] {
        let mut f = preview_fixture();
        let command = match mode {
            "edit" => PreviewCommand::Edit {},
            "retry" => PreviewCommand::Retry {},
            _ => PreviewCommand::Close {},
        };
        let id = f
            .registry
            .request_action(
                "source",
                &f.source,
                &f.lease,
                preview_request(command),
                f.now,
            )
            .unwrap();
        f.registry.claim_actions(MAIN, &f.main, f.now).unwrap();
        f.registry
            .remove_panel(MAIN, &f.main, "filePreview")
            .unwrap();
        let value = if mode == "payload" {
            json!({"private":"not a close acknowledgement"})
        } else {
            Value::Null
        };
        f.registry
            .complete_action(MAIN, &f.main, &id, ActionResult::Done { value }, f.now)
            .unwrap();
        if mode == "replacement" {
            f.registry.add_panel(MAIN, &f.main, "filePreview").unwrap();
        }
        if mode == "reload" {
            f.registry.register("source").unwrap();
        }
        let result = f.registry.action_result("source", &f.source, &id, f.now);
        assert_eq!(result.is_ok(), matches!(mode, "close" | "edit"), "{mode}");
    }
}

#[test]
fn preview_syntax_is_bounded_and_never_a_provider_write_action() {
    let valid = PreviewCommand::Syntax {
        from: 100,
        to: 32868,
    };
    assert!(!valid.provider_action());
    assert!(preview_request(valid).validate().is_ok());
    for (from, to) in [(1, 1), (2, 1), (0, 32769)] {
        assert!(preview_request(PreviewCommand::Syntax { from, to })
            .validate()
            .is_err());
    }
    let mut value =
        serde_json::to_value(preview_request(PreviewCommand::Syntax { from: 0, to: 5 })).unwrap();
    value["command"]["source"] = json!("arbitrary text");
    assert!(serde_json::from_value::<ViewAction>(value).is_err());
}

#[test]
fn preview_navigation_is_host_only_bounded_and_exactly_leased() {
    let mut f = preview_fixture();
    for direction in [-1, 1] {
        let command = PreviewCommand::Navigate { direction };
        assert!(!command.provider_action());
        let request = preview_request(command);
        assert!(request.validate().is_ok());
        assert!(f
            .registry
            .request_action("source", &f.source, &f.lease, request, f.now)
            .is_ok());
    }
    for direction in [-2, 0, 2] {
        assert!(preview_request(PreviewCommand::Navigate { direction })
            .validate()
            .is_err());
    }
    let mut value =
        serde_json::to_value(preview_request(PreviewCommand::Navigate { direction: 1 })).unwrap();
    value["command"]["path"] = json!("/arbitrary");
    assert!(serde_json::from_value::<ViewAction>(value).is_err());
}

#[test]
fn preview_action_grammar_is_closed_bounded_and_exact_panel_scoped() {
    let mut f = preview_fixture();
    let valid = serde_json::to_value(preview_request(PreviewCommand::Retry {})).unwrap();
    for invalid in [
        json!({"command":{"operation":"invoke"}}),
        json!({"command":{"operation":"close","path":"arbitrary"}}),
        json!({"rawTicket":"secret"}),
    ] {
        let mut value = valid.clone();
        for (key, item) in invalid.as_object().unwrap() {
            value[key] = item.clone();
        }
        assert!(serde_json::from_value::<ViewAction>(value).is_err());
    }
    for field in ["id", "attemptId", "revision"] {
        let mut value = valid.clone();
        value[field] = json!("not-a-uuid");
        assert!(f
            .registry
            .request_action(
                "source",
                &f.source,
                &f.lease,
                serde_json::from_value(value).unwrap(),
                f.now
            )
            .is_err());
    }
    assert!(f
        .registry
        .request_action(
            "source",
            &f.source,
            &f.lease,
            preview_request(PreviewCommand::SelectProvider {
                provider_id: "p".repeat(130)
            }),
            f.now
        )
        .is_err());
    let tasks = f
        .registry
        .leases()
        .into_iter()
        .find(|p| p.panel_id == "tasks")
        .unwrap();
    assert!(f
        .registry
        .request_action(
            "source",
            &f.source,
            &tasks,
            preview_request(PreviewCommand::Retry {}),
            f.now
        )
        .is_err());
}
