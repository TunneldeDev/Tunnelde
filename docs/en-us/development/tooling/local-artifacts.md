# Local temporary artifacts

The repository ignores `.tmp/` for local plans, QA runs, handoffs and other task material. Generated files may also live in ignored `node_modules/`, `dist/` and Rust `target/` directories, including inside worktrees.

When reclaiming space, inspect the largest task directories and identify their owners. After a task is complete, remove rebuildable dependency and build output such as `node_modules/`, `dist/` and `target/`. Keep evidence that is still used for acceptance, along with signing material and recovery data. Review the contents of an unfamiliar directory before removing it.

After cleanup, compare directory sizes and check `git worktree list` and `git status --short`. This confirms the intended task artifacts were removed and source changes remain intact. The `.tmp/` directory convention is described in the [repository documentation guide](../../../README.md).
