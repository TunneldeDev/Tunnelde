# CI 中的前端构建产物

主 CI 工作流只在 Linux 上构建一次前端。选中 Web 任务时由它负责构建，仅涉及原生代码时由 Linux Rust 任务构建。桌面测试使用 Tauri 的开发地址。Vite 在 Windows 上使用 `chrome105`，其他平台使用 `safari15`。调试构建还会改变压缩和 sourcemap 输出。正式打包时保留各目标平台的构建产物。

## 测试选择

[筛选脚本](../../../../scripts/ci/build/select-checks.mjs)将待测合并结果与目标分支的基准提交比较。草稿跳过详细检查。指向 `dev` 的非草稿 PR 只使用 Linux。界面改动运行 Web，原生改动运行 Rust 和调试器，共享契约、混合或无法归类的改动运行两组检查。可移植的 OTA 测试也在 Linux 上执行。macOS 汇总说明 Linux 已编译但无法运行 Mach-O 测试程序；未选中 Windows 检查时，其汇总会说明桌面验证已推迟。

Web 测试和生成器读取的原生源文件按负责该契约的 Rust 模块归组。筛选脚本覆盖整个共享目录，包括新增文件和嵌套文件。模块入口与子模块放在同一目录中，新增共享契约时按所属模块目录归类。统一存放品牌资源的 `assets/brand/` 目录，以及原生 crate 根目录下的 Cargo 和 Tauri 清单，也会触发两组检查。

推送 `dev` 时检查仓库文件，仅在相关依赖或工具链变动时刷新 Linux 缓存。指向 `main` 的非草稿发布 PR、新 Beta 的发布前检查和手动 CI 会并行启动完整 Linux 套件和 Windows 原生测试。Linux 同时交叉编译两个 macOS 目标及 Rust 测试程序，并编译检查两个原生 OTA 工具。任何必需套件失败、取消或漏跑都会阻止发布验证通过。Linux 无法运行 macOS 测试程序，GUI 和 OTA 验收仍需手动触发 macOS 工作流。合入 `main` 后直接进入正式发布流程，不再重复整套 CI。

Linux 交叉编译一次启用调试器的 macOS 库测试程序，Windows 则在原生 runner 上构建对应程序，覆盖原生窗口和文件系统的条件编译分支。Linux 无法执行 macOS Mach-O 测试程序。[平台筛选脚本](../../../../scripts/ci/build/run-platform-tests.mjs)选取依赖宿主系统的用例，例如真实进程采集、文件共享、原子替换和存储锁。通用协议、解析器和内存测试只在 Linux 上运行。Windows 系统凭据库测试单独隔离运行，原生 macOS 签名和钥匙串检查在发布打包期间运行。CLI 测试程序使用默认功能构建，Windows 运行重定向输入输出和套接字场景。

## 历史测量

2026-12-14 的一次 GitHub Actions 运行记录了 Web 8 秒、Linux 11 秒、Windows 10 秒和 macOS 46 秒的前端构建步骤。本地构建耗时 4.58 秒，`dist` 约 10 MiB。这些都只是单次观察。尚未测量产物上传和下载成本，而且各平台任务目前并行运行。现有证据还不能证明共享构建产物能缩短端到端检查时间。

在任务间共享前端产物前，应多次比较完整任务耗时，并计入产物生成、上传下载、消费者排队和仍需安装的依赖。保留平台与调试构建变体。单独的构建步骤变快，不能证明 CI 总时长缩短。

来源：[CI 运行 49145030354](https://github.com/TunneldeDev/Tunnelde/actions/runs/49145030354)、[主 CI 工作流](../../../../.github/workflows/ci.yml)、[Vite 配置](../../../../vite.config.ts)。
