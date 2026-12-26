# 贡献指南

[English](CONTRIBUTING.md) · [简体中文](CONTRIBUTING.zh-cn.md)

请阅读[开发规范](docs/zh-cn/development/working-agreements.md#首要规则把开发规范落实为工程约束)。通过检查验证产品行为、安全、兼容性及稳定的结构要求。通用贡献建议和编辑约定可以仅保留文档，新增 CI 门禁前应评估技术依据和维护成本。

`dev` 是默认分支和贡献目标。请从 `dev` 创建短生命周期分支，向 `dev` 提交 PR，并在必过检查通过后使用 rebase 或 squash 合并。`main` 是稳定分支：只有自动生成的发布 PR 会将其从开发分支晋升。两个分支都禁止直接推送、强制推送和删除。单人维护流程不强制要求额外的审查者。

## PR 标题与提交

请使用 Conventional Commit 格式的标题；GitHub 会在 squash 合并时使用该标题作为提交标题。每个提交标题也必须遵循同一格式，因为贡献 PR 支持两种合并方式。提交正文可以包含说明、破坏性变更尾注和共同作者。PR 策略会检查每个提交、报告无效的提交 SHA，并拒绝不完整的历史。运行 `pnpm install` 后，Husky 会安装本地 `commit-msg` 钩子并运行相同的提交标题校验器。`git commit --no-verify` 只会跳过本地检查；PR 策略仍会验证每个推送的提交。

当保留和审查单个提交有价值时，请使用 **Rebase and merge**。当中途修复应合并为一个改动时，请使用 **Squash and merge**。合并前请重命名或整理贡献分支中不符合格式的提交。Rebase 合并会保留各个改动，但会生成新的提交 SHA。自动生成的 `main` 发布 PR 使用 **Create a merge commit**，以保留已在 `dev` 上审查过的确切提交。

| 类型                                               | 示例                                    | 版本影响 |
| -------------------------------------------------- | --------------------------------------- | -------- |
| `feat`                                             | `feat(themes): add background controls` | Minor    |
| `fix`                                              | `fix(terminal): restore paste`          | Patch    |
| `perf`, `build`                                    | `build: reduce linker work`             | Patch    |
| `revert`                                           | `revert: undo broken migration`         | Patch    |
| `docs`, `test`, `ci`, `chore`, `refactor`, `style` | `docs: explain host authentication`     | Patch    |

破坏性变更请在冒号前添加 `!`，例如 `feat(api)!: replace task transport`。使用 rebase 合并时，自动版本管理会读取每个保留的提交并采用最高版本变更；PR 标题不会替代这些提交。请在承载这些改动的提交中写入 `feat`、`!` 和 `BREAKING CHANGE:`。使用 squash 合并时，请确保最终提交标题和正文保留这些标记。CHANGELOG 会保留各个改动、PR 引用和提交贡献者。项目低于 1.0 时，破坏性变更提升次版本；达到 1.0 后提升主版本。应用依赖变更使用 `fix(deps)`，工作流依赖变更使用 `ci(deps)`。PR 正文保持为 1–3 句话，说明改动及目的；如相关，补充一句简短验证说明。GitHub 会将其直接用作 squash 提交正文；详细日志留在 CI。不要包含凭据。

## 检查

```sh
pnpm install --frozen-lockfile
pnpm check:full
```

拉取或切换分支后，如果文档、开发规则或公开契约源发生变化，请运行 `pnpm generate`。
生成索引继续被 Git 忽略，但运行检查前必须保持为最新状态。

Rust 改动还需要格式化、Clippy 和相关的 Cargo 测试。指向 `dev` 的 PR 在 Linux 上运行相关套件。新 Beta 打标签前及指向 `main` 的发布 PR 转为 Ready 后，完整 CI 会同时运行 Windows 和 macOS 专项检查。请保持 PR 与目标分支同步，并在合并前解决所有审查对话。不要更改必过检查的名称，除非同时更新 `.github/main-ruleset.json` / `.github/dev-ruleset.json` 并应用仓库 Ruleset。

## 发布

普通 PR 无需修改版本号或 CHANGELOG。每次 `dev` 更新都会检查仓库文件、按需刷新 Linux 缓存，并维护一个指向 `main` 的 `release/dev-to-main` PR。该 PR 包含上次晋升以来的所有开发改动、同步后的版本号，以及包含重点、分类详情、PR 链接和贡献者的汇总 CHANGELOG。历史条目会保留。可选的 Unreleased 说明可提供人工整理的重点。

准备就绪后，使用 **Create a merge commit** 审查并合并该发布 PR。确切合并后的源码会被打标签、构建、验证并自动发布为最新稳定版，覆盖全部四个桌面目标。Beta 包从 `vX.Y.Z-beta.N` 标签发布；Actions 中的 **Prepare Beta** 会从当前 dev 快照创建下一个标签。Nightly 发布已禁用；开发测试请使用 `pnpm build:local`。Beta 永远不会替换稳定版更新渠道。不要编辑或贡献到自动生成的发布分支；它会根据最新的 `dev` 和 `main` 引用重新构建。

配置和构建失败恢复见[发布运维](docs/zh-cn/development/release/releases.md)。

## 文档结构

遵循[文档目录说明](docs/README.md)：先按语言、再按用途归档；保持翻译路径对应，移动文档时同步更新链接。仓库级 GitHub 入口应保留英文内容，并提供清晰可见的简体中文翻译链接。

Follow the [documentation directory guide](docs/README.md): language first, then purpose. Keep translated paths aligned and update links when moving pages. Repository-level GitHub entry points should retain English content with a visible Simplified Chinese translation link.
