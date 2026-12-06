use super::*;
#[test]
fn output_keeps_failure_detail_after_the_last_event_is_drained() {
    let (input, _receiver) = mpsc::channel(1);
    let (cancel, _cancellation) = watch::channel(false);
    let task = Task {
        plugin: "owned-plugin".into(),
        generation: 1,
        status: "failed".into(),
        exit_code: None,
        error: Some("SSH channel closed without an exit status".into()),
        seq: 1,
        bytes: 0,
        events: VecDeque::from([json!({"seq":1,"stream":"status","data":""})]),
        input,
        cancel,
    };
    for after in [0, 1] {
        let output = output_snapshot("owned-task", &task, after);
        assert_eq!(output["error"], snapshot("owned-task", &task)["error"]);
        assert_eq!(output["status"], "failed");
        assert!(output["exitCode"].is_null());
        assert_eq!(output["nextSeq"], 1);
        assert_eq!(
            output["events"].as_array().unwrap().len(),
            usize::from(after == 0)
        );
    }
}
#[tokio::test]
async fn blocked_stdin_and_full_queue_do_not_block_cancellation() {
    let (writer, _reader) = tokio::io::duplex(1);
    let (sender, receiver) = mpsc::channel(1);
    let (cancel, mut cancelled) = watch::channel(false);
    sender.send(Input::Write("blocked".into())).await.unwrap();
    let task = tokio::spawn(async move {
        until_cancelled(forward_input(writer, receiver), &mut cancelled).await
    });
    tokio::task::yield_now().await;
    sender.send(Input::Write("queued".into())).await.unwrap();
    assert!(sender.try_send(Input::Eof).is_err());
    cancel.send_replace(true);
    assert!(tokio::time::timeout(Duration::from_secs(1), task)
        .await
        .unwrap()
        .unwrap()
        .is_none());
}
#[tokio::test]
async fn revoked_before_start_never_polls_operation() {
    let (_sender, mut cancel) = watch::channel(true);
    let mut executed = false;
    let result = until_cancelled(
        async {
            executed = true;
        },
        &mut cancel,
    )
    .await;
    assert!(result.is_none());
    assert!(!executed);
}
#[test]
fn utf8_survives_chunk_boundaries() {
    let mut decoder = Decoder::default();
    assert_eq!(decoder.push(&[0xe4, 0xbd], false), "");
    assert_eq!(decoder.push(&[0xa0, b'!'], false), "你!");
    assert_eq!(decoder.push(&[0xff, 0xe4, 0xbd], false), "�");
    assert_eq!(decoder.push(&[0xa0], false), "你");
    assert_eq!(decoder.push(&[0xe4, 0xbd], false), "");
    assert_eq!(decoder.push(&[], true), "�");
}
#[test]
fn utf8_stream_matches_lossy_decode_for_all_two_chunk_splits() {
    for bytes in [
        b"ascii".as_slice(),
        "中文🙂".as_bytes(),
        &[0xff, 0xe4, 0xbd, 0xa0, 0xc0, 0xf0, 0x9f, 0x99, 0x82],
        &[b'a', 0xe4, 0xbd],
    ] {
        for split in 0..=bytes.len() {
            let mut decoder = Decoder::default();
            let mut output = decoder.push(&bytes[..split], false);
            output.push_str(&decoder.push(&bytes[split..], false));
            output.push_str(&decoder.push(&[], true));
            assert_eq!(output, String::from_utf8_lossy(bytes), "split {split}");
        }
    }
}
#[test]
fn posix_arguments_cannot_escape_quotes() {
    assert_eq!(
        remote_command(
            "/path/a b",
            &["a'$(touch /tmp/pwn)".into()],
            Some("/a b"),
            "posix"
        )
        .unwrap(),
        "cd '/a b' && exec '/path/a b' 'a'\"'\"'$(touch /tmp/pwn)'"
    );
}
#[test]
fn windows_uses_encoded_script() {
    let command = remote_command(
        "C:\\Program Files\\cli.exe",
        &["'; exit 1".into()],
        None,
        "windows",
    )
    .unwrap();
    assert!(
        command.starts_with("powershell.exe -NoLogo -NoProfile -NonInteractive -EncodedCommand ")
    );
    assert!(!command.contains("exit 1"));
}
#[test]
fn validates_limits_and_never_discovers_executable() {
    assert!(validate(&json!({})).is_err());
    assert!(validate(&json!({"executable":"node","timeoutMs":0})).is_err());
    assert!(validate(&json!({"executable":"explicit","args":["a"]})).is_ok());
}
