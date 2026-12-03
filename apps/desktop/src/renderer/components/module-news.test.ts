// @vitest-environment jsdom
// New modules for the user's games (main/new-modules.ts) in the host UI: the rail's tile and its menu
// (RailModuleNews.vue), the dot on a game's rail icon (RailWorkspace.vue), and Home's cards (WelcomePage.vue), which put
// each new module first. The host is replaced by a fake whose state the test gives by hand.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, type App, type Component } from "vue";
import type { HostViewState, NewModuleView } from "../../shared/host-api";

const host = vi.hoisted(() => ({ act: vi.fn(), openInbox: vi.fn(), openSearch: vi.fn(), openSettings: vi.fn(), showToast: vi.fn(), updateModuleNow: vi.fn(), api: { catalogIcon: vi.fn() } }));
vi.mock("../host", async () => {
  const { shallowRef } = await import("vue");
  return { ...host, state: shallowRef(null), dialog: shallowRef(null), inbox: shallowRef({ unread: 0, icon: false }) };
});
const { plain, stub } = vi.hoisted(() => ({
  plain: async () => {
    const { defineComponent } = await import("vue");
    return { default: defineComponent({ setup: (_, { slots }) => () => slots.default?.() }) };
  },
  stub: async () => {
    const { defineComponent, h } = await import("vue");
    return { default: defineComponent({ setup: () => () => h("span", { "data-icon": "" }) }) };
  },
}));
// The tooltip needs the host's floating layer, and an installed module's icon its own state; the test looks at the
// rest. The game icons are the real ones: no new module ever asks the catalog for its icon.
vi.mock("./RailTooltip.vue", plain);
vi.mock("./ModuleIcon.vue", stub);
vi.mock("./menus/MenuArea.vue", plain);

import { dialog, state } from "../host";
import WelcomePage from "../pages/WelcomePage.vue";
import RailModuleNews from "./RailModuleNews.vue";
import RailWorkspace from "./RailWorkspace.vue";

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const MAP: NewModuleView = { id: "maker.map", name: "Mistlands Map", description: "A live map of the Mistlands.", game: "Valheim", workspaceIds: ["valheim"] };
const PLANNER: NewModuleView = { id: "maker.planner", name: "Base Planner", description: null, game: "Enshrouded", workspaceIds: [] };
const VALHEIM = { id: "valheim", kind: "game", name: "Valheim", lastOpenedAt: null, icon: { kind: "monogram", text: "Va" }, steamIcon: "https://cdn.example/valheim.jpg", steamIconTone: "opaque" };
const asks = { network: [], connectors: [], folders: [] };
const update = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, name, version: "1.2.0", update: { version: "1.3.0", asks, notes: [], ...more } });

function setState(view: { newModules?: NewModuleView[]; modules?: unknown[] }) {
  state.value = {
    newModules: view.newModules ?? [],
    modules: view.modules ?? [],
    runningGameId: null,
    appVersion: "1.0.21",
    update: { status: "idle" },
    library: { workspaces: { valheim: VALHEIM }, recent: ["valheim"], seenVersion: "1.0.20" },
  } as unknown as HostViewState;
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= () => {};
  Element.prototype.hasPointerCapture ??= () => false;
});

let app: App | undefined;
let root: HTMLElement;
beforeEach(() => {
  host.api.catalogIcon.mockReset();
  host.act.mockReset();
  host.act.mockResolvedValue({ ok: true });
  dialog.value = null;
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  // Fetching a new module's icon would tell the service which games the user has.
  expect(host.api.catalogIcon).not.toHaveBeenCalled();
  app?.unmount();
  app = undefined;
  document.body.innerHTML = "";
});

