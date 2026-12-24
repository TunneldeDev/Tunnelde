import { api } from "@/lib/api/ipc";
import type { TabRecord } from "@/lib/api/types";
import { useWorkspace } from "./index";
import { serializeWorkspace } from "./serialize";

export function persistWorkspace(): void {
  void api.saveTabs(workspaceRecords()).catch(() => undefined);
}

export function workspaceRecords(): TabRecord[] {
  return serializeWorkspace(useWorkspace.getState());
}
