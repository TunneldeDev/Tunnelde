import { languageCode, translations } from "./translations.mjs";
import {
  MAX_COMMANDS,
  MAX_COMMAND_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
  STORAGE_KEY,
  isCommandList,
  readTargetSnapshot,
  terminalWriteData,
  uniqueId,
} from "./model.mjs";
import { renderQuickCommands } from "./render.mjs";

export function createQuickCommands(context) {
  const React = context.sdk.react;
  const components = context.sdk.components;
  const t = translations[languageCode()];

  function QuickCommands() {
    const [commands, setCommands] = React.useState([]);
    const [loading, setLoading] = React.useState(true);
    const [storageLocked, setStorageLocked] = React.useState(true);
    const [storageError, setStorageError] = React.useState("");
    const [terminals, setTerminals] = React.useState([]);
    const [targetsLoading, setTargetsLoading] = React.useState(false);
    const [targetError, setTargetError] = React.useState("");
    const [selectedId, setSelectedId] = React.useState("");
    const [query, setQuery] = React.useState("");
    const [editingId, setEditingId] = React.useState(null);
    const [formOpen, setFormOpen] = React.useState(false);
    const [name, setName] = React.useState("");
    const [commandText, setCommandText] = React.useState("");
    const [description, setDescription] = React.useState("");
    const [formError, setFormError] = React.useState("");
    const [review, setReview] = React.useState(null);
    const [notice, setNotice] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const request = React.useRef(0);
    const reviewRef = React.useRef(null);

    React.useEffect(() => {
      let current = true;
      context.resources
        .run(
          (signal) =>
            context.api.call("storage.get", { key: STORAGE_KEY }, { signal, timeoutMs: 10000 }),
          { signal: context.signal, timeoutMs: 12000 },
        )
        .then((saved) => {
          if (!current) return;
          if (saved === null) {
            setCommands([]);
            setStorageLocked(false);
          } else if (isCommandList(saved)) {
            setCommands(saved.map((item) => ({ ...item })));
            setStorageLocked(false);
          } else {
            setStorageError(t.invalidStorage);
          }
          setLoading(false);
        })
        .catch((error) => {
          if (!current || error?.name === "AbortError") return;
          setStorageError(error instanceof Error ? error.message : t.saveFailed);
          setLoading(false);
        });
      return () => {
        current = false;
      };
    }, []);

    const refreshTargets = React.useCallback(async (autoSelectActive = false) => {
      const operation = ++request.current;
      setTargetsLoading(true);
      setTargetError("");
      try {
        const next = await context.resources.run(
          (signal) => readTargetSnapshot(context.api, signal),
          {
            signal: context.signal,
            timeoutMs: 12000,
          },
        );
        if (operation !== request.current || context.signal.aborted) return;
        setTerminals(next);
        setSelectedId((current) => {
          if (next.some((item) => item.id === current)) return current;
          return autoSelectActive ? (next.find((item) => item.isActive)?.id ?? "") : "";
        });
      } catch (error) {
        if (operation === request.current && error?.name !== "AbortError") {
          setTerminals([]);
          setSelectedId("");
          setTargetError(error instanceof Error ? error.message : t.unavailable);
        }
      } finally {
        if (operation === request.current) setTargetsLoading(false);
      }
    }, []);

    React.useEffect(() => {
      void refreshTargets(true);
    }, [refreshTargets]);

    React.useEffect(() => {
      const selected = terminals.find((item) => item.id === selectedId);
      if (review && !selected) {
        setReview(null);
        setTargetError(t.targetChanged);
      }
    }, [review, selectedId, terminals]);

    React.useEffect(() => {
      if (!review || !reviewRef.current) return;
      reviewRef.current.scrollIntoView({ block: "nearest" });
    }, [review]);

    async function persist(next, message) {
      if (storageLocked) return false;
      if (!isCommandList(next)) {
        setFormError(t.tooLong);
        return false;
      }
      setBusy(true);
      setFormError("");
      try {
        await context.resources.run(
          (signal) =>
            context.api.call(
              "storage.set",
              { key: STORAGE_KEY, value: next },
              { signal, timeoutMs: 10000 },
            ),
          { signal: context.signal, timeoutMs: 12000 },
        );
        setCommands(next);
        setStorageError("");
        setNotice(message);
        return true;
      } catch (error) {
        const message = error instanceof Error ? error.message : t.saveFailed;
        setFormError(message);
        setStorageError(message);
        return false;
      } finally {
        setBusy(false);
      }
    }

    function startEditing(item = null) {
      setFormOpen(true);
      setEditingId(item?.id ?? null);
      setName(item?.name ?? "");
      setCommandText(item?.command ?? "");
      setDescription(item?.description ?? "");
      setFormError("");
      setNotice("");
      setReview(null);
    }

    function closeEditor() {
      setFormOpen(false);
      setEditingId(null);
      setName("");
      setCommandText("");
      setDescription("");
      setFormError("");
    }

    async function saveCommand(event) {
      event.preventDefault();
      const cleanName = name.trim();
      if (!cleanName) return setFormError(t.noName);
      if (!commandText.trim()) return setFormError(t.noCommand);
      if (cleanName.includes("\0") || commandText.includes("\0") || description.includes("\0")) {
        return setFormError(t.invalidText);
      }
      if (
        cleanName.length > MAX_NAME_LENGTH ||
        commandText.length > MAX_COMMAND_LENGTH ||
        description.length > MAX_DESCRIPTION_LENGTH
      ) {
        return setFormError(t.tooLong);
      }
      if (!editingId && commands.length >= MAX_COMMANDS) return setFormError(t.tooMany);
      if (
        commands.some(
          (item) =>
            item.id !== editingId &&
            item.name.localeCompare(cleanName, undefined, { sensitivity: "accent" }) === 0,
        )
      ) {
        return setFormError(t.duplicate);
      }
      const item = {
        id: editingId ?? uniqueId(),
        name: cleanName,
        command: commandText,
        description: description.trim(),
      };
      const next = editingId
        ? commands.map((existing) => (existing.id === editingId ? item : existing))
        : [...commands, item];
      if (await persist(next, t.saved)) {
        closeEditor();
      }
    }

    async function removeCommand(item) {
      if (busy || storageLocked) return;
      setBusy(true);
      const confirmed = await context.resources
        .run(
          (signal) =>
            context.api.call(
              "ui.confirm",
              { message: `${t.deleteConfirm}\n\n${item.name}\n${item.command}` },
              { signal, timeoutMs: 55000 },
            ),
          { signal: context.signal, timeoutMs: 57000 },
        )
        .catch(() => false);
      setBusy(false);
      if (!confirmed) return;
      const next = commands.filter((existing) => existing.id !== item.id);
      if (await persist(next, t.deleted)) {
        setReview((current) => (current?.commandId === item.id ? null : current));
      }
    }

    function beginReview(item, action) {
      setNotice("");
      setTargetError("");
      const selected = terminals.find((terminal) => terminal.id === selectedId);
      if (!selected) {
        setTargetError(t.unavailable);
        return;
      }
      setReview({
        commandId: item.id,
        text: item.command,
        name: item.name,
        action,
        targetTabId: selected.tabId,
        targetLabel: `${selected.isActive ? `● ${t.active} · ` : ""}${selected.title} · ${selected.address}\n${selected.id}`,
      });
    }

    async function confirmReview() {
      const pending = review;
      if (!pending || busy) return;
      const selected = terminals.find((terminal) => terminal.id === selectedId);
      if (!selected || selected.tabId !== pending.targetTabId) {
        setReview(null);
        setTargetError(t.targetChanged);
        void refreshTargets(false);
        return;
      }
      if (!pending.text.trim()) {
        setReview(null);
        setTargetError(t.emptyTerminal);
        return;
      }
      const currentCommand = commands.find((item) => item.id === pending.commandId);
      if (!currentCommand || currentCommand.command !== pending.text) {
        setReview(null);
        setTargetError(t.commandChanged);
        return;
      }
      setBusy(true);
      setTargetError("");
      try {
        const latest = await context.resources.run(
          (signal) => readTargetSnapshot(context.api, signal),
          {
            signal: context.signal,
            timeoutMs: 12000,
          },
        );
        const currentTarget = latest.find((item) => item.id === selectedId);
        if (!currentTarget || currentTarget.tabId !== pending.targetTabId) {
          setTerminals(latest);
          setReview(null);
          setSelectedId("");
          setTargetError(t.targetChanged);
          return;
        }
        const approved = await context.resources.run(
          (signal) =>
            context.api.call(
              "ui.confirm",
              {
                message: `${pending.action === "run" ? t.runIntro : t.insertIntro}\n\n${t.selectedTerminal}: ${pending.targetLabel}\n\n${pending.action === "run" ? t.runConfirm : t.insertConfirm}\n\n${pending.text}`,
              },
              { signal, timeoutMs: 55000 },
            ),
          { signal: context.signal, timeoutMs: 57000 },
        );
        if (!approved) {
          setReview(null);
          return;
        }
        const confirmedSnapshot = await context.resources.run(
          (signal) => readTargetSnapshot(context.api, signal),
          { signal: context.signal, timeoutMs: 12000 },
        );
        const confirmedTarget = confirmedSnapshot.find((item) => item.id === selectedId);
        if (!confirmedTarget || confirmedTarget.tabId !== pending.targetTabId) {
          setTerminals(confirmedSnapshot);
          setReview(null);
          setSelectedId("");
          setTargetError(t.targetChanged);
          return;
        }
        const confirmedCommand = commands.find((item) => item.id === pending.commandId);
        if (!confirmedCommand || confirmedCommand.command !== pending.text) {
          setReview(null);
          setTargetError(t.commandChanged);
          return;
        }
        const sending = terminalWriteData(pending.action, pending.text);
        await context.resources.run(
          (signal) =>
            context.api.call(
              "terminal.write",
              { sessionId: confirmedTarget.id, data: sending },
              { signal, timeoutMs: 10000 },
            ),
          { signal: context.signal, timeoutMs: 12000 },
        );
        setTerminals(confirmedSnapshot);
        setReview(null);
        setNotice(pending.action === "run" ? t.ran : t.inserted);
      } catch (error) {
        setTargetError(error instanceof Error ? error.message : t.targetChanged);
        setReview(null);
        void refreshTargets(false);
      } finally {
        setBusy(false);
      }
    }

    return renderQuickCommands({
      React,
      components,
      t,
      commands,
      loading,
      storageLocked,
      storageError,
      terminals,
      targetsLoading,
      targetError,
      selectedId,
      query,
      editingId,
      formOpen,
      name,
      commandText,
      description,
      formError,
      review,
      notice,
      busy,
      reviewRef,
      setSelectedId,
      setTargetError,
      setQuery,
      setName,
      setCommandText,
      setDescription,
      setReview,
      setNotice,
      refreshTargets,
      startEditing,
      closeEditor,
      saveCommand,
      removeCommand,
      beginReview,
      confirmReview,
    });
  }

  return QuickCommands;
}
