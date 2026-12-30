import type { ShortcutCommand } from "./registry";

/** Eligibility at the focused file pane, after button/navigation guards. */
export function fileShortcutIds({
  text,
  tree,
  ready,
  selected,
  primary,
}: {
  text: boolean;
  tree: boolean;
  ready: boolean;
  selected: number;
  primary: boolean;
}) {
  const ids = ["files.filter", "files.path"];
  if (text) return ids;
  ids.push("files.hidden", "files.back", "files.forward", "files.refresh");
  if (tree || !ready) return ids;
  ids.push(
    "files.undo",
    "files.redo",
    "files.parent",
    "files.selectAll",
    "files.paste",
    "files.newFile",
    "files.newFolder",
  );
  if (selected) ids.push("files.copy", "files.cut", "files.delete", "files.forceDelete");
  if (selected === 1) ids.push("files.rename");
  if (primary) ids.push("files.open", "files.preview");
  return ids;
}

export function editorShortcutIds(commands: readonly ShortcutCommand[]) {
  return ["tab.close", ...commands.map((command) => command.id)];
}
