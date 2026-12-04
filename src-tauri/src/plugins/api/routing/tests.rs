use super::*;

#[test]
fn file_list_methods_route_to_the_files_domain() {
    let methods: Vec<_> = super::super::METHODS
        .iter()
        .filter(|method| method.name.starts_with("fileList."))
        .collect();
    assert_eq!(methods.len(), 2);
    for method in methods {
        let namespace = method.name.split('.').next().unwrap();
        assert!(domains::files::owns_namespace(namespace), "{}", method.name);
        assert!(
            domains::files::supports_file_list(method.name),
            "{}",
            method.name
        );
    }
}

#[test]
fn file_list_rejects_unknown_namespaces_and_methods() {
    assert!(!domains::files::owns_namespace("fileListUnknown"));
    assert!(domains::files::owns_namespace("fileList"));
    assert!(!domains::files::supports_file_list("fileList.unknown"));
}
