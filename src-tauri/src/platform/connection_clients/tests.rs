use super::*;
use serde_json::json;

fn network(method: &str, host: &str, port: u16) -> AppResult<Vec<String>> {
    let request = serde_json::from_value(json!({
        "method": method, "host": host, "port": port
    }))
    .unwrap();
    prepare(request, || panic!("network setup enumerated devices")).map(|(_, args)| args)
}

#[test]
fn closed_request_rejects_extra_fields_credentials_and_invalid_numbers() {
    for input in [
        json!({"method":"ssh","host":"example.org","port":22,"username":"alice"}),
        json!({"method":"vnc","host":"a","port":5900,"password":"secret"}),
        json!({"method":"rdp","host":"a","port":3389,"username":"user"}),
        json!({"method":"telnet","host":"a","port":23,"args":["-ssh"]}),
        json!({"method":"serial","device":"COM1","baud":9600,"program":"other.exe"}),
        json!({"method":"vnc","host":"a","port":65536}),
        json!({"method":"telnet","host":"a","port":-1}),
        json!({"method":"rdp","host":"a","port":1.5}),
        json!({"method":"serial","device":"COM1","baud":"9600"}),
    ] {
        assert!(serde_json::from_value::<Request>(input).is_err());
    }
}

#[test]
fn rejects_ambiguous_addresses_and_arguments_before_launch() {
    for method in ["ssh", "telnet", "vnc", "rdp"] {
        for host in [
            "",
            " user",
            "name\n",
            "name\t",
            "foo bar",
            "-load",
            "/admin",
            "a&b",
            "x;echo",
            "x%2f",
            "@x",
            "u:p@host",
            "telnet://a",
            "host:22",
            "[::1]",
            "fe80::1%eth0",
            "::g",
            "a..b",
            "a-.b",
            "1.2.3",
            "999.1.2.3",
            "0x7f000001",
            "0177.0.0.1",
            "127.1",
            "1234",
            r"\\server\share",
            "name/dir",
            &"a".repeat(64),
            &[
                "x".repeat(63),
                "x".repeat(63),
                "x".repeat(63),
                "x".repeat(62),
            ]
            .join("."),
        ] {
            assert!(network(method, host, 1).is_err(), "{host:?}");
        }
        assert!(network(method, "localhost", 0).is_err());
    }
}

#[test]
fn network_handoff_uses_client_specific_arguments_and_explicit_ports() {
    assert_eq!(
        network("telnet", "lab-2.example", 23).unwrap(),
        ["telnet://lab-2.example:23/"]
    );
    assert_eq!(
        network("telnet", "::1", 65535).unwrap(),
        ["telnet://[::1]:65535/"]
    );
    let vnc = network("vnc", "2001:0db8::2", 5901).unwrap();
    let rdp = network("rdp", "192.0.2.1", 3390).unwrap();
    if cfg!(target_os = "macos") {
        assert_eq!(
            vnc,
            [
                "-a",
                "/System/Library/CoreServices/Applications/Screen Sharing.app",
                "vnc://[2001:db8::2]:5901"
            ]
        );
        assert_eq!(
            rdp,
            [
                "-a",
                "/Applications/Windows App.app",
                "rdp://full%20address=s:192.0.2.1:3390"
            ]
        );
    } else {
        assert_eq!(vnc, ["[2001:db8::2]::5901"]);
        if cfg!(windows) {
            assert_eq!(rdp, ["/v:192.0.2.1:3390", "/prompt"]);
        } else {
            assert_eq!(rdp, ["-c", "rdp://192.0.2.1:3390"]);
        }
    }
}

#[test]
fn saved_clients_are_independent_and_reevaluated_before_launch() {
    let db = crate::db::Database::in_memory().unwrap();
    let path = std::env::current_exe().unwrap();
    let exe = path.to_str().unwrap();
    for method in [
        Method::Ssh,
        Method::Vnc,
        Method::Telnet,
        Method::Rdp,
        Method::Serial,
    ] {
        config::save(&db, method, Some(exe)).unwrap();
        let selected = config::load(&db, method).unwrap();
        let client = info(method, selected.clone());
        assert!(client.selected && client.installed);
        assert_eq!(client.path.as_deref(), Some(exe));
        let args = if method == Method::Serial {
            vec!["-serial".into(), "COM1".into()]
        } else {
            clients::network_args(method, "example.org", 2222)
        };
        let (program, actual) =
            clients::launch_target(method, selected.as_deref(), args.clone()).unwrap();
        assert_eq!(program, path);
        if cfg!(target_os = "macos") && matches!(method, Method::Vnc | Method::Rdp) {
            assert_eq!(actual, &args[2..]);
        } else {
            assert_eq!(actual, args);
        }
    }
    config::save(&db, Method::Serial, None).unwrap();
    assert_eq!(config::load(&db, Method::Serial).unwrap(), None);
    assert_eq!(
        config::load(&db, Method::Ssh).unwrap().as_deref(),
        Some(exe)
    );
    assert_eq!(
        network("ssh", "example.org", 2222).unwrap(),
        ["-ssh", "-P", "2222", "example.org"]
    );
}

