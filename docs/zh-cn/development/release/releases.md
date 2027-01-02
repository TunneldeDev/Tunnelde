# 发布运维

[English](../../../en-us/development/release/releases.md)

## 分支与常规流程

`dev` 是默认分支和贡献目标，`main` 是稳定分支。两者均要求通过 PR、解决审查讨论，并通过各工作流阶段要求的 CI 与策略检查。指向 `dev` 的普通 PR 按改动选择 Linux 套件；完整检查还会在 Linux 上交叉编译 macOS 目标，并在 Windows runner 上运行原生测试。macOS 测试程序无法在 Linux 执行，原生签名和钥匙串检查在发布打包期间运行。`dev` 要求线性历史；普通工作可 squash 合并，也可 rebase 合并以保留有意义的独立提交。只有自动生成的发布推进 PR 指向 `main`，且只能使用 **Create a merge commit**。

1. 推送 `dev` 会检查仓库文件、按需刷新 Linux 缓存并运行 **Development**。自动化读取实际的 `dev`、`main` 引用，并根据 `main` 上 `.github/release-source.json` 记录的上次推进的 `dev` 提交收集后续变更。`dev` 不需要包含 `main` 的发布提交。
2. 自动创建唯一的 `release/dev-to-main` 草稿 PR；后续刷新不会为每次 `dev` 推送消耗整套 PR CI。其文件树基于 `dev`，另有同步后的版本、源码标记和新的 CHANGELOG 章节。最终准备提交以当前 `main` 和 `dev` 为两个父提交，既保留原始 `dev` 提交及 SHA，也满足严格的分支保护。生成分支可通过强制更新重建，但不会强制更新 `dev`、`main` 或已有标签。若已有发布 PR 已转为 Ready，自动化会先将其转回 Draft，再替换 head。只有维护者准备合并时，才将最终审查过的 head 标为 **Ready for review**，该操作会启动准确 head 的 PR CI。开发批次尚未完成时，不要提前转为 Ready。
3. 在 `dev` 上通过 **Prepare Beta → Run workflow** 选择未发布的快照。新 Beta 先在 Linux 和 Windows 上并行验证所选的 `dev` 提交，并在 Linux 上交叉编译两个 macOS 目标。通过后重新核对 `dev`、`main` 和预定标签，在独立提交中同步四处版本号及 CHANGELOG，再分配不可变的 `vX.Y.Z-beta.N` 标签。预检失败不占用编号，已有草稿使用原标签恢复。
4. **Publish version** 监听 `push.tags: ["v*"]`。稳定标签发布稳定版，Beta 标签发布预发布版。直接推送标签前，版本清单和发布说明必须一致，源码也必须属于正确的分支历史；支持轻量及附注标签。`GITHUB_TOKEN` 创建的标签不会触发 push 工作流，因此自动化会使用准确标签显式调度同一发布器。已经公开的标签不会重复构建。
5. 开发批次完成后，将生成的发布 PR 标为 **Ready for review**。审查版本及 CHANGELOG，等待其准确 head 的完整 CI 通过，然后使用 **Create a merge commit** 合并到 `main`。**Stable release** 复核已审查的父提交和文件树，不重复运行 CI，为准确的合并提交打标签；**Publish version** 构建 Windows、Linux、Apple Silicon 和 Intel macOS 安装包。
6. 所有构建先共享一个暂存草稿。全部桌面资源、签名及 `latest.json` 验证成功后才公开。标题使用完整版本标签，例如 `v0.28.0-beta.3` 或 `v0.27.1`。Beta 固定使用 `prerelease: true` 和 `make_latest: false`；稳定版使用 `/releases/latest/`，恢复较旧稳定版本不能将该指针倒退。历史 Release 和不可变标签保留。
7. 准备稳定标签后，刷新开发自动化以处理推进后累积的工作；没有新变更时不会创建重复发布 PR。
8. 桌面端公开发布后，发布工作流会向 `TunneldeDev/Tunnelde-web` 发送带有准确标签提交的
   `desktop-release` repository dispatch。请在 `TunneldeDev/Tunnelde` 配置可选的
   `WEBSITE_DISPATCH_TOKEN` 仓库密钥，并将细粒度令牌限制为 `TunneldeDev/Tunnelde-web` 的
   **Contents: write**。未配置密钥时发布仍会成功，网站定时核对继续作为兜底。

