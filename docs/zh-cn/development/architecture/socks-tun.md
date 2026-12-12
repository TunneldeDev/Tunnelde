# SOCKS5 域名转发与 TUN 插件

[English](../../../en-us/development/architecture/socks-tun.md)

## 协议边界

代理组所有已启用的本地监听共用一条已认证的 SSH 连接：SOCKS5（`listenPort` /
`socksEnabled`）、HTTP（`httpPort` / `httpEnabled`）和混合（`mixedPort` /
`mixedEnabled`）。三个入口各有端口号和开关，共用监听 IP 和组认证。至少启用一个端口，
且已启用的端口号不得重复。界面新建组默认监听回环地址且无认证，只开启混合端口 `7890`，
SOCKS5 `7898` 和 HTTP `7899` 默认关闭。混合端口通过首字节识别 SOCKS5，其余按 HTTP 处理。

SOCKS5 支持 IPv4、IPv6 和域名目标的 TCP `CONNECT`；`BIND` 和 `UDP ASSOCIATE` 返回
SOCKS 错误。HTTP 接受 HTTP/1.0 和 HTTP/1.1 中以 `http://` 开头的完整 URL 请求，也支持
HTTPS 和其他 TCP 流量的 `CONNECT` 隧道。普通 HTTP 每条客户端连接处理一条请求，流式
传输请求和响应正文。上游 `Host` 以请求 URI 为准，代理凭据和逐跳头不会转发给上游。

非回环监听必须启用用户名密码认证，界面和运行时都会显示暴露警告。SOCKS5 使用协议内
的用户名密码认证；HTTP 使用 Basic `Proxy-Authorization`，凭据缺失或无效时返回 `407`。
握手、请求头大小、连接建立、空闲时间、并发连接和规则数量均有上限。核心监听运行在应用
的 Rust/Tokio 进程内。

<a id="rule-proxy-listeners"></a>

> !rule-id `proxy-listeners`
>
> !evidence [检查与验收依据](../../../en-us/development/architecture/socks-tun.md#rule-proxy-listeners)

## 规则匹配

所有监听共用规则和未命中策略。经 SSH 转发的域名由 `direct-tcpip` 原样交给远端解析，
不会修改 hosts 或系统 DNS。规则优先级固定为：

1. 精确域名且端口匹配；
2. 精确域名、任意端口；
3. 最长 `*.example.com` 通配符且端口匹配；
4. 最长通配符、任意端口；
5. 最长 CIDR 前缀且端口匹配；
6. 最长 CIDR、任意端口；
7. 组级未命中策略。

通配符只支持 `*.example.com` 形式，`example.com` 不匹配子域，不支持正则。编辑器接受
单个端口、逗号分隔的列表或包含两端的范围，例如 `80, 443, 8000-8010`，留空则匹配任意端口。
每条规则最多 64 项，端口须在 `1–65535` 之间。主机匹配条件同样具体时，单端口规则优先于
列表或范围规则，同级沿用已有的规则顺序。

API 接受旧的 `matchPort` 或 `matchPorts`（由数字和 `{start, end}` 对象组成的数组）；数组
非空时不能同时设置两者。命中后由 SSH 连接到配置的 `targetHost`。设置 `targetPort` 可以
覆盖请求端口；省略或传入 `null` 则沿用请求端口。已有规则保留已配置的远端端口。

未命中策略为 `direct`、
`remote` 或 `reject`，默认 `direct`；`remote` 保留原域名交给 SSH 解析，`reject`
返回 SOCKS 拒绝回复或 HTTP `403`。

`dedicated` 规则使用独立本地 SOCKS5 监听端口。
独立监听字段只接受可绑定 IP；输入域名时，客户端可将其解析为本地地址并显示最终可
连接地址。


<a id="rule-socks-route-matching"></a>

> !rule-id `socks-route-matching`
>
> !evidence [检查与验收依据](../../../en-us/development/architecture/socks-tun.md#rule-socks-route-matching)

## 运行时与观测

启动代理组会建立 SSH 连接、全部已启用的组监听端口及所有独立监听端口。绑定失败时不会
留下部分监听。运行时通过 `socksEndpoint`、`httpEndpoint` 和 `mixedEndpoint` 返回各入口地址，
关闭的入口没有地址。停止组、断开 SSH、撤销
插件运行代次或退出应用时，会关闭监听及活动连接。运行中的组修改 revision 会被拒绝。
手动停止或显式断开会使自动启动保持暂停；只有启用重试选项时，SSH 连接意外关闭才会
自动重连。

连接记录包含来源、匹配规则、目标、字节数、开始时间和状态。API 可列出并主动关闭
连接；SSH 句柄、已保存凭据和认证校验材料不会暴露。

## TUN 插件

TUN 是可选流量适配器，不属于本体代理运行时。宿主负责代理组、规则、未命中策略、
SSH 会话、授权、状态和连接观测；插件负责各平台 TUN 设备、路由、DNS 适配和用户态
TCP/IP 栈，并通过 SOCKS5 协议接入组的本地端口。TUN 优先使用 SOCKS5 端口，未开启时
使用混合端口；只开启 HTTP 的组不能接入 TUN。

一个 TUN 会话绑定一个主机或代理组；切换主机或组必须重新启用。DNS 模式包括：

- `system`：不接管 DNS，只支持 IP/CIDR 规则。
- `synthetic`：为匹配域名分配虚拟地址，连接前恢复原域名并交给 SOCKS5。
- `custom`：在用户明确确认风险后使用配置的上游 DNS。

首版只转发 TCP。UDP 只能直连或拒绝，不能伪装成远端转发。插件可携带自有 helper，
但必须显式安装和授权；发现 `trafficAdapters` 清单贡献不授予执行权限。授权在 helper
发布者/签名身份变化或用户主动撤销时失效。

helper 持有独立看门狗。宿主或插件异常退出时，它负责撤销路由、DNS 和虚拟网卡；
清理失败时，界面必须显示残留状态和修复入口。

## 权限与 API

实验性 API 可通过 `api.describe` 发现：

| 命名空间 | 权限 |
| --- | --- |
| `proxy.groups.*` | `proxy.read` / `proxy.write` |
| `proxy.routes.*` | `proxy.read` / `proxy.write` |
| `proxy.runtime.*` | `proxy.read` / `proxy.write` |
| `proxy.connections.*` | `proxy.read` / `proxy.write` |
| `proxy.tun.attach` | `proxy.tun` |

所有写操作都会重新检查原窗口/文档、运行时租约、revision 和取消状态。
`proxy.tun.attach` 只返回当前本地 SOCKS5 端点、一次性认证信息、规则快照和 revision，
不返回 SSH 句柄或原始存储凭据。

## 导入导出

存在代理组或规则时，主机迁移使用 `tunnelde-hosts` 第 2 版；继续导入第 1 版。没有
代理数据时仍导出第 1 版。第 2 版包含代理组和规则，导入时重新映射主机与组身份，并
排除明文密码、SSH 句柄和运行时会话。迁移保留各端口号及其开关状态。缺少新增字段的旧
存储记录和第 2 版文档仍使用原 `listenPort` 启用 SOCKS5，关闭 HTTP 和混合端口。认证校验材料只存在于现有认证加密信封中；普通
导出不包含它。密码保护的导出继续使用现有认证加密信封。导入后缺少认证校验材料的密码组
保持停止状态，直到用户重新设置密码；自动启动不会绕过此要求。
