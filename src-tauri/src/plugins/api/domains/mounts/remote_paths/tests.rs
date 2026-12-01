use super::*;
#[test]
fn read_target_never_follows_a_reconnected_or_moved_group() {
    let initial = ConnectionStatus {
        group_id: "group".into(),
        host_id: "host".into(),
        session_id: Some("session".into()),
        phase: "connected".into(),
        connected_at: Some(1),
        ..Default::default()
    };
    let target = Target::capture(std::slice::from_ref(&initial), "group").unwrap();
    target.recheck(std::slice::from_ref(&initial)).unwrap();
    for field in 0..5 {
        let mut other = initial.clone();
        match field {
            0 => other.group_id = "other".into(),
            1 => other.host_id = "other".into(),
            2 => other.session_id = Some("replacement".into()),
            3 => other.connected_at = Some(2),
            _ => other.phase = "retrying".into(),
        }
        assert!(target.recheck(&[other]).is_err());
    }
    assert!(target.recheck(&[]).is_err());
}
