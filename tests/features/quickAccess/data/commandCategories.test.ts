import { afterEach, expect, it } from "vitest";
import i18n, { setLanguage } from "@/i18n/i18n";
import { applicationLocales } from "@/i18n/locales";
import { buildQuickAccessResults } from "@/features/quickAccess/data/results";
import { filterQuickAccessResults } from "@/features/quickAccess/data/filter";
import { quickAccessQuery } from "@/features/quickAccess/data/query";
import { COMMAND_CATEGORIES, COMMAND_SEARCH_FIELDS } from "@/lib/search/definitions";
import { SHORTCUT_COMMANDS, type ShortcutCommand } from "@/lib/keyboard/registry";
import { DEFAULT_SETTINGS } from "@/lib/prefs/defaults";
import { projectQuickAccess } from "@/lib/extensions/search/quickAccess/projection";

const examples = [
  ["connection.methods", "Application"],
  ["sidebar.toggle", "View"],
  ["page.settings", "Preferences"],
  ["host.new", "Hosts"],
  ["editor.save", "Editor"],
  ["plugin.sample", "Plugins"],
  ["sidebar.forwarding", "Port Forwarding"],
] as const;

function results() {
  const plugin: ShortcutCommand = {
    id: "plugin.sample",
    label: "Sample",
    title: "Sample",
    scope: "editor",
    defaults: [],
    plugin: { id: "sample", command: "sample" },
  };
  return buildQuickAccessResults({
    mode: "commands",
    definitions: [
      ...SHORTCUT_COMMANDS.filter((item) => examples.some(([id]) => id === item.id)),
      plugin,
    ],
    t: i18n.t.bind(i18n),
    settings: DEFAULT_SETTINGS,
    hosts: [],
    tabs: [],
    result: null,
    searchKey: "",
    path: undefined,
    activeTabId: "editor",
    needle: "",
    sessionId: null,
    parsedQuery: { text: [], filters: [] },
    plugins: [],
    entries: {
      editor: {
        tabId: "editor",
        sessionId: null,
        path: "/a.txt",
        name: "a.txt",
        content: "",
        baseline: "",
        loading: false,
        saving: false,
        error: null,
      },
    },
  }).items;
}

afterEach(() => setLanguage("en-US"));

it.each(applicationLocales)(
  "localizes every command category directly in %s and keeps canonical tokens",
  async (locale) => {
    await setLanguage(locale);
    const items = results();
    const values = COMMAND_SEARCH_FIELDS.find((field) => field.key === "category")!.values!;
    expect(values.map((entry) => entry.value)).toEqual(Object.keys(COMMAND_CATEGORIES));
    expect(i18n.getResource(locale, "translation", "searchUi.category")).toBeTruthy();
    for (const [id, category] of examples) {
      const row = items.find((item) => item.id === id)!;
      const key = COMMAND_CATEGORIES[category];
      const label = i18n.getResource(locale, "translation", key);
      expect(typeof label).toBe("string");
      expect(label.trim()).not.toBe("");
      expect(row.detail).toBe(label);
      expect(
        i18n.t(values.find((entry) => entry.value === category)!.label!, {
          defaultValue: "Missing category translation",
        }),
      ).toBe(label);
      for (const value of [category, label]) {
        const query = quickAccessQuery(`>@category:${JSON.stringify(value)}`).parsedQuery;
        expect(filterQuickAccessResults(items, query, "commands").map((item) => item.id)).toEqual([
          id,
        ]);
      }
    }
  },
);

it.each(["en-US", "zh-CN"] as const)(
  "preserves English raw, quoted, OR, AND, exclusion and literal query semantics in %s",
  async (locale) => {
    await setLanguage(locale);
    const items = results();
    const match = (query: string) =>
      filterQuickAccessResults(items, quickAccessQuery(`>${query}`).parsedQuery, "commands")
        .map((item) => item.id)
        .sort();
    for (const [id, category] of examples) {
      expect(match(category)).toEqual([id]);
      expect(match(JSON.stringify(category))).toEqual([id]);
      expect(match(JSON.stringify(`Category: ${category}`))).toEqual([id]);
      const row = items.find((item) => item.id === id)!;
      expect(match(JSON.stringify(`${row.title} Category: ${category} ${id}`))).toEqual([id]);
      expect(match(`@category:${JSON.stringify(category)}`)).toEqual([id]);
    }
    expect(match("@category:Application,View")).toEqual(["connection.methods", "sidebar.toggle"]);
    expect(match("@category:Application @category:View")).toEqual([]);
    expect(match("@category:Application,View -@category:View")).toEqual(["connection.methods"]);
    expect(match('@category:"port forwarding" @id:sidebar.forwarding')).toEqual([
      "sidebar.forwarding",
    ]);
    expect(match("@category:Plugins @plugin:sample")).toEqual(["plugin.sample"]);
    expect(match("@category:Application @id:connection.methods")).toEqual(["connection.methods"]);
    for (const query of [
      "@category:App",
      "@category:Port Forwarding",
      "category:Application",
      '"@category:Application"',
      "@unknown:Application",
      "@category:",
    ])
      expect(match(query), query).toEqual([]);
  },
);

it("filters private category metadata independently of detail and keeps the provider projection unchanged", async () => {
  await setLanguage("zh-CN");
  const items = results().map((item) => ({ ...item, detail: "Presentation only" }));
  const query = quickAccessQuery('>@category:Application "Category: Application"').parsedQuery;
  expect(filterQuickAccessResults(items, query, "commands").map((item) => item.id)).toEqual([
    "connection.methods",
  ]);
  for (const row of projectQuickAccess(items)) {
    expect(Object.keys(row).sort()).toEqual(
      ["key", "kind", "title", "detail", "fileName", "filePath", "commandId", "truncated"].sort(),
    );
  }
});

it("preserves quoted searches spanning file details and IDs", () => {
  const items = [{ id: "file:a.txt:0", title: "a.txt", detail: "/a.txt", run: () => undefined }];
  const query = quickAccessQuery('"a.txt /a.txt file:a.txt:0"').parsedQuery;
  expect(filterQuickAccessResults(items, query, "files")).toEqual(items);
});
