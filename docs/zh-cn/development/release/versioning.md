# 版本与发布规则

`dev` 是默认贡献分支，`main` 保存经过审查的正式版本。自动生成的发布 PR
保留开发分支上的原始提交；所有必需检查通过后，以 **Create a merge commit** 合并。

## 公测版本

- 只使用 `vX.Y.Z-beta.1` 到 `vX.Y.Z-beta.9`，**不得发布 beta.10 或更大的公测编号**。
- 每个目标正式版本独立计数。发布 `v0.28.0` 后，下一个补丁周期从
  `v0.28.1-beta.1` 开始；下一个次版本周期则从 `v0.29.0-beta.1` 开始。
- 在需要第十个公测版本之前，审查并发布正式版。达到上限后，脚本会在创建
  快照提交、tag 和草稿之前停止，不会自动把尚未完成的开发内容发布为正式版。
- 收尾期间需要继续测试时使用 `pnpm build:local` 在本地构建，不消耗公测编号。
- **Prepare Beta** 在创建新标签前对所选开发提交执行三平台检查。检查失败或来源变动时停止准备，不占用编号。
- 构建失败仍保留已占用的 tag；重试应复用同一份不可变源码和 tag。
  `beta.9` 可以重试，不需要分配新编号。
- 不得通过删除 tag 重置计数，不使用数字前导零、紧凑的 betaNN 格式，
  也不得把旧安装包改名冒充另一个版本。

手动 tag 发布、草稿恢复和最终发布执行相同限制。历史版本仍可被识别、比较及
用于更新发现，即使它们的格式已不允许新发布。正式版 `0.28.0` 高于已经安装的
`0.28.0-beta.9`、`.10` 和 `.11`，正式与公测更新渠道都能提供该正式版。
切换渠道不会自动降级已经安装的较新版本。

<a id="rule-verify-release-versions"></a>

> !rule-id `verify-release-versions`
>
> !evidence [检查与验收依据](../../../en-us/development/release/versioning.md#rule-verify-release-versions)

<a id="rule-release-recovery-authorization"></a>

> !rule-id `release-recovery-authorization`
>
> !evidence [检查与验收依据](../../../en-us/development/release/versioning.md#rule-release-recovery-authorization)

<a id="rule-beta-publication"></a>

> !rule-id `beta-publication`
>
> !evidence [检查与验收依据](../../../en-us/development/release/versioning.md#rule-beta-publication)

## 本地测试与正式发布

停止发布 Nightly：不再提供定时或手动 Nightly 工作流，发布入口也会拒绝创建、
恢复或公开 Nightly。开发测试使用本地构建。历史 Nightly 版本号仍可识别和比较，
以兼容已有安装和更新记录。

`dev` 中提交的版本清单统一使用 `0.0.0` 作为中性占位符。发布快照会在不可变
tag 中把这个占位符替换为目标版本，`dev` 本身不携带面向用户的正式发布版本号。

`pnpm build:local` 将 `X.Y.Z-debug.<hash>` 写入应用和安装包。它从本地
`upstream/main` 引用读取正式版的核心版本，并使用当前提交的 Git 缩写哈希，
不会联网拉取。如果本地没有该引用，命令会说明已回退到仓库清单的核心版本。
可用 `pnpm build:local --base-version X.Y.Z` 指定基础版本。开头为零且全为数字的哈希
会加上 `g` 前缀，以符合 SemVer。命令使用当前工作树的源码，不修改发布版本文件、
不生成签名更新包，也不分配发布标签。

Windows 本地 NSIS 安装包支持在已登记的安装目录中覆盖任意已有的 Tunnelde
正式版或调试版，包括同版本重装和降级。每次本地构建都会在临时 Tauri 配置中
显式设置 `bundle.windows.allowDowngrades` 为 `true`，即使 Tauri 当前默认值已为
`true`。覆盖配置保留应用标识和 NSIS 安装模式。使用交互式安装时，同版本选择
重新安装，不同版本选择不卸载直接继续，即可原位覆盖。发布清单、签名设置、
更新包签名校验和签名版本绑定校验继续遵循现有策略。

构建过程先使用暂存草稿，四个桌面目标、签名与 `latest.json` 全部验证通过后
才公开。Beta 公开为预发布版本，只有当前正式版设置为 Latest。
软件更新按完整语义版本比较已获取的各页结果，不依赖 GitHub 页面显示顺序或字符串排序。

安装包、自动更新包及签名文件均在文件名中包含版本号，例如
`Tunnelde_0.29.0-beta.4_aarch64.app.tar.gz` 和对应的 `.sig`。
更新清单 `latest.json` 保留固定名称，清单内的链接指向带版本号的实际文件。
GitHub 自动提供的 Source code 下载项由平台生成。

通常保留不可变的发布历史。确需清理或重发时，须有明确授权，先备份 Release 元数据
与 tag 历史，核对替代源码后再删除被替代的下载；从该源码重新构建安装包，验证完成后
再公开，不得把旧安装包改名冒充替代版本。同号重发属于维护例外，不能用来重置公测计数。
同版本替换需要手动安装。手动检查官方更新源才会提供回退选项，回退安装前须确认。
删除远端 tag 不会改变用户已安装软件中记录的版本号。

工作流触发与恢复步骤见[发布操作说明](releases.md)。
[English](../../../en-us/development/release/versioning.md)

软件更新只提供正式版和公测版，不提供 Nightly 开发快照。
历史 Nightly 渠道设置会自动迁移为正式版。
