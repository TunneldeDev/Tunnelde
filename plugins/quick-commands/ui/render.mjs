import {
  MAX_COMMANDS,
  MAX_COMMAND_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_NAME_LENGTH,
} from "./model.mjs";

export function renderQuickCommands(props) {
  const {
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
  } = props;
  const { Button, Field, Input, Textarea, IconButton, EmptyState } = components;
  const selected = terminals.find((item) => item.id === selectedId);
  const visible = commands.filter((item) =>
    `${item.name} ${item.command} ${item.description}`
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  );
  const inputId = React.useId();
  const editorId = React.useId();
  const descriptionId = React.useId();
  const panelStyle = {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    minWidth: 0,
  };
  return React.createElement(
    "main",
    { className: "qc", style: panelStyle, "aria-label": "Quick Commands" },
    React.createElement(
      "header",
      { className: "qc__header" },
      React.createElement("span", { className: "qc__eyebrow" }, t.eyebrow),
      React.createElement(
        "h1",
        { className: "qc__title" },
        "Quick Commands",
        React.createElement("span", { className: "qc__title-mark", "aria-hidden": true }, "+"),
      ),
      React.createElement("p", { className: "qc__subtitle" }, t.subtitle),
    ),
    React.createElement(
      "section",
      { className: "qc__target", "aria-label": t.target },
      React.createElement(
        "div",
        { className: "qc__section-heading" },
        React.createElement("span", { className: "qc__section-index" }, "01"),
        React.createElement(
          "label",
          { className: "qc__section-label", htmlFor: inputId },
          t.target,
        ),
        React.createElement("span", { className: "qc__live-dot", "aria-hidden": true }),
      ),
      React.createElement(
        "select",
        {
          id: inputId,
          className: "qc__select",
          value: selectedId,
          disabled: targetsLoading || busy || terminals.length === 0,
          onChange: (event) => {
            setSelectedId(event.target.value);
            setReview(null);
            setTargetError("");
          },
        },
        React.createElement("option", { value: "" }, targetsLoading ? "…" : t.chooseTarget),
        ...terminals.map((terminal) =>
          React.createElement(
            "option",
            { key: terminal.id, value: terminal.id },
            `${terminal.isActive ? `● ${t.active} · ` : ""}${terminal.title} · ${terminal.address}`,
          ),
        ),
      ),
      React.createElement(
        "div",
        { className: "qc__target-footer" },
        React.createElement(
          "span",
          {
            className: selected ? "qc__target-state qc__target-state--ready" : "qc__target-state",
          },
          selected
            ? `${t.connected}${selected.isActive ? ` · ${t.active}` : ""}`
            : terminals.length
              ? ""
              : t.unavailable,
        ),
        React.createElement(
          "button",
          {
            type: "button",
            className: "qc__text-button",
            onClick: () => {
              void refreshTargets(false);
            },
            disabled: targetsLoading || busy,
          },
          t.refresh,
        ),
      ),
      targetError
        ? React.createElement("p", { className: "qc__alert", role: "alert" }, targetError)
        : null,
    ),
    storageError
      ? React.createElement("div", { className: "qc__alert", role: "alert" }, storageError)
      : null,
    React.createElement(
      "div",
      { className: "qc__library-head" },
      React.createElement(
        "div",
        null,
        React.createElement(
          "div",
          { className: "qc__section-heading" },
          React.createElement("span", { className: "qc__section-index" }, "02"),
          React.createElement("span", { className: "qc__section-label" }, t.commands),
        ),
        React.createElement(
          "span",
          { className: "qc__count" },
          t.count.replace("{{count}}", String(commands.length)),
        ),
      ),
      React.createElement(
        Button,
        {
          size: "sm",
          variant: "secondary",
          onClick: () => startEditing(),
          disabled: loading || storageLocked || busy || commands.length >= MAX_COMMANDS,
        },
        `+ ${t.addSuffix}`,
      ),
    ),
    React.createElement(
      Field,
      { label: t.search, htmlFor: editorId, className: "qc__search-field" },
      React.createElement(Input, {
        id: editorId,
        value: query,
        onChange: (event) => setQuery(event.target.value),
        placeholder: t.search,
        "aria-label": t.search,
      }),
    ),
    loading
      ? React.createElement("div", { className: "qc__loading", role: "status" }, "···")
      : commands.length === 0 && !formOpen
        ? React.createElement(EmptyState, { title: t.empty, body: t.emptyHint })
        : visible.length === 0 && !formOpen
          ? React.createElement(EmptyState, { title: t.noResults })
          : React.createElement(
              "div",
              {
                className: "qc__list",
                role: "list",
                "aria-label": t.count.replace("{{count}}", String(commands.length)),
              },
              ...visible.map((item, index) =>
                React.createElement(
                  "article",
                  {
                    className: "qc__command",
                    role: "listitem",
                    key: item.id,
                    style: { "--qc-order": index },
                  },
                  React.createElement(
                    "div",
                    { className: "qc__command-top" },
                    React.createElement(
                      "span",
                      { className: "qc__command-index" },
                      String(index + 1).padStart(2, "0"),
                    ),
                    React.createElement(
                      "div",
                      { className: "qc__command-main" },
                      React.createElement("h2", { className: "qc__command-name" }, item.name),
                      item.description
                        ? React.createElement(
                            "p",
                            { className: "qc__command-description" },
                            item.description,
                          )
                        : null,
                    ),
                    React.createElement(
                      "div",
                      { className: "qc__icon-actions" },
                      React.createElement(
                        IconButton,
                        {
                          label: t.edit,
                          size: "sm",
                          onClick: () => startEditing(item),
                          disabled: busy || storageLocked,
                          "aria-label": t.edit,
                        },
                        "✎",
                      ),
                      React.createElement(
                        IconButton,
                        {
                          label: t.remove,
                          size: "sm",
                          danger: true,
                          onClick: () => {
                            void removeCommand(item);
                          },
                          disabled: busy || storageLocked,
                          "aria-label": t.remove,
                        },
                        "×",
                      ),
                    ),
                  ),
                  React.createElement("code", { className: "qc__command-code" }, item.command),
                  React.createElement(
                    "div",
                    { className: "qc__command-actions" },
                    React.createElement(
                      Button,
                      {
                        size: "sm",
                        variant: "ghost",
                        onClick: () => beginReview(item, "insert"),
                        disabled: busy || loading || !selected,
                      },
                      t.insert,
                    ),
                    React.createElement(
                      Button,
                      {
                        size: "sm",
                        variant: "primary",
                        onClick: () => beginReview(item, "run"),
                        disabled: busy || loading || !selected,
                      },
                      t.run,
                    ),
                  ),
                ),
              ),
            ),
    formOpen
      ? React.createElement(
          "form",
          {
            className: "qc__editor",
            onSubmit: (event) => {
              void saveCommand(event);
            },
          },
          React.createElement(
            "div",
            { className: "qc__editor-heading" },
            React.createElement("span", { className: "qc__section-index" }, "✳"),
            React.createElement(
              "span",
              { className: "qc__section-label" },
              editingId ? t.edit : t.add,
            ),
          ),
          React.createElement(
            Field,
            { label: t.name, htmlFor: "qc-command-name" },
            React.createElement(Input, {
              id: "qc-command-name",
              autoFocus: true,
              maxLength: MAX_NAME_LENGTH,
              value: name,
              onChange: (event) => setName(event.target.value),
              placeholder: t.namePlaceholder,
              required: true,
            }),
          ),
          React.createElement(
            Field,
            { label: t.command, htmlFor: "qc-command-text", hint: t.editorHint },
            React.createElement(Textarea, {
              id: "qc-command-text",
              value: commandText,
              maxLength: MAX_COMMAND_LENGTH,
              onChange: (event) => setCommandText(event.target.value),
              placeholder: t.commandPlaceholder,
              required: true,
              rows: 3,
              spellCheck: false,
              className: "qc__textarea",
            }),
          ),
          React.createElement(
            Field,
            { label: t.description, htmlFor: "qc-command-description" },
            React.createElement(Input, {
              id: "qc-command-description",
              maxLength: MAX_DESCRIPTION_LENGTH,
              value: description,
              onChange: (event) => setDescription(event.target.value),
              placeholder: t.descriptionPlaceholder,
              "aria-describedby": descriptionId,
            }),
          ),
          React.createElement(
            "span",
            { id: descriptionId, className: "qc__sr-only" },
            t.description,
          ),
          formError
            ? React.createElement("p", { className: "qc__alert", role: "alert" }, formError)
            : null,
          React.createElement(
            "div",
            { className: "qc__form-actions" },
            React.createElement(
              Button,
              {
                type: "button",
                size: "sm",
                variant: "ghost",
                onClick: () => {
                  closeEditor();
                  setNotice("");
                },
                disabled: busy,
              },
              t.cancel,
            ),
            React.createElement(
              Button,
              { type: "submit", size: "sm", variant: "primary", disabled: busy || storageLocked },
              busy ? "…" : t.save,
            ),
          ),
        )
      : null,
    commands.length === 0 && !loading && !formOpen
      ? React.createElement(
          "button",
          {
            type: "button",
            className: "qc__empty-add",
            onClick: () => startEditing(),
            disabled: storageLocked,
          },
          `+ ${t.add}`,
        )
      : null,
    review
      ? React.createElement(
          "section",
          {
            className: "qc__review",
            ref: reviewRef,
            role: "alertdialog",
            "aria-label": t.review,
            "aria-modal": "false",
          },
          React.createElement(
            "div",
            { className: "qc__review-top" },
            React.createElement(
              "span",
              { className: "qc__review-icon", "aria-hidden": true },
              review.action === "run" ? "↵" : "→",
            ),
            React.createElement(
              "div",
              null,
              React.createElement("span", { className: "qc__eyebrow" }, t.review),
              React.createElement("h2", { className: "qc__review-title" }, review.name),
            ),
          ),
          React.createElement("p", { className: "qc__review-label" }, t.selectedTerminal),
          React.createElement("code", { className: "qc__review-target" }, review.targetLabel),
          React.createElement("p", { className: "qc__review-label" }, t.command),
          React.createElement("pre", { className: "qc__review-code" }, review.text),
          React.createElement(
            "p",
            { className: "qc__review-hint" },
            review.action === "run" ? t.runHint : t.insertHint,
          ),
          React.createElement(
            "div",
            { className: "qc__review-actions" },
            React.createElement(
              Button,
              { size: "sm", variant: "ghost", onClick: () => setReview(null), disabled: busy },
              t.cancel,
            ),
            React.createElement(
              Button,
              {
                size: "sm",
                variant: review.action === "run" ? "primary" : "secondary",
                onClick: () => {
                  void confirmReview();
                },
                disabled: busy,
              },
              busy ? "…" : review.action === "run" ? t.firstRun : t.firstInsert,
            ),
          ),
        )
      : null,
    notice
      ? React.createElement(
          "div",
          { className: "qc__notice", role: "status" },
          React.createElement("span", { "aria-hidden": true }, "✓"),
          notice,
        )
      : null,
    React.createElement(
      "footer",
      { className: "qc__footer" },
      React.createElement("span", null, "QUICK COMMANDS"),
      React.createElement("span", null, "LOCAL · PERSISTENT"),
    ),
  );
}
