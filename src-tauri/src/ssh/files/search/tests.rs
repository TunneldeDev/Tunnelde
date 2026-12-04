use super::*;
#[test]
fn qualifiers_preserve_and_or_exclusion_and_validate_untrusted_structure() {
    let selection: SearchSelection = serde_json::from_value(serde_json::json!({
        "text": ["report"], "filters": [
            {"key":"ext", "values":["json", "md"], "exclude":false},
            {"key":"path", "values":["docs"], "exclude":false},
            {"key":"name", "values":["secret"], "exclude":true}
        ]
    }))
    .unwrap();
    assert!(selection.valid());
    assert!(selection.matches("/docs/Report.JSON", "Report.JSON"));
    assert!(!selection.matches("/other/report.json", "report.json"));
    assert!(!selection.matches("/docs/secret-report.md", "secret-report.md"));
    assert!(!selection.matches("/docs/report.txt", "report.txt"));
    for key in ["unknown", "name"] {
        let invalid: SearchSelection = serde_json::from_value(serde_json::json!({
            "text":[], "filters":[{"key":key, "values":[], "exclude":false}]
        }))
        .unwrap();
        assert!(!invalid.valid());
    }
    assert!(!SearchSelection {
        text: vec!["x".repeat(257)],
        filters: vec![]
    }
    .valid());
    assert!(serde_json::from_value::<SearchSelection>(
        serde_json::json!({"text":[], "filters":[], "root":"/"})
    )
    .is_err());
}

#[test]
fn local_qualifiers_apply_before_result_limits_and_content_reads() {
    let root = std::env::temp_dir().join(format!("tunnelde-search-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&root).unwrap();
    for index in 0..120 {
        std::fs::write(
            root.join(format!("unrelated-{index}.bin")),
            b"match\0binary",
        )
        .unwrap();
    }
    std::fs::write(root.join("wanted.json"), b"match  spacing").unwrap();
    std::fs::write(root.join("wanted.md"), b"match  spacing").unwrap();
    let selection = || {
        serde_json::from_value(serde_json::json!({"text":[], "filters":[
            {"key":"ext", "values":["json", "md"], "exclude":false}
        ]}))
        .unwrap()
    };
    let mut names = state("");
    names.content = false;
    names.selection = Some(selection());
    let found = local(names, root.to_string_lossy().into_owned()).unwrap();
    assert_eq!(found.matches.len(), 2);
    assert!(!found.limited);
    let mut content = state("match  spacing");
    content.selection = Some(selection());
    let found = local(content, root.to_string_lossy().into_owned()).unwrap();
    assert_eq!(found.matches.len(), 2);
    assert_eq!(
        found.skipped, 0,
        "excluded binary files must never be opened"
    );
    assert!(!found.limited);
    std::fs::remove_dir_all(root).unwrap();
}

fn state(query: &str) -> Search {
    Search {
        needle: query.to_lowercase(),
        selection: None,
        content: true,
        cancel: Arc::new(AtomicBool::new(false)),
        started: Instant::now(),
        entries: 0,
        bytes: 0,
        result: SearchResult::default(),
    }
}
#[test]
fn recursive_search_reads_text_and_skips_hidden_build_binary_and_oversized_files() {
    let root = std::env::temp_dir().join(format!("tunnelde-search-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(root.join("nested")).unwrap();
    std::fs::create_dir_all(root.join("node_modules")).unwrap();
    std::fs::write(root.join("nested/readme.md"), "heading\n你好 MATCH here\n").unwrap();
    std::fs::write(root.join(".hidden"), "match").unwrap();
    std::fs::write(root.join("node_modules/ignored.txt"), "match").unwrap();
    std::fs::write(root.join("binary.bin"), b"match\0binary").unwrap();
    std::fs::write(root.join("large.txt"), vec![b'a'; MAX_FILE as usize + 1]).unwrap();
    let result = local(state("match"), root.to_string_lossy().into_owned()).unwrap();
    assert_eq!(result.matches.len(), 1);
    assert_eq!(result.matches[0].line, 2);
    assert_eq!(result.matches[0].column, 4);
    assert_eq!(result.skipped, 2);
    std::fs::remove_dir_all(root).unwrap();
}
#[test]
fn result_limit_and_cancellation_stop_before_more_file_content_is_processed() {
    let mut search = state("match");
    search.text("/a", "match\n".repeat(200).as_bytes());
    assert_eq!(search.result.matches.len(), MAX_RESULTS);
    assert!(search.result.limited);
    let mut cancelled = state("match");
    cancelled.cancel.store(true, Ordering::Relaxed);
    cancelled.text("/a", b"match");
    assert!(cancelled.result.matches.is_empty());
    assert!(cancelled.result.limited);
}
#[test]
fn unicode_case_expansions_preserve_source_column() {
    let mut search = state("match");
    search.text("/a", "İ 🦀 match".as_bytes());
    assert_eq!(search.result.matches[0].column, 5);
}
