# CI 中的前端构建产物

主 CI 工作流分别在 Web、Linux、macOS 和 Windows 任务中构建前端。已有运行样本中的前端构建耗时较短，而每个原生任务还需要 Node 依赖来运行 SDK 和协议检查。Vite 在 Windows 上使用 `chrome105`，其他平台使用 `safari15`。调试构建还会改变压缩和 sourcemap 输出。这些环境差异都属于构建产物的身份信息。

2026-12-14 的一次 GitHub Actions 运行记录了 Web 8 秒、Linux 11 秒、Windows 10 秒和 macOS 46 秒的前端构建步骤。本地构建耗时 4.58 秒，`dist` 约 10 MiB。这些都只是单次观察。尚未测量产物上传和下载成本，而且各平台任务目前并行运行。现有证据还不能证明共享构建产物能缩短端到端检查时间。

在任务间共享前端产物前，应多次比较完整任务耗时，并计入产物生成、上传下载、消费者排队和仍需安装的依赖。保留平台与调试构建变体。单独的构建步骤变快，不能证明 CI 总时长缩短。

来源：[CI 运行 49145030354](https://github.com/TunneldeDev/Tunnelde/actions/runs/49145030354)、[主 CI 工作流](../../../../.github/workflows/ci.yml)、[Vite 配置](../../../../vite.config.ts)。
