#[test]
fn unicode_separators_remain_one_frame_for_historical_node_readers() {
    let value =
        serde_json::json!({"result":"first\u{2028}第二\u{2029}😀\nlast","literal":"\\u2028"});
    let line = super::json_line(&value).unwrap();
    assert_eq!(line.bytes().filter(|byte| *byte == b'\n').count(), 1);
    assert!(!line.contains(['\u{2028}', '\u{2029}']));
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&line).unwrap(),
        value
    );
}
use super::*;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::path::PathBuf;

fn legacy_plugin_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/plugin-compat/v0.28.0/hello")
}

#[test]
fn historical_plugin_fixture_is_unchanged_and_its_manifest_loads() {
    let dir = legacy_plugin_dir();
    for (file, expected) in [
        (
            "index.js",
            "37d1f7bea3c914b1201634ba1984cd63889cf729c920a51cc8e5c51807881a71",
        ),
        (
            "tunnelde-plugin.json",
            "8c6ed23bce2313cbf7888a9245902c875c21254cde8600e28abbfa9943f0a646",
        ),
    ] {
        let data = std::fs::read(dir.join(file)).expect("historical fixture must exist");
        assert_eq!(format!("{:x}", Sha256::digest(data)), expected, "{file}");
    }
    let manifest = super::super::manifest::load(&dir).expect("load historical manifest");
    assert_eq!(manifest.api_version, 1);
    assert_eq!(manifest.id, "hello");
    assert_eq!(manifest.main, "index.js");
}

#[test]
fn frozen_core_sdk_is_unchanged_and_probe_manifest_loads() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../tests/fixtures/plugin-compat/core-sdk-v1");
    let bytes = std::fs::read(dir.join("sdk.mjs")).unwrap();
    assert_eq!(
        format!("{:x}", Sha256::digest(bytes)),
        "c8f22cd663e1978e5ad751e24f27ade321b74746896e915c66a1a1f478f9aaf9"
    );
    let manifest = super::super::manifest::load(&dir).unwrap();
    assert_eq!(manifest.id, "qa-core-sdk");
    assert_eq!(manifest.permissions, ["sessions.read"]);
}

#[tokio::test]
async fn bounded_lines_handle_split_utf8_and_reject_excess_without_a_newline() {
    let mut reader = BufReader::with_capacity(2, "中文\nsecond".as_bytes());
    assert_eq!(
        bounded_line(&mut reader, 16).await.unwrap().as_deref(),
        Some("中文\n")
    );
    assert_eq!(
        bounded_line(&mut reader, 16).await.unwrap().as_deref(),
        Some("second")
    );
    assert!(bounded_line(&mut reader, 16).await.unwrap().is_none());
    let large = vec![b'x'; 1024 * 1024 + 4097];
    let mut reader = BufReader::new(large.as_slice());
    assert!(bounded_line(&mut reader, 1024 * 1024 + 4096).await.is_err());
}

#[tokio::test]
async fn stderr_truncates_one_oversized_line_and_preserves_following_lines() {
    let input = format!("{}\nnext\n", "x".repeat(100_000));
    let mut reader = BufReader::with_capacity(128, input.as_bytes());
    let line = read_limited_line(&mut reader, 1024, true)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(line.len(), 1024 + " [truncated]".len());
    assert_eq!(
        read_limited_line(&mut reader, 1024, true)
            .await
            .unwrap()
            .as_deref(),
        Some("next\n")
    );
}

fn non_reading_host() -> PluginHost {
    #[cfg(windows)]
    let mut cmd = {
        let root = std::env::var_os("SystemRoot").unwrap();
        let mut cmd = Command::new(PathBuf::from(root).join("System32/PING.EXE"));
        cmd.args(["-n", "5", "127.0.0.1"])
            .creation_flags(0x08000000);
        cmd
    };
    #[cfg(not(windows))]
    let mut cmd = {
        let mut cmd = Command::new("/bin/sleep");
        cmd.arg("5");
        cmd
    };
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let stdin = child.stdin.take().unwrap();
    PluginHost {
        child,
        connection: Arc::new(PluginConnection::new(Arc::new(Mutex::new(stdin)))),
    }
}

