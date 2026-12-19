import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { URL } from "node:url";
import { JSDOM } from "jsdom";
import { createQuickCommands } from "../ui/QuickCommands.mjs";

const sessions = [
  {
    id: "ssh-a",
    hostId: "host-a",
    title: "QA shell",
    address: "qa.example.test",
    cols: 100,
    rows: 30,
    connectedAt: 1,
  },
  {
    id: "ssh-b",
    hostId: "host-b",
    title: "Prod shell",
    address: "prod.example.test",
    cols: 100,
    rows: 30,
    connectedAt: 2,
  },
];

function workspace(tabIds = ["ssh-a", "ssh-b"], activeId = "ssh-b") {
  return {
    tabs: tabIds.map((id) => ({
      id: `terminal:${id}`,
      kind: "terminal",
      title: id === "ssh-a" ? "QA" : "Production",
      hostId: id === "ssh-a" ? "host-a" : "host-b",
      pinned: false,
    })),
    panes: [{ id: "pane-1", tabIds: tabIds.map((id) => `terminal:${id}`), activeId: `terminal:${activeId}` }],
    activeId: `terminal:${activeId}`,
    activePaneId: "pane-1",
    layout: { kind: "pane", paneId: "pane-1" },
  };
}

function hostComponents(React) {
  function Button({ children, ...props }) {
    const attributes = { ...props };
    delete attributes.size;
    delete attributes.variant;
    return React.createElement("button", attributes, children);
  }
  function IconButton({ children, label, ...props }) {
    const attributes = { ...props };
    delete attributes.size;
    delete attributes.danger;
    return React.createElement("button", { ...attributes, "aria-label": label }, children);
  }
  function Field({ children, label, htmlFor }) {
    return React.createElement("div", null, React.createElement("label", { htmlFor }, label), children);
  }
  function EmptyState({ title, body }) {
    return React.createElement("div", null, title, body ? React.createElement("p", null, body) : null);
  }
  return { Button, IconButton, Field, EmptyState, Input: "input", Textarea: "textarea" };
}

async function mountPlugin(storage, onCall = () => {}) {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: "http://localhost",
  });
  const { window } = dom;
  const globalKeys = ["window", "document", "navigator", "HTMLElement", "MouseEvent", "Event"];
  const previousGlobals = new Map(globalKeys.map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const key of globalKeys) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      value:
        key === "window" || key === "document"
          ? window[key]
          : key === "navigator"
            ? window.navigator
            : window[key],
    });
  }
  const priorActEnvironment = Object.getOwnPropertyDescriptor(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  window.HTMLElement.prototype.scrollIntoView = () => {};

  // ReactDOM must load after the DOM globals so it selects the standard input-event path.
  const React = (await import("react")).default;
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const calls = [];
  let currentWorkspace = workspace();
  const context = {
    signal: new window.AbortController().signal,
    sdk: { react: React, components: hostComponents(React) },
    views: { register() {} },
    resources: { run: (work) => work(new window.AbortController().signal) },
    api: {
      async call(method, params) {
        calls.push({ method, params });
        await onCall(method, params, { setWorkspace: (next) => (currentWorkspace = next) });
        if (method === "storage.get") return storage.value;
        if (method === "storage.set") {
          storage.value = params.value;
          return null;
        }
        if (method === "workspace.snapshot") return currentWorkspace;
        if (method === "sessions.list") return sessions;
        if (method === "ui.confirm") return true;
        if (method === "terminal.write") return null;
        throw new Error(`Unexpected API call ${method}`);
      },
    },
  };
  const root = createRoot(window.document.querySelector("#root"));
  await act(async () => {
    root.render(React.createElement(createQuickCommands(context)));
    await new Promise((resolve) => window.setTimeout(resolve, 0));
  });

  const container = window.document.querySelector("#root");
  return {
    act,
    calls,
    container,
    window,
    async click(label) {
      const button = [...container.querySelectorAll("button")].find(
        (candidate) => candidate.textContent.trim() === label || candidate.getAttribute("aria-label") === label,
      );
      assert.ok(button, `Expected a button labelled ${label}`);
      await act(async () => {
        button.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
        await new Promise((resolve) => window.setTimeout(resolve, 0));
      });
    },
    async changeValue(selector, value) {
      const element = container.querySelector(selector);
      assert.ok(element, `Expected an element matching ${selector}`);
      const prototype = element instanceof window.HTMLTextAreaElement
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(element, value);
      await act(async () => {
        element.dispatchEvent(new window.Event("input", { bubbles: true }));
      });
    },
    async chooseTarget(value) {
      const target = container.querySelector("select");
      target.value = value;
      await act(async () => {
        target.dispatchEvent(new window.Event("change", { bubbles: true }));
      });
    },
    async cleanup() {
      await act(async () => root.unmount());
      window.close();
      for (const [key, descriptor] of previousGlobals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else delete globalThis[key];
      }
      if (priorActEnvironment) {
        Object.defineProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT", priorActEnvironment);
      } else {
        delete globalThis.IS_REACT_ACT_ENVIRONMENT;
      }
    },
  };
}

