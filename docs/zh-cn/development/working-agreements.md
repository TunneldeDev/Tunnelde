# 开发与交互规范

## 首要规则：把开发规范落实为工程约束

通过类型、公共入口和校验约束产品行为。自动检查应验证功能、安全、兼容性，或具有稳定技术依据的结构要求。复用有效测试，覆盖代表性输入。贡献建议和编辑偏好写入开发文档，由代码审查判断其通用性及表述。 避免用 CI 固定偶然的文件名、文档措辞、排版或数量。检查应验证实际行为或稳定契约。

变更规则时，同步更新中英文来源及正文旁的 `!rule-id` 定义。按[Markdown 字段格式](../../../scripts/contracts/development/README.md)，在英文定义中统一维护 `!check`、`!case` 检查绑定，中文定义使用 `!evidence` 链接对应依据。运行 `pnpm generate`、`pnpm check:dev-rules` 和对应测试。规则可以仅以文档约定。记录人工验收时说明审查标准。自动化依据为可选项，已声明的检查须指向有效测试或脚本。门禁校验明确声明的规则、双语来源、规则链接和 CI 接线，普通说明章节自动索引。规则语义和测试断言通过 PR 审阅，生成的章节摘要用于确认产物与来源一致。

源码、测试和样式文件的 600 行上限由 `pnpm check:file-size` 执行；超限时拆分为职责清晰的模块，不为个例提高上限或增加豁免。

<a id="rule-source-line-limit"></a>

