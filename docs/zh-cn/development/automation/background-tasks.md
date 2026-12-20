# 后台任务

[English](../../../en-us/development/automation/background-tasks.md)

任务服务将执行、进度上报和界面展示分开。功能模块可以接入公共的可拖动任务窗口，
无需依赖文件管理模块。状态栏入口和 F1 的“后台任务”命令打开同一任务列表。
列表可以保留为可调整大小的浮窗，也可以从活动栏打开，或通过浮窗顶部按钮移入工作区。
拖动侧栏标题或标签即可停靠到任意边缘；活动栏和状态栏按钮会在原位置收起与恢复，
F1 会显示已停靠的面板而不打开第二个窗口。“作为浮动窗口打开”会恢复已保存的浮窗尺寸与位置。任务不会
自动展开窗口。每组按二十项逐步加载，已结束分组默认收起。设置 `visible: false`
即可让任务不出现在此列表中。

入口在有任务运行时高亮，并显示整体进度；总量未知时显示动态进度提示。面板顶部固定
提供批量清空入口，包含折叠分组和分页中的已结束记录，以及提供 `clear` 操作的失败
记录。运行中、暂停、隐藏和仍需恢复处理的任务会保留。批量清理最多同时执行四个
任务源操作并等待完成；单项失败不会阻断其他记录的清理。

传输一直停在“需要处理”时，可用“重试清理”检查原目标端。也可以选择“强制移除任务”，
确认后即使离线也能将待清理的记录移入“已移除的任务”。状态栏会停止提醒，插件任务快照
和批量清理也会排除该记录。展开分组即可查看恢复路径、重试清理或恢复任务提醒。

传输日志用 `cleanupDismissed` 单独保存移除状态，旧记录默认显示。仅已停止且待清理的
传输可以移除。操作会保留源文件、已完成的文件、备份和未确认的回执。目标端可能还有
临时文件，重连后仍可按原有归属和身份校验规则重试清理。清理成功后记录会自动消失。

## 包装异步操作

```ts
import { runBackgroundTask, withBackgroundTask } from "@/lib/tasks/background";

const result = await runBackgroundTask({ title: "建立索引" }, async ({ signal, report }) => {
  for (let index = 0; index < documents.length; index++) {
    signal.throwIfAborted();
    await indexDocument(documents[index], signal);
    report({ progress: { completed: index + 1, total: documents.length, unit: "items" } });
  }
  return documents.length;
});

const refresh = withBackgroundTask(
  (folder: string) => ({ title: `刷新 ${folder}`, visible: false, cancellable: false }),
  async ({ signal }, folder) => refreshFolder(folder, signal),
);
```

包装保留原操作的返回值和异常。可以上报说明及字节数、项目数或百分比进度；省略总量
表示进度暂不确定。取消采用协作方式：点击取消只中止信号，任务在实际操作结束前仍是
运行状态。操作应检查信号，并在 `finally` 中释放资源。取消请求太晚而实际操作成功，
会记录为已完成；其他错误仍记录为失败。支持父级 AbortSignal；
`cancellable: false` 隐藏取消操作。

包装不会自动将 CPU 工作移至工作线程，也不会创建原生进程。前端任务运行时会推迟
托盘 WebView 释放，隐藏任务同样如此。最近一百项已结束的包装任务会随窗口检查点保存
到原生内存，恢复 WebView 后仍可查看；退出程序后不保留。隐藏任务结束后自动移除。

## 接入已有任务服务

已有执行和持久化机制的功能使用 `registerBackgroundTaskSource` 提供快照及订阅：

```ts
const dispose = registerBackgroundTaskSource(
  {
    id: "indexer",
    snapshot: () =>
      jobs.map((job) => ({
        id: job.id,
        title: job.title,
        status: job.status,
        execution: "native",
        updatedAt: job.updatedAt,
        visible: job.showInTaskWindow,
        progress: { completed: job.processed, total: job.total, unit: "items" },
        actions: [{ id: "cancel", label: "取消索引", run: () => cancelJob(job.id) }],
      })),
    subscribe: (changed) => jobEvents.subscribe(changed),
  },
  lifetime.signal,
);
```

任务源 ID 必须唯一，不同源中的任务 ID 可以相同。清理函数或 AbortSignal 会移除订阅
和列表条目，不会擅自取消实际任务。注册应随应用生命周期释放；WebView 重建后重新
订阅并读取权威快照。注册先订阅再读取最终快照，避免漏掉期间事件。旧清理函数不会
移除后来重新注册的源。

状态为 `running`、`paused`、`attention`、`done`、`cancelled`；失败或需要恢复的任务
使用 `attention`。操作包含 ID、可访问名称、可用状态和处理函数，只提供确实支持的
操作。已结束任务的 `clear` 操作参与批量清除。源管理的任务不会被公共服务自动丢弃。

只有实际操作在 WebView 销毁后仍可继续，且任务源能够恢复状态，才应使用
`execution: "native"`。如果仍需 JavaScript 后续处理才能完成，即使调用了原生 IPC，
也应使用 `webview`。

默认行支持说明、进度、错误及操作。需要复杂交互时，可以通过
`src/features/tasks/presentation.ts` 中的 `registerTaskPresentation` 注册专属展示，
并与任务源一起释放。传输适配器负责重连、恢复、限速与临时文件清理；公共窗口负责
分组、分页、焦点及窗口位置大小。

未收到确认的远端临时目录创建操作使用 `ssh/files/artifacts/retained/` 中独立的持久恢复记录。
SQLite FULL 事务同时保存原传输、准确的主机/用户/端口、目录、代次，创建独立清理任务并替换活动代次。
恢复记录及所属索引不使用普通传输检查点的前缀，因此清除原任务不会丢弃它们。
后台列表会从恢复记录重建缺失项；旧的清理或界面快照不能覆盖已收到的确认结果。

只有对应请求的服务器确认能将 `unknown` 改为 `created` 或 `rejected`。
断线、目录不存在/为空、helper 元数据列表都不是完成依据。
确认创建后只允许校验并删除空目录；明确拒绝无需远端 I/O。
独立恢复任务不可继续传输，即使记录了插件来源，也不能授权恢复旧插件运行时。
每个原传输最多八个保留代次，全局最多 128 个。这项内部恢复模型不增加公共插件 RPC。

这是工作台内部的集成接口，不会增加插件权限或改变插件协议版本。外部插件 API 的
稳定性约定另行维护。

任务工具栏将批量操作收纳在菜单中。选择“选择任务”后，每行会出现复选框；选择栏可
批量移除或永久删除对应任务。隐藏任务不参与选择；混合选择会分别提供移除和永久删除操作。“强制移除所有任务”和“强制移除所有未完成任务”会先确认，
并在任务来源支持时请求取消，再将项目移出当前列表。无法取消的操作可能仍由原所有者在
后台继续执行，但任务会隐藏。“已移除的任务”会保留这些记录，直到永久删除。永久删除
仅在该分组中提供；传输任务会持久保留删除标记，文件归属记录保留至临时数据安全清理。迟到的进度
事件或应用重启都不会让任务重新出现。

展开的传输详情分别提供“打开来源位置”和“打开目标位置”按钮。按钮通过现有文件面板
打开父目录，并使用任务记录的本地端点或精确匹配的在线 SSH 会话。远程连接断开时不会
将远程路径误当成本地路径。
