// @vitest-environment jsdom
// Where a module's games show: the tags, the module page's Works with, Settings > Modules, and the search in Updates.
// The main process is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick, type App, type Component } from "vue";
import { installTitleTooltips } from "@tavora/official-ui/title-tooltips";
import type { CatalogModuleView, HostViewState, ModuleGame } from "../../shared/host-api";

const main = vi.hoisted(() => {
  const main = { page: { status: "unreachable" } as unknown };
  (window as unknown as { tavoraHost: unknown }).tavoraHost = new Proxy({} as Record<string, unknown>, {
    get: (_, key) => {
      if (key === "catalogPage") return () => Promise.resolve(main.page);
      if (key === "modulePage") return () => Promise.resolve({ status: "ok", readme: [], screenshots: [] });
      return typeof key === "string" && key.startsWith("on") ? () => () => undefined : () => Promise.resolve(null);
    },
  });
  document.elementsFromPoint ??= () => [];
  if (!("PerformanceObserver" in globalThis)) (globalThis as Record<string, unknown>).PerformanceObserver = class { observe() {} disconnect() {} };
  return main;
});
vi.mock("@tavora/official-ui/components/ui/dialog", async () => {
  const { defineComponent, h } = await import("vue");
  const plain = defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) });
  return { Dialog: plain, DialogContent: plain, DialogTitle: plain, DialogDescription: plain };
});
const empty = vi.hoisted(() => async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ setup: () => () => h("span") }) };
});
vi.mock("./ModuleIcon.vue", empty);
vi.mock("./CatalogIcon.vue", empty);
vi.mock("./CatalogReviews.vue", empty);
vi.mock("./ModuleVersions.vue", empty);
vi.mock("./ModuleDescription.vue", empty);
vi.mock("./AddPanelsButtons.vue", empty);
vi.mock("./messages/ContactDeveloperDialog.vue", empty);
vi.mock("./messages/ReportModuleDialog.vue", empty);

import { state } from "../host";
import { pageModule } from "../module-page";
import CatalogModuleDialog from "./CatalogModuleDialog.vue";
import ModuleGames from "./ModuleGames.vue";
import ModuleUpdates from "./ModuleUpdates.vue";
import ModuleRow from "./settings/ModuleRow.vue";

const game = (id: string, name: string, aliases: string[] = []): ModuleGame => ({ id, name, aliases });
const poe2 = game("poe2", "Path of Exile 2", ["PoE2", "PoE 2"]);
const valheim = game("valheim", "Valheim");
const elden = game("elden-ring", "Elden Ring");
const LONG = "The Elder Scrolls V: Skyrim Special Edition";

type ModuleState = HostViewState["modules"][number];
const none = { network: [], connectors: [], folders: [] };
const installed = (id: string, games?: ModuleGame[], more: Partial<ModuleState> = {}) =>
  ({
    id, name: id, description: "What it does.", version: "1.0.0", available: true, provenance: "local", origin: { kind: "own", folder: id }, fromCatalog: false, project: false,
    publisher: null, publisherName: null, icon: null, support: null, panels: [], permissions: { asks: none, granted: none, missing: none },
    ...(games ? { games } : {}), ...more,
  }) as unknown as ModuleState;

const workspace = (id: string, gameIds: string[], steamIcon: string | null = null) => ({ id, kind: "game", name: id, gameIds, icon: { kind: "monogram", text: "X" }, steamIcon, steamIconTone: "opaque" });

let app: App | undefined;
let root: HTMLElement;
let disposeTooltips: (() => void) | undefined;
const find = (id: string) => root.querySelector(`[data-testid="${id}"]`) as HTMLElement | null;
const text = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, " ").trim();
const settle = async () => {
  for (let turn = 0; turn < 3; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
};
function mount(component: Component, props: Record<string, unknown>) {
  app = createApp({ render: () => h(component, props) });
  app.mount(root);
}

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  state.value = {
    language: { resolved: "en" },
    appearance: { themes: [], themeId: "", variationId: "" },
    // A game added by name, which learned its game's id later.
    currentWorkspaceId: "local-valheim",
    library: { onlineSearch: true, workspaces: { "local-valheim": workspace("local-valheim", ["local-valheim", "valheim"], "valheim.png"), poe2: workspace("poe2", ["poe2"]) } },
    modules: [],
    panels: [],
  } as unknown as HostViewState;
});
afterEach(() => {
  disposeTooltips?.();
  disposeTooltips = undefined;
  app?.unmount();
  app = undefined;
  document.body.innerHTML = "";
  vi.useRealTimers();
});

