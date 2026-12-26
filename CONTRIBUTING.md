# Contributing

Read the [development conventions](docs/en-us/development/working-agreements.md#first-rule-enforce-development-rules-in-code) / [开发规范](docs/zh-cn/development/working-agreements.md#首要规则把开发规范落实为工程约束). Use checks for product behavior, security, compatibility and stable structural requirements. General contribution and editorial guidance can remain documentation-only. Review the technical rationale and maintenance cost before adding a CI gate.

[简体中文](CONTRIBUTING.zh-cn.md)

`dev` is the default branch and the target for contributions. Create a short-lived branch from
`dev`, open a PR to `dev`, and rebase or squash merge after required checks pass. `main` is the stable branch:
only the generated release PR promotes development to it. Both branches block direct pushes,
force pushes and deletion. No additional reviewer is required for the solo-maintainer workflow.

## PR titles and commits

Use a Conventional Commit title; GitHub uses that title for the squash commit.
Every commit subject must use the same format, including when squash merging, because contribution
PRs offer both merge methods. Bodies can contain explanations, breaking-change footers and coauthors.
The PR policy checks every commit, reports invalid commit SHAs and rejects incomplete history.
After `pnpm install`, Husky installs a local `commit-msg` hook that runs the same subject
validator. `git commit --no-verify` only skips the local check; PR policy still validates every
pushed commit.

Use **Rebase and merge** when individual commits are useful to retain and review. Use **Squash and
merge** when intermediate fixes should become one change. Rename or consolidate nonconforming
commits on your contribution branch before merging. Rebase merging preserves individual changes
but creates new commit SHAs. Generated release PRs to `main` use **Create a merge commit**
to retain the exact commits already reviewed on `dev`.

| Type                                               | Example                                 | Release effect |
| -------------------------------------------------- | --------------------------------------- | -------------- |
| `feat`                                             | `feat(themes): add background controls` | Minor          |
| `fix`                                              | `fix(terminal): restore paste`          | Patch          |
| `perf`, `build`                                    | `build: reduce linker work`             | Patch          |
| `revert`                                           | `revert: undo broken migration`         | Patch          |
| `docs`, `test`, `ci`, `chore`, `refactor`, `style` | `docs: explain host authentication`     | Patch          |

Add `!` before the colon for a breaking change, for example `feat(api)!: replace task transport`.
With rebase merging, automated versioning reads every retained commit and uses the highest bump;
the PR title is not substituted for those commits. Put `feat`, `!` and `BREAKING CHANGE:` in the
commits that carry those changes. With squash merging, ensure the final commit title and body
retain those markers. CHANGELOG keeps individual changes, PR references and commit contributors.
Breaking changes increase the minor version while the project is below 1.0, and the major version
after 1.0. Use `fix(deps)` for application dependency changes and `ci(deps)` for workflow dependencies.
Keep the PR body to 1–3 sentences describing the change and its purpose, with one short validation
sentence when relevant. GitHub uses it directly as the squash commit body; leave detailed logs in CI.
Do not include credentials.

## Checks

```sh
pnpm install --frozen-lockfile
pnpm check:full
```

After pulling or switching branches, run `pnpm generate` when documentation, development
rules or public contract sources changed. Generated indexes remain ignored and must be current
before running the checks.

Rust changes also require formatting, Clippy and the relevant Cargo tests. PRs to `dev` run the relevant suites on Linux.
Full CI adds Windows and macOS before each new Beta and on ready release PRs to `main`. Keep the PR up to date with its target branch and resolve all review conversations
before merging. Do not change the required-check names without updating `.github/main-ruleset.json` / `.github/dev-ruleset.json`
and applying its repository Ruleset.

## Releases

Ordinary PRs do not need version bumps or changelog edits. Each `dev` update checks repository hygiene, refreshes affected Linux caches and maintains one `release/dev-to-main` PR targeting `main`.
That PR contains all development changes since the last promotion, synchronized versions and a
summarized changelog with highlights, categorized details, PR links and contributors. Historical
entries are preserved. Optional Unreleased notes can supply curated highlights.

Review and merge that release PR with **Create a merge commit** when ready. The exact merged source is tagged, built for
all four desktop targets, verified and automatically published as the latest stable release.
Beta packages publish from `vX.Y.Z-beta.N` tags; **Prepare Beta** in Actions creates the next tag
from the current dev snapshot. Nightly publication is disabled; use `pnpm build:local` for
development testing. Beta never replaces the stable updater channel. Do not edit or contribute to the generated
release branch; it is rebuilt from the latest `dev` and `main` refs.

See [Release operations](docs/en-us/development/release/releases.md) for configuration and failed-build recovery.

## Documentation structure / 文档结构

Follow the [documentation directory guide](docs/README.md): language first, then purpose. Keep translated paths aligned and update links when moving pages.

遵循[文档目录说明](docs/README.md)：先按语言、再按用途归档；保持翻译路径对应，移动文档时同步更新链接。
