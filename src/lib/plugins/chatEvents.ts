import {
  type ChatMessage,
  type PluginChatBlock,
  chatRecord,
  id,
  normalizeChatBlock,
  text,
} from "./pluginChat";

/** The stream is scoped to one view/session/run; stale or repeated packets cannot replace newer output. */
export function applyChatEvent(
  block: PluginChatBlock,
  viewId: string,
  payload: unknown,
): PluginChatBlock {
  const event = chatRecord(payload);
  if (event.viewId !== viewId || !Number.isSafeInteger(event.seq) || Number(event.seq) < 0)
    return block;
  if (event.sessionId !== block.activeSessionId) {
    // A background conversation may finish while the user is viewing another one.
    // Only its own terminal event can clear its history row's running state.
    const session = block.sessions.find((item) => item.id === event.sessionId);
    if (
      session?.running &&
      session.runId === event.runId &&
      ["done", "error"].includes(String(event.type))
    )
      return {
        ...block,
        sessions: block.sessions.map((item) =>
          item === session ? { ...item, running: false } : item,
        ),
      };
    return block;
  }
  if (block.run && (event.runId !== block.run.id || Number(event.seq) <= block.run.seq))
    return block;
  if (!block.run && event.type !== "snapshot") return block;
  const seq = Number(event.seq);
  if (event.type === "snapshot") {
    const snapshot = normalizeChatBlock(event.block);
    return snapshot &&
      snapshot.activeSessionId === block.activeSessionId &&
      (!block.run || snapshot.run?.id === block.run.id)
      ? { ...snapshot, run: snapshot.run ? { ...snapshot.run, seq } : null }
      : block;
  }
  const run = block.run!;
  if (event.type === "activity" && id(event.messageId) && Array.isArray(event.activity)) {
    const previous = block.messages.find((message) => message.id === event.messageId);
    if (previous && previous.role !== "assistant") return block;
    const normalized = normalizeChatBlock({
      ...block,
      messages: [
        {
          ...previous,
          id: event.messageId,
          role: "assistant",
          content: previous?.content ?? "",
          activity: event.activity,
        },
      ],
    });
    const message = normalized?.messages[0];
    if (!message) return block;
    return {
      ...block,
      run: { ...run, seq },
      messages: previous
        ? block.messages.map((item) => (item.id === message.id ? message : item))
        : [...block.messages.slice(-499), message],
    };
  }
  if (event.type === "delta" && id(event.messageId) && typeof event.delta === "string") {
    const messageId = id(event.messageId),
      previous = block.messages.find((message) => message.id === messageId);
    if (previous && previous.role !== "assistant") return block;
    const content = `${previous?.content ?? ""}${event.delta.slice(0, 262144)}`.slice(0, 1048576);
    const message: ChatMessage = { ...previous, id: messageId, role: "assistant", content };
    return {
      ...block,
      run: { ...run, seq },
      messages: previous
        ? block.messages.map((item) => (item.id === messageId ? message : item))
        : [...block.messages.slice(-499), message],
    };
  }
  if (event.type === "approval") {
    const normalized = normalizeChatBlock({ ...block, approvals: [event.approval] })!;
    const approval = normalized.approvals[0];
    return approval
      ? {
          ...block,
          run: { ...run, status: "waiting", seq },
          approvals: [...block.approvals.filter((item) => item.id !== approval.id), approval],
        }
      : block;
  }
  if (event.type === "task") {
    const normalized = normalizeChatBlock({ ...block, tasks: [event.task] })!;
    const task = normalized.tasks[0];
    return task
      ? {
          ...block,
          run: { ...run, seq },
          tasks: [...block.tasks.filter((item) => item.id !== task.id), task].slice(-100),
        }
      : block;
  }
  if (event.type === "done")
    return {
      ...block,
      run: { ...run, status: event.status === "cancelled" ? "cancelled" : "done", seq },
      approvals: [],
    };
  if (event.type === "error")
    return {
      ...block,
      run: { ...run, status: "failed", seq },
      notice: text(event.message),
      approvals: [],
    };
  return block;
}
