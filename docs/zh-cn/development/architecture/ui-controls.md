# 公共 UI 控件

交互控件优先使用 `src/components/ui/` 中的封装，不在业务页面重复实现控件和
尺寸规则。已有 `Button`、`IconButton`、`Input`、`Textarea`、`Select`、
`SearchField`、`Switch`、`Field`、菜单和对话框等基础组件。组合这些基础组件，
而不是为所有语义 HTML 元素额外套一层。

`Select` 在绘制之前测量列表和底部操作。弹层保持在视口内，下方放不下时优先使用空间
更大的一侧，高亮选项滚动到可见区域。长标签在视觉上省略，保留完整的无障碍文本。

`Segmented` 仅让已选单选项参与 Tab 顺序。Tab 与 Shift+Tab 进入已选项，再移到
相邻控件。右键/下键和左键/上键按显示顺序选中并聚焦下一项或上一项，在两端循环。
换行或滚动表单中的屏外选项在获得焦点时滚动到可见位置，控件尺寸保持稳定。
已处理的按键、修饰键组合和 IME 组合输入期间不改变选择。空格与点击保留按钮激活语义，遵循禁用
fieldset 与表单提交行为。主机协议、SSH 密钥来源和 RDP 分辨率模式共用此控件。

`layout/Disclosure` 统一可展开区域的标题和状态摘要，保留原生键盘操作。界面
提供者设置默认折叠，筛选设置时自动展开；摘要显示自定义及不可用的选择数量。
展开区域不会启动插件或保存选择。

`Switch` 位于 `form/Switch.tsx`（`form/Field.tsx` 保留兼容导出），支持原生按钮
属性、`ref`、`className` 和 `style`；受控状态、角色及按钮类型由组件统一管理。
带解释文字的设置使用 `SwitchRow`，统一关联标题和可选说明，并在窄空间中让文字
换行、保持开关尺寸。单独使用的开关同样不会被 flex 布局压缩。

可以在局部作用域通过 CSS 属性自定义：

- `--td-switch-width`、`--td-switch-height`（默认 32px、18px；宽度不得小于
  高度，高度需大于 6px），滑块尺寸与移动距离自动跟随。
- `--td-switch-track`、`--td-switch-border`、`--td-switch-active`。
- `--td-switch-thumb`、`--td-switch-thumb-active`。
- `--td-control-row-gap`（默认 16px）。

颜色默认沿用现有主题变量。通用布局约束放在公共组件，业务排列放在业务样式中，
保留原生键盘、焦点、禁用和标签行为。主机文件导入、导出分别使用 `FileInput`、
`FileOutput`，下载箭头留给下载操作。

<a id="rule-responsive-toolbar"></a>

