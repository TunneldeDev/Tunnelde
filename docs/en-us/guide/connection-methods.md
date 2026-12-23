# Connection methods

[User guide](README.md) · [简体中文](../../zh-cn/guide/connection-methods.md)

Open **Connection methods** on Welcome or from the command palette (F1).
Use the arrow keys to change methods. Selecting a method does not start a connection.

**SSH** uses Tunnelde's built-in terminal by default. Select a saved SSH host and choose
**Connect** for the usual host key and sign-in prompts, or choose **New host**. To open a one-time endpoint in the selected external client, explicitly enable **Use an external SSH client**. The external client handles its own sign-in. Saved hosts continue to use Tunnelde's reviewed connection flow.
Existing hosts, shortcuts, SSH routes and SFTP still work as before.

## RDP desktop in Tunnelde

Create a host with protocol **RDP** and optionally save its username. Open it from
Hosts or quick access, or select **RDP** in **Connection methods** and choose
**Open desktop**. The remote desktop appears in a workspace tab. Enter the
username, optional domain and password in that tab. With **Remember password**
enabled for a saved host, **Connect** can reuse the vault password after a manual
disconnect when the destination and login still match. The password field clears
after connection admission. Workspace snapshots never include passwords.
To launch a configured external RDP client instead, enable **Use an external RDP client**
for that connection.

Open **Advanced RDP settings** on the toolbar before or during a connection.
**Restore defaults** changes the draft until you choose **Save**. Resolution,
cursor and shortcut changes apply to the open desktop. For changes that need a
new connection, choose **Save, reconnect later** to keep working or **Save and
reconnect now** to apply them immediately. If you have no saved password, enter
a one-time password before reconnecting. A saved host keeps its preferences.
A one-off connection keeps them in the current tab.

Restoring a minimized window refreshes the desktop. If an established connection
loses its transport, the tab shows retry progress. **Cancel** stops the retries.
Connection errors appear in the lower-right notification area.

If the server requires a new connection to change resolution, Tunnelde reconnects
at the latest requested size. If a size change remains pending for eight seconds,
the lower-right notification offers **Reconnect**. You can dismiss it to keep
waiting. It disappears when the requested desktop arrives.

The native client uses TLS and CredSSP. Normal TLS validation checks the server
certificate and name. If that validation fails, connection stops before sign-in
and the tab shows the SHA-256 certificate fingerprint. Verify it through the
server administrator before choosing **Trust certificate**. Exceptions are stored
for that host and port. A changed unverified certificate shows both fingerprints
and requires **Replace trusted certificate**. Enter the password again and connect
after approving the certificate. Concurrent changes require a fresh review.

Click the desktop to direct keyboard and mouse input to it. Text input supports
IME composition and pasted text. Local workbench shortcuts yield while desktop
input has focus. Use **Send Ctrl+Alt+Del** for Windows sign-in and security screens.
Press **Ctrl+Alt+Home** from desktop input to focus the local toolbar, then **Tab**
to reach its first control. This also works in fullscreen and keeps fullscreen open.
Ordinary **Tab**, **Shift+Tab** and **Escape** continue to go to the remote desktop.
Resizing the visible panel requests a matching remote resolution.
Switching tabs, splitting or moving the tab retains the connection. **Disconnect**
or **Cancel** stops the current connection. Closing the tab, closing other tabs,
locking the workspace, reloading the main window or quitting releases its native
session. Restoring a saved workspace restores the endpoint form and requires a
new sign-in. RDP connects directly using its own credentials.

External sessions follow the external client's lifecycle.

## VNC desktop

VNC hosts and the VNC connection form open an embedded desktop tab. Enter the
actual TCP port, then choose **Connect**. Username and password fields support the
server's authentication challenge. Passwords stay in memory and clear after
submission or disconnection. Locking the workspace or changing its security
generation closes the desktop and clears credential drafts and server approval.
Restoring a tab restores its endpoint and
requires connecting again. To open a configured external VNC client, enable
**Use an external VNC client for this connection** in **Connection methods**.

The desktop forwards keyboard and mouse input while visible and active. Use the
toolbar to fit the image, send Ctrl+Alt+Del or disconnect. Closing the tab, locking
or quitting the application closes its transport. A server verification request
shows the public-key fingerprint for explicit trust for this connection. Cancelling
while connecting also cancels the pending TCP setup. Moving the tab into a local
floating pane keeps its renderer and connection alive.

Some VNC authentication modes do not encrypt the desktop traffic. Use a trusted
network or an SSH tunnel with those servers. The embedded connection dials the
entered endpoint directly and does not inherit a saved SSH route or proxy.

## External clients

Open **Settings → Network → External connection clients** to see the detected status and path for all five methods. Choose a trusted executable with the native file picker, restore automatic detection, or detect again. Choices are saved per method on this computer and are not included in host exports or portable settings.

**Install client** first shows the client, source and operation in a native confirmation. Windows uses the exact WinGet package for PuTTY or TigerVNC. macOS uses Homebrew for PuTTY when available. Linux opens a visible terminal for the configured apt or dnf system repository and sudo prompt. Built-in clients and systems without a supported package manager show an official installation or support page after confirmation. No installer runs before you confirm. Follow package-manager prompts, then detect the clients again. The app looks only in these locations:

| Method | Windows | macOS | Linux |
| --- | --- | --- | --- |
| VNC | TigerVNC Viewer in `Program Files\TigerVNC\vncviewer.exe` | Built-in Screen Sharing | TigerVNC Viewer in `/usr/bin/xtigervncviewer` or `/usr/bin/vncviewer` |
| SSH, TELNET and serial | PuTTY in `Program Files\PuTTY\putty.exe` | GUI PuTTY in `/opt/homebrew/bin/putty` or `/usr/local/bin/putty` | GUI PuTTY in `/usr/bin/putty` |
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