test("persists and edits named commands, then requires review for exact-terminal writes", async () => {
  const storage = { value: null };
  let mounted = await mountPlugin(storage);
  try {
    const { container } = mounted;
    assert.equal(container.querySelector("select").value, "ssh-b", "the active terminal is selected initially");

    await mounted.click("+ Add command");
    await mounted.changeValue("#qc-command-name", "Check disk");
    await mounted.changeValue("#qc-command-text", "df -h");
    await mounted.click("Save command");
    assert.deepEqual(storage.value, [
      { id: storage.value[0].id, name: "Check disk", command: "df -h", description: "" },
    ]);

    await mounted.cleanup();
    mounted = await mountPlugin(storage);
    const { calls } = mounted;
    assert.match(mounted.container.textContent, /df -h/, "saved commands are restored after a runtime restart");
    await mounted.click("Edit");
    await mounted.changeValue("#qc-command-name", "Disk usage");
    await mounted.changeValue("#qc-command-text", "df -h --human-readable");
    await mounted.click("Save command");
    assert.equal(storage.value[0].name, "Disk usage");
    assert.equal(storage.value[0].command, "df -h --human-readable");

    await mounted.chooseTarget("ssh-a");
    await mounted.click("Insert");
    assert.equal(calls.some((call) => call.method === "terminal.write"), false);
    await mounted.click("Review and insert");
    assert.equal(calls.filter((call) => call.method === "ui.confirm").length, 1);
    const insertConfirmation = calls.find((call) => call.method === "ui.confirm").params.message;
    assert.match(insertConfirmation, /qa\.example\.test/);
    assert.match(insertConfirmation, /This inserts the command text without sending Enter/);
    assert.deepEqual(calls.find((call) => call.method === "terminal.write").params, {
      sessionId: "ssh-a",
      data: "df -h --human-readable",
    });

    await mounted.click("Run…");
    await mounted.click("Review and run");
    const writes = calls.filter((call) => call.method === "terminal.write");
    assert.deepEqual(writes[1].params, {
      sessionId: "ssh-a",
      data: "df -h --human-readable\r",
    });
    const confirmations = calls.filter((call) => call.method === "ui.confirm");
    assert.equal(confirmations.length, 2);
    assert.match(confirmations[1].params.message, /This sends the command text followed by Enter/);
  } finally {
    await mounted.cleanup();
  }
});

test("cancels a reviewed write when its selected terminal disappears", async () => {
  const storage = {
    value: [{ id: "disk", name: "Check disk", command: "df -h", description: "" }],
  };
  const mounted = await mountPlugin(storage, async (method, _params, control) => {
    if (method === "ui.confirm") control.setWorkspace(workspace(["ssh-b"], "ssh-b"));
  });
  try {
    await mounted.chooseTarget("ssh-a");
    await mounted.click("Insert");
    await mounted.click("Review and insert");
    assert.equal(mounted.calls.some((call) => call.method === "terminal.write"), false);
    assert.match(mounted.container.textContent, /selected SSH terminal changed/i);
    assert.equal(mounted.container.querySelector("select").value, "");
  } finally {
    await mounted.cleanup();
  }
});

test("package documentation describes installation, persistence and confirmation", async () => {
  const [english, chinese] = await Promise.all([
    readFile(new URL("../README.en-us.md", import.meta.url), "utf8"),
    readFile(new URL("../README.zh-cn.md", import.meta.url), "utf8"),
  ]);
  assert.match(english, /Plugins → Install plugin/);
  assert.match(english, /plugin-scoped persistent storage/);
  assert.match(english, /224 KiB encoded storage budget/);
  assert.match(english, /separate manual confirmation/);
  assert.match(chinese, /插件 → 安装插件/);
  assert.match(chinese, /持久化存储/);
  assert.match(chinese, /224 KiB/);
  assert.match(chinese, /手动确认/);
});
