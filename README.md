<div align="center">

<img src="assets/brand/mark-256.png" alt="Tunnelde logo" width="128" height="128" />

# Tunnelde

<p>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-528bff" alt="Windows, macOS and Linux" />
  <img src="https://img.shields.io/badge/license-GPL--3.0--only-blue" alt="GPL-3.0-only" />
  <a href="https://github.com/TunneldeDev/Tunnelde/releases"><img src="https://img.shields.io/github/v/release/TunneldeDev/Tunnelde" alt="Latest release" /></a>
</p>
<p>
  <a href="https://github.com/TunneldeDev/Tunnelde/stargazers"><img src="https://img.shields.io/github/stars/TunneldeDev/Tunnelde?style=social" alt="GitHub stars" /></a>
  <a href="https://github.com/TunneldeDev/Tunnelde/releases"><img src="https://img.shields.io/github/downloads/TunneldeDev/Tunnelde/total?style=social" alt="GitHub downloads" /></a>
</p>

[简体中文](README.zh-cn.md) · [English](README.en-us.md) · [仓库文档 / Repository docs](docs/README.md)

**一个轻量、可扩展的桌面 SSH 与 SFTP 工作台。**

连接主机、操作终端、管理文件，让远程工作在同一个工作区中完成。

[官网](https://tunnelde.dev/zh-cn/) · [**下载 Tunnelde**](https://tunnelde.dev/zh-cn/download/) · [使用指南](https://docs.tunnelde.dev/zh-cn/guide/) · [插件市场](https://plugins.tunnelde.dev/zh-cn/)

[功能亮点](#为远程工作而设计) · [下载与安装](#下载与安装) · [相关项目](#相关项目) · [参与贡献](#参与贡献)

</div>

## 为远程工作而设计

- **熟悉的工作台体验** · 参照 GitHub 与 VS Code 的设计和交互习惯，使用侧栏、标签页和分栏组织远程工作，并提供统一搜索入口。
- **轻量运行** · 基于 Tauri 和 Rust 构建，内置 SSH、SFTP 和监控无需 Node。轻量模式减少终端渲染、目录预加载和监控采样的开销。
- **按需扩展** · 通过插件添加命令、面板、主题、文件工具和 AI 助手，支持从市场或本地安装，也提供插件 API 和开发模板。探索 [Tunnelde 插件市场](https://plugins.tunnelde.dev/zh-cn/)。
- **后台工作不中断** · 关闭到托盘时可释放 WebView，让 SSH 会话和文件传输继续运行，重新打开后恢复工作区和未保存的草稿。

## 从连接到管理，在一个工作区完成

<table>
  <tr>
    <td width="50%"><img src="docs/assets/ssh-terminal.png" alt="搜索演示主机并使用 SSH 终端" /></td>
    <td width="50%"><img src="docs/assets/files.png" alt="并排浏览本地和 SSH 远端文件" /></td>
  </tr>
  <tr>
    <td><strong>连接主机，打开终端</strong><br />搜索、分组和收藏主机，使用密码或密钥连接，在终端中执行命令。</td>
    <td><strong>本地与远端文件并排管理</strong><br />浏览、预览和编辑文件，通过后台任务管理传输。</td>
  </tr>
  <tr>
    <td><img src="docs/assets/monitor.png" alt="SSH 连接的 CPU、内存、网络和磁盘监控" /></td>
    <td><img src="docs/assets/plugins.png" alt="插件市场与终端工作区" /></td>
  </tr>
  <tr>
    <td><strong>掌握主机状态</strong><br />查看远端 CPU、内存、网络和磁盘读写时间轴，以及进程信息。</td>
    <td><strong>从插件市场扩展工作台</strong><br />按需添加文件预览、主题、SSHFS 和其他集成。</td>
  </tr>
</table>

### 更多趁手的工具

- **代理、跳板机与端口转发** · 按功能配置 HTTP CONNECT 或 SOCKS5 代理，通过多级 SSH 跳板机连接，并管理本地和远程 TCP 端口转发。
- **主机配置迁移** · 导入 SSH config，或加密导出包含凭据的主机配置，在设备间迁移。
- **文件与传输** · 本地和远端文件支持分栏浏览、编辑与预览。后台传输支持暂停、恢复和限速，并提供适用于兼容主机的传输优化。
- **本地与远端 AI 助手** · 通过兼容插件在本机或已连接的 SSH 主机运行助手。能力、运行时和审批方式取决于插件与运行位置。 [AI 助手指南](docs/zh-cn/guide/ai-assistants.md)
- **工作区与个性化** · 拖动标签和面板分栏，自定义主题、字体和快捷键，使用配置方案保存偏好。未保存的文本草稿可在重启后恢复。
- **资源监控与进程管理** · 查看远端 CPU、内存、网络和磁盘读写的历史采样，查看进程信息并在确认后结束进程。
- **多语言界面** · 支持简体中文、繁体中文、英语、日语、韩语、德语、法语、西班牙语、巴西葡萄牙语和俄语。

完整功能和使用限制见[中文功能介绍](README.zh-cn.md#工作台)和 [English overview](README.en-us.md#workbench)。截图展示了通过本机 SSH 回环连接访问演示文件的场景。

## 下载与安装

在[下载页](https://tunnelde.dev/zh-cn/download/)选择适合你系统的安装包，也可在 [GitHub Releases](https://github.com/TunneldeDev/Tunnelde/releases) 查看各版本的发布文件。

| 系统 | 安装包 |
| --- | --- |
| Windows 10/11 x64 | `.exe` |
| macOS 12+，Apple Silicon / Intel | 对应芯片的 `.dmg` |
| Linux x64 | AppImage 或 `.deb`，需要 WebKitGTK 4.1 |

应用默认使用正式版更新渠道，也可选择公测版。可执行 Node 插件需要单独选择运行时。安装和更新的详细说明见[中文指南](README.zh-cn.md#安装)和 [English guide](README.en-us.md#install)。

## 使用说明

- [文件管理](docs/zh-cn/guide/files.md) · [网络、传输与 SSHFS](docs/zh-cn/guide/network-storage.md) · [快捷键](docs/zh-cn/guide/shortcuts.md)
- [设置与配置方案](docs/zh-cn/guide/settings.md) · [插件概览](docs/zh-cn/guide/plugins.md) · [故障排查](docs/zh-cn/guide/troubleshooting.md)
- [全部中文文档](https://docs.tunnelde.dev/zh-cn/) · [English documentation](https://docs.tunnelde.dev/en-us/)

## 相关项目

| 项目 | 用途 |
| --- | --- |
| [Tunnelde Web](https://github.com/TunneldeDev/Tunnelde-web) | 官网、文档站和插件市场的网站源码 |
| [Tunnelde Hub](https://github.com/TunneldeDev/Tunnelde-hub) | 维护插件目录，审核插件发布信息 |
| [Tunnelde Plugin SDK](https://docs.tunnelde.dev/zh-cn/sdk/) | 插件 API、开发指南和示例 |
| [Tunnelde Plugin Template](https://github.com/TunneldeDev/Tunnelde-plugin-template) | 创建 Tunnelde 插件的项目模板 |

## 参与贡献

欢迎反馈问题、讨论想法或参与开发。提交问题前可先查看[故障排查](docs/zh-cn/guide/troubleshooting.md)，也可以在 [Issues](https://github.com/TunneldeDev/Tunnelde/issues) 和 [Discussions](https://github.com/TunneldeDev/Tunnelde/discussions) 中交流。

项目使用 Tauri 2、Rust、React 和 TypeScript 构建。开发环境和运行命令见[开发说明](README.zh-cn.md#开发)与 [English instructions](README.en-us.md#development)。

贡献目标分支为 `dev`，`main` 用于稳定发布。提交前请阅读[贡献指南](CONTRIBUTING.zh-cn.md)或 [Contributing](CONTRIBUTING.md)。插件开发资料见[插件开发文档](docs/zh-cn/development/plugins/README.md)。

## 贡献者

<a href="https://github.com/TunneldeDev/Tunnelde/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=TunneldeDev/Tunnelde" alt="Tunnelde 贡献者" />
</a>

## 许可

[GNU GPL version 3 only](LICENSE) · [第三方声明](THIRD_PARTY_NOTICES.md) · [引用信息](CITATION.cff) · [版本变更](CHANGELOG.md)
