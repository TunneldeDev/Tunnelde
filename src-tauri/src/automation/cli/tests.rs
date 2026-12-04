use super::*;
fn args(input: &[&str]) -> Vec<OsString> {
    input.iter().map(OsString::from).collect()
}
#[test]
fn parsing_never_turns_unknown_input_into_a_gui_launch_or_an_invoke() {
    assert!(
        matches!(parse(args(&["hosts", "list"])).unwrap(), Command::Call { method, .. } if method == "hosts.list")
    );
    assert!(parse(args(&["call", "foo", "--params", "[]"])).is_err());
    assert!(parse(args(&["hosts", "delete", "all"])).is_err());
    assert!(parse(args(&["--endpoint"])).is_err());
    assert!(parse(args(&["call", "../ssh_exec"])).is_err());
    assert!(matches!(
        parse(args(&["api", "describe"])).unwrap(),
        Command::Describe
    ));
}

#[test]
fn interactive_forwarding_aliases_require_explicit_json_parameters() {
    for action in ["save", "remove", "stop"] {
        assert!(
            matches!(parse(args(&["forwards",action,"--params","{}"])).unwrap(), Command::Call { method, .. } if method == format!("forwards.{action}"))
        );
        assert!(parse(args(&["forwards", action])).is_err());
    }
    for (action, method) in [
        ("start", "forwards.start"),
        ("start-status", "forwards.startStatus"),
        ("cancel-start", "forwards.cancelStart"),
    ] {
        assert!(
            matches!(parse(args(&["forwards",action,"--params","{}"])) .unwrap(), Command::Call { method: parsed, .. } if parsed == method)
        );
        assert!(parse(args(&["forwards", action])).is_err());
    }
}
