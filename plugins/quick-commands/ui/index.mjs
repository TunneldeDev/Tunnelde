import { createQuickCommands } from "./QuickCommands.mjs";
import {
  isCommandList,
  normalizeTerminalTabId,
  readTargetSnapshot,
  terminalTargets,
  terminalWriteData,
} from "./model.mjs";

export function activate(context) {
  context.views.register("main", createQuickCommands(context));
}

export {
  isCommandList,
  normalizeTerminalTabId,
  readTargetSnapshot,
  terminalTargets,
  terminalWriteData,
};
