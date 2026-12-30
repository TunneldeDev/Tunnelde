import type { ParseKeys, TFunction } from "i18next";
import { matchesSearch, parseSearchQuery, searchText } from "@/lib/search/query";
import { pathLabel, steps, type Lesson, type StepId } from "./catalog";

// A feature name should open its introduction even when an earlier lesson
// happens to use that name in a title, e.g. "Settings" or "Files".
const features: Partial<Record<StepId, ParseKeys[]>> = {
  activity: ["nav.workspace"],
  palette: ["palette.title", "quickMenu.commandPalette"],
  quickConnect: ["connectionMethods.title", "tour.aliases.quickConnect"],
  addHost: ["sidebar.hosts", "sidebar.newHost"],
  sshAddress: ["connectionClients.methods.ssh", "tour.aliases.sshAddress"],
  auth: ["host.auth.key", "host.keyFile", "tour.aliases.auth"],
  rdp: ["connectionClients.methods.rdp", "rdp.desktop"],
  vnc: ["connectionClients.methods.vnc"],
  shell: ["settings.terminal"],
  browse: ["sftp.title", "settings.files"],
  overview: ["settings.monitor", "serverOverview.title"],
  forwardHost: ["forward.panelTitle", "forward.title"],
  market: ["settings.plugins", "plugins.marketplace"],
  trusted: [
    "appSecurity.title",
    "settings.knownHosts",
    "nav.knownHosts",
    "habits.fields.knownHosts",
  ],
  preferences: ["nav.settings"],
  shortcuts: ["shortcuts.title", "shortcuts.preview.key"],
  network: ["network.title", "network.proxy"],
};

// Accept protocol names next to Chinese or Japanese characters with or without spaces.
const normalize = (text: string) =>
  searchText(text).replace(/\p{Script=Han}(?=[a-z0-9])|[a-z0-9](?=\p{Script=Han})/gu, "$& ");

export function createStepSearch(t: TFunction) {
  const entries = steps.map((step) => {
    const title = normalize(t(`tour.steps.${step.id}.title`));
    const chapter = normalize(t(`tour.chapters.${step.chapter.id}`));
    const names = (features[step.id] ?? [])
      .flatMap((key) => [t(key), t(key, { lng: "en-US" })])
      .map(normalize);
    const text = [
      title,
      chapter,
      ...names,
      pathLabel(step, t),
      t(`tour.steps.${step.id}.body`),
      step.keywords,
    ].join(" ");
    return { step, title, chapter, names, text };
  });
  return (query: string): Lesson[] => {
    const parsed = parseSearchQuery(normalize(query.trim()), []);
    const term = parsed.text.join(" ");
    const results = entries.flatMap(({ step, title, chapter, names, text }) => {
      if (!matchesSearch(parsed, text, {})) return [];
      let score = 0;
      if (title === term) score = 5;
      else if (chapter === term && step.index === 0) score = 4;
      else if (names.includes(term)) score = 3;
      else if (title.includes(term)) score = 2;
      else if (chapter.includes(term)) score = 1;
      return [{ step, score }];
    });
    return results.sort((a, b) => b.score - a.score).map(({ step }) => step);
  };
}
