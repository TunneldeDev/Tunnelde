use super::*;

#[test]
fn only_acknowledged_configuration_phases_can_be_ready() {
    let mut record: Record = serde_json::from_value(serde_json::json!({
        "runnerId":"task", "stopPending":true, "configurationState":"reserved",
        "deployment":{"hostId":"host","directory":"/runner","platform":"posix",
            "executable":"python","runner":"helper","entry":"entry"}
    }))
    .unwrap();
    assert!(transition(&mut record, State::Ready).is_err());
    transition(&mut record, State::Creating).unwrap();
    assert!(record.configuration_uncertain());
    record = serde_json::from_slice(&serde_json::to_vec(&record).unwrap()).unwrap();
    transition(&mut record, State::Writing).unwrap();
    assert!(record.configuration_uncertain());
    assert!(transition(&mut record, State::Reserved).is_err());
    transition(&mut record, State::Ready).unwrap();
    assert!(!record.configuration_uncertain());
    assert!(record.stop_pending);
    assert!(transition(&mut record, State::Creating).is_err());
}
