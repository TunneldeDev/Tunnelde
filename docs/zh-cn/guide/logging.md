# 本地日志与诊断

Tunnelde 将应用诊断日志写入配置的“日志”存储目录，按天轮转，文件名为
`YYYY-MM-DD.tunnelde.jsonl.log`。输出面板读取这些文件，显示带颜色的可读日志；磁盘上保留
JSON Lines 格式，方便工具分析。通过底栏“输出”或命令面板打开可停靠的下面板，在其操作菜单中
打开原始日志或日志目录。清空面板显示不会删除本地日志文件。

诊断日志记录级别、领域和技术上下文；操作历史记录有数量上限的操作及不透明对象 ID。
两者都不应包含密码、密钥、认证头、文档正文或终端输入。

`log.file` 中的构建机路径表示构建应用时所用依赖的源码位置，不表示用户电脑必须有这个目录。
保留这些源码位置有助于定位问题；排查实际故障时应打开本地应用日志。

## 按错误编号查找

1. 在错误提示中打开 **详情**，选择 **复制详情**。详情包含错误编号、失败操作以及可用的应用源码位置。
2. 打开 **输出**，选择 **应用** 或 **全部**，在搜索框中粘贴错误编号。必要时清除其他筛选条件。
   如事件来自之前的日期，可在轮转后的日志文件中搜索 `event_id`。
3. 如果输出标有 **未保存**，或提示无法写入日志，请在重启前复制详情。宿主进程和每个 WebView
   各保留最近最多 100 条结构化故障，内存记录不会跨重启保留。输出独立读取诊断日志和操作历史，
   一路读取失败不影响另一路。面板近期记录最多显示 2,000 行，并受总大小限制。

错误详情只保存在本机，不包含任意异常原文、原始负载或参数。其他插件或子系统主动写入的日志
并不等同于这类脱敏详情；分享前请先检查内容。

## 内置功能

原生模块可调用 `crate::diagnostics::write(LogOrigin::Native, LogEntry { ... })`。
已有 `tracing` 事件继续使用同一本地写入器。前端从 `src/lib/diagnostics.ts` 导入
`writeLog(domain, entry)` 主动写入已确认安全的内容，或在失败边界使用
`reportError(domain, operation, error)`。`logs_write` 仍是主动日志接口；
独立的 `diagnostics_report` 接口校验并记录主窗口及已注册独立窗口的安全错误记录。

```ts
await writeLog("files", {
  level: "warn",
  message: "Listing did not complete",
  operation: "list",
  requestId: "request-123",
  fields: { attempt: 2, status: 403 },
});
```

## 插件 API

经过批准、正在运行且拥有 `log` 权限的插件可调用现有 `log` 宿主方法。
SDK 保留 `host.log(message, level)`，并增加选项对象重载：

```js
await host.log("Connection failed", {
  level: "error",
  domain: "connection",
  operation: "connect",
  requestId: "request-123",
  fields: { status: 403, attempt: 2 },
});
```

`log` 方法具有[冻结的 v1 契约](../../../tests/fixtures/plugin-compat/logging-v1.json)，
可通过 `host.describe()` 发现。message/level 调用自 0.21.0 起提供；结构化选项及按指定级别
写入的行为需要 0.33.0-beta.5 或更新宿主。旧宿主可能忽略新增选项；依赖这些语义前应检查
契约，或设置相应的 `engines.tunnelde` 版本范围。`since` 表示方法首次可用版本，
不表示所有选项或稳定承诺的引入时间。级别包括 `trace`、`debug`、`info`（默认）、
`warn`、`error`，同时接受对应大写和 `warning`。无效级别会被拒绝。
指定级别就是事件实际写入和原生过滤使用的级别。WASM 现有数字日志 ABI 保持不变。

插件 ID 和运行代次由宿主提供。领域为 `plugins.<插件 ID>.<domain>`，默认领域后缀为
`application`，因此参数不能冒充其他插件。审批、权限和运行代次撤销检查继续生效。
该接口不允许插件指定日志文件路径，也不提供任意读取应用日志的能力。

message 的 UTF-8 长度最多 16 KiB。domain、operation、requestId 为可选的非空 ASCII 标识符，
最多 128 字节，仅允许字母、数字、`.`、`_`、`-`、`:`。fields 是 JSON 对象，脱敏前最多 16 KiB、
最多访问 256 个节点（包括根节点）、根节点下最多四层嵌套；包括嵌套对象在内的键使用
同样的字符范围，最多 64 字节。domain、operation、requestId 也接受 null，表示未提供；
message、level、fields 不接受 null。未知的顶层字段会被忽略。结构描述检查类型与字符数，
UTF-8 字节配额、嵌套键、深度和节点数由运行时另外校验。
控制字符被替换为空格。系统递归隐藏类似凭据的字段值，并移除结构化 HTTP/SOCKS URL 字符串的
用户信息、查询串和片段。任意文本和 URL 路径中的秘密无法可靠识别，调用方必须避免写入。
上下文字段保留在嵌套区域，不能覆盖宿主级别、身份或分类。

输出面板支持 `@domain:`、`@plugin:`、`@level:`、`@source:` 筛选和漏斗预设。
操作及请求 ID 也可以在消息中搜索。写入返回 null 表示宿主已接受事件，
仍受 `TUNNELDE_LOG` 过滤影响，默认值为 `info,tunnelde_lib=debug`。
有界非阻塞写入器在过载时可能丢弃日志；这是诊断记录接口，不能用作持久审计事务，
也不保证返回成功时事件已经同步到磁盘。
该方法不为调用方订阅事件，也不将本地 JSONL 记录布局承诺为稳定协议。格式错误返回
`plugin.api.invalid:log`；字节、标识符或上下文限制返回 `logs.invalid:<字段>`，
两者的 JSON-RPC 代码均为 `-32000`。公共参数对象或总请求大小校验使用 `-32602`，
授权错误使用 `-32001`。除契约列出的 `knownErrors` 外，调用方也必须处理未知错误。

插件还可独立申请实验权限 `logs.read`，读取持久化诊断及操作日志的结构化分页，包括其他插件的
记录。此敏感授权与写日志分离。SDK 提供绑定 owner、可取消的增量订阅，并明确报告轮转和截断缺口。
限额与生命周期参见[日志读取 API](../development/plugins/services/logging.md)。
