# SOCKS5 domain routes and TUN adapters

[简体中文](../../../zh-cn/development/architecture/socks-tun.md)

## Protocol boundary

A proxy group shares one authenticated SSH transport across its enabled local
listeners: SOCKS5 (`listenPort` / `socksEnabled`), HTTP (`httpPort` /
`httpEnabled`) and Mixed (`mixedPort` / `mixedEnabled`). Each has its own port
and switch, and all share the bind IP and group credentials. At least one port
must be enabled, and enabled port numbers must be distinct. A new group in the
UI uses loopback without authentication and enables only Mixed at `7890`;
SOCKS5 `7898` and HTTP `7899` are off. Mixed detects SOCKS5 by its version byte
and otherwise accepts an HTTP request.

SOCKS5 accepts TCP `CONNECT` with IPv4, IPv6 and domain targets. `BIND` and
`UDP ASSOCIATE` return a SOCKS error. HTTP accepts HTTP/1.0 and HTTP/1.1
absolute-form requests for `http://` destinations and `CONNECT` tunnels for
HTTPS and other TCP traffic. Ordinary HTTP uses one request per client
connection and streams the body in both directions. The proxy derives the
upstream `Host` header from the request URI and removes proxy credentials and
hop-by-hop headers before forwarding.

Non-loopback listeners require username/password authentication; the UI and
runtime report exposure. SOCKS5 uses its username/password method and HTTP uses
Basic `Proxy-Authorization` (missing or invalid credentials receive `407`).
Handshakes, header size, connection setup, idle time, concurrency and route
counts are bounded. The core listeners run in the app's Rust/Tokio process.

<a id="rule-proxy-listeners"></a>

> !rule-id `proxy-listeners`
>
> Bind only enabled proxy ports with all-or-nothing startup, preserve listener settings through storage and host transfer, and enforce HTTP authentication and shared routing for HTTP and SOCKS5.
>
> - !check [rust-tests](../../../../src-tauri/src/services/proxy/contract/tests.rs)
>   - !case `listeners_validate_enabled_ports_only_for_conflicts`
>
> - !check [rust-tests](../../../../src-tauri/src/services/proxy/runtime/tests.rs)
>   - !case `listener_binding_skips_disabled_ports_and_rolls_back_on_conflict`
>   - !case `mixed_routes_preserve_distinct_http_and_socks_request_ports`
>
> - !check [rust-tests](../../../../src-tauri/src/services/proxy/http/tests.rs)
>   - !case `absolute_form_streams_body_and_keeps_proxy_credentials_local`
>   - !case `connect_preserves_buffered_bytes_and_relays_both_ways`
>   - !case `rejects_missing_auth_and_invalid_target_before_dialing`
>
> - !check [rust-tests](../../../../src-tauri/src/services/proxy/repository/tests.rs)
>   - !case `legacy_storage_retains_socks_port_and_defaults_new_listeners_off`
>
> - !check [rust-tests](../../../../src-tauri/src/services/hosts/transfer/tests.rs)
>   - !case `one_host_round_trip_includes_dependencies_and_remaps_all_relationships_without_secrets`

## Route matching

All listeners use the same route selection and miss policy. SSH destinations
retain domain names until `direct-tcpip`; no hosts file or DNS settings change.
Matching order is fixed:

1. exact domain and a matching port selector;
2. exact domain, any port;
3. longest `*.example.com` wildcard and a matching port selector;
4. longest wildcard, any port;
5. longest CIDR prefix and a matching port selector;
6. longest CIDR, any port;
7. the group's miss policy.

Wildcards are limited to the `*.example.com` form. `example.com` does not match
its subdomains. Regular expressions are not accepted. The editor accepts a
single port, a comma-separated list, or inclusive ranges such as
`80, 443, 8000-8010`. Empty means any port. Each rule accepts up to 64 entries
with ports in `1–65535`. For equally specific hosts, a single-port rule wins
over a list or range; ties keep the existing route order.

The API accepts legacy `matchPort` or `matchPorts` (an array of numbers and
`{start, end}` objects), not both when the array is nonempty. A match sends the
configured `targetHost` to the SSH server. Set `targetPort` to override the
requested port; omit it or pass `null` to keep the requested port. Existing
routes retain their configured target port.

The miss policy is `direct`, `remote` or `reject`; `direct` is the default.
`remote` preserves the original domain for SSH resolution. `reject` returns a
connection-refused SOCKS reply or HTTP `403`. A `dedicated` route owns a separate
local SOCKS5 listener. Dedicated listen
fields accept bindable IP addresses only. If a user enters a hostname, the
client may resolve it to a local address and show the final connectable address.


<a id="rule-socks-route-matching"></a>

