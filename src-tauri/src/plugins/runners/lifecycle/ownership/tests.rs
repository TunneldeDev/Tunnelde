use super::*;

#[test]
fn boundary_never_retires_replacement_and_previous_boots_do_not_collide() {
    assert!(Owner::current(9).retired_before(10));
    assert!(!Owner::current(10).retired_before(10));
    assert!(!Owner::current(11).retired_before(10));
    let previous: Owner = serde_json::from_value(serde_json::json!({
        "bootId": "previous-process", "generation": 10_000,
    }))
    .unwrap();
    assert!(previous.retired_before(10));
}
