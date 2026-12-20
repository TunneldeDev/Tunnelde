//! Optional, read-only history for the authenticated terminal. No history is executed.
use tauri::{AppHandle, Manager};

use super::{
    monitor,
    processes::platform::{self, Platform},
};
use crate::{error::AppResult, state::AppState};

const POSIX: &str = r#"for file in "$HOME/.bash_history" "$HOME/.zsh_history"; do
  [ -f "$file" ] && [ -r "$file" ] || continue
  printf '\n#TUNNELDE_HISTORY\n'
  if [ "$(wc -c < "$file")" -gt 16384 ]; then
    tail -c 16384 "$file" 2>/dev/null | tail -n +2 | tail -n 100
  else
    tail -n 100 "$file" 2>/dev/null
  fi
done
"#;

const POWERSHELL: &str = r#"$ErrorActionPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$paths=@(
  (Join-Path $env:APPDATA 'Microsoft\Windows\PowerShell\PSReadLine\ConsoleHost_history.txt'),
  (Join-Path $env:APPDATA 'Microsoft\PowerShell\PSReadLine\ConsoleHost_history.txt'),
  (Join-Path $env:USERPROFILE '.local/share/powershell/PSReadLine/ConsoleHost_history.txt')
)
foreach($path in $paths) {
  if (Test-Path -LiteralPath $path -PathType Leaf) {
    [Console]::WriteLine('#TUNNELDE_HISTORY')
    Get-Content -LiteralPath $path -Encoding UTF8 -Tail 100 | ForEach-Object {
      if ($_.Length -le 160) { [Console]::WriteLine($_) }
    }
  }
}
"#;

pub(crate) async fn read(app: &AppHandle, session_id: &str) -> AppResult<Vec<String>> {
    let state = app.state::<AppState>();
    let allowed = || {
        crate::services::settings::read(&state).terminal_command_suggestions
            && state.ssh.user_managed(session_id)
            && state.ssh.is_active(session_id)
    };
    if !allowed() {
        return Ok(Vec::new());
    }
    let platform = platform::detect(app, session_id).await?;
    if !allowed() {
        return Ok(Vec::new());
    }
    let script = if platform == Platform::Windows {
        platform::powershell_collector(POWERSHELL)
    } else {
        POSIX.to_owned()
    };
    let output = monitor::exec(app, session_id, &script).await?;
    // Recheck after the asynchronous read. Disabling suggestions or closing the
    // original session must discard its pending history.
    if !allowed() {
        return Ok(Vec::new());
    }
    Ok(parse(&output))
}

fn parse(output: &str) -> Vec<String> {
    let mut commands = Vec::new();
    let mut continuation = false;
    let mut started = false;
    for line in output.lines() {
        if line == "#TUNNELDE_HISTORY" {
            started = true;
            continuation = false;
            continue;
        }
        if !started {
            continue;
        }
        let command = line
            .strip_prefix(": ")
            .and_then(|rest| {
                let (metadata, command) = rest.split_once(';')?;
                let (timestamp, duration) = metadata.split_once(':')?;
                (!timestamp.is_empty()
                    && !duration.is_empty()
                    && timestamp.bytes().all(|b| b.is_ascii_digit())
                    && duration.bytes().all(|b| b.is_ascii_digit()))
                .then_some(command)
            })
            .unwrap_or(line);
        let skip = continuation;
        continuation = command.ends_with('\\') || command.ends_with('`');
        if skip || continuation || command.is_empty() || command.len() > 640 ||
            command.starts_with(char::is_whitespace) || command.starts_with('#') ||
            command.chars().count() > 160 ||
            command.chars().any(|c| c.is_control() || matches!(c,
                '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')) {
            continue;
        }
        commands.retain(|previous| previous != command);
        commands.push(command.to_owned());
        if commands.len() > 100 {
            commands.remove(0);
        }
    }
    commands.reverse();
    commands
}

#[cfg(test)]
mod tests {
    use super::*;

    struct HistoryDirectory(std::path::PathBuf);

    impl HistoryDirectory {
        fn new() -> Self {
            let path =
                std::env::temp_dir().join(format!("tunnelde-history-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn path(&self) -> &std::path::Path {
            &self.0
        }
    }

    impl Drop for HistoryDirectory {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn parses_recent_bash_zsh_and_powershell_without_control_input() {
        assert_eq!(parse("banner\n#TUNNELDE_HISTORY\n#1700000000\ngit status\n: 1700000000:0;git checkout demo\n secret\n\u{1b}[2J\n\u{202e}hidden\ngit status\n"),
            vec!["git status", "git checkout demo"]);
    }

    #[test]
    fn excludes_incomplete_and_multiline_entries_and_bounds_results() {
        let mut text = String::from(
            "partial command\n#TUNNELDE_HISTORY\necho hello\\\ncontinued\npwsh `\ncontinued\n",
        );
        for number in 0..120 {
            text.push_str(&format!("git show {number}\n"));
        }
        let commands = parse(&text);
        assert_eq!(commands.len(), 100);
        assert_eq!(commands[0], "git show 119");
        assert_eq!(commands[99], "git show 20");
    }

    #[cfg(unix)]
    #[test]
    fn actual_posix_collector_reads_bounded_tails_without_changing_files() {
        let directory = HistoryDirectory::new();
        let bash = directory.path().join(".bash_history");
        let original = format!("{}\ngit status\n", "discarded".repeat(5000));
        std::fs::write(&bash, &original).unwrap();
        std::fs::write(
            directory.path().join(".zsh_history"),
            "ignored\n: 1700000000:0;git checkout demo\n",
        )
        .unwrap();
        let output = std::process::Command::new("sh")
            .args(["-c", POSIX])
            .env("HOME", directory.path())
            .output()
            .unwrap();
        assert!(output.status.success());
        assert!(output.stdout.len() < 33_000);
        assert_eq!(
            parse(&String::from_utf8(output.stdout).unwrap()),
            vec!["git checkout demo", "git status"]
        );
        assert_eq!(std::fs::read_to_string(bash).unwrap(), original);
        let short = directory.path().join(".bash_history");
        std::fs::write(&short, "git status\ngit pull\n").unwrap();
        let output = std::process::Command::new("sh")
            .args(["-c", POSIX])
            .env("HOME", directory.path())
            .output()
            .unwrap();
        assert!(parse(&String::from_utf8(output.stdout).unwrap()).contains(&"git pull".to_owned()));
    }

    #[cfg(windows)]
    #[test]
    fn actual_powershell_collector_reads_fixture_without_changing_it() {
        let directory = HistoryDirectory::new();
        let parent = directory
            .path()
            .join("Microsoft/Windows/PowerShell/PSReadLine");
        std::fs::create_dir_all(&parent).unwrap();
        let history = parent.join("ConsoleHost_history.txt");
        let original = "Get-Process\nGet-ChildItem 文档\n";
        std::fs::write(&history, original).unwrap();
        let core = directory.path().join("Microsoft/PowerShell/PSReadLine");
        std::fs::create_dir_all(&core).unwrap();
        std::fs::write(core.join("ConsoleHost_history.txt"), "Get-Location\n").unwrap();
        let output = std::process::Command::new("powershell.exe")
            .args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                POWERSHELL,
            ])
            .env("APPDATA", directory.path())
            .env("USERPROFILE", directory.path())
            .output()
            .unwrap();
        assert!(output.status.success());
        assert_eq!(
            parse(&String::from_utf8(output.stdout).unwrap()),
            vec!["Get-Location", "Get-ChildItem 文档", "Get-Process"]
        );
        assert_eq!(std::fs::read_to_string(history).unwrap(), original);
    }
}
