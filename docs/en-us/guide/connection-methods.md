# Connection methods

[User guide](README.md) · [简体中文](../../zh-cn/guide/connection-methods.md)

Open **Connection methods** on Welcome or from the command palette (F1).
Use the arrow keys to change methods. Selecting a method does not start a connection.

**SSH** uses Tunnelde's built-in terminal. Select a saved SSH host and choose
**Connect** for the usual host key and sign-in prompts, or choose **New host**.
Existing hosts, shortcuts, SSH routes and SFTP still work as before.

## External clients

Install the client for your platform in its standard location. Click **Refresh**
after installation. The desktop app looks only in the locations below.

| Method | Windows | macOS | Linux |
| --- | --- | --- | --- |
| VNC | TigerVNC Viewer in `Program Files\TigerVNC\vncviewer.exe` | Built-in Screen Sharing | TigerVNC Viewer in `/usr/bin/xtigervncviewer` or `/usr/bin/vncviewer` |
| TELNET and serial | PuTTY in `Program Files\PuTTY\putty.exe` | GUI PuTTY in `/opt/homebrew/bin/putty` or `/usr/local/bin/putty` | GUI PuTTY in `/usr/bin/putty` |
| RDP | Remote Desktop Connection (`mstsc.exe` in the system directory) | `/Applications/Windows App.app` with RDP URL support | `/usr/bin/remmina` with the RDP plugin |

For a network connection, enter an ASCII DNS name, IPv4 address or bare IPv6
address. Enter the TCP port separately. Defaults are 5900 for VNC, 23 for
TELNET and 3389 for RDP. For VNC, enter the actual port (for example, 5901 for
display 1). Leave out usernames, passwords, URL prefixes and IPv6 brackets.

**TELNET sends passwords and data in plain text.** Use it only on trusted networks.
Prefer SSH for remote shells. Verify server identity and encryption in the client
before entering credentials.

For a serial connection, attach the device, refresh, select its port and set
the baud rate to match the device. The default is 115200 baud with eight data
bits, no parity, one stop bit and no flow control. Windows lists COM ports,
macOS lists `/dev/cu.*`, and Linux lists numbered `ttyS`, `ttyUSB`, `ttyACM`,
`ttyAMA` and `rfcomm` devices under `/dev`. Check drivers, device permissions
and whether another program has the port open if the client cannot connect.

Choose **Open client**. Tunnelde checks the program and device again. A launch
message confirms the handoff request only. Check the client window for connection
status, sign-in prompts and errors. The client uses its own settings and may
remember destinations or credentials. Tunnelde does not pass SSH credentials,
routes or proxy settings or save these one-time endpoints as hosts. Disconnect
in the client itself. Locking or quitting Tunnelde leaves external sessions open.