#[tokio::test]
async fn closed_connection_releases_stderr_even_when_an_inherited_writer_keeps_it_open() {
    let (reader, _writer) = tokio::io::duplex(64);
    let (closed, receiver) = tokio::sync::watch::channel(false);
    let task = tokio::spawn(stderr_loop(reader, None, receiver));
    tokio::task::yield_now().await;
    assert!(!task.is_finished());
    closed.send_replace(true);
    tokio::time::timeout(Duration::from_millis(200), task)
        .await
        .unwrap()
        .unwrap();
}

#[tokio::test]
async fn termination_confirms_child_exit_and_is_idempotent() {
    let mut host = non_reading_host();
    let connection = host.connection();
    host.terminate().await.unwrap();
    assert!(host.child.try_wait().unwrap().is_some());
    assert!(*connection.closed.borrow());
    host.terminate().await.unwrap();
    assert_eq!(
        connection
            .request("after-exit", json!({}), Duration::from_secs(30))
            .await
            .unwrap_err()
            .to_string(),
        "plugin.exited"
    );
}

#[tokio::test]
async fn request_timeout_includes_writing_to_a_non_reading_process() {
    let mut host = non_reading_host();
    let result = host
        .request(
            "blocked",
            json!({"body":"x".repeat(256 * 1024)}),
            Duration::from_millis(100),
        )
        .await;
    assert!(result.unwrap_err().to_string().contains("plugin.timeout"));
    assert!(host.connection.pending.lock().unwrap().is_empty());
    assert!(*host.connection.closed.borrow());
    assert_eq!(
        host.request("after-partial-line", json!({}), Duration::from_secs(5))
            .await
            .unwrap_err()
            .to_string(),
        "plugin.exited"
    );
    host.kill();
    let _ = host.child.wait().await;
}

#[tokio::test]
async fn cancelled_request_removes_its_pending_response() {
    let mut host = non_reading_host();
    let (other_sender, mut other_receiver) = oneshot::channel();
    host.connection
        .pending
        .lock()
        .unwrap()
        .insert(99, other_sender);
    let result = tokio::time::timeout(
        Duration::from_millis(100),
        host.request("unanswered", json!({}), Duration::from_secs(5)),
    )
    .await;
    assert!(result.is_err());
    let other = host
        .connection
        .pending
        .lock()
        .unwrap()
        .remove(&99)
        .expect("another request stays registered");
    assert!(host.connection.pending.lock().unwrap().is_empty());
    assert!(!*host.connection.closed.borrow());
    other.send(Ok(json!("answer"))).unwrap();
    assert_eq!(other_receiver.try_recv().unwrap().unwrap(), json!("answer"));
    host.kill();
    let _ = host.child.wait().await;
}

#[tokio::test]
async fn retained_connection_cannot_keep_a_stopped_process_or_request_alive() {
    let host = non_reading_host();
    let connection = host.connection();
    // Also cover a request blocked behind an in-flight writer, before it
    // has acquired stdin. Closing must not wait for the request timeout.
    let writing = connection.stdin.lock().await;
    let call = connection.request("blocked", json!({}), Duration::from_secs(30));
    tokio::pin!(call);
    assert!(futures_util::poll!(&mut call).is_pending());
    assert_eq!(connection.pending.lock().unwrap().len(), 1);
    drop(host);
    let error = tokio::time::timeout(Duration::from_millis(200), &mut call)
        .await
        .expect("process shutdown must interrupt the stdin lock wait")
        .unwrap_err();
    assert_eq!(error.to_string(), "plugin.exited");
    assert!(connection.pending.lock().unwrap().is_empty());
    drop(writing);
    assert_eq!(
        connection
            .request("stale", json!({}), Duration::from_secs(30))
            .await
            .unwrap_err()
            .to_string(),
        "plugin.exited"
    );
}

