import { beforeEach, vi } from "vitest";

import { api } from "@/lib/api/ipc";
import { useEditors } from "@/store/editors";

const id = "editor:s1:/a.txt";
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
};
const state = () => useEditors.getState();

beforeEach(() => {
  for (const key of Object.keys(state().entries)) state().discard(key);
  vi.spyOn(api, "sftpReadText").mockResolvedValue({
    content: "original",
    size: 8,
    encoding: "utf-8",
    bom: false,
  });
  vi.spyOn(api, "sftpWriteText").mockResolvedValue(undefined);
});

export { deferred, id, state };
