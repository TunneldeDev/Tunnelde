use std::process::Command;

#[path = "build/version.rs"]
mod version;

fn git(repo: &std::path::Path, args: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .ok()?;
    output
        .status
        .success()
        .then(|| String::from_utf8_lossy(&output.stdout).trim().to_owned())
        .filter(|value| !value.is_empty())
}

fn main() {
    println!("cargo:rerun-if-env-changed=TUNNELDE_LOCAL_BUILD_VERSION");
    println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
    let version = version::app_version(
        std::env::var("TUNNELDE_LOCAL_BUILD_VERSION")
            .ok()
            .as_deref(),
        std::env::var("TAURI_CONFIG").ok().as_deref(),
        env!("CARGO_PKG_VERSION"),
    )
    .expect("invalid local build identity");
    println!("cargo:rustc-env=TUNNELDE_APP_VERSION={version}");
    let manifest = std::path::PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").unwrap());
    let repo = manifest.parent().unwrap_or(&manifest);
    let sha = git(repo, &["rev-parse", "HEAD"]).unwrap_or_else(|| "unknown".into());
    let dirty = git(repo, &["status", "--porcelain", "--untracked-files=no"]).is_some();
    println!("cargo:rustc-env=TUNNELDE_BUILD_SHA={sha}");
    println!("cargo:rustc-env=TUNNELDE_BUILD_DIRTY={dirty}");
    if let Some(head) = git(repo, &["rev-parse", "--git-path", "HEAD"]) {
        println!("cargo:rerun-if-changed={}", repo.join(head).display());
    }
    if let Some(index) = git(repo, &["rev-parse", "--git-path", "index"]) {
        println!("cargo:rerun-if-changed={}", repo.join(index).display());
    }

    let windows_msvc = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows")
        && std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    if windows_msvc {
        // Tauri's resource library is linked only into binaries. The test harness
        // also imports TaskDialogIndirect and needs Common Controls v6 before main.
        // Let the linker embed the same manifest in every final PE artifact.
        let manifest = std::path::PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").unwrap())
            .join("windows.manifest");
        println!("cargo:rerun-if-changed=windows.manifest");
        println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
        println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
        tauri_build::try_build(
            tauri_build::Attributes::new()
                .windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest()),
        )
        .expect("failed to build Windows application resources");
    } else {
        tauri_build::build();
    }
}
