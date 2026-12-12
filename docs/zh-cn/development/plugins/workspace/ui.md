# 可信前端插件

[English](../../../../en-us/development/plugins/workspace/ui.md) · [扩展架构](../runtime/extension-architecture.md)

实验性 UI SDK 独立于 RPC 的 `apiVersion: 1` 进行版本管理。
`extensions.describe().frontend` 返回其版本、信任模型、组件和限制。
市场 SDK 提供 `tunnelde-ui.d.mts`，从宿主公开契约生成，不暴露内部状态仓库或组件源码路径。

前端命令也可以贡献[主机菜单操作](../hosts/host-menu.md)。

## 契约文件分类

公开类型位于 `src/lib/extensions/contracts/<领域>/`，运行资源、公共组件、搜索、
前端生命周期、工作台、文件、终端、历史和转发分别管理自己的声明。实现及内部状态仓库不放入
公开契约目录。既有 `uiSdkContract.ts` 仅保留兼容类型导出，内部使用方直接引用领域文件。

市场 SDK 将同一依赖图镜像到 `sdk/ui/<领域>/*.d.mts`。原有 `tunnelde-ui.mjs`
类型导入仍可使用，也可直接引用 `sdk/ui/terminal/surface.mjs` 等领域入口。
这些只是类型声明，并非新增的运行模块；激活时仍由宿主传入 SDK 实例。

同步检查覆盖每个可达公开文件，拒绝私有类型或运行时代码导入、循环依赖、未导出的契约
和遗留生成文件。历史类型样例验证旧入口与领域声明的双向赋值兼容性，并明确检查
新增实验性目标带来的联合类型扩展；历史样例保持原样。UI SDK 仍为实验性 0.1.0，
不将其提升为稳定，也不改变 RPC 方法名。


<a id="rule-ui-sdk-imports"></a>

