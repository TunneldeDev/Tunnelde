//! Optional, read-only history for the authenticated terminal. No history is executed.
use tauri::{AppHandle, Manager};

use super::{
    monitor,
    processes::platform::{self, Platform},
};
use crate::{error::AppResult, state::AppState};

const POSIX: &str = r#"for file in "$HOME/.bash_history" "$HOME/.zsh_history"; do
  [ -f "$file" ] && [ -r "$file" ] || continue
  case "$file" in
    */.bash_history) printf '\n#TUNNELDE_BASH_HISTORY\n' ;;
    *) printf '\n#TUNNELDE_HISTORY\n' ;;
  esac
  if [ "$(wc -c < "$file")" -gt 16384 ]; then
    tail -c 16384 "$file" 2>/dev/null | tail -n +2
  else
    tail -c 16384 "$file" 2>/dev/null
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
    $lines=@(Get-Content -LiteralPath $path -Encoding UTF8 -Tail 101)
    if ($lines.Count -gt 100) {
      $lines[0]=if ($lines[0].EndsWith('`')) { '`' } else { '' }
    }
    foreach ($line in $lines) {
      if ($line.Length -le 160) { [Console]::WriteLine($line) }
      elseif ($line.EndsWith('`')) { [Console]::WriteLine('`') }
      else { [Console]::WriteLine() }
    }
  }
}
"#;

pub(crate) async fn read(app: &AppHandle, session_id: &str) -> AppResult<Vec<String>> {
    let state = app.state::<AppState>();
    let security = state.vault.security();
    let Ok(generation) = security.admit() else {
        return Ok(Vec::new());
    };
    let allowed = || {
        crate::services::settings::read(&state).terminal_command_suggestions
            && state.ssh.terminal_endpoint(session_id).is_ok()
            && security.verify(generation).is_ok()
    };
    if !allowed() {
        return Ok(Vec::new());
    }
    let platform = platform::detect(app, session_id).await;
    if !allowed() {
        return Ok(Vec::new());
    }
    let script = if platform? == Platform::Windows {
        platform::powershell_collector(POWERSHELL)
    } else {
        POSIX.to_owned()
    };
    let result = monitor::exec(app, session_id, &script)
        .await
        .map(|output| parse(&output));
    // A late read must respect application lock, preference and session changes.
    if !allowed() {
        return Ok(Vec::new());
    }
    result
}

fn parse(output: &str) -> Vec<String> {
    // Three 100-line PowerShell files contain at most 160 UTF-16 units per
    // line. The maximum UTF-8 payload, including framing, fits this bound.
    if output.len() > 160 * 1024 {
        return Vec::new();
    }
    let mut commands = Vec::new();
    let mut bash = None;
    let mut lines = Vec::new();
    for line in output.lines() {
        let next = match line {
            "#TUNNELDE_BASH_HISTORY" => Some(true),
            "#TUNNELDE_HISTORY" => Some(false),
            _ => None,
        };
        if let Some(next) = next {
            if let Some(previous) = bash {
                // The POSIX collector inserts a separator before each header.
                if lines.last() == Some(&"") {
                    lines.pop();
                }
                collect_section(&lines, previous, &mut commands);
                lines.clear();
            }
            bash = Some(next);
        } else if bash.is_some() {
            lines.push(line);
        }
    }
    if let Some(bash) = bash {
        collect_section(&lines, bash, &mut commands);
    }
    commands.reverse();
    commands
}

fn bash_timestamp(line: &str) -> bool {
    line.strip_prefix('#')
        .is_some_and(|stamp| !stamp.is_empty() && stamp.bytes().all(|b| b.is_ascii_digit()))
}

fn collect_section(lines: &[&str], bash: bool, commands: &mut Vec<String>) {
    if bash && lines.iter().any(|line| bash_timestamp(line)) {
        // Each Bash timestamp starts a new entry. A bounded tail may start
        // inside an older entry.
        for entry in lines.split(|line| bash_timestamp(line)).skip(1) {
            if let [command] = entry {
                add_command(commands, command);
            }
        }
        return;
    }
    let mut continuation = false;
    for &line in lines {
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
        if !skip && !continuation {
            add_command(commands, command);
        }
    }
}

fn add_command(commands: &mut Vec<String>, command: &str) {
    if command.is_empty()
        || command.len() > 640
        || command.starts_with(char::is_whitespace)
        || command.starts_with('#')
        || command.chars().count() > 160
        || command.chars().any(|c| {
            c.is_control()
                || matches!(c,
                    '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
        })
    {
        return;
    }
    commands.retain(|previous| previous != command);
    commands.push(command.to_owned());
    if commands.len() > 100 {
        commands.remove(0);
    }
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

    #[test]
    fn keeps_complete_single_line_records_from_timestamped_bash_history() {
        let output = concat!(
            "banner\n",
            "#TUNNELDE_BASH_HISTORY\n",
            "trailing line of an older record\n",
            "#1797741259\nprintf first\n",
            "#1797741259\ncat <<EOF\nprintf embedded payload\nEOF\n",
            "#1797741259\nprintf last\n",
            "\n#TUNNELDE_HISTORY\n",
            ": 1797741260:0;git status\n",
        );
        assert_eq!(
            parse(output),
            vec!["git status", "printf last", "printf first"]
        );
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
            "# ignored\n: 1700000000:0;git checkout demo\n",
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

        std::fs::write(
            directory.path().join(".bash_history"),
            "#1700000000\ncat <<EOF\nnot a standalone command\nEOF\n#1700000001\ngit pull\n",
        )
        .unwrap();
        let output = std::process::Command::new("sh")
            .args(["-c", POSIX])
            .env("HOME", directory.path())
            .output()
            .unwrap();
        assert!(output.status.success());
        assert_eq!(
            parse(&String::from_utf8(output.stdout).unwrap()),
            vec!["git checkout demo", "git pull"]
        );
    }

    #[cfg(windows)]
    fn collect_powershell(directory: &HistoryDirectory) -> Vec<String> {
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
        parse(&String::from_utf8(output.stdout).unwrap())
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
        assert_eq!(
            collect_powershell(&directory),
            vec!["Get-Location", "Get-ChildItem 文档", "Get-Process"]
        );
        assert_eq!(std::fs::read_to_string(history).unwrap(), original);
    }

    #[cfg(windows)]
    #[test]
    fn actual_powershell_collector_preserves_continuations_at_read_limits() {
        let directory = HistoryDirectory::new();
        let parent = directory
            .path()
            .join("Microsoft/Windows/PowerShell/PSReadLine");
        std::fs::create_dir_all(&parent).unwrap();
        let original = format!(
            "Write-Output prefix `\nWrite-Output boundary fragment\nWrite-Output {}`\nWrite-Output oversized fragment\nGet-Location\n{}",
            "x".repeat(160),
            "# filler\n".repeat(96)
        );
        let history = parent.join("ConsoleHost_history.txt");
        std::fs::write(&history, &original).unwrap();
        assert_eq!(collect_powershell(&directory), vec!["Get-Location"]);
        assert_eq!(std::fs::read_to_string(history).unwrap(), original);
    }
}
