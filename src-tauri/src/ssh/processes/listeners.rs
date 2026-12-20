use super::super::monitor::ProcessListener;
use std::collections::HashMap;

pub(super) const LINUX_SCRIPT: &str = r#"
echo '#process-listeners'
if command -v ss >/dev/null 2>&1; then ss -H -l -t -u -n -p 2>/dev/null; fi
"#;
pub(super) const MACOS_SCRIPT: &str = r#"
echo '#process-listeners-lsof'
if command -v lsof >/dev/null 2>&1; then
  lsof -nP -iTCP -sTCP:LISTEN -F pPn 2>/dev/null
  lsof -nP -iUDP -F pPn 2>/dev/null
fi
true
"#;

#[derive(Default)]
pub(super) struct Listeners {
    entries: HashMap<u32, Vec<ProcessListener>>,
    pid: Option<u32>,
    protocol: Option<String>,
}
impl Listeners {
    fn insert(&mut self, pid: u32, protocol: &str, endpoint: &str) {
        if !matches!(protocol, "tcp" | "udp") || endpoint.contains("->") {
            return;
        }
        let Some((address, port)) = endpoint.rsplit_once(':') else {
            return;
        };
        let Ok(port) = port.parse::<u16>() else {
            return;
        };
        if port == 0 || address.len() > 1024 {
            return;
        }
        let item = ProcessListener {
            protocol: protocol.to_owned(),
            address: address.trim_matches(['[', ']']).to_owned(),
            port,
        };
        let entries = self.entries.entry(pid).or_default();
        if entries.len() < 256 && !entries.contains(&item) {
            entries.push(item);
        }
    }
    pub fn linux(&mut self, line: &str) {
        let fields: Vec<_> = line.split_whitespace().collect();
        if fields.len() < 6 {
            return;
        }
        let protocol = match fields[0] {
            "tcp" | "tcp6" => "tcp",
            "udp" | "udp6" => "udp",
            _ => return,
        };
        for owner in line.split("pid=").skip(1) {
            if let Some(pid) = owner
                .split(|c: char| !c.is_ascii_digit())
                .next()
                .and_then(|v| v.parse().ok())
            {
                self.insert(pid, protocol, fields[4]);
            }
        }
    }
    pub fn lsof(&mut self, line: &str) {
        if let Some(value) = line.strip_prefix('p') {
            self.pid = value.parse().ok();
            self.protocol = None;
        } else if let Some(value) = line.strip_prefix('P') {
            self.protocol = Some(value.to_ascii_lowercase());
        } else if let (Some(value), Some(pid), Some(protocol)) =
            (line.strip_prefix('n'), self.pid, self.protocol.clone())
        {
            self.insert(pid, &protocol, value);
        }
    }
    pub fn take(&mut self, pid: u32) -> Option<Vec<ProcessListener>> {
        self.entries.remove(&pid)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn associates_listening_endpoints_with_all_observed_owners() {
        let mut ports = Listeners::default();
        ports.linux("tcp LISTEN 0 128 [::]:8080 [::]:* users:((\"worker\",pid=42,fd=8),(\"worker\",pid=43,fd=9))");
        ports.linux("udp UNCONN 0 0 127.0.0.1:5353 0.0.0.0:* users:((\"worker\",pid=42,fd=10))");
        let values = ports.take(42).unwrap();
        assert_eq!(values.len(), 2);
        assert_eq!(values[0].address, "::");
        assert_eq!(values[0].port, 8080);
        assert_eq!(ports.take(43).unwrap().len(), 1);
        assert!(ports.take(99).is_none());
    }
    #[test]
    fn lsof_preserves_protocol_and_rejects_connected_or_malformed_endpoints() {
        let mut ports = Listeners::default();
        for line in [
            "p42",
            "PTCP",
            "n*:3000",
            "n127.0.0.1:1000->127.0.0.1:3000",
            "n*:99999",
            "n*:0",
            "PUDP",
            "n[::1]:5353",
        ] {
            ports.lsof(line);
        }
        let values = ports.take(42).unwrap();
        assert_eq!(values.len(), 2);
        assert_eq!(values[1].protocol, "udp");
        assert_eq!(values[1].address, "::1");
    }
}
