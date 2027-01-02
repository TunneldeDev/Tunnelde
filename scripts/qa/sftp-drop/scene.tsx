import "virtual:production-styles";
import i18n from "@/i18n/i18n";
import { createRoot } from "react-dom/client";
import { SftpPageView } from "@/features/sftp/components/SftpPageView";
import { mainFilePageServices } from "@/features/sftp/runtime/mainFilePageServices";
import { installInternalDrag } from "@/lib/session/drag/useInternalDrag";
import { useSsh } from "@/store/session/ssh";

const params = new URLSearchParams(location.search);
const session = {
  id: "test",
  hostId: "host",
  title: "web-01",
  address: "ops@web-01",
  cols: 120,
  rows: 32,
  connectedAt: 1,
};
useSsh.setState({ sessions: [session] });
installInternalDrag();
document.documentElement.dataset.theme = params.get("theme") ?? "light";

function entry(parent: string, name: string, isDir = false) {
  return {
    name,
    path: parent + "/" + name,
    isDir,
    isHidden: false,
    size: 1024,
    modified: null,
    permissions: null,
  };
}
const local = { path: "/work", entries: [entry("/work", "notes.txt")] };
const remote = {
  path: "/srv/app",
  entries: [
    ...Array.from({ length: params.has("short") ? 0 : 200 }, (_, index) =>
      entry("/srv/app", "project-" + index, true),
    ),
    entry("/srv/app", "readme.md"),
  ],
};

void i18n.changeLanguage(params.has("zh") ? "zh-CN" : "en-US").then(() => {
  createRoot(document.getElementById("root")!).render(
    <div style={{ display: "flex", height: "100dvh" }}>
      <SftpPageView
        sessionId={session.id}
        services={{
          ...mainFilePageServices,
          readPreferences: (_, defaults) => ({
            ...defaults,
            filesLayout: params.has("columns") ? "columns" : "details",
            filesTreeOpen: params.has("tree"),
            filesColumnWidths: { name: 420 },
          }),
          async onNativeDrop(receive, hover) {
            Object.assign(window, { nativeDrop: receive, nativeHover: hover });
            return () => {
              Reflect.deleteProperty(window, "nativeDrop");
              Reflect.deleteProperty(window, "nativeHover");
            };
          },
          fs: {
            ...mainFilePageServices.fs,
            async list(source, path) {
              if (source.kind === "local") return local;
              return !path || path === remote.path ? remote : { path, entries: [] };
            },
            async transfer(_from, _file, _to, destination) {
              document.body.dataset.destination = destination;
              return "transfer";
            },
          },
        }}
      />
    </div>,
  );
});