> !rule-id `ui-sdk-imports`
>
> !evidence [检查与验收依据](../../../../en-us/development/plugins/workspace/ui.md#rule-ui-sdk-imports)

## 宿主渲染视图刷新

声明式 JSON 视图可在根对象返回 `refreshIntervalMs`，请求仅在视图可见时定期刷新。
宿主接受 5,000 至 120,000 毫秒的整数间隔；缺失或无效值会关闭轮询。视图隐藏或卸载时
宿主会取消计时器，并等待每次刷新结束后再安排下一次。表单操作可设置
`refreshOnSuccess: true`，在命令成功后重新加载视图。这两个字段均为可选；旧版宿主会忽略它们，
并保留手动刷新控件。

<a id="rule-plugin-view-refresh"></a>

> !rule-id `plugin-view-refresh`
>
> !evidence [检查与验收依据](../../../../en-us/development/plugins/workspace/ui.md#rule-plugin-view-refresh)

## 清单和模块

纯前端插件不需要 Node。既有 Node、WASM 和声明式插件也可以增加相同的 `frontend`
声明，保留原后端；组合运行时仅对前端处理的命令增加 `frontend: true`。

```json
{
  "id": "custom-view",
  "name": "Custom view",
  "version": "1.0.0",
  "apiVersion": 1,
  "runtime": "frontend",
  "frontend": { "entry": "ui/index.mjs", "sdk": "^0.1.0" },
  "permissions": ["ui.trusted"],
  "commands": [{ "id": "hello", "title": "Hello" }],
  "views": [{ "id": "main", "title": "Custom view", "kind": "component" }]
}
```

`ui/index.mjs` 导出 `activate(context)`，只能注册清单声明的视图和命令 ID。
激活成功后才显示视图。注册返回可重复调用的释放函数，激活可以返回可选清理函数。

```js
export function activate(context) {
  const React = context.sdk.react;
  const { Button } = context.sdk.components;
  function Counter() {
    const [count, setCount] = React.useState(0);
    return React.createElement(
      Button,
      {
        onClick: () => setCount((value) => value + 1),
      },
      `Count ${count}`,
    );
  }
  context.views.register("main", Counter);
  context.commands.register("hello", () => ({ text: "Hello" }));
}
```

必须使用宿主提供的 React，不要在插件中打包第二份 React、React DOM 或 JSX 运行时。
构建 JSX 时使用经典的 `React.createElement` 转换，并从 `context.sdk.react` 获取 React。
相对 ESM 导入可以加载已批准的其他 `ui/` 资源。入口使用 ASCII 字母、数字、`.`、`_`、`-`
和 `/`，以 `ui/` 开头、`.mjs` 结尾，禁止空路径段、`.` 和 `..`。

公开宿主组件包括 Button、IconButton、Field、Input、Textarea、Switch、SearchField 和
EmptyState。独立组件视图默认在 Shadow DOM 中渲染，通过 Shadow Host 继承宿主 CSS 变量。
提供者贡献默认保留宿主 DOM，以集成宿主所有的界面插槽；可通过 `isolation: "shadow"`
为提供者视图显式启用隔离；
清单视图可声明 `styles: ["index.css"]`，路径相对于插件 `ui/` 目录，并仅注入该视图的 Shadow Root。提供者视图声明样式时必须显式使用 `isolation: "shadow"`；light DOM 视图（`isolation: "none"`）不能声明隔离样式。
`isolation: "none"` 可用于依赖宿主全局 DOM/CSS 的旧视图。CSS-in-JS 应将样式插入视图的
Shadow Root；弹层和 portal 也必须使用该根。Shadow DOM 只隔离样式，不是安全沙箱，可信
JavaScript 仍可访问宿主 DOM。

## 信任与生命周期

批准提示明确说明前端代码共享宿主 JavaScript 上下文，可以绕过 SDK 包装访问 DOM 和原生桥。
这是可信代码，不是沙箱。停止后会清理宿主管理的贡献并撤销模块地址与 SDK 调用，
但无法撤销任意 DOM 修改、强制打断死循环或移除已执行的 JavaScript。
需要阻止插件执行时，可使用 `--safe-mode` 或 `--restricted-mode` 启动恢复。

宿主在同一次读取中计算包摘要并捕获资源字节，批准与摘要、运行代次绑定；修改已安装文件
需要重新批准。停止、权限变化和 WebView 销毁都会撤销本地协议地址。每个插件资源限制
32 MiB，最多 16 个所有者合计 128 MiB；快照和协议请求另有并发限制。
资源使用明确的 MIME 白名单，不提供 HTML 文档。生产 CSP 允许插件本地模块协议，
不开放任意网络脚本或 blob 脚本。

`context.resources` 管理清理和异步工作。打开模块、导入及激活各有 15 秒超时，SDK 调用
和命令有 60 秒超时。取消会及时结束等待并清理晚到资源，但不撤销原生或远端副作用。
插件应响应 `context.signal`，清理定时器、事件监听等资源。

`context.api.call` 使用既有 RPC 分发、权限、输入输出限制及异步完成后的授权检查。
前端命令仍通过既有发现和快捷键机制调用。激活及渲染错误写入软件日志；激活失败时
停止插件，组件视图提供刷新恢复入口。

引擎显示 `running` 不代表前端模块已经就绪。命令与 JSON 视图渲染会等待原生初始化
及前端激活确认，最长 15 秒，等待时不占用实例锁。每次调用绑定原运行身份；
停止、更换实例或重新打开前端模块会使未完成结果失效，即使关闭与重新激活都发生在
下一次通知处理前，也不能接受旧结果。取消一个就绪等待者不会停止其他调用者正在等待的运行。
普通视图刷新不弹出授权或 Node 设置窗口，显式交互操作仍检查授权。
既有 JSON 视图数据格式与公开 SDK 方法签名保持不变。

同一已准入运行的并发启动共享初始化和前端激活。原生启动请求尚未返回时，宿主就会
请求加载前端，握手就绪后才返回成功。完整启动采用固定的 45 秒截止，其中前端就绪
等待最长 15 秒；后来的调用者不能延长截止。取消一个启动等待者不影响其他等待者；
取消最后一个未完成等待者时，会退休此次新建的运行并等待本地进程退出。
已经运行的实例保持运行。这不代表远端或挂载资源的清理也已完成。

启动协调最多保留 64 个未完成操作、合计 256 个等待调用，每操作最多 32 个等待调用。
清理结算前保留操作容量，清理失败则隔离该操作。共享错误保留原错误代码和兼容性详情。
前端激活监听器由 bootstrap 管理，只能加载指定的已准入运行，不能批准或启动插件。

登记运行之前，宿主会重新读取安装目录中的清单，与已加载的元数据比较，并校验批准的
包内容。宿主先检查应用和 UI SDK 的版本范围、编译缺失的 WASM 模块，或准备所选的
Node 运行时，再进入激活。预检失败不会新建运行或使原授权失效。创建进程前还会再次
检查 Node 选择和系统运行时同意状态；已有的 Node 进程会直接复用，不重新探测可执行文件。

引擎初始化持有共享包读锁，安装、替换、卸载与重新扫描持有独占写锁；等待前端就绪前
会释放读锁。替换与卸载会等待本地子进程退出。重新扫描若无法确认进程退出，会保留
原引擎实例并记录失败，不会直接替换实例表。

此 SDK 提供组件视图、命令，以及显式选择的主机列表和工作台提供者。全领域服务迁移尚未完成。

界面替换及恢复流程见[界面提供者](ui-providers.md)。其余领域服务和依赖管理仍在实施。


<a id="rule-frontend-plugin-trust"></a>

> !rule-id `frontend-plugin-trust`
>
> !evidence [检查与验收依据](../../../../en-us/development/plugins/workspace/ui.md#rule-frontend-plugin-trust)

## 端口转发表现提供者

组件视图声明 `provider: "forwarding"`，并声明 `ui.trusted`、`hosts.read`、
`forwards.read` 权限，由用户在设置中选择。`props.forwarding` 仅对应原生面板
当前选择的已保存主机；动态来源主机须先保存为普通主机。公开类型位于
`contracts/forwarding/entry.ts` 与 `provider.ts`；私有桥接位于
`extensions/forwarding/`，原生组件、状态、动作和契约保留在转发领域目录。

先读取 `snapshot`，再调用 `read({ revision: snapshot.revision, offset })`。
每页最多 128 条不可变记录、65536 个 UTF-16 文本单元。保留的快照仍可读取，
动作要求主机与修订仍为当前状态。不暴露 SSH 会话 ID 或可变应用状态。
`runtimeId` 标识实际运行实例，陈旧的停止操作不能停止替代实例。

可选的 `Entries` 只能挂载一次，复用原生规则列表。省略它不会卸载宿主控制器
或编辑器。主机选择、添加/刷新、凭据和主机密钥确认、监听暴露警告、编辑、
删除确认及恢复入口仍归宿主所有。编辑时提供者保持挂载但隐藏，收到
`visible: false`。通过 `capabilities.write` 判断是否展示写操作；
`forwards.write` 会在动作、延迟确认、认证完成和最终原生提交时重新检查。
完成与错误由后续快照体现，动作不承诺远端事务回滚。

`start`、`startAll`、`stop`、`requestAdd`、`requestEdit`、`requestRemove`、
`requestDisconnect` 仅操作已有规则或打开原生控件，不接受任意端点注入。
连接采用独立后台 SSH；未交付连接对其他面板隐藏，作用域关闭时清理。
已确认连接和监听可在切换表现后保留，但属于插件运行代次，撤权时关闭。
数据库中的已保存规则保留。切换离开再切回来不会复活旧作用域。
监听资源在最终授权提交前不能转发数据。

既有稳定 RPC 方法保持不变。新增实验性提供者会扩展发现与 Manifest 目标联合
类型；穷举旧目标的代码需处理未知目标。历史样例保持原样，检查仅允许明确的
新增导出与目标联合类型扩展。可信前端与宿主共享上下文和原生桥接，这些检查
不构成对恶意 JavaScript 的沙箱。

## 组合 UI 资源生命周期

通过 `extensions.describe().frontend.resourceScopes` 或
`context.resources.child` 检查实验性子作用域能力。成员为可选，保留旧 SDK
结构实现的兼容性。在已提交的 React effect 中为面板或订阅创建作用域，并在
该 effect 清理时释放：

```js
React.useEffect(() => {
  const scope = context.resources.child?.({ limit: 8 });
  if (!scope) return; // 旧宿主需由插件明确提供兼容处理。
  const timer = setInterval(() => {
    /* 刷新当前视图 */
  }, 1000);
  scope.use(() => clearInterval(timer));
  return () => scope.dispose();
}, []);
```

子作用域继承模块取消；关闭时会关闭自己的后代，不影响兄弟作用域。移动或
隐藏保留的面板与卸载不同，只有 effect 真正结束才释放。React 开发模式重放
执行 effect 时应创建新作用域，不要复用已经取消的对象。

每个打开的子作用域占用父级一个额度。后代的工作和异步清理同时计入每一级
祖先，关闭后尚未完成的工作仍占额度；`size` 包含整个子树。取消和超时会立即
拒绝调用者，但不配合取消的操作仍须等到真实结果或失败结算后才释放额度。
迟到资源会被清理而不交付，异步清理完成前也不释放额度。超额或已关闭作用域
收到的已有资源仍会清理，并在清理期间计入额度。清理错误进入模块软件日志。
模块默认额度为 128；内部配置的作用域最多 4096。子作用域只能降低本地上限，
不能超过父级上限，后代深度最多 32。关闭的作用域不再接受新工作。

这是 JavaScript 生命周期，与 `resources.snapshot/release` 的原生所有权和
持久 runner 恢复分开。它不授予权限，不强制中断受信任代码，也不撤销远端
操作。仅关闭 UI 作用域不会停止持久任务或删除恢复记录；这些操作应使用明确
的原生生命周期与恢复接口。异步清理会被观察，但不是串行事务，也不代表进程
已经退出。

## 宿主管理的视图资源

声明 `frontend.viewLifetimes` 的宿主会在 `FrontendViewProps` 中传入可选
`resources`。每个实际挂载的普通插件视图或替代面板实例都有独立的模块子作用域。
旧宿主不传这个属性；兼容旧版时应检测能力并实现明确的降级。

```js
function View({ resources }) {
  React.useEffect(() => {
    if (!resources) return;
    const timer = setInterval(refresh, 1000);
    return resources.use(() => clearInterval(timer));
  }, [resources]);
  return React.createElement("div", null, "视图内容");
}
```

在 effect 或事件中登记资源，不要在渲染期间登记。effect 返回单项释放函数，
以处理依赖变化及 React 的 effect 重放。即使插件忘记释放，宿主也会在视图真正
卸载、渲染崩溃或运行代次退出时关闭其作用域。宿主挂载 effect 重放会分配新作用域，
关闭过的对象不会重新激活。

隐藏或移动仍保留挂载的内容会保留作用域；关闭后重新打开会创建新对象，同 ID 的
兄弟实例互不影响。更换提供者（包括一次批处理中 A → B → A）会关闭旧作用域。
更换绑定的终端、文件来源/会话、历史会话、转发主机、监控或进程会话也会更换该
提供者的生命周期；普通目录刷新及 `visible` 变化不会。只有保留实际 React 挂载
才能保留生命周期，导致实际卸载的布局操作仍会关闭作用域。

宿主仅在确认挂载后分配资源，核对准确的模块令牌、指纹和注册组件，并共享模块额度。
额度耗尽沿用错误提示与原生恢复入口，不重启兄弟视图。Workspace/Screen 的校验
在插件实际挂载后开始，原生 portal 所有者在选择和恢复过程中保留编辑器状态、
终端缓冲区和 SSH 连接。

`context.resources` 仍属于整个模块。`props.resources` 不自动接管原生句柄、
取消 RPC 传输或停止持久/后台任务。用 `run`、`acquire` 包装异步视图工作，拒绝
迟到交付并清理迟到资源；不配合取消的工作仍计入额度直到真实结算。原生资源的
退出应使用明确的所有权和恢复接口。

## 独立视图工厂（实验性）

请检查 `extensions.describe().frontend.viewFactories`。模块可以在单例
`activate(context)` 之外导出可选的 `createView(context)`。工厂获得 `sdk`、
`pluginId`、`viewId`、`signal`、`resources` 和 `api.call`，不获得命令/视图注册表或
后台任务执行器。单例工作留在 `activate`；创建或关闭视图不能重复启动或停止它。

```js
export function activate(context) {
  // 在这里注册单例命令或后台工作，不要放进 createView。
}
export function createView(context) {
  const React = context.sdk.react;
  let query = "";
  return {
    component: function View() {
      return React.createElement("div", null, context.viewId);
    },
    captureState() {
      return { query };
    },
    restoreState(state) {
      query = state.query;
    },
    dispose() {
      /* 释放视图自己的注册项 */
    },
  };
}
```

对于 Manifest 声明、但 `activate` 未注册的普通组件视图（不含 `provider` 视图），
宿主提供稳定的工厂渲染器。
已有 `views.register` 渲染器保持兼容路径。隐藏保留中的视图不会重新创建它；关闭会
中止其作用域并执行清理，重新打开则创建新实例。每个实例通过独立可撤销令牌导入已
批准的不可变资源，共享单例模块的作用域预算。每次激活最多 16 个原生视图传输实例，
全局最多 64 个；资源字节共享而非重复复制。视图令牌不能确认单例激活、上报单例激活
失败或再创建视图传输实例。关闭/替换激活会撤销所有子视图；关闭单个视图不影响兄弟
令牌和插件依赖的就绪状态。

`captureState`/`restoreState` 必须成对提供，也可以都不提供。恢复在首次渲染前完成，
请将可恢复状态放在组件外部或视图局部 store 中。快照为复制后的严格 JSON，限制为
1 MiB、10,000 个节点、深度 64。循环引用、函数、getter、类实例、稀疏数组及非有限
数值会被拒绝，不会静默截断。不要包含凭据、原生句柄或后台工作；UI 状态不是持久化
存储。异步创建/捕获/恢复有截止时间；取消后迟到的实例仍会被清理。
每个视图同时只允许一次实际捕获回调。超时后不响应取消的回调仍占用名额，直到实际
结束，重试不得并行启动另一回调。面板作用域中的工厂共用异步临时状态捕获，并等待
真实渲染提交，而非把加载占位视为就绪。这本身不启用下文所述的独立窗口渲染能力。

目前发现信息仅声明 `contexts: ["coordinator"]`、`nativeWindows: false`：此工厂和
传输能力本身**不**授权卫星窗口、不迁移提供者的原生资源，也不承诺旧渲染器的 DOM 能
跨 WebView 移动。独立窗口仍须完成下文的面板/文档私有传输及各提供者的专用网关。

视图模块的顶层代码可能随每次实例导入重新执行，请勿在顶层执行单例副作用；单例工作
只能由 `activate` 持有。这仍是受信任的进程内模块，不是 JavaScript 沙箱。

### 旧注册渲染器的隔离注册（显式 opt-in）

只在 `activate` 中调用 `context.views.register` 的旧模块，可以显式启用隔离原生呈现：

```json
"frontend": {
  "entry": "ui/index.mjs",
  "sdk": "^0.1.0",
  "legacyViewActivation": true
}
```

宿主会在子视图会话中运行 `activate`，绝不传入 singleton token。该上下文只接受对当前请求的
sidebar component view 注册；`commands.register` 会抛错，background task 和 provider slot
不存在，返回的 cleanup 绑定到该视图作用域。singleton 模块仍只在协调器激活一次。这是显式
注册契约，不是重放 singleton activation：插件不得在此模式执行命令、订阅、网络或其他单例副作用。
隔离调用只能注册所请求的视图；注册多个视图或执行单例工作的 activation 必须迁移到工厂。
不支持的旧视图或未经修改的旧视图保留在来源窗口。旧视图没有 capture/restore 契约：拒绝非
reset 的传入胶囊，支持的跨窗迁移也必须获得逐实例的明确状态丢失确认（取消保留原树及草稿）。
公开发现仍报告 `viewFactories.nativeWindows: false`。

### 原生文档绑定（宿主内部）

私有 `panel_window_plugin_view` 传输将子模块绑定到原生调用方的已注册窗口、当前文档、
精确面板代次，或一个待接收的交接 offer，绝不返回单例激活令牌。暂存绑定只在所有权
成功提交的同一事务内晋升；取消 offer 后，即使同一面板后来移到同一窗口，也不能复活
旧绑定。重载、移除、交接失败/过期和插件退役都会使精确绑定失效。不可变资源请求也按
Tauri 提供的原生 WebView 标签和当前文档校验；卫星窗口不能导入激活/协调窗口模块 URL。
其他窗口或文档不能
借用该令牌，也不能经由原始前端/提供者命令调用、确认激活或创建子实例。

已接受的副作用调用具有独立的原生执行屏障。关闭视图、取消请求、插件退役或文档重载，
都不能在实际工作结束前释放该屏障；也不能通过移除并复用面板 ID 绕过它。
请求准入发生在仍持有所有权锁时，异步工作开始前释放锁。取消会阻止迟到结果交付，
不承诺撤销已接受的副作用。

明确审查过的允许列表包含 `api.describe`、`extensions.describe` 和现有 Bus 方法。
暂存视图可调用元数据和下述逐项审查过的快照方法；Bus 快照、发现和消息消费仍要求已取得所有权。
Bus 副作用保留执行屏障；`bus.receive` 是可取消的被动等待，仍占用有界调用配额，
但不会阻止面板移动。每个实际 Bus 事务（包括等待后的出队）都按
所有权 → 插件权限 → Bus 注册表的锁顺序重新校验精确原生来源，
被冻结或退役的源视图不能消费目的视图的消息。关闭视图不会隐式退组、删除订阅或
再次激活单例；Bus 归属于获准运行的插件代次。每个运行时仍最多只有一个接收者，
后台订阅通常应留在 `activate` 中，而不是由每个视图重复启动。

原生视图白名单还包含经过审计的主机迁移与 SSH Config 导入方法：
`hosts.transfer.export/preview` 是可在 staged 阶段使用的只读快照；
`hosts.sshConfig.preview` 是保留生命周期的读取；`hosts.sshConfig.import`
和 `hosts.transfer.apply` 仅限已提交视图，并把原始窗口/文档围栏保留到最终
数据库事务和发布完成。这些调用不导出或写入凭据。

命令历史、端口转发规则/组/自动启动元数据、设置、剪贴板以及显式外部链接
属于仅限已提交视图的原生操作。每个写操作都会在真正提交前重新核对原始窗口、
文档和租约；设置发布与剪贴板系统写入会保持该围栏直到实际结算。staged
目标不能调用这些方法。远端进程终止仍不在本批白名单内，因为其 SSH 派发
目前还不能在真实效果边界完成围栏。

已提交原生视图也可使用 `hosts.write` 调用 `hosts.create/update/delete/markUsed/reorder`
与 `groups.create/update/delete`。仍复用主机服务的校验、事务、审计、SSH 名称同步与
凭据清理；暂存阶段禁止写入。实际提交前检查原文档、运行时代次、授权与取消；等待
数据库时不持有来源锁。`hosts.routes.save`／`hosts.setFields` 保留各自现有读写授权和
revision／字段 schema 校验；通用 CRUD 沿用原完整替换契约，不声称增加 CAS。
导入、凭据和创建连接不因这些方法获准而自动开放。

已提交的原生视图还可使用经过审查的工作区导航与布局方法：
`workspace.openPage/openHost/openTerminal/openFiles/openSidebar`、
`workspace.activate/close/split/move/returnSidebar`、`workspace.showQuickAccess`、
`workspace.setPaneLocked` 和 `workspace.resizeSplit/resizeSplits`。这些仍是普通的
`workspace.write` 操作，通过协调窗口的当前 store 执行，而不是重放过期的原生快照；
准入与回复时都会重新授权，并在已接受的源界面效果完成前保留发起面板的执行屏障。
暂存目标不能调用它们。打开主机、终端或文件页面不会建立 SSH 会话，也不会授予其领域
权限，只会在常规检查下导航到已有会话或已保存主机。

内部网关还逐项开放了插件自有数据方法：`storage.get/set/delete/observe`、七个
`configuration.*` 模式/CAS/备份方法，以及 `secrets.get/set/delete`。写入与所有钥匙串调用
仍要求已取得面板所有权；`storage.get/observe`、`configuration.schema/snapshot/backups`
经过明确的只读审查后允许暂存视图调用：不创建目录/文件、不迁移配置、不写默认值，也不
消费队列，使目标工厂能在渲染确认前恢复状态，而不获得写入权限。所有调用在磁盘或
钥匙串实际工作结束前持续保留执行屏障，并沿用协调窗口的
插件身份、权限、代次和配置 revision 校验；不会获得其他插件的数据或 SSH 凭据。
配置等待阻塞线程结束，钥匙串等待有界凭据工作线程，KV 在原有串行锁内等待文件操作；
不会通过嵌套超时在实际工作尚未结束时释放外层屏障。取消只抑制回复，不撤销已接受的
磁盘/钥匙串副作用。存储位置迁移与恢复确认 API 不因前缀相同而自动开放，仍需单独接入
来源窗口和实际工作生命周期。

挂载配置、状态和托管操作也按方法逐项开放：14 个共享规则/组配置方法、连接与操作的
状态/观察/取消，以及 15 个托管连接/启停/删除提交方法。暂存视图只允许明确审查过的快照/
校验查询：规则 snapshot/list/get/validate/export/importPreview、组 list/get/validate、
连接 list/get 和操作 list/get；写入、观察和提交仍要求已取得所有权。
配置等待有界工作线程并保留 revision 校验；观察等待最多五秒，期间保留屏障。
操作提交的屏障持续到计划准备和回执发布结束，**不是**宿主持有的整个后台操作周期。
后续步骤归属于获准插件代次，每步校验权限，并由共享操作注册表报告进度；移动或关闭
视图不应断开挂载组的专用连接。另逐项开放已取得所有权的
`mounts.paths.local.validate` 与 `mounts.paths.conflicts`；私有工作屏障沿嵌套 Budget
工作线程传递，持续到实际线程和未接收结果的清理结束。慢 FUSE 文件系统查询即使超时，
也不能提前释放面板迁移屏障；取消仍阻止结果交付。其他资源调用需要分别审查；
下述远端目录查询和强制卸载确认分别接入，不隐式开放依赖说明或旧一次性挂载。

`mounts.paths.local.pick` 同样只允许已取得所有权的视图调用。macOS/Linux 的系统目录
选择器绑定到发起调用的精确原生窗口，入队、UI 准入和结果交付时校验权限、请求和文档；
父窗口句柄无效即失败，不回退到隐藏主窗口。每个窗口最多一个未结束的系统选择器，全局
最多 16 个，并与插件确认框共用模态通道。调用超时、取消或插件退役后，系统回调仍持有
原预约和工作屏障；对话框真正结束前不能销毁已空的卫星窗口。取消不强行关闭已经准入的
系统选择器，用户仍可正常取消；过期结果不会交付。Windows 的盘符确认仍使用原文档的
UI 队列。

`mounts.dependencies.get` 与 `mounts.dependencies.refresh` 仅允许已取得所有权的视图
调用，不作为暂存阶段的纯快照：它们会检查本机路径并可能执行 SSHFS 帮助命令。
有界异步任务和阻塞任务持有实际工作屏障，持续到文件系统检查及子进程清理完成；
帮助探测超时或输出异常时，先终止并等待子进程退出，再释放工作占用。取消结果交付
不会提前释放容量或面板迁移屏障。结果结构不变，繁忙及失败有明确错误；不会安装
驱动，也不会自动批准系统权限。

宿主的视图客户端只使用该封闭网关，先保留取消票据再派发请求；文档退出时取消未完成
调用，并清理迟到的视图附件。模块 URL 按相对路径的每个段分别编码，
不需要伪造激活令牌，也不创建第二个前端运行时。

内部 `registerAdapter` 网关仅允许协调窗口调用，重新校验当前运行的普通侧栏贡献和
`allowFloating`，只在私有窗口快照发布封闭的模块/显示描述，不发布激活令牌、指纹、权限
或文档身份；仅有 `plugin:` 前缀不表示支持迁移。前端只提供当前精确工厂渲染器或显式
opt-in 的隔离旧注册候选，不把未经修改的旧 `views.register` 渲染器、提供者或其他位置当作原生适配器。同一模块注册是幂等的，
替换前必须先退役。显式撤销要求精确运行时、代次和准入 revision，迟到的清理不能撤销新实例，
包括同一运行时内重新打开的模块；revision 是过期检测标记，不是持有即授权的凭据。
激活关闭/替换或插件退役会取消准入和待处理交接，以新的面板代次清除旧草稿，
但不会提前释放未结束副作用的执行屏障，新准入必须等待其结束。尚未接受的界面操作预留
会被取消，已接受的界面操作保留屏障，并允许原精确文档在面板代次变化后完成收尾。

生产协调器现会先同步这些显式工厂准入，再发布窗口快照。主窗普通侧栏和卫星窗口
从首次挂载开始都使用同一个 `NativePluginPanel`、原生作用域客户端和 `createView`
加载器，不在移动后偷偷替换渲染器。暂存目标先恢复真实工厂草稿，再确认渲染；提交
保留同一棵树、控制器和附件。准入退役会拒绝就绪并移除旧树；若面板原在卫星窗口，
原生层将不可再渲染的租约回收至主窗，避免留下无法正常关闭的空卫星窗口。
这些面板只投影外观、语言和平台，模型发布者绑定准入 revision；插件业务数据仍走
各自获准 API。卫星窗口用已批准的显示描述取标题，不填充可写插件 store。
卸载现在把拥有所有权的挂载注册表锁交给有界事务 worker，而非只分离辅助进程。
精确挂载 UUID、所有者和 generation 一直锁定到实际卸载、辅助进程终止回收以及
所属 SSHFS/桥接任务清理完成。存在性及挂载身份探测结束后、效果准入前，worker
重新检查原生视图/文档、原请求 invocation 和运行时策略。准入前取消或撤权不动原挂载；
准入后取消只停止结果投递，不允许后续卸载、接管或替换抢在清理前执行。
Windows 卷锁保留到清理完成，同步卷控制放在有界 blocking worker；Unix 卸载辅助进程
在整个事务内直接等待，两个输出流均有上限，超时/失败显式终止并回收。
Linux 仅在首选程序不存在时尝试后备程序；辅助进程失败仍须新探测成功确认挂载不存在
才能视为已经卸载。文件系统/进程 I/O 不持有权限、invocation 或原生窗口锁，
只持有挂载注册表的事务锁。

macOS 的挂载表存在性探测也使用有界系统辅助进程 worker。两个输出流均有上限；
超时、管道异常或输出过多时，必须终止并回收子进程后才能释放继承的实际工作屏障。
取消结果投递不释放仍在工作的容量；探测失败不能据此判断挂载已消失。
单独审查开放的 `mounts.runtime.requestForceUnmount` 仅允许已提交视图调用；
危险确认保留 `mounts.write` 和精确原文档、调用身份，默认取消，绑定规则、组、revision、
运行实例及会话。宿主事务在实际副作用准入时原子提交停止意图，组锁和注册表事务锁保留
至辅助进程、SSHFS 子进程及桥接清理结束。准入后取消不能提前释放锁或触发自动重挂。
这不隐式开放其他原生视图 API。

不提供 capture/restore 的工厂每次迁移或关闭卫星窗口并返回时，都在来源文档显示
明确的状态丢失确认，默认聚焦取消。关闭、替换、取消请求或渲染器退役都拒绝重置。
询问期间持有精确原生交互屏障；同意仅重试该工厂实例，并传递显式 `reset: true`
标记，不用空胶囊冒充草稿已保留。新实例不调用恢复，并丢弃旧 DOM/光标偏移。
取消保留原树和草稿，确认前不创建空目标窗口。普通检查点不弹确认、不静默重置；
真实捕获失败、超时或状态过大不会降级为重置。多个无捕获子视图会汇总，真实错误优先。
没有 `createView` 的旧注册渲染器可使用上述显式 opt-in 隔离注册路径；未经 opt-in 的旧视图
仍不支持跨窗迁移，原视图保留在原处。

这还不是公开的独立窗口渲染能力。允许列表是显式的，不根据只读权限或 get/list 命名
推断安全性。完整资源 RPC、提供者句柄、原窗口对话框和其余普通页面适配/验收仍需完成；
这些路径完成接入和验证前，仍保持 `nativeWindows: false`，不提前宣称支持。

### 原生视图的远端挂载目录查询

`mounts.paths.remote.browse` / `mounts.paths.remote.resolve` 仅允许已提交视图调用，
不是可在暂存视图中执行的快照读取。查询固定原挂载组、主机、连接身份和实际 SSH 句柄，
不会跟随重连切换至其他连接。Windows 规范盘符别名从 `C:/...` 统一到挂载命名空间
`/C:/...`，不猜测盘符相对路径。每个 SFTP 请求之间及清理结束后重新检查原文档、插件权限
和调用有效期，resolve 分支同样检查。Windows 选盘也在确认及最终文件系统校验中保留
`mounts.write` 权限要求。

查询使用独立 SFTP 通道，最多 4 个活动工作器、8 个等待或退役中的通道。15 秒响应超时
或调用取消不代表通道已经回收；延迟确认的 OPEN、SFTP 库内部流和桥接任务持有原生
操作屏障，直到实际清理完毕。发送 CLOSE 时同时排空接收队列，避免读写队列
均满导致相互等待。不以断开整个 SSH 连接代替通道清理。
目录最多读取 65,536 条、保留 8 MiB 字符串（包含重复的规范父路径），单页最多 128 条、
512 KiB JSON；`nextOffset` 按实际返回条数推进。超大目录明确报错，不静默丢条目。
若服务端不确认关闭，则保留有界通道名额直到父会话结束。
临时 SSH 依赖补丁及关闭确认回归见 `src-tauri/vendor/russh/TUNNELDE-PATCH.md`。

上述支持不代表全部资源 API 或原生窗体已完成；`nativeWindows: false` 保持不变。

### 宿主渲染的 JSON 视图所有权

`DeclarativePluginView` 通过显式服务和插槽共用原有标题、文本、表格、表单及领域块展示，
不导入插件激活、授权确认、剪贴板或原生 IPC 所有者。`createDeclarativeViewOwner` 将渲染
和表单执行固定到捕获的插件运行实例及私有的规范化展示代次。表单请求只传表单和动作
ID，不传命令名；所有者解析命令、筛选字段、检查输入上限，并在授权确认后重新校验。
替换展示会取消等待中的 UI 请求并拒绝迟到结果，不宣称已派发的插件副作用被回滚。
主面板协调器现安装进程级所有者注册表，在面板正文临时卸载期间保留已展示代次，并在
插件运行实例停止、重启或卸载时立即退役空闲所有者；获取过程绝不激活插件。未安装协调器
的独立调用方仍以最后一个租约释放为退役边界。草稿和结果继续只属于临时面板状态，不写入
所有者注册表。原生 JSON 展示现使用独立封闭描述与传输链路。侧栏 `kind: "blocks"` 贡献只由主协调器按
精确插件运行实例、代次和面板租约准入；卫星窗口不会收到模块、激活、权限或 SDK 身份。
打开时绑定文档/租约范围内的附件，渲染和声明命令均复核当前运行实例；暂存视图可读取宿主
投影但不能执行副作用，关闭或销毁会退役附件。因此宿主渲染 JSON 不再需要伪造前端工厂。
这仍是内部显式适配：密码草稿、完整聊天/挂载生命周期、任意旧注册 React 闭包及剩余资源
RPC 验收尚未完成。冻结公共 v1 与 `nativeWindows: false` 不变。
