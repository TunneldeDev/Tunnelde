//! Only fixed installers and arguments cross the native confirmation boundary.
use super::{clients, AppError, AppResult, AppState, Command, Method};
use crate::platform::locale::text;
use std::path::PathBuf;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

const FAILED: &str = "connectionClients.installFailed";

pub(super) enum Plan {
    Package(PathBuf, Vec<&'static str>),
    Guide(&'static str),
}

impl Plan {
    pub(super) fn source(&self) -> String {
        match self {
            Self::Package(program, args) => format!("{} {}", program.display(), args.join(" ")),
            Self::Guide(url) => url.to_string(),
        }
    }

    pub(super) fn manual(&self) -> bool {
        matches!(self, Self::Guide(_))
    }
}

#[cfg(windows)]
pub(super) fn plan(method: Method) -> Plan {
    use windows_sys::Win32::UI::Shell::CSIDL_LOCAL_APPDATA;
    let (package, guide) = match method {
        Method::Rdp => return Plan::Guide("https://learn.microsoft.com/windows-server/remote/remote-desktop-services/clients/windows"),
        Method::Vnc => ("TigerVNC.TigerVNC", "https://tigervnc.org/"),
        Method::Ssh | Method::Serial | Method::Telnet =>
            ("PuTTY.PuTTY", "https://www.chiark.greenend.org.uk/~sgtatham/putty/latest.html"),
    };
    let Some(winget) =
        clients::windows_path(CSIDL_LOCAL_APPDATA, r"Microsoft\WindowsApps\winget.exe")
            .filter(|path| path.symlink_metadata().is_ok())
    else {
        return Plan::Guide(guide);
    };
    winget_plan(winget, package)
}

#[cfg(any(windows, test))]
fn winget_plan(program: PathBuf, package: &'static str) -> Plan {
    Plan::Package(
        program,
        vec![
            "install",
            "--id",
            package,
            "--exact",
            "--source",
            "winget",
            "--interactive",
        ],
    )
}

#[cfg(target_os = "macos")]
pub(super) fn plan(method: Method) -> Plan {
    match method {
        Method::Rdp => Plan::Guide("https://apps.apple.com/app/id1295203466"),
        Method::Vnc => Plan::Guide("https://support.apple.com/guide/mac-help/mh14066/mac"),
        Method::Ssh | Method::Telnet | Method::Serial => {
            ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"]
                .into_iter()
                .map(PathBuf::from)
                .find(|path| clients::valid_path(path))
                .map(|brew| {
                    Plan::Package(brew, vec!["install", "--formula", "homebrew/core/putty"])
                })
                .unwrap_or(Plan::Guide("https://formulae.brew.sh/formula/putty"))
        }
    }
}

#[cfg(all(unix, not(target_os = "macos")))]
pub(super) fn plan(method: Method) -> Plan {
    linux_plan(method, |program| {
        clients::valid_path(std::path::Path::new(program))
    })
}

#[cfg(any(test, all(unix, not(target_os = "macos"))))]
fn linux_plan(method: Method, available: impl Fn(&str) -> bool) -> Plan {
    let guide = match method {
        Method::Vnc => "https://tigervnc.org/",
        Method::Rdp => "https://remmina.org/how-to-install-remmina/",
        Method::Ssh | Method::Telnet | Method::Serial => {
            "https://www.chiark.greenend.org.uk/~sgtatham/putty/latest.html"
        }
    };
    let Some((terminal, separator)) = [
        ("/usr/bin/x-terminal-emulator", "-e"),
        ("/usr/bin/gnome-terminal", "--"),
        ("/usr/bin/konsole", "-e"),
        ("/usr/bin/xterm", "-e"),
    ]
    .into_iter()
    .find(|(path, _)| available(path)) else {
        return Plan::Guide(guide);
    };
    if !available("/usr/bin/sudo") {
        return Plan::Guide(guide);
    }
    let mut args = vec![separator, "/usr/bin/sudo"];
    if available("/usr/bin/apt") {
        args.extend(["/usr/bin/apt", "install"]);
        match method {
            Method::Rdp => args.extend(["remmina", "remmina-plugin-rdp"]),
            Method::Vnc => args.push("tigervnc-viewer"),
            _ => args.push("putty"),
        }
    } else if available("/usr/bin/dnf") {
        args.extend(["/usr/bin/dnf", "install"]);
        match method {
            Method::Rdp => args.extend(["remmina", "remmina-plugins-rdp"]),
            Method::Vnc => args.push("tigervnc"),
            _ => args.push("putty"),
        }
    } else {
        return Plan::Guide(guide);
    }
    Plan::Package(terminal.into(), args)
}

pub(super) async fn run(
    app: tauri::AppHandle,
    state: &AppState,
    method: Method,
) -> AppResult<bool> {
    let (plan, name) =
        tokio::task::spawn_blocking(move || (plan(method), clients::resolve(method).0))
            .await
            .map_err(|_| AppError::internal(FAILED))?;
    let locale = state.locale();
    let title = text(&locale, "Install connection client");
    let prompt = if plan.manual() {
        text(&locale, "Open the official installation or support page?")
    } else {
        text(
            &locale,
            "Start this installation? The package manager may request administrator access.",
        )
    };
    let message = format!(
        "{} · {name}\n\n{prompt}\n\n{}",
        method.label(),
        plan.source()
    );
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .message(message)
        .title(title)
        .buttons(MessageDialogButtons::OkCancelCustom(
            text(&locale, "Continue").into(),
            text(&locale, "Cancel").into(),
        ))
        .show(move |confirmed| {
            let _ = tx.send(confirmed);
        });
    if !rx.await.unwrap_or(false) {
        return Ok(false);
    }
    if state.vault.security().is_locked() {
        return Err(AppError::validation("appSecurity.locked"));
    }
    match plan {
        Plan::Guide(url) => crate::commands::open_external(app, url.into())
            .map_err(|_| AppError::internal(FAILED))?,
        Plan::Package(program, args) => {
            let mut command = Command::new(program);
            command.args(args);
            #[cfg(windows)]
            command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NEW_CONSOLE);
            let status = command
                .status()
                .await
                .map_err(|_| AppError::internal(FAILED))?;
            if !status.success() {
                return Err(AppError::internal(FAILED));
            }
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn package_managers_use_exact_packages_and_keep_interactive_prompts() {
        let plan = winget_plan("winget.exe".into(), "PuTTY.PuTTY");
        assert_eq!(
            plan.source(),
            "winget.exe install --id PuTTY.PuTTY --exact --source winget --interactive"
        );
        assert_eq!(linux_plan(Method::Rdp, |_| true).source(),
            "/usr/bin/x-terminal-emulator -e /usr/bin/sudo /usr/bin/apt install remmina remmina-plugin-rdp");
        assert_eq!(
            linux_plan(Method::Vnc, |name| name != "/usr/bin/apt").source(),
            "/usr/bin/x-terminal-emulator -e /usr/bin/sudo /usr/bin/dnf install tigervnc"
        );
        for method in [Method::Ssh, Method::Serial, Method::Telnet] {
            assert!(linux_plan(method, |_| true)
                .source()
                .ends_with("install putty"));
            let fallback = linux_plan(method, |_| false);
            assert!(fallback.manual() && fallback.source().starts_with("https://"));
        }
    }
}
