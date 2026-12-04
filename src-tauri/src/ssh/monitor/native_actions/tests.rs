use super::*;
use base64::Engine;

fn decoded(command: &str) -> String {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(command.split_whitespace().last().unwrap())
        .unwrap();
    String::from_utf16(
        &bytes
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| u16::from_le_bytes(*b))
            .collect::<Vec<_>>(),
    )
    .unwrap()
}

#[test]
fn windows_commands_fit_default_cmd_shell_and_guard_process_handles() {
    for command in [
        super::super::super::processes::platform::Platform::Windows.script(false),
        win_kill(42, Some(1795831323000)),
        win_tree(42, 1795831323000),
        win_executable(42, 1795831323000),
        win_launch("Write-Output '中文'", "C:\\Program Files\\Example App").unwrap(),
    ] {
        assert!(command.len() < 8000, "command length: {}", command.len());
        assert!(!command.contains(['\n', '\r', '\'', '"', '$']));
    }
    let script = decoded(&win_kill(42, Some(123)));
    assert!(script.find("$target.Handle").unwrap() < script.find("$target.StartTime").unwrap());
    assert!(script.find("$target.StartTime").unwrap() < script.find("$target.Kill()").unwrap());
    let script = decoded(&win_tree(42, 123));
    assert!(script.contains("monitor.killProtected"));
    assert!(script.contains("$currentRow.ParentProcessId -ne $row.ParentProcessId"));
}

#[test]
fn windows_launch_accepts_native_and_sftp_paths_and_quotes_literals() {
    for path in [
        "",
        "C:\\",
        "C:/with spaces/a'$(x)",
        "/C:/Temp",
        "\\\\server\\share\\dir",
    ] {
        assert!(win_launch("Write-Output 'ok'", path).is_ok(), "{path}");
    }
    for path in ["relative", "C:relative", "/tmp", "\\\\server"] {
        assert!(win_launch("echo hi", path).is_err(), "{path}");
    }
    let script = decoded(&win_launch("Write-Output '中文'", "C:/a'$(Get-Process)").unwrap());
    assert!(script.contains("CurrentDirectory='C:/a''$(Get-Process)'"));
    assert!(script.contains("Invoke-CimMethod -ClassName Win32_Process -MethodName Create"));
    assert!(win_launch(&"x".repeat(16000), "C:/").is_err());
}

#[cfg(target_os = "macos")]
#[test]
fn macos_guards_real_tree_and_rejects_changed_identity() {
    use std::io::{BufRead, BufReader};
    use std::process::{Command, Stdio};
    let mut root = Command::new("sh")
        .args(["-c", "sleep 20 & echo $!; wait"])
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut line = String::new();
    BufReader::new(root.stdout.take().unwrap())
        .read_line(&mut line)
        .unwrap();
    let child: u32 = line.trim().parse().unwrap();
    let pid = root.id();
    let output = Command::new("sh")
        .args(["-c", &format!("id={pid}; {MAC_START}")])
        .output()
        .unwrap();
    let start: u64 = String::from_utf8(output.stdout)
        .unwrap()
        .trim()
        .parse()
        .unwrap();
    let refused = Command::new("sh")
        .args(["-c", &mac_tree(pid, start + 1)])
        .output()
        .unwrap();
    assert!(String::from_utf8_lossy(&refused.stdout).contains("monitor.processChanged"));
    assert!(root.try_wait().unwrap().is_none());
    let result = Command::new("sh")
        .args(["-c", &mac_tree(pid, start)])
        .output()
        .unwrap();
    let _ = root.kill();
    let _ = root.wait();
    let alive = Command::new("ps")
        .args(["-p", &child.to_string(), "-o", "stat="])
        .output()
        .unwrap();
    let _ = Command::new("kill")
        .args(["-KILL", &child.to_string()])
        .output();
    assert!(result.stdout.is_empty(), "{result:?}");
    assert!(
        alive.stdout.is_empty() || alive.stdout.starts_with(b"Z"),
        "{alive:?}"
    );
}