> !rule-id `responsive-toolbar`
>
> !evidence [检查与验收依据](../../../en-us/development/architecture/ui-controls.md#rule-responsive-toolbar)

## 设置导航

设置侧栏的目标由所属文档中的统一滚动逻辑处理。插件批准列表、来源、运行时控件、
界面提供者目标、插件及分组在滚动前展开原生或受控折叠祖先。位置以设置正文为基准，
换算为本地滚动单位，并计入边框及容器变换。每次点击都发起新请求，重复点击当前目标
同样生效。等待异步配置内容挂载，并取消被后续导航取代的请求。导航保留未保存草稿，
滚动范围限定在所属文档的设置正文内。

<a id="rule-settings-plugin-navigation"></a>

> !rule-id `settings-plugin-navigation`
>
> !evidence [检查与验收依据](../../../en-us/development/architecture/ui-controls.md#rule-settings-plugin-navigation)

## 表单宽度与响应式约束

表单宽度由表单容器或业务网格决定，字段本身默认填满所在网格列。不要给同级字段
分别叠加 `max-width: 300px/320px/480px/640px` 等固定上限来“调齐”视觉；这类限制会
在窗口或面板变宽后制造多种字段宽度，并在窄空间中隐藏真实的收缩问题。

- 优先使用 `width: 100%`、`min-width: 0`、`min-inline-size: 0` 和
  `grid-template-columns: repeat(2, minmax(0, 1fr))`，让内容随容器伸缩。
- 需要限制阅读宽度时，限制整个表单或内容块，而不是同组中的单个字段；必须在
  业务样式旁说明具体可读性或内容原因，不能使用无语义的固定像素常量。
- 选择框、输入框、开关说明和双栏端点卡片必须使用同一父级宽度与间距。不要用
  不同 `max-width` 弥补控件内部尺寸差异。
- 宽窗口、窄面板和容器查询断点下都要检查同级字段左右边界、换行和操作按钮位置；
  窄空间优先切换为单列，而不是继续缩小固定上限。
- 历史样式若引入多组字段级 `max-width`，修复时应回到容器与网格约束，而不是继续
  叠加新的宽度特例。

允许保留的宽度限制必须属于以下类别，并在样式旁说明原因：

- 对话框、菜单、提示和命令面板按视口限制，避免超出可用屏幕。
- 图标、开关轨道、标签、状态栏、表格列、路径面包屑和截断文本使用控件级固定尺寸。
- 长文、Markdown 和聊天消息可以使用阅读宽度；它只约束正文行宽，不约束页面、列表、
  表单或工具容器。
- 数据表需要保持列可读时可使用 `min-width` 并让表格容器横向滚动，不得把整个页面
  撑出窗口。
- 欢迎页等刻意居中的品牌版式可以保留窄内容列；必须与普通页面正文区分并写注释。

新增页面或重构时应先检查 `max-width`、固定 `width`、`flex-basis` 和 `min-width`。
发现同级字段或页面正文被多个像素常量切碎时，应删除限制并回到容器、网格和断点约束。

<a id="rule-design-review"></a>

> !rule-id `design-review`
>
> !evidence [检查与验收依据](../../../en-us/development/architecture/ui-controls.md#rule-design-review)

## 命令面板输入布局

命令面板的搜索行在输入导致结果数量变化时保持 40px 控件高度。在宽、窄及矮视口下，
搜索行的外边距和操作控件均位于对话框内。面板针对纵向布局约束共享 `SearchField`
的 flex 与宽度行为。输入短查询、无结果查询及最大长度查询，切换搜索模式和主题时，
输入框与操作控件均须保持边界，并保留键盘选择、执行、关闭和焦点恢复。

<a id="rule-command-palette-input-layout"></a>

> !rule-id `command-palette-input-layout`
>
> !evidence [检查与验收依据](../../../en-us/development/architecture/ui-controls.md#rule-command-palette-input-layout)

## 紧凑空间的说明与密码

`overlay/Tooltip` 用于非交互帮助文字，提供延迟悬停、聚焦和触屏点击展示，支持
Escape 优先关闭、移入提示继续阅读、视口边界定位及卸载清理。内容通过 Portal
避免被滚动容器裁剪。使用渲染回调提供的描述 ID 关联触发控件。
`form/HelpHint` 将其包装成文字右侧的圆圈问号，不放在 `<label>` 内，避免点击帮助
误切换开关。不要只依赖原生 `title`，键盘与触屏也必须能阅读帮助。

`Field`、`SwitchRow` 按 `HelpPresentationProvider` 的上下文展示说明。默认整页为
`inline`；`Dialog` 内默认为 `tooltip`，紧凑面板也应设置这个上下文。可用
`hintPresentation` 局部覆盖。Dialog 的 `help` 放在标题右侧，不单独占正文行。
只收起静态说明；错误、运行结果、安全警告、授权说明与生成密码的保存确认必须直接
可见，需要时明确使用 `inline`。不要依据字符串或 CSS 类自动隐藏文字。

`PasswordInput` 统一密码框右侧的显示／隐藏小眼睛，支持受控显示状态和可选复制动作。
复制由调用方明确提供，不默认读取剪贴板；切换显示不改密码、不提交表单。主机导出
的全选／取消全选放在底部取消按钮左侧，筛选时仅改变可见主机的选择。

<a id="rule-dialog-focus"></a>

> !rule-id `dialog-focus`
>
> !evidence [检查与验收依据](../../../en-us/development/architecture/ui-controls.md#rule-dialog-focus)

## VS Code 工作台设计参照

以 VS Code 的工作台交互模型为参照，不做整套视觉换肤。保留 Tunnelde 的品牌、
既有主题 token 与连续曲率圆角；优先通过共享组件的小幅修改统一体验。

- 区分工作区、视图容器、板块／分组与内容行；转发规则不能看起来像分组标题。
  容器只有一个视图时合并冗余标题层级，但保留可发现的视图操作。
- 同一视图在侧栏、停靠、小窗和独立窗口中保持唯一身份与业务资源所有者。移动、
  隐藏不是停止任务；保留草稿、选择、滚动和焦点，移动失败保留原来源。
- 相关新建操作放在同一标题工具栏；低频且依赖上下文的操作放入统一的更多菜单／
  右键菜单。工具栏、菜单和快捷键调用同一命令，并使用一致的可用状态。
- 拖拽必须有键盘替代路径、可见焦点和可访问标签。区分空内容、加载、错误和断线，
  不得把加载或错误占位当作目标视图就绪。
- 插件设计借鉴命令、上下文、贡献点、作用域事件与可释放资源等概念，但只声明真正
  已实现的能力。VS Code 是设计参照，不代表 API／二进制兼容，更不能成为绕过权限、
  生命周期屏障或原生所有权校验的理由。

实现参照：VS Code 的
[`PanelPart`](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/browser/parts/panel/panelPart.ts)
与
[`ViewPaneContainer`](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/browser/parts/views/viewPaneContainer.ts)。

[功能界面与 UI/UX 风格台账](ui-surface-catalog.md)

重点信息必须直接突出：错误／冲突使用错误色、浅底或边框、图标和原因文字；不能仅依赖颜色、
tooltip 或静默出现的控件。自动生成导出密码必须打开独立保存确认对话框，显示密码、显式复制
与继续／取消，用户确认保存后才进入文件导出。导入预览逐项标出直接及依赖冲突，阻断原因
与处理后的结果都要可见。

## 验收后的布局与交互约定

保留现有深浅主题、品牌色和连续曲率圆角，使用主题 token、公共控件和工作台层级。
设置分组、主机树、端口转发与域名转发采用一致的“标题 → 缩进正文”结构；展开内容使用
`--td-border` 层级线，线条只表示归属，不代替标题或键盘展开状态。插件列表的描述与 tag
使用相同的正文起点。插件安全标题与开关行分开排列，开关不得被长说明挤压。

- `NumericChoice` 组合现有 `Select` 和 `NumberPreference`。预设保留快捷选择，自定义时
  在右侧显示输入；时长、大小和速率保留真实单位选择。并发分段数、每个分段的 SFTP
  请求数等无单位计数省略 `numericUnits` 和单位选择器。只有一个真实单位时沿用现有显示。
  API 始终保存基础单位，切换显示单位不修改保存值。范围、舍入与前后端校验必须一致；
  数值按 Enter 或失焦应用，非法草稿保留可见错误。单位与自定义选择属于可捕获的视图状态。
- 分段数为 1–8，分段大小为 256–16384 KiB，请求数为 1–64；0 表示自动。限速
  使用 KiB/s、MiB/s、GiB/s 显示；Tab 宽度为 1–16；监控间隔为 1000–30000ms，
  可用秒或毫秒输入。具体限制仍以偏好定义和 Rust sanitize 为准。
- 窄空间按面板自身宽度处理：标题和路径可截断，操作组换行，图标和开关保持尺寸；
  不靠裁剪隐藏必要操作。卡片禁止纵向收缩，正文滚动；关于页卡片保持 16px 间距。
  `Field` 后接 `SwitchRow` 使用公共行间距。字体预览保持足够高度，将等宽拉丁网格、
  CJK 网格和符号分行，便于比较对齐。
- 主机复制位于详情标题右侧，先确认再创建；确认时重新读取主机，避免使用过期快照。
  命令历史单击替换当前输入，双击替换并执行，保留显式执行按钮和键盘操作。
- 插件详情在已安装 manifest 可用时列出权限及贡献能力，视图入口紧邻顶部操作。
  未安装且目录未提供完整 manifest 时明确说明信息不可用，不推断权限。
- 更新设置提供独立历史 Release 日志面板，保留加载、空态、部分结果、错误与重试；
  切换通道忽略旧响应，展开条目后再渲染日志。此入口仅浏览官方日志；安装仍使用现有
  已检查更新流程，未提供任意历史版本安装。

<a id="rule-numeric-choice-units"></a>

> !rule-id `numeric-choice-units`
>
> 无单位的偏好计数省略单位选择器。保留真实单位、基础值换算、预设、自动选项和自定义整数校验。
>
> !evidence [检查与验收依据](../../../en-us/development/architecture/ui-controls.md#rule-numeric-choice-units)
