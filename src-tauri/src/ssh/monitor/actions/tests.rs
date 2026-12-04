use super::*;
#[test]
fn protected_processes_never_produce_a_script() {
    assert!(tree_script(0, 1).is_err());
    assert!(tree_script(1, 1).is_err());
}
#[test]
fn tree_checks_start_and_parent_and_protects_channel_ancestors() {
    let script = tree_script(42, 123).unwrap();
    assert!(script.contains("/proc/42/stat"));
    assert!(script.contains("= \"123\""));
    assert!(script.contains("[ \"$2\" = \"$parent\" ]"));
    assert!(script.contains("current=$$"));
    assert!(script.contains("sort -rn"));
}
