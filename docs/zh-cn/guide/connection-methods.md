# 连接方式

[用户指南](README.md) · [English](../../en-us/guide/connection-methods.md)

在欢迎页或命令面板（F1）中打开**连接方式**。可用方向键切换方式，切换时不会自动连接。

**SSH** 默认使用 Tunnelde 内置终端。选择已保存的 SSH 主机并点击**连接**，照常核对主机密钥并登录，
也可以选择**新建主机**。如需让外部客户端打开一次性地址，请明确启用**本次连接使用外部 SSH 客户端**。
外部客户端自行处理登录。已保存主机仍使用 Tunnelde 原有的受审查连接流程。

## 外部客户端

打开**设置 → 网络 → 外部连接客户端**，查看全部五种方式各自的检测状态和路径。可通过系统文件选择器选择可信可执行文件、恢复自动检测或重新检测。选择按连接方式保存在本机，不会进入主机导出或可移植设置。

点击**安装客户端**后，原生确认框会先显示客户端、来源和操作。Windows 使用 PuTTY 或 TigerVNC 的精确 WinGet 软件包。macOS 在具备 Homebrew 时用其安装 PuTTY。Linux 在可见终端中调用系统 apt 或 dnf 软件源，并显示 sudo 权限提示。系统内置客户端或没有受支持包管理器时，确认后打开官方安装或支持页面。确认前不会启动安装程序。请按包管理器提示操作，然后重新检测。应用只在以下位置查找客户端：

| 方式 | Windows | macOS | Linux |
| --- | --- | --- | --- |
| VNC | TigerVNC Viewer，位于 `Program Files\TigerVNC\vncviewer.exe` | 系统自带的屏幕共享 | TigerVNC Viewer，位于 `/usr/bin/xtigervncviewer` 或 `/usr/bin/vncviewer` |
| SSH、TELNET 和串口 | PuTTY，位于 `Program Files\PuTTY\putty.exe` | 带图形界面的 PuTTY，位于 `/opt/homebrew/bin/putty` 或 `/usr/local/bin/putty` | 带图形界面的 PuTTY，位于 `/usr/bin/putty` |
| RDP | 系统目录中的远程桌面连接（`mstsc.exe`） | 支持 RDP 链接的 `/Applications/Windows App.app` | 安装了 RDP 插件的 `/usr/bin/remmina` |

网络连接请输入 ASCII DNS 名称、IPv4 地址或不带方括号的 IPv6 地址。另行填写 TCP 端口，
VNC、TELNET 和 RDP 默认分别为 5900、23 和 3389。VNC 使用实际端口号，例如显示编号 1
通常对应 5901。地址中不要包含用户名、密码、协议前缀或方括号。

**TELNET 以明文传输密码和数据。** 请仅在可信网络中使用。远程终端优先使用 SSH。
输入凭据前，请在客户端中核对服务器身份和加密方式。

串口连接请先接入设备并刷新，选择串口并将波特率设为与设备一致。默认波特率为 115200，
使用 8 位数据位、无校验、1 位停止位和无流控。Windows 列出 COM 端口，macOS 列出
`/dev/cu.*`，Linux 列出 `/dev` 下带数字编号的 `ttyS`、`ttyUSB`、`ttyACM`、
`ttyAMA` 和 `rfcomm` 设备。若客户端无法连接，请检查驱动、设备权限和端口占用情况。

点击**打开客户端**时，Tunnelde 会再次检查程序和设备。启动提示仅表示已请求交接。
请在客户端窗口中查看连接状态、登录提示和错误。客户端使用自己的配置，可能会记住目标和凭据。
Tunnelde 不会传递 SSH 凭据、路由或代理设置，也不会把这些临时目标保存为主机。
请在客户端中断开连接。锁定或退出 Tunnelde 后，外部会话仍会保持打开。
