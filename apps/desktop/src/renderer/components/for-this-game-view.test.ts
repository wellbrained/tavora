// @vitest-environment jsdom
// The module library in a game workspace: it opens on For this game with the installed modules and the catalog's not
// installed yet, and Add all (on a card in either list) opens one panel of every type. The main process is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, type App } from "vue";
import type { HostAction, HostViewState } from "../../shared/host-api";

const main = vi.hoisted(() => {
  const main = { actions: [] as unknown[], catalog: { status: "ok", modules: [] as unknown[] } as unknown };
  (window as unknown as { tavoraHost: unknown }).tavoraHost = new Proxy({} as Record<string, unknown>, {
    get: (_, key) => {
      if (typeof key !== "string") return undefined;
      if (key.startsWith("on")) return () => () => undefined;
      if (key === "browseCatalog") return () => Promise.resolve(main.catalog);
      if (key === "act") return (action: unknown) => (main.actions.push(action), Promise.resolve({ ok: true }));
      return () => Promise.resolve(null);
    },
  });
  document.elementsFromPoint ??= () => [];
  if (!("PerformanceObserver" in globalThis)) (globalThis as Record<string, unknown>).PerformanceObserver = class { observe() {} disconnect() {} };
  return main;
});
vi.mock("@tavora/official-ui/components/ui/dialog", async () => {
  const { defineComponent, h } = await import("vue");
  const plain = defineComponent({ inheritAttrs: true, setup: (_, { slots }) => () => h("div", slots.default?.()) });
  return { Dialog: plain, DialogClose: plain, DialogContent: plain, DialogTitle: plain };
});
const empty = vi.hoisted(() => async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ setup: () => () => h("span") }) };
});
vi.mock("./CatalogModuleDialog.vue", empty);
vi.mock("./ModuleIcon.vue", empty);
vi.mock("./CatalogIcon.vue", empty);
vi.mock("./CatalogRating.vue", empty);
vi.mock("./menus/MenuButton.vue", empty);

import { dialog, state } from "../host";
import AddModuleDialog from "./AddModuleDialog.vue";

const companion = {
  id: "dev.companion",
  name: "Companion",
  available: true,
  madeForGame: true,
  version: "1.0.0",
  update: null,
  provenance: "local",
  development: false,
  origin: { kind: "own", folder: "" },
  panels: ["runs", "unlocks", "stats"].map((id) => ({ id, name: id, icon: null })),
  permissions: { asks: { network: [], connectors: [], folders: [] }, missing: { network: [], connectors: [], folders: [] } },
};
const listing = (id: string) => ({
  id, name: id, description: null, publisher: "dev", owner: "a".repeat(16), version: "1.0.0", fits: true, games: [{ id: "a-game", name: "A game", aliases: [] }],
  gameSteamAppIds: [], official: false, installs: 0, publishedAt: "2026-01-01T00:00:00Z", rating: null, icon: false,
});