> !rule-id `source-line-limit`
>
> !evidence [检查与验收依据](../../en-us/development/working-agreements.md#rule-source-line-limit)

<a id="rule-development-rule-enforcement"></a>

> !rule-id `development-rule-enforcement`
>
> !evidence [检查与验收依据](../../en-us/development/working-agreements.md#rule-development-rule-enforcement)

<a id="rule-bilingual-docs"></a>

> !rule-id `bilingual-docs`
>
> !evidence [检查与验收依据](../../en-us/development/working-agreements.md#rule-bilingual-docs)

### 应用语言

应用支持英语、简体中文、繁体中文、日语、韩语、德语、法语、西班牙语、巴西葡萄牙语和俄语。
`src/i18n/locales.json` 统一维护语言标识和本地名称，供设置、前端解析、原生校验、调试器输入
和实验性公开偏好 Schema 使用。冻结的本地 v1 适配器保留原语言契约。
每种注册语言均需完整提供界面及原生托盘／授权对话框目录。
开发文档继续维护英文和中文。

每种应用语言目录都包含导航深度标签，以及符合当前保存和关闭行为的 JSON 编辑器保存、
冲突、重新加载和检查消息。

跟随系统时按操作系统语言偏好顺序匹配，跳过未支持或格式错误的条目。中文脚本子标签优先于
地区子标签。Hant 及 TW/HK/MO 选择繁体中文，Hans 及其他中文地区选择简体中文。
其他已支持语言族使用已注册的地区版本，全部匹配失败时回退英语。显式设置保留指定注册语言。

<a id="rule-application-locales"></a>

> !rule-id `application-locales`
>
> 界面、原生、偏好及调试器边界共享应用语言注册表。目录必须包含非空译文、对应键与插值，以及语言所需的复数形式。系统语言按顺序匹配。
>
> !evidence [检查与验收依据](../../en-us/development/working-agreements.md#rule-application-locales)

源码、测试、文档及自动化遵循[仓库职责分组](architecture/repository-layout.md)；布局门禁和递归 Node 测试运行器执行声明的归属约束。

### 生成文件

生成文件统一使用 `<文件名>.gen.<后缀>`，且不纳入 Git 跟踪。保留源输入和生成器的跟踪，通过 `pnpm generate` 重建产物。

以下规范适用于内置功能和插件贡献。这里只保留长期约定；临时计划、截图和交接记录放在
`.tmp/`，不要混入正式开发文档。

<a id="rule-generated-file-policy"></a>

> !rule-id `generated-file-policy`
>
> !evidence [检查与验收依据](../../en-us/development/working-agreements.md#rule-generated-file-policy)

## 产品与展示

- 所有内置筛选器统一使用公共 `SearchField`，由同一份字段定义提供解析、字段菜单、值补全和仅值高亮。选择菜单字段时插入 `@字段:` 前缀；有界值归属于字段定义，只在前缀后的补全中出现。插件市场标签等高基数元数据保留手动输入或结果卡片点选入口，不加入筛选菜单和空输入补全。

- 在既有设计上渐进精修。能用层次、间距、对齐的小调整解决时，不做大范围视觉重构。
- 复用公共控件包装与主题 token；长文字不得挤压开关或图标。使用已有连续曲率圆角及
  平台回退，不另造不一致的圆角数值。
- 默认面板使用内部组合基础组件的综合工作台容器。业务只提供一份正文，不独立维护
  小窗版与停靠版。特殊场景可以直接组合基础组件，但不要求每个调用方重复组合。
- 同类操作相邻：新建靠新建，刷新和更多操作靠后。清楚区分标题、分组、内容行和操作。
- 工具栏随窗口／面板缩放时，在绘制前直接更新到最终布局，不播放控件位置或尺寸过渡；
  保留原控件和操作。
- 表单宽度由容器和网格负责，字段默认填满网格列。不要在相邻字段上分别堆叠固定
  `max-width`；宽窄变化应通过 `minmax(0, 1fr)`、`min-width: 0`、单列断点等约束处理，
  具体规范见[公共 UI 控件](architecture/ui-controls.md#表单宽度与响应式约束)。
- 空间紧张的对话框将普通解释放入文字旁的问号 tooltip；宽裕的设置页可以展示小字。
  安全同意、破坏性后果、校验错误和恢复步骤不能只藏在 tooltip 中。保证键盘、焦点和
  Escape 的关闭顺序。
- 密码显隐放在输入框内的小眼睛上；选择工具尽量与底部操作同排，避免多占一整行。
- 原生滚动、文本鼠标光标、编辑器选择与撤销、行号、中英文等宽网格和输入响应是基础
  体验，不是可有可无的装饰。

## 所有权、资源与 API 覆盖

- 展示切换只移动视图，不应重新连接 SSH、重启插件、重复后台任务或丢弃草稿。业务资源
  保持唯一所有者；隐藏与停止、断开必须区分。
- 复用公共布局和指针控制。每帧最多预览一次，松手再持久化，中断则回滚；相关分隔线
  在各自所有者中批量提交，不通过重挂载正文实现缩放。
- 内置能力应有可发现、受权限保护的插件 API，不做临时私有接线。能力发现不等于授权；
  已公开的冻结契约保持不变，新能力单独增加版本或实验接口。
- 宿主管理的连接、共享规则不属于某个插件界面的生命周期。插件 Bus 不能传递对方权限，
  不可信消息也不能作为授权依据。
- 原生窗口身份和运行时代次是安全边界。不得为了增加 WebView 删除 main-only 检查或
  重复整套 bootstrap；跨 WebView 迁移必须明确所有权、取消和回滚。
- 不把明文密码、私钥或秘密草稿写入布局和日志；涉及凭据的操作保留明确用户确认。

## 交付与协作

- 保持改动可审查，保护无关的用户工作。并行开发时可使用隔离分支或 worktree；确认
  合入且不再需要后，再清理过期工作副本。
- PR 按顺序逐个合入；精确 head 的完整 CI 全绿后再合并，保留 PR 记录及开发分支线性
  历史。其余 PR 更新基线并重测。合并、发布前解决已知 P0/P1；非阻断 P2 精修单独
  跟踪，后续小版本迭代，不为追求无瑕疵而拖延可用主流程。不绕过失败检查。
- 准备 beta 时使用自动不可变发布快照流程，按照发布验收标准验证各平台构建、资产、
  签名和更新元数据。
- 合并正式版 PR 前，维护者应审查生成的 PR、其准确 head 的 CI 和最终安装包／升级验收证据；
  不要求已发布 Beta 或额外的 Release 验收标记。
- 中英文开发文档、UI 翻译和仓库提交入口保持一致，包括 issue 表单、联系入口、
  PR 说明、贡献／安全政策和自动线程消息。明确记录真实限制，不把部分实现标为完成。

- 所有内置面板及页面都应支持小窗，只有插件贡献视图可以声明不支持。移动或
  隐藏不能断开会话；显式关闭最后一个普通连接消费者遵循默认开启的关闭断连
  设置，转发与挂载规则专用连接不受普通面板关闭影响。

界面改动应同步维护[功能界面与 UI/UX 风格台账](architecture/ui-surface-catalog.md)，记录具体位置、布局、操作与窄宽度／状态约定。

重点信息必须直接突出：错误／冲突使用错误色、浅底或边框、图标和原因文字；不能仅依赖颜色、
tooltip 或静默出现的控件。自动生成导出密码必须打开独立保存确认对话框，显示密码、显式复制
与继续／取消，用户确认保存后才进入文件导出。导入预览逐项标出直接及依赖冲突，阻断原因
与处理后的结果都要可见。

<a id="rule-host-transfer-consent"></a>

> !rule-id `host-transfer-consent`
>
> !evidence [检查与验收依据](../../en-us/development/working-agreements.md#rule-host-transfer-consent)



### 项目文档的通用性

项目文档记录通用的产品行为、技术契约及具有项目依据的贡献要求。个人模型选择、
agent 分工和单次会话的交付偏好应放在贡献者本地配置中。可选工具推荐应明确作为
建议，并说明用途。

<a id="rule-project-neutral-documentation"></a>

> !rule-id `project-neutral-documentation`
>
> 项目指导应具有通用适用性，可选工具推荐应明确作为建议。
>
> !evidence [检查与验收依据](../../en-us/development/working-agreements.md#rule-project-neutral-documentation)

## 修复提交与验证

Agent 辅助开发通过[流程索引](../../../.agents/skills/tunnelde-development/SKILL.md)按目标选择独立的 Skill。
每个流程都应能单独使用，并通过产出组合。例如，审查可以直接使用代码差异，提交 PR 可以使用已验证的提交。
扩展流程时遵循 [Skill 维护流程](../../../.agents/skills/tunnelde-skill-maintenance/SKILL.md)。
产品要求和验收标准以开发文档为准。

一个独立功能或修复对应一个提交，相关回归测试随该提交；UI/UX 和设计规范同步维护
中英文文档及界面台账。提交前整理临时 fixup，避免把无关修复混在同一提交。

按改动风险运行类型检查、lint、前端测试、Rust 测试、构建以及翻译和文档检查。
布局修改同时检查宽／窄面板、展开／折叠、深／浅主题；使用真实生产组件的合成浏览器
场景可验证布局，但不能代替原生窗口、真实 SSH、跨平台或安装包验收。记录实际完成的
检查及限制。传输速度明确区分滚动窗口实时值与从本次观察起点计算的平均值，分别提供
剩余时间；恢复时重置实时窗口，保留已观察的平均起点，应用重启后不伪造历史采样。

状态栏同类入口复用共享按钮样式。明确指定展示形式的入口优先于历史偏好；只有可见小窗可以持久化浮动几何，隐藏或停靠布局不得污染坐标。删除旧面板时同步删除导航、设置和命令入口，并保留已冻结的外部契约兼容性。

<a id="rule-review-and-isolation"></a>

> !rule-id `review-and-isolation`
>
> !evidence [检查与验收依据](../../en-us/development/working-agreements.md#rule-review-and-isolation)

<a id="rule-transfer-throughput"></a>

> !rule-id `transfer-throughput`
>
> !evidence [检查与验收依据](../../en-us/development/working-agreements.md#rule-transfer-throughput)
