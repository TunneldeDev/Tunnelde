# 仓库职责分组

[English](../../../en-us/development/architecture/repository-layout.md)

第一方文件按变更所属职责组织。单一职责的单文件模块可以保留；多个模块共享明确职责时再建立子目录。开发 README 和 working-agreements 继续作为导航与首要规范入口。

## 文档与自动化

两种语言的开发文档使用 `architecture/`、`automation/`、`acceptance/`、`release/` 和 `tooling/`。插件契约使用 `runtime/`、`editor/`、`files/`、`hosts/`、`workspace/`、`services/` 和 `storage/`。移动文档时，同步更新相对链接、译文依据链接及规则检查绑定。

CI 脚本使用 `scripts/ci/{development,docs,repository,dependencies,contracts,linux,build}/`。Node 测试与被检查脚本同目录。验收场景将运行器、断言及支持模块集中在 `scripts/qa/`。发布计划、发布操作和元数据保留在 `scripts/release/`，使用既有测试入口。

`pnpm test:ci` 通过 `scripts/ci/development/run-node-tests.mjs` 运行 `scripts/ci` 与 `scripts/qa`。运行器和开发规则依据校验器共用 `node-tests.mjs` 的递归发现。发现过程对普通 `.test.mjs` 文件排序、去重，遍历嵌套目录，排除符号链接。空选择和嵌套测试失败都使运行器失败。命名依据必须是已发现文件内声明的有效测试。显式发布 Node 测试目标继续遵循现有选择规则。

## 源码与测试归属

前端测试在 `tests/{app,components,debugger,features,lib,store}/` 中镜像生产所有者目录。功能运行时适配器的测试归入对应功能，包括原先放在 `tests/lib` 的测试。多文件测试套件的支持模块与测试同目录；公共初始化及样式读取器放在 `tests/support/`。

前端插件辅助模块区分运行时、编辑器、文件、主机、工作区和服务。面板辅助模块区分原生传输、本地布局、展示、视图状态和读取模型。会话辅助模块区分连接、拖动所有权、生命周期和工作区动作。状态存储区分文件、主机、监控、偏好、会话、UI 和工作区。设置功能按外观、键盘、网络、配置、存储、更新、已知主机及运行时集成组织。功能和外壳样式跟随所属模块；全局主题 token、基础样式、圆角和样式组合入口保留在 `src/styles/`。

可执行的[迁移映射](../../../../scripts/ci/repository/layout.json)记录每个旧、新路径、明确测试所有者、历史样例哈希和例外理由。`pnpm check:layout` 拒绝退役平铺路径、错放分组、缺失迁移文件、测试归属漂移、无效本地 Markdown 链接和历史样例字节变化。有意调整所有权时同步修改契约。必需 Web CI 运行该门禁和 `pnpm test:ci`；`pnpm check` 包含布局、文档、开发规则校验及 Node 测试。

<a id="rule-repository-responsibility-grouping"></a>

> !rule-id `repository-responsibility-grouping`
>
> !evidence [检查与验收依据](../../../en-us/development/architecture/repository-layout.md#rule-repository-responsibility-grouping)

路径检查无法推断语义职责或单文件例外的内聚性。审阅迁移映射和依赖边界，确认各分组具有共同所有者，根入口、工具和 vendor 例外具有具体理由。

## 第一方目录审计与例外

| 范围                                                                  | 归属决定                                                                                                                                                                                                        |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/app`、`src/components`、`src/features`                           | 应用启动组合生命周期所有者，窗口和插件桥接分别分组。既有功能组件、数据、模型和运行时保留领域归属。about、welcome、connect、history 和 output 等小模块保持内聚。                                                 |
| `src/lib`                                                             | API 包装、扩展契约与运行时、文件、编辑器恢复、事件、字体、主机、键盘、布局、监控、偏好、搜索、任务和更新已有领域所有者。面板、插件和会话的混合职责继续细分；单文件品牌和诊断模块可以保留。                      |
| `src/store`、`src/styles`、`src/debugger`、`src/i18n`                 | 混合状态和样式按上述归属整理。单文件存储、更新、快捷访问和后台任务面板状态保持内聚；调试适配器与语言初始化沿用既有边界。                                                                                        |
| `src-tauri/src`                                                       | 自动化、命令、服务、存储、数据库、诊断、编辑器、日志、挂载、网络、平台、插件、预览、设置、SSH 和凭据库已按领域逻辑及所属测试组织。crate 组合和单职责文件保留现有层级；Rust 模块名和传输所有权继续遵循既有契约。 |
| `scripts/contracts`、`scripts/release`、`scripts/qa`、`scripts/brand` | 生成器保留组合入口和领域目录；发布与验收工具保留内聚场景；品牌生成集中管理。                                                                                                                                    |
| 根配置和仓库入口                                                      | 包管理器、构建器、TypeScript、ESLint 和原生工具使用约定配置路径；许可、贡献、安全和仓库导航保留常规入口。                                                                                                       |
| `assets`、`src-tauri/vendor`、`tests/fixtures`                        | 打包资产和固定上游源码保留完整性检查。历史兼容消费者和语法提供者样例保留路径与字节。第一方 TypeScript 样例辅助模块可以同步私有导入迁移。                                                                        |

可选的编辑器工具配置（包括扩展推荐）可以使用约定的 `.vscode/` 目录。职责分组内新增的内聚嵌套模块无需逐个枚举文件即可通过检查。

修改映射时，审查新模块及其测试的语义归属。自动检查校验声明路径、源码关系、样例字节及 CI 执行；领域行为继续由既有功能、契约、发布和原生测试覆盖。