<a id="rule-release-promotion"></a>

> !rule-id `release-promotion`
>
> !evidence [检查与验收依据](../../../en-us/development/release/releases.md#rule-release-promotion)

<a id="rule-release-pr-policy"></a>

> !rule-id `release-pr-policy`
>
> !evidence [检查与验收依据](../../../en-us/development/release/releases.md#rule-release-pr-policy)

## macOS 签名与钥匙串授权延续

两个 macOS 架构及所有渠道使用同一份长期代码签名证书。临时签名会随每次构建改变应用的
指定要求，导致钥匙串无法在更新后继承“始终允许”。更新包的 Minisign 密钥不能建立
macOS 应用身份。

在仓库 Actions secrets 配置 `APPLE_CERTIFICATE`（证书与私钥导出为带密码的 PKCS#12 后的
Base64）、`APPLE_CERTIFICATE_PASSWORD`、`APPLE_SIGNING_IDENTITY`（证书通用名称）和
`MACOS_SIGNING_CERTIFICATE_SHA1`（证书 SHA-1 指纹的 40 位十六进制字符）。指纹供 macOS
原生代码要求固定证书使用，不用于计算更新包摘要。正式版与 Beta 始终使用相同证书和
应用标识，妥善备份私钥，不要在每次发布时重新生成证书。

长期使用的私有自签代码签名证书无需 Developer ID 账号，也能延续钥匙串授权，但不能提供
Apple 公证或 Gatekeeper 认可。不要要求用户信任根证书，也不要允许所有应用读取钥匙串。
同样可以使用 Developer ID Application 证书，沿用固定签名者校验。首次从临时签名切换、
证书更换或过期、用户主动撤销授权时，已有凭据条目仍可能需要重新授权。

发布流程在缺少签名配置时提前失败。工作流将证书导入临时构建钥匙串，即使构建失败也清理；公开发布前，两个
应用都必须通过原生严格完整性、架构、应用标识和固定证书校验。仅恢复 Linux 或 Windows
草稿资源无需 macOS 凭据。本地开发构建不依赖发布证书。

macOS 发布打包任务运行隔离夹具，仅使用随机临时钥匙串和合成凭据：重新构建可执行文件，在禁用交互时验证同一签名者
仍可读取凭据，再验证临时签名替代程序无法继承授权。夹具恢复原钥匙串搜索列表并删除自有
资源，不读取应用或登录钥匙串中的凭据。

<a id="rule-signed-release-build"></a>

> !rule-id `signed-release-build`
>
> !evidence [检查与验收依据](../../../en-us/development/release/releases.md#rule-signed-release-build)

<a id="rule-release-acceptance"></a>

> !rule-id `release-acceptance`
>
> !evidence [检查与验收依据](../../../en-us/development/release/releases.md#rule-release-acceptance)

## 本地开发构建

Nightly 发布已停用，不存在定时或手动触发的 Nightly 工作流；共享发布器也会拒绝 Nightly 标签，包括恢复历史草稿的尝试。使用 `pnpm build:local` 测试开发改动，无需创建公开标签或 Release。历史 Nightly 版本元数据仍可读取以保持兼容。

## 版本与 CHANGELOG

只有产品变更会创建正式版推进 PR。仅包含测试、文档、CI 或发布工具变更的批次不会创建
发布 PR，也不会生成新的正式版本。

`feat` 增加次版本号；其他开发变更，包括文档、CI 和测试，增加修订版本号。使用 `!` 或 `BREAKING CHANGE:` 标记的不兼容变更，在 1.0 之前增加次版本号，在 1.0 之后增加主版本号。发布提交不计入摘要，一批变更采用其中最高的升级幅度。显式 Beta 使用同一个下一稳定版本作为基础，并附加唯一序号。

后缀采用 **`beta.N`，其中 N 为 1 至 9**，不要发布 `beta.10` 或更高。例如先发布 `0.28.0-beta.1`、`0.28.0-beta.2`，再发布稳定版 `0.28.0`；下一目标版本的首个 Beta 为 `0.28.1-beta.1`。在需要第十个里程碑前，应审查并发布稳定版推进 PR。若尚未达到发布条件，应继续修复，并使用本地构建进行中间测试；自动化会停止，不会发布未经审查的稳定版或重复使用序号。

序号分配读取标签，不使用工作流运行次数或显示标题。失败的构建也会占用序号；重试允许的相同源码和标签时会复用草稿，包括 beta.9。历史格式仍可读取并占用其原序号，但不能违反当前策略重新发布或恢复。新的目标版本从 beta.1 开始。

更新会跨所有页面比较语义版本，Beta 渠道也包含稳定版，因此使用历史 `0.28.0-beta.10` 或 `.11` 的用户可以直接更新到 `0.28.0`，无需兼容构建。不要只重命名 Release 或标签，而保留内嵌不同版本的二进制文件。例外的清理或重发需要明确授权、备份元数据和标签历史、验证替代源码，并重新验证安装包。同版本替换需要手动安装。手动检查官方更新源可提供回退选项，明确确认后才安装，仍执行版本绑定与包签名检查。常规发布保留历史，不移动已有标签。

版本策略另见 [English](../../../en-us/development/release/versioning.md) 和[简体中文](versioning.md)。

四处桌面版本位置必须同步：`package.json`、Tauri 配置、桌面 Cargo 清单及锁文件。原 Release Please 兼容清单不再保留，因为发布准备由仓库脚本负责，当前也没有工作流读取该清单。`CITATION.cff` 有意省略版本，因为 GitHub 从默认开发分支读取引用元数据，写入发布版本后会迅速过时。

CHANGELOG 包含双语分类、亮点、可展开详情、PR/提交链接和贡献者。同名标题保留各自的来源和作者，`main` 上的历史逐字节保留。自上次推进的 `dev` 源码以来新编辑的可选 Unreleased 说明会成为本次亮点；未变更的旧摘要会被忽略，防止旧周期描述新版本。没有新摘要时，亮点由当前变更生成。在输入和日期固定时生成结果确定，不依赖 AI 服务，且在修改 `main` 之前就写入 PR。PR 正文保持简洁并指向准确的 CHANGELOG SHA。

不要直接编辑 `release/dev-to-main`；修复和版本策略变更应通过 `dev`。自动化更新生成分支前重新检查实际引用，避免旧 PR 基础快照遗漏新变更。如果 `main` 在生成发布元数据之外有改动，自动化会拒绝覆盖；应先通过审查后的 PR 将热修复合并回 `dev`。

## 显式发布目标

首次 1.0 等需要主动确定版本的里程碑，可通过普通 PR 向 `dev` 添加
`.github/release-target.json`：

```json
{ "schemaVersion": 1, "baseVersion": "0.38.0", "targetVersion": "1.0.0" }
```

基准必须等于当前已推进的正式版本；目标必须为规范的稳定 SemVer、高于基准，
且不能低于当前变更所需的自动语义升级。基准变化时停止准备，需重新审查声明。
推进到目标或更高正式版本后，该声明自动失效，后续周期恢复自动版本计算；
之后可在普通 PR 中移除或替换它。

Beta 准备和正式 PR 生成共用该目标。推进策略根据固定 dev 源码中的声明校验
版本，不能只改生成的版本元数据来替换目标。声明本身不会发包、绕过 CI，也不会
将实验 API 提升为稳定。合并正式推进前，应根据[有限核心契约范围](../architecture/core-contracts.md)
及最终安装包／升级验收判断是否可以发布。

正式版准备和发布不要求已发布 Beta，也不要求额外的 Release 验收标记。合并到 `main`
前仍需审查生成的正式版 PR、该准确 head 的 CI，以及最终安装包和升级验收证据。

## 凭据与保护

使用短期仓库 `GITHUB_TOKEN`，并在 **Settings → Actions → General → Workflow permissions** 中启用 **Allow GitHub Actions to create and approve pull requests**。不需要 PAT、App 密钥、组织级访问或规则集绕过；各工作流分别声明所需权限。自动化可以创建 PR，但不会批准或合并 PR。

自动化将 PR 策略状态写到实际 head。生成的发布 PR 保持 Draft；草稿 head 不运行应用 CI 矩阵。维护者将最终审查过的 head 标为 **Ready for review** 后，`ready_for_review` 会启动该准确 SHA 的 PR CI。GitHub 可能将机器人创建的 PR 的该次运行标为等待审批（`action_required`）。维护者审查生成的差异和准确 head SHA 后，从 PR 的 **Checks** 或对应 Actions 页面批准该次运行，等待该 PR 运行的必需检查通过再合并。批准工作流运行表示允许其代码执行，与批准或合并 PR 是不同的操作。

Development 会在工作流提示中给出 PR 编号和准备好的 SHA。它不会批准自己的 PR 运行，也不会额外调度整组 CI。单独手动运行 CI 不能解除 PR 运行的审批等待。如果 dev 更新后发布 head 已替换，应重新审查并批准新 head 对应的运行，旧提交的成功结果不够。高权限策略工作流只执行受信任目标分支的策略代码，不检出贡献代码；必需检查仍绑定到 Actions。

`.github/main-ruleset.json` 和 `.github/dev-ruleset.json` 是纳入版本管理的保护定义。两者均禁止删除和强制推送，要求 PR 和全部七项检查，且没有绕过主体。`.github/repository-settings.json` 记录合并方式设置：仓库层面启用 squash、rebase 和 merge commit；`dev` 规则集允许 squash/rebase 并要求线性历史，`main` 只允许 merge commit，以保留准确的 `dev` 提交。merge 和 squash 的默认提交消息均使用 PR 标题和正文。必须通过仓库设置或 API 应用设置和规则集变更，单独编辑 JSON 不会使其生效。

PR 策略按 Conventional Commits 验证标题和每个提交标题。两种贡献合并方式均受此约束，切换到 rebase 也不能引入绕过语义版本规则的消息。策略按当前 PR head 检查完整提交列表，并拒绝不完整历史，包括超过 GitHub 250 个提交列表限制的 PR。引用更新后，策略对不一致的 API 快照采用有限退避重试；重试耗尽仍不完整时拒绝。生成 PR 的检查必须对应准确准备好的 head，即使 PR 已存在，恢复流程也会重新检查策略，但不会重复调度 CI。不可变源文件读取遇到 GitHub 临时服务器错误（500、502、503、504）时最多尝试四次，间隔 1、2、4 秒；永久权限或校验错误立即失败。

生成的发布 PR 在源码仍在变化时保持 Draft，并保留所有开发提交和一个准备提交。策略根据记录的 `main`/`dev` 引用检查准备提交的两个父提交，拒绝发布元数据以外的改动。即使源码标记未变化，旧的单父准备提交也会重新生成。稳定发布会拒绝对保留历史的准备提交执行 squash/rebase，也会拒绝与已审查文件树不一致的合并结果。高权限策略只读取提交元数据和可信基础分支代码，不执行贡献代码。

运行 `pnpm install` 会安装 Husky `commit-msg` 钩子，在本地运行相同的提交标题校验器。`--no-verify` 只会跳过该本地钩子，不会改变 PR 策略。

无论采用哪种合并方式，发布汇总都读取实际保留的提交消息，并按整个批次中的最高语义升级幅度确定版本。rebase 后的提交即使 SHA 不等于 PR 最终合并 SHA，也会关联到已合并 PR。CHANGELOG 保留独立标题、PR/提交链接、原提交作者、PR 作者及识别到的共同作者标记。

临时计划、笔记和本地产物放入被忽略的 `.tmp/` 目录，保持未追踪。长期文档放入对应的职责目录。

<a id="rule-repository-hygiene"></a>

> !rule-id `repository-hygiene`
>
> !evidence [检查与验收依据](../../../en-us/development/release/releases.md#rule-repository-hygiene)

## 构建失败与恢复

中断的构建会留下草稿和不可变标签。从包含当前工作流的分支运行 **Release**，将 `existing_tag` 设为原标签。工作流重新构建该标签源码，所有构建器共享草稿，验证每项资源后自动发布。准备步骤会拒绝已公开的 Release；恢复不会替换公开安装包。不要移动已有标签或重复使用废弃版本。

发布会检查标签的不可变提交、渠道和分支祖先关系。构建期间 `dev` 前进不会使选定快照失效，也不会使已完整的草稿无法发布；从分支历史移除的源码会被拒绝。历史 Beta 发布不能覆盖稳定版或更新版本的安装包；恢复较旧稳定版时明确保持较新的稳定版为 latest。

**Publish version → Run workflow → tag** 也可为已有版本标签验证并创建缺失草稿；**Release → existing_tag** 恢复已暂存的草稿。两者均保留原源码，不修改标签或重新构建已公开的包。Development 并发控制仅串行化发布 PR 维护；Beta 和版本发布有独立工作流组。

若仅一个平台失败，可在 **Release → Run workflow** 中指定相同的 `existing_tag`，
并将 `platform` 从 `all` 改为失败的平台。如果 macOS 共享打包任务失败，且两种架构的安装包
均未上传，请选择 `macos-all`，重新构建两个 macOS 包并保留 Windows 和 Linux 资源。
恢复流程使用当前工作流的依赖安装与恢复工具，
应用仍从不可变标签构建；其他平台已有的草稿资源保留。最终仍检查全部桌面资源、签名及
更新清单，缺少任一平台时不会公开。Linux 依赖安装与 CI 共用有界的软件源回退逻辑，
保留 APT 签名验证，并在结束后恢复 runner 原有源配置。

如果 GitHub 无法分配 Apple Silicon 运行器，在 **Release** 中恢复草稿时可勾选
`use_intel_macos_runner`，改用 GitHub 托管的 Intel Mac 执行签名。
安装包的目标架构、原生钥匙串测试和签名校验保持不变。

编译器计时只作为可选 Actions 构建产物。原生辅助程序由 Tunnelde-agent 仓库独立版本化、构建和发布；插件市场仓库也有独立发布流程。辅助程序不会出现在桌面 Release 下载中。

共享 Rust 安装动作使用 runner 自带的 rustup 和系统 Bash。CI、发布构建和构建性能测试在恢复缓存前安装稳定版 Rust 及所需组件和目标平台。安装失败时，runner 上的 rustup 会依次等待 10、20、30、60 秒后重试相同的安装。缺少 rustup 或重试耗尽时，任务失败。恢复旧版本发布时使用工作流提交中的安装动作，旧应用标签也能使用相同的重试机制。

每个可选的 Rust 缓存恢复步骤最长三分钟，缓存下载的分段超时为两分钟。依赖缓存恢复失败或超时时，一次性托管 runner 会删除受影响的 target 目录及 Cargo registry/Git 缓存，再从源码编译。源码、其他 Rust 工作区和已安装工具链均会保留。恢复旧发布标签时，从工作流源码加载该清理工具，但仍构建不可变标签。手动 **Release** 恢复还提供 `use_rust_cache: false`，可在缓存服务故障时从源码编译，无需更改源码标签或缓存命名空间。

PR 只读取 Rust 缓存，只有 `dev` 和 `main` 保存缓存。每个平台的默认测试任务负责写入共享依赖缓存。各 Rust 任务按操作系统、架构、编译器、编译配置、套件和锁文件分别恢复增量编译数据。缓存键按天更新，可复用最近的兼容版本。增量缓存恢复不完整时只清理 `target/debug/incremental`。发布构建继续按目标使用独立的依赖缓存。

Web 的两个 Vitest 分片与静态检查、浏览器 QA 和生产构建并行执行。仅涉及原生代码的 PR 在 Linux 上构建一次前端。Cargo 测试使用 Tauri 的开发地址。Linux 的 debugger 检查与 Rust 默认测试和契约检查并行执行。Windows 并行运行默认、CLI 和 debugger 套件。macOS 在同一台托管机器上依次运行这三个套件，共用默认任务的 Cargo 缓存，减少对托管 Mac 的争抢。任一套件失败都会使任务失败。默认套件仅编译一次库测试，再用 Cargo 返回的可执行文件运行平台筛选测试及隔离凭据测试。必需的汇总检查要求所有选中的套件通过，变更筛选失败时也会报错。

公开 Windows 安装器、Windows OTA 和打包 CLI 验收仅通过手动调度运行。macOS 环境探针编译检查在 PR 审查期间于 macOS 上执行。

私有局域网代理地址应保留在本地开发设置中；托管 runner 需要自己的可达网络路径。

## 应用内渠道、来源与 OTA

手动验收工作流 `macos-public-ota.yml` 在一次性托管 Mac 账户中测试明确的一对原始公开稳定包。
更新失败时，无需先定位到重启后的进程，产物就会分别记录安装后的可执行文件摘要、包版本与签名检查结果，
并保留准确路径/UID 的进程观测、有大小上限的应用日志尾部及匹配的近期崩溃报告。
这些观测不会放宽 GUI 操作或清理使用的进程归属检查，也不会覆盖原始失败；缺失的诊断单独报告。
验收不会通过手动重开目标来满足自动重启要求。驱动拒绝本地和自托管运行，不得用于用户的生产安装。

更新位于**设置 → 更新**。状态栏通知、托盘操作和命令面板都进入同一设置分区，不创建独立更新页面。默认每天检查一次，也可选择每次启动或每周检查；检查不会自动下载或安装。发布说明包含在 `latest.json` 中，并以可折叠 Markdown 显示。

- **正式版**使用最新公开稳定版清单，排除预发布版。
- **公测版（Beta）**在带有 `latest.json` 的已发布稳定版和 Beta 中选择最高版本。
- Nightly 发布已停用，也不是应用内更新渠道。旧 Nightly 偏好迁移到正式版；正式版和 Beta 发现逻辑排除每日快照。
- 发现逻辑遍历 GitHub Release 分页并按 SemVer 比较，不依赖标题或列表顺序。草稿、不完整 Release 和预发布标记不匹配的条目会被排除。来源不可用视为错误，不会误报已是最新；API 发现最多读取十页。
- GitHub API 限流或不可用时，Beta 检查通过相同配置代理使用公开 Atom feed 中最近的已发布版本。后备源覆盖最近条目而非完整历史；它按 SemVer 比较，并以 `latest.json` 验证选定标签，跳过清单返回 404 的过期条目。网络错误或无效清单仍会使检查失败，不会关闭 HTTPS、版本检查或安装包签名验证。超时、连接和 API 配额失败分别显示不同消息。
- 切回正式版不会自动安装旧版。手动检查可提供回退到最新官方版本的选项，安装前须单独确认。自定义更新源与受范围限制的 Beta 公开备用源只提供升级。更改来源或渠道会使先前的更新选择失效，安装期间不能更改。

全新安装始终默认正式版，包括 Beta 构建；公测版需要用户主动选择，不提供开发快照。已有正式版/Beta 偏好保留，旧 Nightly 偏好迁移到正式版。

官方来源为 **GitHub**，不内置第三方镜像。**自定义 HTTPS 来源**可以按 `https://updates.example.com/{channel}/latest.json` 这样的模板提供标准 Tauri 更新清单。占位符必须在路径中恰好出现一次，展开为 `stable` 或 `beta`；拒绝凭据、查询字符串和片段。Beta 检查并发查询稳定版和 Beta，并选择符合条件的最新版本；不可用渠道可以返回 HTTP 204。其他请求端点仍须可达。这是清单服务，而不是通用 GitHub 代理前缀。

镜像维护者应在发布后才复制已验证的 `latest.json` 和对应签名更新包，保留版本、签名和发布说明，并将包 URL 改为镜像 HTTPS 地址。原子发布清单可避免向用户提供未完成的更新。镜像数据不会替换应用内嵌的验证密钥。网络设置中的应用更新代理适用于来源发现、清单和安装包下载；自定义来源本身不是代理设置。

`requireSignedVersion` 还会将声明版本绑定到已签名安装包，防止镜像以新版本清单重放旧签名安装包。可信签名注释中不含版本的旧包需要手动更新。

现有发布流程已为 Windows 和 AppImage 安装提供**带签名的完整安装包 OTA 更新**。安装会保留检查时选中的准确安装包、验证签名并重启应用。检查和安装共享互斥操作保护，进度事件会节流，避免淹没界面。这不是二进制差量补丁；当前更新器不需要额外差量格式。未签名的 macOS 和 Linux 系统包仍可检查所选渠道并打开对应 Release 手动安装；开发构建不自更新。

<a id="rule-updater-channel"></a>

> !rule-id `updater-channel`
>
> !evidence [检查与验收依据](../../../en-us/development/release/releases.md#rule-updater-channel)