#[tokio::test]
async fn concurrent_request_limit_is_bounded_and_released_after_cancellation() {
    let mut host = non_reading_host();
    let connection = host.connection();
    let writing = connection.stdin.lock().await;
    let mut calls = Vec::new();
    for _ in 0..32 {
        let mut call = Box::pin(connection.request("queued", json!({}), Duration::from_secs(30)));
        assert!(futures_util::poll!(&mut call).is_pending());
        calls.push(call);
    }
    assert_eq!(connection.pending.lock().unwrap().len(), 32);
    assert_eq!(
        connection
            .request("excess", json!({}), Duration::from_secs(30))
            .await
            .unwrap_err()
            .to_string(),
        "plugin.api.busy"
    );
    drop(calls.pop());
    assert_eq!(connection.pending.lock().unwrap().len(), 31);
    let mut replacement =
        Box::pin(connection.request("replacement", json!({}), Duration::from_secs(30)));
    assert!(futures_util::poll!(&mut replacement).is_pending());
    assert_eq!(connection.pending.lock().unwrap().len(), 32);
    // Closing the process also settles all registered requests, including
    // those that had not written any bytes; replies cannot cross runtimes.
    host.kill();
    for call in calls {
        assert_eq!(call.await.unwrap_err().to_string(), "plugin.exited");
    }
    assert_eq!(replacement.await.unwrap_err().to_string(), "plugin.exited");
    assert!(connection.pending.lock().unwrap().is_empty());
    drop(writing);
    let _ = host.child.wait().await;
}

#[tokio::test]
#[ignore = "requires explicit TUNNELDE_TEST_NODE executable"]
async fn talks_json_rpc_with_the_historical_v028_plugin() {
    let dir = legacy_plugin_dir();
    let manifest = super::super::manifest::load(&dir).expect("load historical plugin");
    let entry = super::super::manifest::entry_path(&dir, &manifest.main)
        .expect("validate historical entry");
    let node = std::env::var("TUNNELDE_TEST_NODE").expect("explicit test Node executable");
    let host = PluginHost::spawn(&node, &entry, &dir, None)
        .await
        .expect("spawn historical plugin");
    let timeout = Duration::from_secs(10);
    assert_eq!(
        host.request(
            "initialize",
            json!({"apiVersion":1,"pluginId":"hello"}),
            timeout
        )
        .await
        .unwrap(),
        json!({"ok":true})
    );
    assert_eq!(
        host.request(
            "command.run",
            json!({"command":"greet","input":{}}),
            timeout
        )
        .await
        .unwrap(),
        json!({"message":"Hello from the example plugin"})
    );
    let view = host
        .request(
            "view.render",
            json!({"view":"hello","locale":"en-US"}),
            timeout,
        )
        .await
        .unwrap();
    assert_eq!(view["title"], "Hello plugin");
    assert_eq!(view["blocks"].as_array().unwrap().len(), 4);
    let error = host
        .request("unknown.method", json!({}), timeout)
        .await
        .unwrap_err();
    assert!(error.to_string().contains("unknown method: unknown.method"));
    assert_eq!(
        host.request("shutdown", json!({}), timeout).await.unwrap(),
        Value::Null
    );
}

#[tokio::test]
#[ignore = "requires explicit TUNNELDE_TEST_NODE executable"]
async fn talks_json_rpc_with_the_frozen_core_sdk() {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../tests/fixtures/plugin-compat/core-sdk-v1");
    let manifest = super::super::manifest::load(&dir).unwrap();
    let entry = super::super::manifest::entry_path(&dir, &manifest.main).unwrap();
    let node = std::env::var("TUNNELDE_TEST_NODE").expect("explicit test Node executable");
    let host = PluginHost::spawn(&node, &entry, &dir, None).await.unwrap();
    let timeout = Duration::from_secs(10);
    assert_eq!(
        host.request(
            "initialize",
            json!({"apiVersion":1,"pluginId":"qa-core-sdk"}),
            timeout
        )
        .await
        .unwrap(),
        json!({"ok":true})
    );
    let error = host
        .request(
            "command.run",
            json!({"command":"call","input":{"method":"api.describe","captureError":true}}),
            timeout,
        )
        .await
        .unwrap();
    assert_eq!(
        error,
        json!({"code":-32001,"message":"pluginSecurity.unavailable","data":{"code":"validation"}})
    );
    assert_eq!(
        host.request("shutdown", json!({}), timeout).await.unwrap(),
        Value::Null
    );
}
