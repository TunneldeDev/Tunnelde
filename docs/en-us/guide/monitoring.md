# Remote monitoring and process management

[简体中文](../../zh-cn/guide/monitoring.md)

The monitor page groups CPU, memory, network, disk and GPU into resource cards, combining each chart with its details and adapting to the current panel width. Choose **Edit layout** to drag the heading grip to reorder and the bottom corner to resize. Earlier/later, full/half width and reset buttons provide alternatives. Use Up/Down on the ordering grip and arrow keys on the resize handle; Escape cancels resizing. Narrow panels become one column while retaining desktop width preferences, and long details scroll inside cards. Layouts save per host and restore after reconnection. **Reset layout** affects the current host; resetting panel habits clears every host layout. Custom monitoring plugins manage their own interface; these controls apply to the built-in dashboard.

CPU, memory, network and disk I/O charts share a timestamped history. Dashed
horizontal lines show the scale; hover a chart to inspect the sample time and exact
values. Keyboard users can focus a chart and use Left/Right or Home/End to inspect
samples. Open the full monitoring view from the panel header for larger charts.
The panel and full view share one sampling loop for the same connection. Resizing
changes the chart dimensions without rebuilding its sample geometry.

## Sampling and chart history

By default, opening **Monitor** starts recording for that SSH connection. Recording
continues when you switch tabs, minimize the window or send the app to the tray.
Closing the last monitor stops recording. Reopening it on the same live connection
restores retained samples. Disconnecting clears the in-memory history.

Use **Time range** to follow the latest minute, 5, 15 or 30 minutes, or 1, 6, 12 or
24 hours. The default is 15 minutes. Changing the range preserves older readings.
The sample count, averages and peaks cover the selected range. Longer charts keep
peaks while drawing fewer points. **Pause sampling** suspends this connection until
you resume it. Pauses, failed readings and system sleep can leave gaps in a line.
Rates need two valid consecutive readings.

Open **Monitoring settings** in the toolbar or go to **Settings → Monitoring**.

- Turn off **Keep monitoring in the background** to sample only while visible.
- **When to collect data** lets you record only while the monitor is open, continue
  after the first opening until disconnect, or start automatically on ordinary
  SSH connections. Enabling automatic collection includes existing connections.
  Private plugin connections and dedicated forwarding, proxy and mount transports
  are excluded from automatic collection.
- A longer **Background sampling interval** reduces remote work. It cannot be
  shorter than the foreground interval. Lightweight mode sets a five-second minimum.
- **History retention** limits each connection to 1, 6 or 24 hours, initially 24.
  Reducing it discards older samples and limits the available chart ranges.

## Process management

Open **Processes** from the remote monitoring panel. The process manager refreshes
using **Settings → Monitoring → Foreground sampling interval**, waits for each request to finish,
and pauses while the application is hidden. Lightweight mode uses at least five
seconds between requests. **Pause updates** freezes the current view; **Refresh**
still requests one sample. An unsuccessful refresh keeps the previous rows and their
last successful update time.

Search by process name, PID, user, group, UID or GID. Click a column heading to sort;
click again to reverse its order. Unknown metrics sort last. Large lists use pages
of 100 processes. The table scrolls horizontally in narrow windows. Select a row to
inspect the user/group IDs, parent PID, thread count, state and per-core CPU usage.

| Metric           | Meaning and limitations                                                                                                                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CPU              | Recent process CPU-time delta divided by the machine CPU-time delta, normalized to 0–100%. The per-core value in details can exceed 100% on multicore machines. The first sample has no interval yet.                   |
| Memory           | Resident memory (RSS). Shared pages can be included in several processes.                                                                                                                                               |
| Disk read/write  | Linux `/proc/PID/io` reports storage bytes, excluding cache hits. Windows CIM reports process I/O transfer bytes, which may include cached and non-disk I/O. Unavailable on macOS. Permissions may restrict access.     |
| TCP receive/send | Best-effort rates from visible TCP socket byte counters reported by `ss`. Does not include UDP, sockets that disappear between samples, or inaccessible owners. Shared sockets may be attributed to multiple processes. |
| GPU              | The busiest engine exposed by NVIDIA `nvidia-smi` or Linux DRM `fdinfo`. Driver capabilities determine availability.                                                                                                    |
| GPU memory       | Allocations exposed by the driver, deduplicated per device/client. NVIDIA compute-process accounting does not cover every graphics allocation.                                                                          |

`—` means unsupported, inaccessible or waiting for a valid second sample. Process monitoring detects the remote system: Linux uses `ps` and `/proc`, macOS uses system `ps` and `sysctl`, and Windows uses PowerShell and CIM. Collection does not install tools or request elevated permissions. macOS thread counts, I/O, TCP and GPU metrics are unavailable here; Windows UID/GID, TCP and GPU metrics are unavailable. Windows usernames require sufficient permissions. GPU support is optional. These counters are not a complete accounting
system for all process traffic or shared resources.

**Stop** uses the SSH user's existing permissions after confirmation. Linux and macOS send SIGTERM; Windows terminates the process directly.
PIDs 0 and 1 are protected. The application checks the process start identifier immediately
before sending the signal and rejects a process that has exited or been replaced.
Closing the dialog or switching servers invalidates a pending confirmation.

Process tables offer 25/50/100/200 rows, first/last navigation, direct page jumps and internal scrolling. Right-click or Shift+F10 opens process-tree termination, remote executable location and details. Tree termination requires confirmation. Run new task submits a background command as the SSH user (`sh` on Linux/macOS, PowerShell on Windows) with an optional absolute working directory. Windows accepts drive paths, UNC paths and SFTP `/C:/` paths; command length is bounded by the default SSH shell. Its PID acknowledges submission; there is no interactive terminal and input/output are discarded.

The monitor page and panel provide CPU, memory, disk, adapter and available NVIDIA GPU details. CPU includes speed, processes, threads, Linux file handles and logical CPU usage. Disks include activity, response time and rates. Values come from readable remote sources; missing tools/drivers and initial rates remain unavailable.

## Windows and macOS system sampling

The dashboard samples the remote SSH host's operating system. Windows uses PowerShell/CIM
for CPU usage and logical CPUs, available physical memory, pagefile usage, system-drive space,
uptime, physical-disk throughput and network-interface byte counters. Optional providers fail
independently. The Unix load average has no Windows equivalent and remains unavailable.

macOS uses `top` for a recent CPU interval, `vm_stat` with the actual VM page size for memory,
`sysctl` for hardware, swap, load and uptime, `df` for the writable data volume (or `/` on older
systems), `netstat` for unique link-layer interface counters, and I/O Registry storage byte
counters. Available memory is free + inactive + speculative pages; this can differ from Activity
Monitor's memory-pressure accounting. Real-time CPU frequency, per-core CPU, disk latency and
GPU usage are unavailable from these unprivileged collectors. Windows GPU names/drivers may
be reported without utilization or trustworthy video-memory counters.

The first cumulative network/disk sample waits for a second observation before displaying a
rate. Counter resets, disappeared/new devices and host reboots do not generate artificial
spikes. Missing optional data is `—`, including chart gaps; a failed core collector reports an
error and retains the last successful sample instead of returning an all-zero dashboard.
Collection does not install software or request administrator/root permissions.