#[test]
fn invalid_or_removed_selection_never_falls_back_to_the_system_client() {
    let db = crate::db::Database::in_memory().unwrap();
    let dir = std::env::temp_dir();
    let file = dir.join(format!("{}.exe", uuid::Uuid::new_v4()));
    std::fs::write(&file, b"fixture").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o700)).unwrap();
    }
    config::save(&db, Method::Rdp, file.to_str()).unwrap();
    std::fs::remove_file(&file).unwrap();
    let missing = config::load(&db, Method::Rdp).unwrap();
    let client = info(Method::Rdp, missing.clone());
    assert!(client.selected && !client.installed);
    assert_eq!(client.path, missing);
    for path in [
        "relative.exe",
        "bad\n.exe",
        dir.to_str().unwrap(),
        file.to_str().unwrap(),
    ] {
        assert!(config::save(&db, Method::Rdp, Some(path)).is_err());
        assert!(clients::launch_target(Method::Rdp, Some(path), vec![]).is_err());
    }
    assert_eq!(config::load(&db, Method::Rdp).unwrap(), missing);
}

#[cfg(unix)]
#[test]
fn executable_directory_is_not_a_client() {
    let directory = std::env::temp_dir();
    assert!(!clients::valid_path(&directory));
}

#[test]
fn serial_devices_are_canonical_and_must_still_exist_at_launch() {
    assert_eq!(ports::com_number("COM17"), Some(17));
    for invalid in [
        "COM0",
        "COM01",
        "COM+1",
        "COM2:",
        "COM3 -ssh",
        "NUL",
        r"\\.\COM1",
    ] {
        assert!(ports::com_number(invalid).is_none());
    }
    for name in ["ttyS0", "ttyUSB0", "ttyACM3", "ttyAMA1", "rfcomm2"] {
        assert!(ports::serial_name(name, false));
    }
    assert!(ports::serial_name("cu.usbserial-A4_1", true));
    for bad in [
        "tty",
        "tty0",
        "pts/1",
        "null",
        "ttyS-1",
        "cu.",
        "cu.a/..",
        "cu.x -P",
        "ttyUSB1\n",
    ] {
        assert!(!ports::serial_name(bad, true));
        assert!(!ports::serial_name(bad, false));
    }
    let request = |device: &str, baud| Request::Serial {
        options: None,
        device: device.into(),
        baud,
    };
    let devices = || Ok(vec!["COM17".to_string()]);
    let (_, args) = prepare(request("COM17", 115200), devices).unwrap();
    assert_eq!(args, ["-serial", "COM17", "-sercfg", "115200,8,n,1,N"]);
    let custom = Request::Serial {
        device: "COM17".into(),
        baud: 9600,
        options: Some(crate::models::SerialOptions {
            data_bits: 7,
            parity: "e".into(),
            stop_bits: "2".into(),
            flow_control: "R".into(),
        }),
    };
    let (_, args) = prepare(custom, devices).unwrap();
    assert_eq!(args, ["-serial", "COM17", "-sercfg", "9600,7,e,2,R"]);
    let invalid = Request::Serial {
        device: "COM17".into(),
        baud: 9600,
        options: Some(crate::models::SerialOptions {
            data_bits: 9,
            ..crate::models::SerialOptions::default()
        }),
    };
    assert!(prepare(invalid, devices).is_err());
    assert!(prepare(request("COM17", 115200), || Ok(vec![])).is_err());
    assert!(prepare(request("COM17", 0), devices).is_err());
    assert!(prepare(request("COM17", 115201), devices).is_err());
    assert!(prepare(request("/dev/null", 9600), devices).is_err());
}

#[tokio::test]
async fn checks_only_fixed_programs_and_returns_install_status() {
    for method in [
        Method::Ssh,
        Method::Vnc,
        Method::Telnet,
        Method::Rdp,
        Method::Serial,
    ] {
        let result = info(method, None);
        let (name, path) = clients::resolve(method);
        assert_eq!(result.name, name);
        assert_eq!(result.installed, path.is_some());
        if let Some(path) = path {
            assert!(path.is_absolute() && path.is_file());
        }
        if method != Method::Serial {
            assert!(result.devices.is_empty());
        }
    }
}

#[tokio::test]
async fn reports_immediate_client_failure_without_exposing_process_details() {
    // Exercise the actual stdio/spawn/wait path with this test harness instead of opening a GUI.
    let mut success = Command::new(std::env::current_exe().unwrap());
    success.args(["--exact", "no-such-test"]);
    handoff(success).await.unwrap();
    let mut failure = Command::new(std::env::current_exe().unwrap());
    failure.arg("--invalid-client-flag");
    assert_eq!(handoff(failure).await.unwrap_err().to_string(), FAILED);
    let missing = std::env::current_exe().unwrap().join("missing.exe");
    assert_eq!(
        handoff(Command::new(missing))
            .await
            .unwrap_err()
            .to_string(),
        FAILED
    );
}