> !rule-id `socks-route-matching`
>
> Choose routes in the documented host and port order, validate bounded port lists and ranges, and retain requested ports unless a target override is set.
>
> - !check [rust-tests](../../../../src-tauri/src/services/proxy/socks/tests.rs)
>   - !case `priority_is_fixed_and_longest_wildcard_wins`
>   - !case `lists_and_ranges_match_with_single_port_overrides_and_any_port_fallback`
>   - !case `most_specific_host_prefix_wins_within_the_port_class`
>
> - !check [rust-tests](../../../../src-tauri/src/services/proxy/contract/tests.rs)
>   - !case `route_ports_preserve_legacy_json_and_validate_new_selectors`
>
> - !check [rust-tests](../../../../src-tauri/src/services/proxy/runtime/tests.rs)
>   - !case `mixed_routes_preserve_distinct_http_and_socks_request_ports`
>
> - !check [web-tests](../../../../tests/features/forwarding/components/proxy.test.tsx)
>   - !case `edits a legacy proxy route into a port list and preserves requested ports`

## Runtime and observation

Starting a group establishes its SSH transport, all enabled group listeners and
any dedicated listeners. A bind failure leaves none of the group listeners
active. Runtime snapshots expose `socksEndpoint`, `httpEndpoint` and
`mixedEndpoint`; disabled listeners have no endpoint. Stopping the group, disconnecting its SSH session,
revoking the owning plugin generation or quitting the application closes the
listeners and all active connections. A group revision change is rejected while
the group is running. A manual stop or explicit disconnect pauses automatic
startup; an unexpected transport close may be retried only when the group's
retry option is enabled.

Connection records expose source, matched rule, target, byte counts, start time
and status. The API can list and close active connections. Raw SSH handles,
stored credentials and authentication verifier material are never exposed.

## TUN adapters

TUN is an optional traffic adapter rather than part of the core proxy runtime.
The host owns groups, rules, miss policy, SSH sessions, authorization, status and
connection observation. The adapter owns the platform TUN device, routes, DNS
integration and a user-space TCP/IP stack, and forwards traffic to the group's
local SOCKS5 or Mixed endpoint using SOCKS5. TUN prefers the dedicated group
SOCKS5 port and falls back to Mixed; an HTTP-only group cannot attach.

A TUN session is bound to one host or proxy group. Switching host or group
requires re-enabling the adapter. DNS modes are:

- `system`: DNS is not intercepted; only IP/CIDR rules can match.
- `synthetic`: matching domains receive synthetic addresses and the original
  domain is restored before the connection enters the SOCKS5 listener.
- `custom`: a configured upstream DNS service is used after explicit risk
  confirmation.

The first release forwards TCP. UDP may be direct or rejected; it must not be
presented as remote forwarding. A helper may be bundled with an adapter and
must be installed and authorized explicitly. Discovery of a `trafficAdapters`
manifest contribution does not grant execution permission. Once installed and
authorized, the grant lasts until the helper publisher/signature identity
changes or the user revokes it.

The helper owns an independent watchdog. If the host or adapter exits
unexpectedly, it removes routes, DNS changes and the virtual interface. If
cleanup fails, the UI must report residual state and offer a repair path.

## Permissions and API

The experimental API is discoverable through `api.describe`:

| Namespace | Permission |
| --- | --- |
| `proxy.groups.*` | `proxy.read` / `proxy.write` |
| `proxy.routes.*` | `proxy.read` / `proxy.write` |
| `proxy.runtime.*` | `proxy.read` / `proxy.write` |
| `proxy.connections.*` | `proxy.read` / `proxy.write` |
| `proxy.tun.attach` | `proxy.tun` |

Every write rechecks the original window/document, runtime lease, revision and
cancellation state. `proxy.tun.attach` returns only the current local SOCKS5
endpoint, one-time authentication information, a route snapshot and revision;
it never returns an SSH handle or raw stored credentials.

## Import and export

Host migration uses `tunnelde-hosts` version 2 when proxy groups or routes are
present. Version 1 documents continue to import. A document without proxy data
is exported as version 1. Version 2 includes proxy groups and routes, remaps
host and group identities on import, and excludes plaintext passwords, SSH
handles and runtime sessions. Enabled flags and port numbers round-trip. Older
stored groups and version 2 documents without the new fields keep their
original SOCKS5 `listenPort` enabled; HTTP and Mixed remain off. Password verifier material travels only inside the
existing authenticated encrypted envelope. A plain export omits it. A
password-protected export keeps its existing authenticated encrypted envelope.
A password-authenticated group imported without verifier material remains a
stopped configuration until the user supplies a password; automatic startup
does not bypass that requirement.