let app: App | undefined;
let root: HTMLElement;
/** Each test has a workspace of its own, so nothing is remembered from the one before. */
function show(workspaceId: string, modules: unknown[], kind: "game" | "personal" = "game") {
  state.value = {
    language: { resolved: "en" },
    appearance: { themes: [], themeId: "", variationId: "" },
    currentWorkspaceId: workspaceId,
    library: { onboarded: true, onlineSearch: true, workspaces: { [workspaceId]: { id: workspaceId, kind, name: "A game", gameIds: kind === "game" ? ["a-game"] : [], icon: { kind: "monogram", text: "A" }, steamIcon: null } } },
    modules,
    panels: [],
    developmentFolders: [],
    gameOverlays: { supported: false },
  } as unknown as HostViewState;
}
function open(request: { view?: "updates" } = {}) {
  dialog.value = { kind: "add-module", ...request };
  app = createApp(AddModuleDialog);
  app.mount(root);
}
const shown = (id: string) => root.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const settle = async () => {
  for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const opened = () => (main.actions as HostAction[]).flatMap((action) => (action.type === "open-module" ? [action.panelType] : []));

beforeEach(() => {
  main.actions.length = 0;
  main.catalog = { status: "ok", modules: [] };
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  app?.unmount();
  app = undefined;
  dialog.value = null;
  await nextTick();
  document.body.innerHTML = "";
});

describe("the module library in a game workspace", () => {
  it("opens on For this game, with the installed modules and the ones not installed yet", async () => {
    show("one", [companion]);
    main.catalog = { status: "ok", modules: [listing("dev.companion"), listing("dev.timers")] };
    open();
    await settle();
    expect(shown("module-view-title")?.textContent).toBe("For A game");
    expect(shown("module-result-count")?.textContent?.trim()).toBe("2 modules");
    expect(shown("module-dev.companion")).not.toBeNull();
    expect(shown("catalog-dev.timers")).not.toBeNull();
    expect(shown("catalog-dev.companion")).toBeNull();
    expect(shown("catalog-fits-dev.timers")).toBeNull();
  });

  it("lists only the installed ones when the catalog can't be reached", async () => {
    show("two", [companion]);
    main.catalog = { status: "unreachable" };
    open();
    await settle();
    expect(shown("module-dev.companion")).not.toBeNull();
    expect(shown("catalog-unreachable")).not.toBeNull();
    expect(shown("module-search-empty")).toBeNull();
  });

  it("opens on All modules without anything known, and doesn't switch when the catalog brings some", async () => {
    show("three", []);
    main.catalog = { status: "ok", modules: [listing("dev.late")] };
    open();
    await settle();
    expect(shown("module-view-title")?.textContent).toBe("All modules");
    expect(shown("module-category-game")).not.toBeNull();
    // The next opening knows the list, so it starts there.
    app?.unmount();
    open();
    expect(shown("module-view-title")?.textContent).toBe("For A game");
  });

  it("ends For this game with Ask for a module: one vote for this game, then a thanks", async () => {
    show("ask", [companion]);
    Object.assign(state.value!.library.workspaces.ask!, { steamAppId: 892970 });
    main.catalog = { status: "ok", modules: [listing("dev.companion")] };
    open();
    await settle();
    shown("ask-module")!.click();
    await settle();
    expect(main.actions).toContainEqual({ type: "ask-module", name: "A game", steamAppId: 892970, gameId: "ask" });
    state.value = { ...state.value!, library: { ...state.value!.library, askedModules: ["steam:892970"] } };
    await settle();
    expect(shown("ask-module")).toBeNull();
    expect(shown("ask-module-thanks")).not.toBeNull();
  });

  it("opens the view asked for", async () => {
    show("four", [companion]);
    open({ view: "updates" });
    await settle();
    expect(shown("module-view-title")?.textContent).toBe("Updates");
  });

  it("has no For this game in a personal workspace", async () => {
    show("five", [companion], "personal");
    open();
    await settle();
    expect(shown("module-category-game")).toBeNull();
    expect(shown("module-view-title")?.textContent).toBe("All modules");
  });

  it("opens one panel of every type with Add all, on the library's card and the catalog's", async () => {
    show("six", [companion]);
    main.catalog = { status: "ok", modules: [listing("dev.companion")] };
    open();
    await settle();
    shown("open-all-dev.companion")!.click();
    await settle();
    expect(opened()).toEqual(["runs", "unlocks", "stats"]);
    main.actions.length = 0;
    shown("module-tab-browse")!.click();
    await settle();
    shown("catalog-add-dev.companion")!.click();
    await settle();
    expect(opened()).toEqual(["runs", "unlocks", "stats"]);
    expect(dialog.value).not.toBeNull();
  });
});

describe("the games a module is for", () => {
  const games = ["one", "two", "a-game", "four"].map((id) => ({ id, name: id === "a-game" ? "A game" : id, aliases: [] }));
  const search = async (text: string) => {
    const input = root.querySelector("#module-search") as HTMLInputElement;
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
  };
  const groups = () => [...root.querySelectorAll('[data-testid="catalog-group"], [data-testid="catalog-name"]')].map((element) => element.textContent?.trim());
  const listed = [
    { ...listing("dev.b-other"), fits: false, games: [games[0]] },
    { ...listing("dev.c-any"), games: [] },
    { ...listing("dev.d-here") },
  ];

  it("are on the cards of All modules, this game's first and two by name, but not in For this game", async () => {
    show("games-cards", [{ ...companion, games }, { ...companion, id: "dev.any", name: "Any", madeForGame: undefined }]);
    open();
    await settle();
    expect(shown("module-category-game")?.textContent).toContain("For A game");
    expect(shown("module-games")).toBeNull();
    shown("module-category-all")!.click();
    await settle();
    expect(root.querySelectorAll('[data-testid="module-games"]')).toHaveLength(1);
    expect(shown("module-games")!.textContent?.replace(/\s+/g, " ").trim()).toBe("A gameone+2");
  });

  it("stand out on the tinted card of an open module only", async () => {
    show("games-open", [{ ...companion, games }, { ...companion, id: "dev.closed", name: "Closed", games }]);
    state.value = { ...state.value!, panels: [{ instanceId: "p1", moduleId: "dev.companion", panelType: "runs" }] } as unknown as HostViewState;
    open();
    await settle();
    shown("module-category-all")!.click();
    await settle();
    const fill = (id: string) => [...shown(`module-${id}`)!.querySelector('[data-testid="module-games"] [data-slot="badge"]')!.classList].find((name) => name.startsWith("bg-"));
    expect(shown("module-dev.companion")!.classList).toContain("bg-primary/5");
    expect(fill("dev.companion")).toContain("var(--foreground)_10%");
    expect(fill("dev.closed")).toBe("bg-secondary");
  });

  it("group what a search finds in Community modules, this game's first", async () => {
    show("games-groups", []);
    main.catalog = { status: "ok", modules: listed };
    open();
    shown("module-tab-browse")!.click();
    await settle();
    expect(groups()).toEqual(["dev.b-other", "dev.c-any", "dev.d-here"]);
    await search("dev");
    expect(groups()).toEqual(["For A game", "dev.d-here", "For any game", "dev.c-any", "For other games", "dev.b-other"]);
    // A module for other games doesn't say it doesn't work here: its tags name them, and its button says why it is off.
    const card = (id: string) => shown(`catalog-${id}`)!;
    expect(shown("catalog-fits-dev.b-other")).toBeNull();
    expect(card("dev.b-other").querySelector('[data-testid="module-games"]')?.textContent).toContain("one");
    expect(shown("catalog-fits-dev.c-any")?.textContent).toContain("Works here");
    expect(card("dev.c-any").querySelector('[data-testid="module-games"]')).toBeNull();
    await search("a game");
    expect(groups()).toEqual(["For A game", "dev.d-here"]);
  });

  it("don't group anything in a personal workspace", async () => {
    show("games-personal", [], "personal");
    main.catalog = { status: "ok", modules: listed };
    open();
    shown("module-tab-browse")!.click();
    await settle();
    await search("dev");
    expect(groups()).toEqual(["dev.b-other", "dev.c-any", "dev.d-here"]);
  });

  it("put this game's modules first in each part of All modules while searching, and only then", async () => {
    show("games-all", [{ ...companion, id: "dev.a", name: "A general one", madeForGame: undefined }, { ...companion, id: "dev.z", name: "Z for the game" }]);
    open();
    await settle();
    shown("module-category-all")!.click();
    await settle();
    const names = () => [...root.querySelectorAll('[data-testid^="module-name-"]')].map((element) => element.textContent?.trim());
    expect(names()).toEqual(["A general one", "Z for the game"]);
    await search("dev.");
    expect(names()).toEqual(["Z for the game", "A general one"]);
    // Enter adds the one listed first, as it always does.
    root.querySelector("#module-search")!.closest("form")!.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    await settle();
    expect((main.actions as HostAction[]).flatMap((action) => (action.type === "open-module" ? [action.moduleId] : []))).toEqual(["dev.z"]);
  });
});
