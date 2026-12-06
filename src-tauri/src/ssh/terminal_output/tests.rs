use super::*;

#[test]
fn detach_is_an_emission_barrier_and_attach_replays_exact_bytes_once() {
    let mut output = TerminalOutput::new(b"\x1b[32mready".to_vec());
    let mut received = Vec::new();
    let mut emit = |sequence, bytes: &[u8]| received.push((sequence, bytes.to_vec()));
    assert!(!output.can_read());
    assert_eq!(output.detach(), 0);
    output.attach(&mut emit);
    output.receive(&[0xe4, 0xb8], &mut emit);
    assert_eq!(output.detach(), 2);
    output.receive(&[0xad, 0x1b, b'['], &mut emit);
    output.receive(b"0m\r\nbackground finished", &mut emit);
    assert_eq!(output.detach(), 2);
    output.attach(&mut emit);
    output.attach(&mut emit);
    assert!(output.buffered.is_empty());
    assert_eq!(output.buffered_bytes, 0);
    assert_eq!(received.len(), 4);
    assert_eq!(
        received.iter().map(|item| item.0).collect::<Vec<_>>(),
        [1, 2, 3, 4]
    );
    assert_eq!(
        received
            .into_iter()
            .flat_map(|(_, bytes)| bytes)
            .collect::<Vec<_>>(),
        "\x1b[32mready中\x1b[0m\r\nbackground finished".as_bytes()
    );
}

#[test]
fn a_full_detached_buffer_applies_backpressure_and_resume_releases_it() {
    let mut output = TerminalOutput::new(Vec::new());
    output.attach(&mut |_, _| {});
    output.detach();
    let packet = vec![b'x'; 32768];
    let mut packets = 0;
    while output.can_read() {
        output.receive(&packet, &mut |_, _| panic!("detached output must not emit"));
        packets += 1;
    }
    assert_eq!(output.buffered_bytes, MAX_BUFFERED_OUTPUT);
    let mut replayed = 0;
    output.attach(&mut |sequence, bytes| {
        replayed += 1;
        assert_eq!(sequence, replayed);
        assert_eq!(bytes, packet);
    });
    assert_eq!(replayed, packets);
    assert!(output.can_read());
}
#[test]
fn revoked_or_failed_sink_preserves_sequence_and_exact_bytes_for_a_new_owner() {
    let mut output = TerminalOutput::new(b"prompt".to_vec());
    let mut delivered = Vec::new();
    output.try_attach(&mut |sequence, bytes| {
        delivered.push((sequence, bytes.to_vec()));
        true
    });
    assert_eq!(output.detach(), 1);
    output.try_receive(&[0xe4, 0xb8], &mut |_, _| panic!("detached"));
    output.try_receive(&[0xad, 0x1b], &mut |_, _| panic!("detached"));
    let mut attempts = 0;
    output.try_attach(&mut |sequence, bytes| {
        attempts += 1;
        if attempts == 1 {
            delivered.push((sequence, bytes.to_vec()));
            true
        } else {
            false
        }
    });
    assert!(!output.attached());
    assert_eq!(output.detach(), 2);
    output.try_receive(b"[0m", &mut |_, _| {
        panic!("failed sink must remain detached")
    });
    output.try_attach(&mut |sequence, bytes| {
        delivered.push((sequence, bytes.to_vec()));
        true
    });
    assert_eq!(
        delivered,
        vec![
            (1, b"prompt".to_vec()),
            (2, vec![0xe4, 0xb8]),
            (3, vec![0xad, 0x1b]),
            (4, b"[0m".to_vec())
        ]
    );
    assert_eq!(output.buffered_bytes, 0);
    output.try_receive(b"late", &mut |_, _| false);
    assert_eq!(output.detach(), 4);
    assert_eq!(output.buffered_bytes, 4);
    output.try_attach(&mut |sequence, bytes| {
        assert_eq!((sequence, bytes), (5, b"late".as_slice()));
        true
    });
    assert_eq!(output.buffered_bytes, 0);
}
