use super::*;
#[test]
fn ancestry_respects_components_and_remote_platform() {
    for (a, b, platform, overlaps) in [
        ("/workspace/a", "/workspace/a/child", Platform::Posix, true),
        ("/workspace/a", "/workspace/abc", Platform::Posix, false),
        ("/workspace/a", "/workspace/A", Platform::Posix, false),
        ("/", "/workspace/a", Platform::Posix, true),
        (
            "/workspace//./a/../b/",
            "/workspace/b",
            Platform::Posix,
            true,
        ),
        (r"/workspace/a\b", "/workspace/a/b", Platform::Posix, false),
        (
            r"C:\Work\Data",
            "/c:/work/data/child",
            Platform::Windows,
            true,
        ),
        (r"\\?\C:\Work\Data", "C:/WORK/DATA", Platform::Windows, true),
        ("C:/work", "D:/work", Platform::Windows, false),
        ("C:/", "c:/work", Platform::Windows, true),
    ] {
        let a = Path::new(a, platform).unwrap();
        let b = Path::new(b, platform).unwrap();
        assert_eq!(a.overlaps(&b), overlaps);
        assert_eq!(b.overlaps(&a), overlaps);
    }
    assert!(Path::new("relative", Platform::Posix).is_none());
    assert!(Path::new("C:relative", Platform::Windows).is_none());
    assert!(Path::new(r"\\server\share", Platform::Windows).is_none());
    assert!(Path::new("C:/work/file:stream", Platform::Windows).is_none());
    assert!(Path::new("C:/work. /file", Platform::Windows).is_none());
    assert!(Path::new("/bad\0path", Platform::Posix).is_none());
}

#[test]
fn containment_is_directional_and_respects_remote_roots_and_components() {
    for (parent, child, platform, contains) in [
        ("/root", "/root/child", Platform::Posix, true),
        ("/root/child", "/root", Platform::Posix, false),
        ("/root", "/root-other", Platform::Posix, false),
        ("/root", "/root/../other", Platform::Posix, false),
        ("C:/Root", "/c:/root/child", Platform::Windows, true),
        ("C:/", "D:/child", Platform::Windows, false),
    ] {
        assert_eq!(
            Path::new(parent, platform)
                .unwrap()
                .contains(&Path::new(child, platform).unwrap()),
            contains
        );
    }
}
