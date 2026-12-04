use super::super::app::external_web_url;

#[test]
fn accepts_plugin_authors_web_links_and_rejects_other_launches() {
    assert!(external_web_url("https://nodejs.org/en/download#install").is_ok());
    assert!(external_web_url("http://localhost:8000/docs").is_ok());
    for url in [
        "javascript:alert(1)",
        "file:///C:/Windows/notepad.exe",
        "mailto:author@example.com",
        "data:text/html,example",
        "https://user:password@example.com/",
        "https://example.com/\nscript",
        "relative/path",
    ] {
        assert!(external_web_url(url).is_err(), "{url}");
    }
}