async function mount(component: Component, props: Record<string, unknown> = {}) {
  app = createApp(defineComponent({ render: () => h(component, props) }));
  app.mount(root);
  await settle();
}
const byTestId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
async function openMenu() {
  byTestId("module-news-button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await settle();
}

describe("the rail's tile for new modules and updates", () => {
  it("shows only while something is new, and says what", async () => {
    setState({});
    await mount(RailModuleNews, { expanded: false });
    expect(byTestId("module-news-button")).toBeNull();

    setState({ modules: [update("maker.factory", "Factory Planner")] });
    await settle();
    expect(byTestId("module-news-button")!.getAttribute("aria-label")).toBe("1 update");
    setState({ newModules: [MAP, PLANNER] });
    await settle();
    expect(byTestId("module-news-button")!.getAttribute("aria-label")).toBe("2 new modules");
    setState({ newModules: [MAP, PLANNER], modules: [update("maker.factory", "Factory Planner")] });
    await settle();
    expect(byTestId("module-news-button")!.getAttribute("aria-label")).toBe("3 new for you");
  });

  it("lists the new modules with Mark as seen, then the updates with Update all, a taken-back one too", async () => {
    setState({ newModules: [MAP, PLANNER], modules: [update("maker.factory", "Factory Planner"), update("maker.old", "Old Map", { takenBack: { reason: null } }), { id: "maker.none", name: "None", version: "1.0.0", update: null }] });
    await mount(RailModuleNews, { expanded: true });
    await openMenu();

    const parts = [...byTestId("module-news-menu")!.querySelectorAll<HTMLElement>("[data-testid=module-news-new], [data-testid=module-news-updates]")];
    expect(parts.map((part) => part.dataset.testid)).toEqual(["module-news-new", "module-news-updates"]);
    expect(parts[0]!.textContent).toContain("New modules for your games");
    expect(parts[0]!.querySelector("[data-testid=module-news-seen]")!.textContent).toContain("Mark as seen");
    expect(byTestId("module-news-new-maker.map")!.textContent).toContain("Mistlands Map");
    expect(byTestId("module-news-new-maker.map")!.textContent).toContain("Valheim");
    // The game's own icon when there is a workspace of it, a puzzle piece when the game was only asked for.
    expect(byTestId("module-news-new-maker.map")!.querySelector("[data-testid=module-news-game-icon] img")!.getAttribute("src")).toBe(VALHEIM.steamIcon);
    expect(byTestId("module-news-new-maker.planner")!.querySelector("[data-testid=module-news-game-icon] img")).toBeNull();
    expect(byTestId("module-news-new-maker.planner")!.querySelector("[data-testid=module-news-game-icon] svg")).not.toBeNull();
    // Each part is named by its heading.
    for (const part of parts) expect(document.getElementById(part.getAttribute("aria-labelledby")!)!.textContent).toBeTruthy();
    expect(parts[1]!.querySelector("[data-testid=module-news-update-all]")!.textContent).toContain("Update all");
    expect(byTestId("module-news-update-maker.factory")!.textContent).toContain("1.2.0 → 1.3.0");
    expect(byTestId("module-news-update-maker.old")).not.toBeNull();
    expect(byTestId("module-news-update-maker.none")).toBeNull();
  });

  it("opens a new module's page and counts it as seen; Mark as seen takes them all", async () => {
    setState({ newModules: [MAP, PLANNER] });
    await mount(RailModuleNews, { expanded: false });
    await openMenu();
    expect(byTestId("module-news-updates")).toBeNull();
    byTestId("module-news-new-maker.map")!.click();
    await settle();
    expect(host.act).toHaveBeenCalledWith({ type: "see-new-modules", moduleIds: ["maker.map"] }, { quiet: true });
    expect(dialog.value).toEqual({ kind: "add-module", browse: "maker.map" });

    await openMenu();
    byTestId("module-news-seen")!.click();
    await settle();
    expect(host.act).toHaveBeenLastCalledWith({ type: "see-new-modules", moduleIds: ["maker.map", "maker.planner"] });
  });

  it("Update all opens the library's Updates and starts there; an update opens Updates", async () => {
    setState({ modules: [update("maker.factory", "Factory Planner")] });
    await mount(RailModuleNews, { expanded: false });
    await openMenu();
    expect(byTestId("module-news-new")).toBeNull();
    byTestId("module-news-update-all")!.click();
    await settle();
    expect(dialog.value).toEqual({ kind: "add-module", view: "updates", updateAll: true });

    await openMenu();
    byTestId("module-news-update-maker.factory")!.click();
    await settle();
    expect(dialog.value).toEqual({ kind: "add-module", view: "updates" });
  });
});

describe("the dot on a game's rail icon", () => {
  it("shows while a module new for that game waits", async () => {
    setState({ newModules: [MAP] });
    await mount(RailWorkspace, { workspace: VALHEIM, testid: "rail-workspace-valheim", active: false, expanded: false, menu: () => [] });
    expect(byTestId("rail-workspace-valheim-new")).not.toBeNull();
    setState({ newModules: [PLANNER] });
    await settle();
    expect(byTestId("rail-workspace-valheim-new")).toBeNull();
  });
});

describe("Home's new modules", () => {
  it("puts each new module first, as a card of its own, and Have a look opens its page", async () => {
    setState({ newModules: [MAP, PLANNER], modules: [update("maker.factory", "Factory Planner")] });
    await mount(WelcomePage);
    const cards = [...document.querySelectorAll<HTMLElement>("[data-testid^=welcome-away-]")].filter((card) => card.dataset.testid !== "welcome-away-quiet");
    expect(cards.map((card) => card.dataset.testid)).toEqual(["welcome-away-new-maker.map", "welcome-away-new-maker.planner", "welcome-away-news", "welcome-away-updates"]);
    expect(cards[0]!.className).toContain("border-primary/40");
    expect(cards[0]!.textContent).toContain("Mistlands Map");
    expect(cards[0]!.textContent).toContain("New for Valheim. A live map of the Mistlands.");
    expect(cards[1]!.textContent).toContain("New for Enshrouded.");
    expect(cards[2]!.className).not.toContain("border-primary/40");
    expect(cards[0]!.querySelector("[data-testid=welcome-new-game-icon] img")!.getAttribute("src")).toBe(VALHEIM.steamIcon);
    expect(cards[1]!.querySelector("[data-testid=welcome-new-game-icon] img")).toBeNull();

    cards[0]!.querySelector<HTMLElement>("button, a")!.click();
    await settle();
    expect(host.act).toHaveBeenCalledWith({ type: "see-new-modules", moduleIds: ["maker.map"] }, { quiet: true });
    expect(dialog.value).toEqual({ kind: "add-module", browse: "maker.map" });
  });
});
