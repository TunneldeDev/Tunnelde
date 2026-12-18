# 原生面板验收快照

主窗通过 **关于 > 复制面板诊断** 导出脱敏诊断快照。将 JSON 保存后用以下命令校验：

```sh
pnpm qa:panel-diagnostics /path/to/panel-diagnostics.json
```

校验器会检查精确 build SHA、平台／架构、monitor 与窗口 scale factor、面板归属、
待处理 move 和 drag trace ID，并拒绝 document ID、drag token、权限、凭据等敏感字段。
合法快照只是诊断证据，不代表物理输入或安装版验收已经完成。

<a id="rule-panel-diagnostics"></a>

> !rule-id `panel-diagnostics`
>
> !evidence [检查与验收依据](../../../en-us/development/acceptance/native-panel-acceptance.md#rule-panel-diagnostics)

## 物理输入矩阵

在真实 Windows 和 Linux 机器上执行以下场景，并记录快照及每次 move/drag trace ID：

1. 在单个窗口内捕获并释放指针。
2. 跨重叠窗口拖拽，并拖到所有已注册窗口之外。
3. 放到已有窗口和空白桌面区域。
4. 在负坐标 monitor、多显示器和混合 DPI 下重复。
5. 记录 build SHA、monitor scale 列表、命中目标和迁移后的面板归属。

移动被拒绝时必须保留来源面板和资源；不得为了通过合成输入而削弱原生所有权检查。

<a id="rule-native-panel-acceptance"></a>

> !rule-id `native-panel-acceptance`
>
> !evidence [检查与验收依据](../../../en-us/development/acceptance/native-panel-acceptance.md#rule-native-panel-acceptance)

## SSH/FUSE 与 detached panel

安装版验收需记录 build SHA、原生诊断 event ID 以及最终 session/mount 归属。
面板快照只覆盖窗口和面板拓扑，本身不能证明 SSH 认证、FUSE 连续性、清理或间歇性
detached-panel 场景已经完成。
