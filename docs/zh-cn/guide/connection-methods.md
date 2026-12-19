# 连接方式

[用户指南](README.md) · [English](../../en-us/guide/connection-methods.md)

在欢迎页或命令面板（F1）中打开**连接方式**。可用方向键切换方式，切换时不会自动连接。

**SSH** 使用 Tunnelde 内置终端。选择已保存的 SSH 主机并点击**连接**，照常核对主机密钥并登录，
也可以选择**新建主机**。已有主机、快捷键、SSH 路由和 SFTP 的使用方式不变。

## 外部客户端

请将对应客户端安装到下列标准位置，然后点击**刷新**。桌面应用只在这些位置查找客户端。

| 方式 | Windows | macOS | Linux |
| --- | --- | --- | --- |
| VNC | TigerVNC Viewer，位于 `Program Files\TigerVNC\vncviewer.exe` | 系统自带的屏幕共享 | TigerVNC Viewer，位于 `/usr/bin/xtigervncviewer` 或 `/usr/bin/vncviewer` |
| TELNET 和串口 | PuTTY，位于 `Program Files\PuTTY\putty.exe` | 带图形界面的 PuTTY，位于 `/opt/homebrew/bin/putty` 或 `/usr/local/bin/putty` | 带图形界面的 PuTTY，位于 `/usr/bin/putty` |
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
