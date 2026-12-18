use super::*;

#[test]
fn wildcard_matching_and_negation_are_bounded() {
    assert!(host_matches(&["*".into(), "!bad".into()], "good"));
    assert!(!host_matches(&["*".into(), "!bad".into()], "bad"));
    assert!(host_matches(&["web-?".into()], "web-1"));
    assert!(!host_matches(&["web-?".into()], "web-12"));
}

#[test]
fn tokens_expand_safe_open_ssh_forms() {
    let value = expand_tokens(
        "%h/%n/%r/%p/%%/%i/%d",
        "example.test",
        "user",
        2200,
        "key",
        "/home/u",
    );
    assert_eq!(value, "example.test/key/user/2200/%/%i//home/u");
}

#[test]
fn comments_quotes_equals_and_backslashes_are_tokenized() {
    let tokens = tokenize(r#"Host = "web one" # comment"#).unwrap();
    assert_eq!(tokens, ["Host", "web one"]);
    let tokens = tokenize(r"IdentityFile C:\Users\me\.ssh\id_ed25519").unwrap();
    assert_eq!(tokens[1], r"C:\Users\me\.ssh\id_ed25519");
    let tokens = tokenize(r#"IdentityFile "C:\Users\me\.ssh\id_ed25519""#).unwrap();
    assert_eq!(tokens[1], r"C:\Users\me\.ssh\id_ed25519");
}

#[test]
fn proxy_jump_accepts_alias_chains_and_rejects_literal_overrides() {
    assert_eq!(
        proxy_jump_aliases("bastion,edge").unwrap(),
        ["bastion", "edge"]
    );
    assert!(proxy_jump_aliases("me@host").is_err());
    assert!(proxy_jump_aliases("bastion:22").is_err());
}

#[test]
fn hostname_port_identity_and_auth_defaults_are_known() {
    let home = Path::new("/home/test");
    let template = Template {
        values: Values {
            hostname: Some("example.test".into()),
            user: Some("alice".into()),
            port: Some("2200".into()),
            identity_files: vec!["~/.ssh/id_%r".into()],
            ..Values::default()
        },
        ..Template::default()
    };
    let mut issues = Vec::new();
    let (input, _) = finalize("alias", &template, "fallback", home, &mut issues).unwrap();
    assert_eq!(input.host, "example.test");
    assert_eq!(input.port, 2200);
    assert_eq!(input.username, "alice");
    assert_eq!(input.auth_method, "key");
    assert_eq!(input.key_path.as_deref(), Some("/home/test/.ssh/id_alice"));
    assert!(issues.is_empty());
}

#[test]
fn invalid_ports_disable_entries() {
    let home = Path::new("/home/test");
    let template = Template {
        values: Values {
            port: Some("not-a-port".into()),
            ..Values::default()
        },
        ..Template::default()
    };
    let mut issues = Vec::new();
    assert!(finalize("alias", &template, "user", home, &mut issues).is_none());
    assert_eq!(issues[0].code, IssueCode::InvalidValue);
}

struct Fixture(std::path::PathBuf);
impl Fixture {
    fn new(config: &str) -> Self {
        let path =
            std::env::temp_dir().join(format!("tunnelde-ssh-parser-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(path.join(".ssh")).unwrap();
        let f = Self(path);
        f.file("config", config);
        f
    }
    fn file(&self, name: &str, text: &str) {
        let path = self.0.join(".ssh").join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }
    fn entries(&self) -> Vec<Entry> {
        discover(&self.0).unwrap().preview.entries
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn production_parser_preserves_empty_aliases_and_first_value_inheritance() {
    let f = Fixture::new("Host * !Excluded\n User shared\n Port 2200\nHost Web Other\n HostName endpoint.test\n User overridden\nHost Excluded\n User personal\nHost Empty\n");
    let entries = f.entries();
    assert_eq!(entries.len(), 4);
    for alias in ["web", "other"] {
        let entry = entries.iter().find(|e| e.alias == alias).unwrap();
        assert!(entry.issues.is_empty());
        let input = entry.input.as_ref().unwrap();
        assert_eq!(input.host, "endpoint.test");
        assert_eq!(input.username, "shared");
        assert_eq!(input.port, 2200);
    }
    assert_eq!(
        entries
            .iter()
            .find(|e| e.alias == "excluded")
            .unwrap()
            .input
            .as_ref()
            .unwrap()
            .username,
        "personal"
    );
    let empty = entries
        .iter()
        .find(|e| e.alias == "empty")
        .unwrap()
        .input
        .as_ref()
        .unwrap();
    assert_eq!(empty.host, "empty");
    assert_eq!(empty.auth_method, "agent");
    assert!(!host_matches(&["!bad".into()], "good"));
}

#[test]
fn production_parser_expands_identity_variables_and_windows_quotes() {
    let f = Fixture::new("Host App\n HostName = endpoint.test\n User = alice\n Port=2222\n IdentityFile \"~/.ssh/%h_%n_%r_%p_%%\"\nHost win\n User bob\n IdentityFile \"C:\\FixtureAccounts\\bob\\my keys\\id_ed25519\" # note\n");
    let entries = f.entries();
    let app = entries.iter().find(|e| e.alias == "app").unwrap();
    assert!(app.issues.is_empty(), "{:?}", app.issues);
    assert_eq!(
        app.input.as_ref().unwrap().key_path,
        Some(format!(
            "{}/.ssh/endpoint.test_app_alice_2222_%",
            f.0.display()
        ))
    );
    let win = entries.iter().find(|e| e.alias == "win").unwrap();
    assert!(win.issues.is_empty(), "{:?}", win.issues);
    assert_eq!(
        win.input.as_ref().unwrap().key_path.as_deref(),
        Some(r"C:\FixtureAccounts\bob\my keys\id_ed25519")
    );
}

#[test]
fn production_global_includes_are_relative_sorted_and_keep_trailing_scope() {
    let f = Fixture::new("Include parts/*.conf\n Port 2244\nHost final\n User final\n");
    f.file(
        "parts/b.conf",
        "Host web\n HostName second.test\n User second\n",
    );
    f.file(
        "parts/a.conf",
        "Host web\n HostName first.test\n User first\nHost db\n HostName db.test\n",
    );
    let entries = f.entries();
    let web = entries
        .iter()
        .find(|e| e.alias == "web")
        .unwrap()
        .input
        .as_ref()
        .unwrap();
    assert_eq!(web.host, "first.test");
    assert_eq!(web.username, "first");
    assert_eq!(web.port, 2244);
    assert_eq!(
        entries
            .iter()
            .find(|e| e.alias == "db")
            .unwrap()
            .input
            .as_ref()
            .unwrap()
            .port,
        22
    );
}

#[test]
fn uncertain_includes_and_invalid_source_never_import_defaults_silently() {
    let f = Fixture::new("Include absent.conf\nHost web\n User alice\n");
    let entries = f.entries();
    assert!(!entries[0].issues.is_empty());
    f.file("config", "Include cycle.conf\nHost web\n User alice\n");
    f.file("cycle.conf", "Include config\n");
    assert!(f.entries()[0]
        .issues
        .iter()
        .any(|i| i.code == IssueCode::IncludeCycle));
    fs::write(
        f.0.join(".ssh/config"),
        b"Host web\n HostName bad\xff.test\n",
    )
    .unwrap();
    let preview = discover(&f.0).unwrap().preview;
    assert!(preview.entries.is_empty());
    assert!(!preview.issues.is_empty());
}

#[test]
fn conditional_include_disables_affected_hosts_without_reading_it() {
    let f = Fixture::new("Host affected\n Include conditional.conf\nHost safe\n User alice\n");
    f.file("conditional.conf", "Host introduced\n User changed\n");
    let entries = f.entries();
    assert!(!entries
        .iter()
        .find(|e| e.alias == "affected")
        .unwrap()
        .issues
        .is_empty());
    assert!(entries
        .iter()
        .find(|e| e.alias == "safe")
        .unwrap()
        .issues
        .is_empty());
    assert!(!entries.iter().any(|e| e.alias == "introduced"));
}

#[test]
fn unsupported_auth_commands_and_token_expansion_are_explicit() {
    for directive in [
        "IdentityAgent none",
        "PKCS11Provider provider",
        "HostKeyAlias alias",
        "ProxyCommand command",
        "IdentityFile ~/.ssh/id_%x",
        "IdentityFile ${UNSUPPORTED}/key",
    ] {
        let f = Fixture::new(&format!("Host web\n User alice\n {directive}\n"));
        assert!(!f.entries()[0].issues.is_empty(), "{directive}");
    }
    let f =
        Fixture::new("Match exec \"never-execute-this\"\n User changed\nHost web\n User alice\n");
    assert!(f.entries()[0]
        .issues
        .iter()
        .any(|i| i.code == IssueCode::UnsupportedOption));
}

#[test]
fn source_byte_limit_and_missing_default_config_are_reported() {
    let f = Fixture::new("");
    fs::remove_file(f.0.join(".ssh/config")).unwrap();
    assert!(!discover(&f.0).unwrap().preview.found);
    fs::write(f.0.join(".ssh/config"), vec![b' '; MAX_BYTES as usize + 1]).unwrap();
    assert!(discover(&f.0).is_err());
}

#[test]
fn identity_files_accumulate_across_includes_and_first_identities_only_wins() {
    let f = Fixture::new("Include keys.conf\nHost app\n User alice\n IdentitiesOnly no\n IdentityFile none\n IdentityFile ~/.ssh/%n_%r\n IdentityFile ~/.ssh/app_alice\n");
    f.file(
        "keys.conf",
        "Host *\n IDENTITIESONLY YeS\n IdentityFile ~/.ssh/first\n",
    );
    let entry = f.entries().remove(0);
    assert!(entry.issues.is_empty(), "{:?}", entry.issues);
    let profile = entry.identities.unwrap();
    assert!(profile.identities_only);
    assert_eq!(
        profile.paths,
        [
            format!("{}/.ssh/first", f.0.display()),
            format!("{}/.ssh/app_alice", f.0.display())
        ]
    );
    assert_eq!(
        entry.input.unwrap().key_path.as_ref(),
        profile.paths.first()
    );
}

#[test]
fn identity_defaults_none_and_invalid_secondary_options_are_explicit() {
    let f = Fixture::new("Host app\n User alice\n IdentitiesOnly no\n");
    let entry = f.entries().remove(0);
    let profile = entry.identities.unwrap();
    assert!(!profile.identities_only);
    assert!(profile.paths.iter().any(|p| p.ends_with("id_ed25519")));
    let f = Fixture::new("Host app\n User alice\n IdentitiesOnly no\n IdentityFile none\n");
    assert_eq!(f.entries()[0].input.as_ref().unwrap().auth_method, "agent");
    let f = Fixture::new("Host app\n User alice\n IdentitiesOnly yes\n IdentityFile none\n");
    let entry = f.entries().remove(0);
    assert!(entry.issues.is_empty());
    assert_eq!(entry.input.unwrap().auth_method, "password");
    assert!(entry.identities.unwrap().paths.is_empty());
    for directive in [
        "IdentitiesOnly maybe",
        "IdentityFile %x",
        &format!("IdentityFile {}", "x".repeat(1025)),
    ] {
        let f = Fixture::new(&format!(
            "Host app\n User alice\n IdentityFile first\n {directive}\n"
        ));
        assert!(!f.entries()[0].issues.is_empty(), "{directive}");
    }
    let mut options = "Host app\n User alice\n".to_owned();
    for n in 0..=super::super::identities::LIMIT {
        options.push_str(&format!(" IdentityFile key-{n}\n"));
    }
    assert!(Fixture::new(&options).entries()[0]
        .issues
        .iter()
        .any(|i| i.code == IssueCode::TooLarge));
}
