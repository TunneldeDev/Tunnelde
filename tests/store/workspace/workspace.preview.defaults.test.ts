import { expect, it } from "vitest";
import { useWorkspace } from "@/store/workspace";
import { insert } from "@/store/workspace/insert";
import { host, state } from "./workspace.testSupport";

it("opens forwarding hosts in the shared replaceable preview slot", () => {
  state().openForwardingHost(host("a", "Alpha"));
  expect(state().tabs[0]).toMatchObject({ preview: true, pinned: false });
  state().openForwardingHost(host("b", "Beta"));
  expect(state().tabs.map((tab) => tab.id)).toEqual(["forwarding-host:b"]);
  state().keepTab("forwarding-host:b");
  state().openForwardingHost(host("a", "Alpha"));
  expect(state().tabs.map((tab) => tab.id)).toEqual(["forwarding-host:b", "forwarding-host:a"]);
  expect(state().tabs[0]).toMatchObject({ preview: false, pinned: false });
  state().openForwardingHost(host("a", "Alpha"));
  expect(state().tabs[1]).toMatchObject({ preview: false, pinned: false });
});

it("defaults new shared insertions to previews and honors explicit retention", () => {
  const open = (id: string, preview?: boolean) =>
    useWorkspace.setState((current) =>
      insert(current, {
        id,
        kind: "forwardingHost",
        title: id,
        hostId: null,
        pinned: false,
        preview,
      }),
    );
  open("first");
  expect(state().tabs[0]?.preview).toBe(true);
  open("second", false);
  open("third");
  expect(state().tabs.map((tab) => tab.id)).toEqual(["second", "third"]);
  expect(state().tabs.find((tab) => tab.id === "second")?.preview).toBe(false);
});