describe("a module's game tags", () => {
  const row = () => find("module-games")!.firstElementChild as HTMLElement;

  it("start with the open workspace's game and name two; only then can the keyboard reach the rest", () => {
    mount(ModuleGames, { games: [poe2, elden, valheim] });
    expect([...row().querySelectorAll(".truncate")].map(text)).toEqual(["Valheim", "Path of Exile 2"]);
    expect(row().title).toBe("Valheim, Path of Exile 2, Elden Ring");
    const more = row().lastElementChild as HTMLElement;
    expect(text(more)).toBe("+1");
    expect(more.tabIndex).toBe(0);
    expect(more.getAttribute("aria-label")).toBe("Elden Ring");
    expect(row().querySelectorAll("[tabindex]")).toHaveLength(1);
  });

  it("add no Tab stop when every game has a tag, and nothing for any game", () => {
    mount(ModuleGames, { games: [poe2, elden] });
    expect(find("module-games")!.querySelector("[tabindex]")).toBeNull();
    app!.unmount();
    mount(ModuleGames, { games: [] });
    expect(find("module-games")).toBeNull();
  });

  it("show the picture of the user's copy, and a gamepad without one", () => {
    mount(ModuleGames, { games: [valheim, poe2] });
    const [first, second] = [...row().children];
    expect(first!.querySelector("img")?.getAttribute("src")).toBe("valheim.png");
    expect(second!.querySelector("img")).toBeNull();
    expect(second!.querySelector("svg")).not.toBeNull();
  });

  it("can cut a long name off, which the tooltip says in full, and keep the gamepad's size", () => {
    mount(ModuleGames, { games: [game("skyrim", LONG)] });
    const name = row().querySelector(".truncate")!;
    expect(text(name)).toBe(LONG);
    expect(name.parentElement!.classList).toContain("min-w-0");
    expect(name.parentElement!.querySelector("svg")!.classList).toContain("flex-none");
    expect(row().title).toBe(LONG);
  });

  it("have a stronger, opaque fill on a tinted card, the number too", () => {
    const fills = () => [...row().querySelectorAll('[data-slot="badge"]')].map((tag) => [...tag.classList].filter((name) => name.startsWith("bg-")));
    mount(ModuleGames, { games: [poe2, elden, valheim] });
    expect(fills()).toEqual([["bg-secondary"], ["bg-secondary"], ["bg-secondary"]]);
    app!.unmount();
    mount(ModuleGames, { games: [poe2, elden, valheim], onTint: true });
    const strong = ["bg-[color-mix(in_srgb,var(--foreground)_10%,var(--secondary))]"];
    expect(fills()).toEqual([strong, strong, strong]);
  });

  it("open the kit's tooltip with every game when the keyboard reaches them", async () => {
    vi.useFakeTimers();
    disposeTooltips = installTitleTooltips(document);
    mount(ModuleGames, { games: [poe2, elden, valheim] });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    (row().lastElementChild as HTMLElement).focus();
    await vi.advanceTimersByTimeAsync(1000);
    await nextTick();
    expect(text(document.getElementById("tavora-title-tooltip"))).toContain("Valheim, Path of Exile 2, Elden Ring");
    // It is the whole row's tooltip, so it opens below the tags.
    expect(row().getAttribute("aria-describedby")).toBe("tavora-title-tooltip");
  });
});

describe("a module's page", () => {
  const open = async (module: ModuleState) => {
    mount(CatalogModuleDialog, { module: pageModule(module), local: module, installed: true });
    await settle();
  };

  it("names every game under Works with, the open workspace's first, also a long one", async () => {
    await open(installed("dev.timer", [poe2, game("skyrim", LONG), elden, valheim]));
    expect(text(find("catalog-info-games"))).toBe(`Valheim, Path of Exile 2, ${LONG}, Elden Ring`);
    expect(text(find("catalog-info-games")!.previousElementSibling)).toBe("Works with");
    expect(text(find("module-games"))).toContain("+2");
  });

  it("says nothing about games for a module for any game", async () => {
    await open(installed("dev.notes"));
    expect(find("catalog-info-details")).not.toBeNull();
    expect(find("catalog-info-games")).toBeNull();
    expect(find("module-games")).toBeNull();
  });

  it("follows the listing read for the page", async () => {
    const card: CatalogModuleView = { ...pageModule(installed("dev.map", [poe2])), fits: false };
    main.page = { status: "ok", module: { ...card, games: [poe2, elden] }, screenshots: [], readme: [], versions: [] };
    mount(CatalogModuleDialog, { module: card, installed: false });
    expect(text(find("catalog-info-games"))).toBe("Path of Exile 2");
    await settle();
    expect(text(find("catalog-info-games"))).toBe("Path of Exile 2, Elden Ring");
  });
});

describe("a row in Settings > Modules", () => {
  it("shows the module's games, but not for any game or in a developer's compact row", () => {
    mount(ModuleRow, { module: installed("dev.market", [poe2]) });
    expect(text(find("module-games"))).toBe("Path of Exile 2");
    app!.unmount();
    mount(ModuleRow, { module: installed("dev.market", [poe2]), compact: true });
    expect(find("module-games")).toBeNull();
    app!.unmount();
    mount(ModuleRow, { module: installed("dev.notes") });
    expect(find("module-games")).toBeNull();
  });
});

describe("the search in Updates", () => {
  const update = { version: "1.1.0", asks: none, notes: [] };
  const shown = (query: string) => {
    state.value = { ...state.value!, modules: [installed("dev.market", [poe2], { update }), installed("dev.notes", undefined, { update })] };
    mount(ModuleUpdates, { query });
    const found = ["dev.market", "dev.notes"].filter((id) => root.textContent!.includes(id));
    app!.unmount();
    return found;
  };

  it("finds a module by its game's name and other names, and still by its own name", () => {
    expect(shown("")).toEqual(["dev.market", "dev.notes"]);
    expect(shown("path of exile")).toEqual(["dev.market"]);
    expect(shown("PoE 2")).toEqual(["dev.market"]);
    expect(shown("dev.notes")).toEqual(["dev.notes"]);
    expect(shown("valheim")).toEqual([]);
  });
});
