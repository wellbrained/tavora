import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LIMITS, type JsonValue } from "@tavora/sdk/protocol";
import { DEFAULT_RECT, placeLegacy } from "../shared/overlay-anchor";
import { fillScale } from "../shared/overlay-content";
import type { Foreground, ForegroundProbe } from "./foreground";
import { FAILED_LOOKS_ALLOWED, GameOverlays, isOverlayAction, layerBinding, startStopBinding, toggleBinding } from "./game-overlay-service";
import type { OverlayWindow, OverlayWindowRequest } from "./game-layer-windows";
import type { OverlayPanel } from "./game-overlay-window";
import type { VeilWindow } from "./game-veil-window";
import type { LayerCard, LayerCardRequest } from "./game-layer-card";
import { EXCLUSIVE_FULLSCREEN, GameOverlayStore, OVERLAY_LAYER_ACTION, OVERLAY_TOGGLE_ACTION, panelWindowId, type OverlayScope, type Rect, type WindowMode } from "./game-overlays";
import type { LayerCardContent } from "../shared/layer-card";
import type { HotkeyRecord, ShortcutRegistry } from "./hotkeys";
import { OverlayStore } from "./overlays";
import { panelViewsRig, type MemoryPanelView, type PanelViewsRig } from "./panel-views.test-helper";
import type { StreamingModule } from "./streaming";
import { moveToWorkspaces } from "./workspace-move";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "tavora-game-overlay-service-"));
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 50));
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

const CLOCK: StreamingModule = {
  owner: "official",
  root: "/nowhere",
  manifest: { id: "tavora.clock-counter", name: "Clock & Counter", overlay: "dist/overlay.html", permissions: { network: [], connectors: [] } },
};
const NO_OVERLAY: StreamingModule = { ...CLOCK, manifest: { id: "tavora.notes", name: "Notes", permissions: { network: [] } } };

const GAME_EXE = "D:\\Games\\Elden Ring\\eldenring.exe";
const PANEL = "0a1b2c3d-0000-4000-8000-000000000001";
const TODOS: StreamingModule = { owner: "official", root: "/nowhere", manifest: { id: "tavora.todos", name: "To-Dos", permissions: { network: [] } } };
const SCREEN: Rect = { x: 0, y: 0, width: 1920, height: 1080 };

/** What was raised or given the keyboard, across every fake window and card, in order (cleared by each setup). */
const stacking: string[] = [];

let handles = 100;

class FakeWindow implements OverlayWindow {
  rect: Rect | null = null;
  shown = false;
  /** What the window does in the layer: `off`, `use` (a panel takes input) or `arrange` (its frame). */
  mode: WindowMode = "off";
  opacity = 100;
  dragging = false;
  destroyed = false;
  focused = false;
  zoom = 1;
  /** What the service asked of it, in order. */
  log: string[] = [];
  focusedPanel = 0;
  /** Above every window, or among the usual ones (stacked over the game while the user is elsewhere). */
  topmost = true;
  readonly handle = ++handles;
  setTopmost(on: boolean) {
    this.topmost = on;
  }
  constructor(
    readonly request: OverlayWindowRequest,
    /** The lent view of a panel, for the window of a panel. */
    readonly panel?: OverlayPanel,
  ) {}
  setRect(rect: Rect) {
    this.rect = rect;
    this.log.push("rect");
  }
  setShown(shown: boolean) {
    this.shown = shown;
    this.log.push(shown ? "show" : "hide");
  }
  /** Whether it shows its frame, to move and resize it (Arrange). */
  get arranging() {
    return this.mode === "arrange";
  }
  setMode(mode: WindowMode) {
    this.mode = mode;
    this.log.push(mode === "arrange" ? "arrange" : mode === "use" ? "use" : "stop");
  }
  focusPanel() {
    this.focusedPanel++;
    this.log.push("focus");
    stacking.push("focus");
  }
  veiled = false;
  setVeiled(veiled: boolean) {
    this.veiled = veiled;
    this.log.push(veiled ? "veil" : "unveil");
  }
  setOpacity(opacity: 100 | 75 | 50 | 25) {
    this.opacity = opacity;
  }
  raise() {
    this.log.push("raise");
  }
  setZoom(factor: number) {
    this.zoom = factor;
  }
  destroy() {
    this.destroyed = true;
  }
}

/**
 * Panel views as GameOverlays meets it: the real one (panel-views.ts) over in-memory views, so the lend contract is the one
 * Tavora runs. A panel gets its view when the layer first asks for it, as one of a workspace that isn't shown does.
 */
function layerPanels(names: ReadonlyMap<string, string>) {
  /** Every lend and return, in order. */
  const log: string[] = [];
  /** The views made for the layer, and for which workspace. */
  const made: { instanceId: string; workspaceId: string }[] = [];
  /** Panels that can't get a view now (it is restarting). */
  const refused = new Set<string>();
  const rig: PanelViewsRig = panelViewsRig({
    openForGame: (instanceId, workspaceId) => {
      made.push({ instanceId, workspaceId });
      if (names.has(instanceId) && !refused.has(instanceId)) rig.add(instanceId);
    },
    lending: (instanceId) => void log.push(`lend ${instanceId}`),
    returned: (instanceId) => void log.push(`return ${instanceId}`),
  });
  return { views: rig.views, log, made, refused, mounted: rig.mounted };
}

class FakeCard implements LayerCard {
  area: Rect | null = null;
  content: LayerCardContent | null = null;
  destroyed = false;
  focused = false;
  raised = 0;
  refreshed = 0;
  constructor(readonly request: LayerCardRequest) {}
  show(area: Rect, content: LayerCardContent) {
    this.area = area;
    this.content = content;
  }
  raise() {
    this.raised++;
    stacking.push("card");
  }
  refresh() {
    this.refreshed++;
  }
  destroy() {
    this.destroyed = true;
  }
}

class FakeVeil implements VeilWindow {
  rect: Rect | null = null;
  destroyed = false;
  place(rect: Rect) {
    this.rect = rect;
  }
  destroy() {
    this.destroyed = true;
  }
}

async function setup({ supported = true, enabled = true, file }: { supported?: boolean; enabled?: boolean; file?: unknown } = {}) {
  // A file as an older Tavora left it is moved to the workspace names first, as at start (workspace-move.ts).
  if (file !== undefined) {
    await writeFile(path.join(dir, "game-overlays.json"), JSON.stringify(file));
    await moveToWorkspaces(dir);
  }
  stacking.length = 0;
  const panelNames = new Map<string, string>([[PANEL, "To-Dos"]]);
  const world = {
    enabled,
    /** One of Tavora's own windows has the keyboard. */
    tavora: false,
    /** Settings > Overlays: Keep overlays on the game when you alt-tab. */
    stay: false,
    /** The game window kept by the probe, where it is now; null once it is minimized or closed. */
    kept: null as Rect | null,
    modules: new Map<string, StreamingModule>([[CLOCK.manifest.id, CLOCK], [TODOS.manifest.id, TODOS]]),
    foreground: { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 } as Foreground | null,
    opened: [] as string[],
    layouts: [] as (string | null)[],
    notices: [] as string[],
    removedKeys: [] as HotkeyRecord[],
    restoredKeys: [] as HotkeyRecord[],
    movedKeys: [] as { from: HotkeyRecord | undefined; to: unknown }[],
    /** Panel instances whose type no longer allows being in the game. */
    notAllowed: new Set<string>(),
    changes: 0,
    focused: 0,
    registered: new Map<string, () => void>(),
    windows: [] as FakeWindow[],
    veils: [] as FakeVeil[],
    cards: [] as FakeCard[],
    /** The layer key's accelerator, as Settings > Overlays has it. */
    layerAccelerator: null as string | null,
    /** Which library entries are games; the rest are workspaces such as Personal. */
    kinds: new Map<string, OverlayScope>([["personal", "all"]]),
    panelUsed: new Map<string, number>(),
    /** Panel instances that still exist. */
    gone: new Set<string>(),
    /** Workspaces that left the library. */
    goneWorkspaces: new Set<string>(),
    probeCalls: 0,
    broken: false,
    /** The panels there are (instance id to the name of their tab). */
    panelNames,
    /** The size each panel's module prefers (its viewport, in pixels). */
    preferred: new Map<string, { width: number; height: number }>(),
    /** The smallest each panel works at, as its module says. */
    minimums: new Map<string, { width: number; height: number }>(),
    views: layerPanels(panelNames),
    /** How often the Overlay layout was asked to look at the games' windows again. */
    windowsChanged: 0,
    /** What was stacked right above the game's window: its handle and the windows, top first. */
    stackedAboveGame: [] as { game: number; windows: number[] }[],
    /** The game's window is always on top itself (some borderless games). */
    gameOnTop: false,
    /** Windows' calls to stack windows can't be made. */
    stackFails: false,
    /** Each time the host was told the setups that can show changed: those setups, and the windows shown at that moment. */
    liveTold: [] as { setups: string[]; shown: string[] }[],
  };
  const probe: ForegroundProbe = {
    look: () => {
      world.probeCalls++;
      if (world.broken) throw new Error("no koffi");
      return world.foreground;
    },
    focus: () => void world.focused++,
    keep: () => void (world.kept = world.foreground ? { ...world.foreground.bounds } : null),
    kept: () => world.kept,
    keptHandle: () => (world.kept ? "4242" : null),
  };
  const shortcuts: ShortcutRegistry = {
    register: (accelerator, callback) => (world.registered.set(accelerator, callback), true),
    unregister: (accelerator) => void world.registered.delete(accelerator),
  };
  const overlays = await OverlayStore.load(dir);
  const service = await GameOverlays.create({
    userData: dir,
    pictures: { get: () => null },
    streaming: {
      overlayStore: overlays,
      removeKeys: (test) => {
        for (const record of [...keys]) if (test(record)) world.removedKeys.push(record);
      },
      moveKey: (test, to) => {
        const matches = keys.filter(test);
        world.movedKeys.push({ from: matches.at(-1), to });
        for (const record of matches) world.removedKeys.push(record);
      },
      keyOf: (binding) => (binding.action === OVERLAY_LAYER_ACTION && world.layerAccelerator ? { accelerator: world.layerAccelerator, taken: false } : null),
      keyRecord: (binding) => keys.find((record) => record.owner === binding.owner && record.moduleId === binding.moduleId && record.workspaceId === binding.workspaceId && record.action === binding.action && record.target === binding.target) ?? null,
      restoreKey: (record) => (world.restoredKeys.push(record), true),
    },
    installed: { shown: (id) => world.modules.get(id) },
    workspaces: {
      name: (id) => (world.goneWorkspaces.has(id) ? null : id === "elden" ? "Elden Ring" : id === "personal" ? "Personal" : null),
      scopeOf: (id) => world.kinds.get(id) ?? "game",
    },
    settings: {
      get gameOverlays() {
        return world.enabled;
      },
      get overlaysStay() {
        return world.stay;
      },
      overlaySidebar: "right",
    },
    watcher: { gamesOf: (program) => new Set(program === GAME_EXE ? ["elden"] : program.startsWith("D:\\Games\\Other\\") ? ["other"] : []) },
    platform: {
      supported,
      probe: () => probe,
      toDip: (rect) => rect,
      screen: () => ({ ...SCREEN }),
      tavoraInFront: () => world.tavora,
      openWindow: (request, panel) => {
        const window = new FakeWindow(request, panel);
        world.windows.push(window);
        return window;
      },
      stackAboveGame: (game, windows) => (world.stackedAboveGame.push({ game, windows: [...windows] }), !world.stackFails),
      gameOnTop: () => world.gameOnTop,
      openVeil: () => {
        const veil = new FakeVeil();
        world.veils.push(veil);
        return veil;
      },
      openCard: (request) => {
        const card = new FakeCard(request);
        world.cards.push(card);
        return card;
      },
      shortcuts,
    },
    panels: {
      info: (instanceId) =>
        world.gone.has(instanceId)
          ? null
          : { name: world.panelNames.get(instanceId) ?? null, allowed: !world.notAllowed.has(instanceId), usedAt: world.panelUsed.get(instanceId) ?? 0, preferred: world.preferred.get(instanceId) ?? null, minimum: world.minimums.get(instanceId) ?? null },
      lend: (instanceId, workspaceId, open, revoked) => world.views.views.lend(instanceId, workspaceId, open, revoked),
    },
    shell: {
      openSetting: (setting) => void world.opened.push(setting),
      notify: (message) => void world.notices.push(message),
    },
    language: () => "en",
    changed: () => void world.changes++,
    // As the host does for the header's button.
    startStop: () => service.setHidden(!service.hidden),
    liveSetupsChanged: () => void world.liveTold.push({ setups: [...service.liveSetups()].sort(), shown: world.windows.filter((window) => window.shown && !window.destroyed).map((window) => window.request.id) }),
  });
  service.useLayout({
    open: (gameId) => void world.layouts.push(gameId ?? null),
    refresh: () => void world.windowsChanged++,
  });
  // Overlays start stopped until the user presses Start in the header; these tests begin after that. Started with no
  // game in front, so nothing is placed before a test picks its window.
  const stoppedAtStart = service.hidden;
  const front = world.foreground;
  world.foreground = null;
  service.setHidden(false);
  world.foreground = front;
  const keys: HotkeyRecord[] = [];
  const key = (binding: ReturnType<typeof toggleBinding> | ReturnType<typeof layerBinding>): HotkeyRecord => {
    const record = { ...binding, label: "x", accelerator: "F9" };
    keys.push(record);
    return record;
  };
  const live = () => world.windows.filter((window) => !window.destroyed);
  return { service, world, overlays, key, live, stoppedAtStart };
}

const show = (service: GameOverlays, module = CLOCK, workspaceId = "elden", key = "item-1") => service.show(module, workspaceId, key);

describe("showOverGame", () => {
  it("keeps an item's own place in each setup, also for moves in the layer", async () => {
    const { service, world, live } = await setup();
    show(service, CLOCK, "personal");
    // Elden Ring's setup is made for its own overlay, with a copy of the general one.
    show(service, CLOCK, "elden", "own");
    const item = service.layout.items("$all")[0]!;
    expect(service.layout.items("elden").map((info) => info.id)).toEqual([item.id, expect.any(String)]);
    const shared = { ...live()[0]!.rect! };
    const own = { h: "left", v: "top", x: 0.5, y: 0.3, width: 0.2, height: 0.1 } as const;
    service.layout.setRect("elden", item.ref, own);
    expect(live()[0]!.rect).toEqual({ x: 540, y: 324, width: 216, height: 108 });
    // Another game has no setup of its own: All games shows, with its place.
    world.foreground = { program: "D:\\Games\\Other\\game.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(live()[0]!.rect).toEqual(shared);
    live()[0]!.request.moved({ x: 700, y: 100, width: 300, height: 150 });
    service.tick();
    expect(live()[0]!.rect).toEqual({ x: 700, y: 100, width: 300, height: 150 });
    expect(service.layout.items("$all")[0]!.rect).not.toEqual(item.rect);
    expect(service.layout.items("elden")[0]!.rect).toEqual(own);
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(live()[0]!.rect).toEqual({ x: 540, y: 324, width: 216, height: 108 });
    await service.shutdown();
  });
  it("puts the overlay over the game right away when the game is in front", async () => {
    const { service, live } = await setup();
    expect(show(service)).toBe("shown");
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({ shown: true, arranging: false, opacity: 100 });
    expect(live()[0]!.rect).toMatchObject({ width: expect.any(Number) });
  });

  it("says shown again for an overlay already shown, without a second window", async () => {
    const { service, live } = await setup();
    show(service);
    expect(show(service)).toBe("shown");
    expect(live()).toHaveLength(1);
  });

  it("says off and opens Settings > Overlays while the switch is off, and adds nothing", async () => {
    const { service, world } = await setup({ enabled: false });
    expect(show(service)).toBe("off");
    expect(world.opened).toEqual(["game-overlays"]);
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside"]);
    expect(world.windows).toHaveLength(0);
  });

  it("says off without opening a setting that isn't there where overlays can't be drawn", async () => {
    const { service, world } = await setup({ supported: false });
    expect(show(service)).toBe("off");
    expect(world.opened).toEqual([]);
  });

  it("says full when the game already has eight", async () => {
    const { service } = await setup();
    for (let i = 0; i < 8; i++) expect(show(service, CLOCK, "elden", `item-${i}`)).toBe("shown");
    expect(show(service, CLOCK, "elden", "item-8")).toBe("full");
    expect(show(service, CLOCK, "other", "item-8")).toBe("shown");
  });

  it("starts stopped, until the user presses Start", async () => {
    const { stoppedAtStart } = await setup();
    expect(stoppedAtStart).toBe(true);
  });

  it("starts at the module's overlaySize, else at the usual size", async () => {
    const { service, live } = await setup();
    show(service, { ...CLOCK, manifest: { ...CLOCK.manifest, overlaySize: { width: 440, height: 100 } } });
    expect(live()[0]!.rect).toMatchObject({ width: 440, height: 100 });
    show(service, CLOCK, "elden", "item-2");
    expect(live()[1]!.rect!.width).toBe(Math.round(SCREEN.width * 0.2));
  });

  it("refuses a module that has no overlay page", async () => {
    const { service } = await setup();
    expect(() => show(service, NO_OVERLAY)).toThrow(/no overlay page/);
  });
});

describe("which window is in front", () => {
  it("shows the overlay only while its game is in front, and hides it when you leave, Tavora included", async () => {
    const { service, world, live } = await setup();
    show(service);
    const window = live()[0]!;
    expect(window.shown).toBe(true);
    world.foreground = { program: "C:\\Program Files\\Tavora\\Tavora.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(window.shown).toBe(false);
    expect(service.frontGame()).toBeNull();
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(window.shown).toBe(true);
    expect(service.frontGame()).toBe("elden");
  });

  it("tells the view whether anything shows now, and says so when that changes", async () => {
    const { service, world } = await setup();
    show(service);
    expect(service.view().showing).toBe(true);
    const before = world.changes;
    world.foreground = { program: "C:\\Program Files\\Tavora\\Tavora.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(service.view().showing).toBe(false);
    expect(world.changes).toBeGreaterThan(before);
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    service.setHidden(true);
    expect(service.view()).toMatchObject({ hidden: true, showing: false });
  });

  it("keeps it over the game's spot when you switch windows and Keep is on, until the game is minimized; the keys don't stay", async () => {
    const { service, world, live, key } = await setup();
    world.stay = true;
    show(service);
    const window = live()[0]!;
    world.foreground = { program: "C:\Program Files\Browser\browser.exe", bounds: { x: 100, y: 100, width: 800, height: 600 }, notification: 0 };
    service.tick();
    expect(window.shown).toBe(true);
    // Where it was over the game, not over the browser.
    expect(window.rect!.x).toBeLessThan(100);
    // Right above the game's window, not above every window: the browser over the game covers it too.
    expect(window.topmost).toBe(false);
    expect(world.stackedAboveGame.at(-1)).toEqual({ game: 4242, windows: [window.handle] });
    expect(service.frontGame()).toBeNull();
    // The keys are the browser's: the layer key is neither taken nor opens anything there.
    const layer = layerKey(key);
    expect(service.showing()).toBe(false);
    expect(service.wants(layer)).toBe(false);
    service.pressed(layer);
    expect(service.layerOpen).toBe(false);
    expect(world.veils).toHaveLength(0);
    world.kept = null;
    service.tick();
    expect(window.shown).toBe(false);
    // Back in the game it shows again, and is kept again.
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(window.shown).toBe(true);
    // In the game it is above every window again.
    expect(window.topmost).toBe(true);
    world.foreground = null;
    service.tick();
    expect(window.shown).toBe(true);
  });

  it("hides it for another game's window and for no window at all", async () => {
    const { service, world, live } = await setup();
    show(service);
    world.foreground = { program: "D:\\Games\\Other\\other.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(live()[0]!.shown).toBe(false);
    world.foreground = null;
    service.tick();
    expect(live()[0]!.shown).toBe(false);
  });

  it("moves it with the game's window, keeping its place relative to it", async () => {
    const { service, world, live } = await setup();
    show(service);
    const full = { ...live()[0]!.rect! };
    world.foreground = { program: GAME_EXE, bounds: { x: 1920, y: 0, width: 1280, height: 720 }, notification: 0 };
    service.tick();
    const small = live()[0]!.rect!;
    expect(small.x).toBeGreaterThanOrEqual(1920);
    expect(small.width / 1280).toBeCloseTo(full.width / 1920, 1);
  });

  it("shows the exclusive full screen hint once", async () => {
    const { service, world } = await setup();
    show(service);
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 3 };
    service.tick();
    service.tick();
    expect(world.notices).toEqual(["Switch the game to borderless to see overlays."]);
  });

  it("doesn't look at anything while the switch is off, and closes what was open", async () => {
    const { service, world, live } = await setup();
    show(service);
    world.enabled = false;
    const looks = world.probeCalls;
    service.tick();
    expect(world.probeCalls).toBe(looks);
    expect(live()).toHaveLength(0);
    expect(service.needsWatcher()).toBe(false);
  });

  it("closes everything when Windows can't be asked, look after look", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const { service, world, live } = await setup();
      show(service);
      world.broken = true;
      for (let look = 1; look < FAILED_LOOKS_ALLOWED; look += 1) service.tick();
      expect(live()).toHaveLength(1);
      service.tick();
      expect(live()).toHaveLength(0);
      expect(service.frontGame()).toBeNull();
    } finally {
      warn.mockRestore();
    }
  });

  it("passes over a look that failed once, and goes on looking", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const { service, world, live } = await setup();
      show(service);
      // Failures that don't come FAILED_LOOKS_ALLOWED times in a row never add up.
      for (let round = 0; round < 3; round += 1) {
        world.broken = true;
        for (let look = 1; look < FAILED_LOOKS_ALLOWED; look += 1) service.tick();
        world.broken = false;
        service.tick();
      }
      expect(live()).toHaveLength(1);
      expect(service.frontGame()).not.toBeNull();
      const asked = world.probeCalls;
      service.tick();
      expect(world.probeCalls).toBe(asked + 1);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("says once that Windows can't be asked, and doesn't ask again", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const { service, world, live } = await setup();
      show(service);
      world.broken = true;
      for (let look = 0; look < FAILED_LOOKS_ALLOWED; look += 1) service.tick();
      const asked = world.probeCalls;
      for (let look = 0; look < 5; look += 1) service.tick();
      expect(warn).toHaveBeenCalledTimes(1);
      expect(world.probeCalls).toBe(asked);
      expect(live()).toHaveLength(0);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("modes and settings", () => {
  it("shows a Toggle overlay only after its key, and the key follows the game in front", async () => {
    const { service, world, live, key } = await setup();
    show(service);
    service.update({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }, { mode: "toggle" });
    const record = key(toggleBinding({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }));
    expect(live()[0]!.shown).toBe(false);
    expect(service.wants(record)).toBe(true);
    service.pressed(record);
    expect(live()[0]!.shown).toBe(true);
    service.pressed(record);
    expect(live()[0]!.shown).toBe(false);
    // A press that arrives after the game lost the front does nothing.
    world.foreground = null;
    service.tick();
    service.pressed(record);
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(live()[0]!.shown).toBe(false);
  });

  it("tells a Stream Deck key what its overlay key stands for now, and why a press couldn't act", async () => {
    const { service, world, key } = await setup();
    show(service);
    service.update({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }, { mode: "toggle" });
    const toggle = toggleBinding({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" });
    expect(service.keyState(toggle)).toEqual({ on: false });
    expect(service.tryPress(key(toggle))).toBe("done");
    expect(service.keyState(toggle)).toEqual({ on: true });
    expect(service.keyState(startStopBinding())).toEqual({ on: true });
    expect(service.keyState(layerBinding())).toEqual({ on: false });
    expect(service.tryPress(key(layerBinding()))).toBe("done");
    expect(service.keyState(layerBinding())).toEqual({ on: true });
    service.tryPress(key(layerBinding()));
    expect(service.keyState(layerBinding())).toEqual({ on: false });
    // Over no game, the overlay's key can't act.
    world.foreground = null;
    service.tick();
    expect(service.keyState(toggle)).toBeNull();
    expect(service.keyState(layerBinding())).toBeNull();
    expect(service.tryPress(key(toggle))).toBe("nothing-shows");
  });

  it("says a module's item is on screen while its game is in front, so the module's own keys work there too", async () => {
    const { service, world } = await setup();
    show(service);
    const clock = { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden" };
    expect(service.moduleShowing(clock)).toBe(true);
    expect(service.moduleShowing({ ...clock, workspaceId: "poe2" })).toBe(false);
    expect(service.moduleShowing({ ...clock, owner: "local" })).toBe(false);
    world.foreground = null;
    service.tick();
    expect(service.moduleShowing(clock)).toBe(false);
  });

  it("has no key for an Always overlay or while the switch is off", async () => {
    const { service, world, key } = await setup();
    show(service);
    const record = key(toggleBinding({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }));
    expect(service.wants(record)).toBe(false);
    service.update({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }, { mode: "toggle" });
    world.enabled = false;
    expect(service.wants(record)).toBe(false);
    expect(service.wants(key(layerBinding()))).toBe(false);
  });

  it("applies opacity to the window", async () => {
    const { service, live } = await setup();
    show(service);
    service.update({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }, { opacity: 50 });
    expect(live()[0]).toMatchObject({ opacity: 50 });
  });

  it("removes an overlay with its window and its key", async () => {
    const { service, live, key, world } = await setup();
    show(service);
    const record = key(toggleBinding({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }));
    service.remove({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" });
    expect(live()).toHaveLength(0);
    expect(world.removedKeys).toEqual([record]);
    // The game keeps its setup, now empty.
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside", "elden"]);
    expect(service.layout.items("elden")).toEqual([]);
  });

  it("puts an item back exactly for undo on the Overlay page, with its key and its place in the list", async () => {
    const { service, key, world } = await setup();
    show(service);
    show(service, CLOCK, "elden", "item-2");
    const subject = { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" };
    const ref = { kind: "overlay" as const, subject };
    service.update(subject, { opacity: 50, mode: "toggle" });
    const record = key(toggleBinding(subject));
    const kept = service.layout.state("elden", ref)!;
    expect(kept).toMatchObject({ index: 0, key: record, item: { opacity: 50, mode: "toggle" } });
    expect(service.layout.put("elden", ref, null)).toBe(true);
    expect(service.layout.items("elden").map((info) => info.ref.kind === "overlay" && info.ref.subject.key)).toEqual(["item-2"]);
    expect(world.removedKeys).toEqual([record]);
    expect(service.layout.put("elden", ref, kept)).toBe(true);
    expect(service.layout.items("elden").map((info) => info.ref.kind === "overlay" && info.ref.subject.key)).toEqual(["item-1", "item-2"]);
    expect(service.layout.state("elden", ref)).toMatchObject({ index: 0, item: { opacity: 50, mode: "toggle", rect: kept.item.rect } });
    expect(world.restoredKeys).toEqual([record]);
    // Changed in place: its settings and place become the kept ones.
    service.update(subject, { opacity: 25 });
    expect(service.layout.put("elden", ref, kept)).toBe(true);
    expect(service.layout.state("elden", ref)!.item.opacity).toBe(50);
  });

  it("can't put an item back whose module is gone, or into a full setup", async () => {
    const { service, world } = await setup();
    show(service);
    const ref = { kind: "overlay" as const, subject: { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" } };
    const kept = service.layout.state("elden", ref)!;
    service.layout.put("elden", ref, null);
    for (let index = 0; index < LIMITS.maxGameOverlays; index++) show(service, CLOCK, "elden", `other-${index}`);
    expect(service.layout.put("elden", ref, kept)).toBe(false);
    service.layout.put("elden", { kind: "overlay", subject: { ...ref.subject, key: "other-0" } }, null);
    world.modules.delete(CLOCK.manifest.id);
    expect(service.layout.put("elden", ref, kept)).toBe(false);
    expect(service.layout.state("elden", ref)).toBeNull();
  });

  it("tells Settings the switches, and the Overlay layout the items by setup", async () => {
    const { service } = await setup();
    show(service);
    show(service, CLOCK, "elden", "item-2");
    expect(service.view()).toEqual({ supported: true, enabled: true, stay: false, sidebar: "right", hidden: false, showing: true, gameSetups: ["elden"], layerKey: null, startKey: null });
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside", "elden"]);
    expect(service.layout.items("elden")).toMatchObject([
      { name: "Clock & Counter · item-1", mode: "always", scope: "game", source: expect.anything() },
      { name: "Clock & Counter · item-2" },
    ]);
    // Another game has no setup, All games none of them.
    expect(service.layout.items("other")).toEqual([]);
    expect(service.layout.items("$all")).toEqual([]);
  });
});

const layerKey = (key: (binding: ReturnType<typeof layerBinding>) => HotkeyRecord) => key(layerBinding());

describe("the in-game layer", () => {
  it("makes every overlay of the game visible behind a veil, with its frame in Arrange, and back again with the key or Esc", async () => {
    const { service, world, live, key } = await setup();
    show(service);
    show(service, CLOCK, "elden", "item-2");
    service.update({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-2" }, { mode: "toggle" });
    expect(live().map((window) => window.shown)).toEqual([true, false]);
    const layer = layerKey(key);
    expect(service.wants(layer)).toBe(true);
    expect(world.veils).toHaveLength(0);

    service.pressed(layer);
    expect(service.layerOpen).toBe(true);
    // Use first: every overlay shows, click-through and without its frame.
    expect(service.layerMode).toBe("use");
    expect(live().map((window) => [window.shown, window.mode])).toEqual([[true, "off"], [true, "off"]]);
    service.setLayerMode("arrange");
    expect(live().map((window) => [window.shown, window.arranging])).toEqual([[true, true], [true, true]]);
    expect(world.veils).toHaveLength(1);
    expect(world.veils[0]).toMatchObject({ rect: SCREEN, destroyed: false });
    expect(world.registered.has("Escape")).toBe(true);

    world.registered.get("Escape")!();
    expect(live().map((window) => [window.shown, window.arranging])).toEqual([[true, false], [false, false]]);
    expect(world.veils[0]!.destroyed).toBe(true);
    expect(world.registered.has("Escape")).toBe(false);
    expect(world.focused).toBe(1);

    service.pressed(layer);
    service.pressed(layer);
    expect(live().every((window) => !window.arranging)).toBe(true);
    expect(world.veils).toHaveLength(2);
    expect(world.veils[1]!.destroyed).toBe(true);
    expect(world.focused).toBe(2);
  });

  it("opens in Use: panels at their place taking input, overlays click-through, no frames", async () => {
    const { service, live, key } = await setup();
    show(service);
    service.showPanel({ owner: "official", moduleId: TODOS.manifest.id, workspaceId: "elden", instanceId: PANEL }, { width: 360, height: 200 });
    service.pressed(layerKey(key));
    const panel = live().find((window) => window.panel !== undefined)!;
    const overlay = live().find((window) => window.panel === undefined)!;
    expect(service.layerMode).toBe("use");
    expect(panel).toMatchObject({ shown: true, mode: "use", rect: { width: 360, height: 200 } });
    expect(panel.focusedPanel).toBe(1);
    expect(overlay).toMatchObject({ shown: true, mode: "off" });
    // No frame anywhere: nothing arranges.
    expect(live().some((window) => window.arranging)).toBe(false);
  });

  it("switches to Arrange and back live, keeps the windows, and gives the keyboard to nobody on the way", async () => {
    const { service, world, live, key } = await setup();
    show(service);
    service.showPanel({ owner: "official", moduleId: TODOS.manifest.id, workspaceId: "elden", instanceId: PANEL }, { width: 360, height: 200 });
    service.pressed(layerKey(key));
    const before = live();
    const panel = before.find((window) => window.panel !== undefined)!;
    const overlay = before.find((window) => window.panel === undefined)!;

    world.cards[0]!.request.setMode("arrange");
    expect(service.layerMode).toBe("arrange");
    expect(panel.mode).toBe("arrange");
    expect(overlay.mode).toBe("arrange");
    expect(world.cards[0]!.content?.mode).toBe("arrange");
    expect(live()).toEqual(before);
    // In Arrange no panel gets the keyboard.
    expect(panel.focusedPanel).toBe(1);

    world.cards[0]!.request.setMode("use");
    expect(panel.mode).toBe("use");
    expect(overlay.mode).toBe("off");
    // Back in Use the panel used last gets the keyboard again, to tick or type right away; the card stays above it.
    expect(panel.focusedPanel).toBe(2);
    expect(stacking.lastIndexOf("card")).toBeGreaterThan(stacking.lastIndexOf("focus"));
    expect(world.cards).toHaveLength(1);
    expect(world.veils).toHaveLength(1);
  });

  it("keeps the card above a panel that gets the keyboard, on open and when the panel is clicked", async () => {
    const { service, world, live, key } = await setup();
    service.showPanel({ owner: "official", moduleId: TODOS.manifest.id, workspaceId: "elden", instanceId: PANEL }, { width: 360, height: 200 });
    service.pressed(layerKey(key));
    const panel = live().find((window) => window.panel !== undefined)!;
    expect(panel.focusedPanel).toBe(1);
    expect(stacking.lastIndexOf("card")).toBeGreaterThan(stacking.lastIndexOf("focus"));
    // A click on the panel activates its window, which lifts it to the top of its level: the card goes above it again.
    const raised = world.cards[0]!.raised;
    panel.request.activated?.();
    expect(world.cards[0]!.raised).toBe(raised + 1);
  });

  it("makes a new card after the card's page crashed, until that keeps happening", async () => {
    const { service, world, key } = await setup();
    show(service);
    service.pressed(layerKey(key));
    for (let crash = 1; crash <= 3; crash++) {
      world.cards.at(-1)!.request.ended();
      expect(world.cards.at(-1)!.destroyed).toBe(true);
      service.tick();
      expect(world.cards).toHaveLength(crash < 3 ? crash + 1 : 3);
    }
    // The third crash in a short while: no new card, but the layer stays and its key and Esc still close it.
    service.tick();
    expect(world.cards).toHaveLength(3);
    expect(service.layerOpen).toBe(true);
    world.registered.get("Escape")!();
    expect(service.layerOpen).toBe(false);
  });

  it("starts in Use again after it closed in Arrange, and ignores a mode while it is closed", async () => {
    const { service, world, live, key } = await setup();
    show(service);
    const layer = layerKey(key);
    service.pressed(layer);
    service.setLayerMode("arrange");
    world.registered.get("Escape")!();
    expect(service.layerMode).toBeNull();
    expect(world.cards[0]!.destroyed).toBe(true);
    service.setLayerMode("arrange");
    expect(service.layerMode).toBeNull();
    expect(live()[0]!.mode).toBe("off");

    service.pressed(layer);
    expect(service.layerMode).toBe("use");
    expect(live()[0]!.mode).toBe("off");
    expect(world.cards).toHaveLength(2);
    expect(world.cards[1]!.content?.mode).toBe("use");
  });

  it("puts the card over the layer's area, on top, with the layer key, and Close ends the layer like the key", async () => {
    const { service, world, live, key } = await setup();
    world.layerAccelerator = "Ctrl+Shift+T";
    show(service);
    service.pressed(layerKey(key));
    const card = world.cards[0]!;
    expect(card.area).toEqual(SCREEN);
    expect(card.content).toMatchObject({ mode: "use", keys: ["Ctrl", "Shift", "T"], texts: { title: "Overlay", use: "Use", arrange: "Arrange", close: "Close" } });
    // Raised after the overlays that came up with the layer.
    expect(card.raised).toBeGreaterThan(0);
    // It follows the game's window.
    world.foreground = { program: GAME_EXE, bounds: { x: 100, y: 50, width: 1280, height: 720 }, notification: 0 };
    service.tick();
    expect(card.area).toEqual({ x: 100, y: 50, width: 1280, height: 720 });
    // The theme or font changed.
    service.refreshFonts();
    expect(card.refreshed).toBe(1);

    card.request.close();
    expect(service.layerOpen).toBe(false);
    expect(card.destroyed).toBe(true);
    expect(world.registered.has("Escape")).toBe(false);
    // The game gets the keyboard back, as with Esc.
    expect(world.focused).toBe(1);
    expect(live()[0]!.mode).toBe("off");
  });

  it("keeps the layer open while its card has the keyboard", async () => {
    const { service, world, key } = await setup();
    show(service);
    world.foreground = { program: GAME_EXE, handle: "0x10", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    service.pressed(layerKey(key));
    world.cards[0]!.focused = true;
    world.foreground = { program: "C:\\Program Files\\Tavora\\Tavora.exe", bounds: { ...SCREEN }, notification: 0, own: true, handle: "0x10" };
    world.tavora = true;
    service.tick();
    expect(service.layerOpen).toBe(true);
    world.cards[0]!.focused = false;
    service.tick();
    expect(service.layerOpen).toBe(false);
    expect(world.cards[0]!.destroyed).toBe(true);
  });

  it("puts the veil under everything else: overlays shown before it are raised after it", async () => {
    const { service, live, key } = await setup();
    show(service);
    service.pressed(layerKey(key));
    expect(live()[0]!.log).toContain("raise");
  });

  it("only opens for a game in front that has something to show, and ignores the key anywhere else", async () => {
    const { service, world, key } = await setup();
    show(service);
    world.foreground = { program: "D:\\Games\\Other\\other.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    service.pressed(layerKey(key));
    expect(service.layerOpen).toBe(false);
    expect(world.veils).toHaveLength(0);
    expect(service.wants(layerKey(key))).toBe(false);
  });

  it("closes without giving the game the keyboard when the game leaves the front", async () => {
    const { service, world, live, key } = await setup();
    show(service);
    service.pressed(layerKey(key));
    world.foreground = null;
    service.tick();
    expect(live()[0]).toMatchObject({ shown: false, arranging: false });
    expect(world.veils[0]!.destroyed).toBe(true);
    expect(world.registered.has("Escape")).toBe(false);
    expect(world.focused).toBe(0);
  });

  it("closes, giving the keyboard to nobody, when the game window it opened over is another one, or minimized", async () => {
    const { service, world, key } = await setup();
    show(service);
    world.foreground = { program: GAME_EXE, handle: "0x10", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    service.pressed(layerKey(key));
    expect(service.layerOpen).toBe(true);
    // The same window stays open.
    service.tick();
    expect(service.layerOpen).toBe(true);
    // A new window of the same program (the game restarted): not the one the layer opened over.
    world.foreground = { program: GAME_EXE, handle: "0x20", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(service.layerOpen).toBe(false);
    expect(world.veils[0]!.destroyed).toBe(true);
    // Minimized (the probe finds no window).
    service.pressed(layerKey(key));
    expect(service.layerOpen).toBe(true);
    world.foreground = null;
    service.tick();
    expect(service.layerOpen).toBe(false);
    expect(world.focused).toBe(0);
  });

  it("doesn't open for a game that owns the screen exclusively, and says why instead", async () => {
    const { service, world, key } = await setup();
    show(service);
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 3 };
    service.tick();
    world.notices.length = 0;
    service.pressed(layerKey(key));
    expect(service.layerOpen).toBe(false);
    expect(world.veils).toHaveLength(0);
    expect(world.notices).toEqual(["Switch the game to borderless to see overlays."]);
  });

  it("closes the layer when the game goes exclusive full screen", async () => {
    const { service, world, key } = await setup();
    show(service);
    service.pressed(layerKey(key));
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 3 };
    service.tick();
    expect(service.layerOpen).toBe(false);
  });

  it("follows the game's window with the veil", async () => {
    const { service, world, key } = await setup();
    show(service);
    service.pressed(layerKey(key));
    world.foreground = { program: GAME_EXE, bounds: { x: 100, y: 50, width: 1280, height: 720 }, notification: 0 };
    service.tick();
    expect(world.veils[0]!.rect).toEqual({ x: 100, y: 50, width: 1280, height: 720 });
  });

  it("saves where the user left an overlay, relative to the game, and leaves a window being dragged alone", async () => {
    const { service, live, world } = await setup();
    show(service);
    const window = live()[0]!;
    window.request.moved({ x: 960, y: 540, width: 480, height: 270 });
    expect(service.layout.items("elden")).toHaveLength(1);
    window.dragging = true;
    window.rect = { x: 1, y: 2, width: 3, height: 4 };
    service.tick();
    expect(window.rect).toEqual({ x: 1, y: 2, width: 3, height: 4 });
    window.dragging = false;
    service.tick();
    expect(window.rect).toEqual({ x: 960, y: 540, width: 480, height: 270 });
    // The game's window shrinks: the overlay keeps its place in it.
    world.foreground = { program: GAME_EXE, bounds: { x: 0, y: 0, width: 960, height: 540 }, notification: 0 };
    service.tick();
    expect(window.rect).toEqual({ x: 480, y: 270, width: 240, height: 135 });
  });

  it("closing an overlay in the frame removes it", async () => {
    const { service, live } = await setup();
    show(service);
    live()[0]!.request.closeRequested();
    expect(live()).toHaveLength(0);
    expect(service.layout.items("elden")).toEqual([]);
  });
});

describe("general overlays", () => {
  it("made in a workspace that is no game land in All games and show over every library game in front", async () => {
    const { service, world, live } = await setup();
    show(service, CLOCK, "personal");
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside"]);
    expect(service.layout.items("$all")).toMatchObject([{ scope: "all" }]);
    expect(live()).toHaveLength(1);
    expect(live()[0]!.shown).toBe(true);
    expect(service.frontGame()).toBe("elden");
    world.foreground = { program: "D:\\Games\\Other\\other.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(service.frontGame()).toBe("other");
    expect(live()[0]!.shown).toBe(true);
    // Not over a program that is no library game.
    world.foreground = { program: "C:\\Windows\\notepad.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(live()[0]!.shown).toBe(false);
  });

  it("a game's own overlay stays over its own game only", async () => {
    const { service, world, live } = await setup();
    show(service, CLOCK, "elden");
    world.foreground = { program: "D:\\Games\\Other\\other.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(live()[0]!.shown).toBe(false);
  });

  it("have their toggle key over any game, and the layer key works over any game", async () => {
    const { service, world, key } = await setup();
    show(service, CLOCK, "personal");
    service.update({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "personal", key: "item-1" }, { mode: "toggle" });
    const toggle = key(toggleBinding({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "personal", key: "item-1" }));
    expect(service.wants(toggle)).toBe(true);
    expect(service.wants(layerKey(key))).toBe(true);
    world.foreground = { program: "D:\\Games\\Other\\other.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(service.wants(toggle)).toBe(true);
    service.pressed(toggle);
    service.pressed(layerKey(key));
    expect(service.layerOpen).toBe(true);
  });

  it("count toward All games' eight; a game's new setup copies them and keeps room for the one that made it", async () => {
    const { service } = await setup();
    for (let i = 0; i < LIMITS.maxGameOverlays; i++) expect(show(service, CLOCK, "personal", `item-${i}`)).toBe("shown");
    expect(show(service, CLOCK, "personal", "one-more")).toBe("full");
    expect(show(service, CLOCK, "elden", "item-0")).toBe("shown");
  });
});

describe("hiding everything", () => {
  it("closes every overlay, the veil and the panels at once when Game overlays are switched off", async () => {
    const { service, world, live, key } = await setup();
    service.showPanel({ owner: "official", moduleId: TODOS.manifest.id, workspaceId: "elden", instanceId: PANEL });
    show(service);
    service.pressed(layerKey(key));
    const windows = [...world.windows];
    expect(windows.length).toBeGreaterThan(1);
    expect(world.veils[0]!.destroyed).toBe(false);
    world.enabled = false;
    service.tick();
    expect(windows.every((window) => window.destroyed)).toBe(true);
    expect(live()).toHaveLength(0);
    expect(world.veils[0]!.destroyed).toBe(true);
    expect(world.registered.has("Escape")).toBe(false);
    expect(service.layerOpen).toBe(false);
  });

  it("hides all for now, takes no keys, and shows again when asked; it is not remembered", async () => {
    const { service, world, live, key } = await setup();
    show(service);
    const layer = layerKey(key);
    service.setHidden(true);
    expect(live()).toHaveLength(0);
    expect(service.view().hidden).toBe(true);
    expect(service.wants(layer)).toBe(false);
    expect(service.needsWatcher()).toBe(false);
    service.pressed(layer);
    expect(service.layerOpen).toBe(false);
    expect(world.veils).toHaveLength(0);
    service.setHidden(false);
    expect(live()).toHaveLength(1);
    expect(live()[0]!.shown).toBe(true);
    expect(service.view().hidden).toBe(false);
  });

  it("hiding while the layer is open closes the layer", async () => {
    const { service, world, key } = await setup();
    show(service);
    service.pressed(layerKey(key));
    service.setHidden(true);
    expect(service.layerOpen).toBe(false);
    expect(world.veils[0]!.destroyed).toBe(true);
  });

  it("closeNow closes every window and the veil without waiting, and drops Esc", async () => {
    const { service, world, key } = await setup();
    service.start();
    show(service);
    service.pressed(layerKey(key));
    const windows = [...world.windows];
    service.closeNow();
    expect(windows.every((window) => window.destroyed)).toBe(true);
    expect(world.veils[0]!.destroyed).toBe(true);
    expect(world.registered.has("Escape")).toBe(false);
    // Safe to call again (a signal after quitting).
    service.closeNow();
  });

  it("opens no window again after closeNow, whatever comes in late while Tavora quits", async () => {
    const { service, world } = await setup();
    service.start();
    show(service);
    service.closeNow();
    const before = world.windows.length;
    service.tick();
    show(service, CLOCK, "other", "item-late");
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(world.windows.length).toBe(before);
    expect(world.windows.every((window) => window.destroyed)).toBe(true);
  });
});

describe("what goes with a game or a module", () => {
  it("removes the overlays of a deleted game and of a removed module", async () => {
    const { service, live } = await setup();
    show(service);
    show(service, CLOCK, "other", "item-1");
    service.forgetWorkspace("other");
    // The deleted game's setup goes with it.
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside", "elden"]);
    service.forgetModule(CLOCK.manifest.id, "official");
    expect(service.layout.items("elden")).toEqual([]);
    expect(live()).toHaveLength(0);
  });

  it("leaves another publisher's module with the same id alone when asked about one owner", async () => {
    const { service } = await setup();
    show(service);
    service.forgetModule(CLOCK.manifest.id, "someone-else");
    expect(service.layout.items("elden")).toHaveLength(1);
  });

  it("forgets the overlays of a module another publisher's module replaced, and never serves its page", async () => {
    const { service, world, live } = await setup();
    show(service);
    const request = live()[0]!.request;
    expect(request.page()).toEqual({ root: "/nowhere", entry: "dist/overlay.html" });
    world.modules.set(CLOCK.manifest.id, { ...CLOCK, owner: "someone-else" });
    expect(request.page()).toBeNull();
    service.tick();
    expect(service.layout.items("elden")).toEqual([]);
    expect(live()).toHaveLength(0);
  });

  it("doesn't show the overlay of a module that isn't installed, and shows it again when it is back", async () => {
    const { service, world, live } = await setup();
    show(service);
    world.modules.delete(CLOCK.manifest.id);
    service.tick();
    expect(live()[0]!.shown).toBe(false);
    world.modules.set(CLOCK.manifest.id, CLOCK);
    service.tick();
    expect(live()[0]!.shown).toBe(true);
  });
});

describe("what the page is given", () => {
  it("is what the module published for the key, read from the same store Stream overlays use", async () => {
    const { service, live, overlays } = await setup();
    show(service);
    const { state, watch } = live()[0]!.request;
    expect(state()).toBeNull();
    const heard: unknown[] = [];
    const stop = watch((next) => void heard.push(next));
    overlays.publish({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }, { value: 7 });
    expect(state()).toEqual({ value: 7 });
    expect(heard).toEqual([{ value: 7 }]);
    stop!();
    overlays.publish({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }, { value: 8 });
    expect(heard).toHaveLength(1);
  });

  it("tells the stream its link is gone when the links are reset, so the page asks again", async () => {
    const { service, live, overlays } = await setup();
    show(service);
    const heard: unknown[] = [];
    live()[0]!.request.watch((next) => void heard.push(next));
    overlays.resetAll();
    expect(heard).toEqual([undefined]);
  });

  it("has nothing to listen to without a link, so the page's stream ends and it asks again", async () => {
    const { service, live, overlays } = await setup();
    show(service);
    overlays.forget(() => true);
    expect(live()[0]!.request.watch(() => {})).toBeNull();
  });
});

describe("a page that crashes", () => {
  const crash = (live: () => FakeWindow[]) => live()[0]!.request.ended();

  it("is made again with the same name, until it crashes three times in a few minutes", async () => {
    const { service, world, live } = await setup();
    show(service);
    const id = live()[0]!.request.id;
    for (let i = 0; i < 2; i++) {
      crash(live);
      expect(live()).toHaveLength(0);
      service.tick();
      expect(live()).toHaveLength(1);
      expect(live()[0]!.request.id).toBe(id);
    }
    expect(world.notices).toEqual([]);
    crash(live);
    for (let i = 0; i < 3; i++) service.tick();
    expect(live()).toHaveLength(0);
    // Told once, in the user's words.
    expect(world.notices).toEqual(["This overlay stopped working. Show it in the game again to try once more."]);
  });

  it("gets another chance when the user shows it again, or toggles it", async () => {
    const { service, world, live, key } = await setup();
    show(service);
    for (let i = 0; i < 3; i++) {
      crash(live);
      service.tick();
    }
    expect(live()).toHaveLength(0);
    expect(show(service)).toBe("shown");
    expect(live()).toHaveLength(1);

    const subject = { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" };
    service.update(subject, { mode: "toggle" });
    const toggle = key(toggleBinding(subject));
    service.pressed(toggle);
    for (let i = 0; i < 3; i++) {
      crash(live);
      service.tick();
    }
    expect(live()).toHaveLength(0);
    service.pressed(toggle);
    service.pressed(toggle);
    expect(live()).toHaveLength(1);
    expect(world.notices).toHaveLength(2);
  });

  it("forgets old crashes after a few minutes", async () => {
    const { service, world, live } = await setup();
    show(service);
    const now = vi.spyOn(Date, "now");
    try {
      const start = Date.now();
      for (let i = 0; i < 4; i++) {
        now.mockReturnValue(start + i * 10 * 60_000);
        crash(live);
        service.tick();
      }
      expect(live()).toHaveLength(1);
      expect(world.notices).toEqual([]);
    } finally {
      now.mockRestore();
    }
  });
});

describe("leftovers", () => {
  it("leaves no overlay behind when its link can't be made", async () => {
    const { service, overlays, world } = await setup();
    const subject = (key: string) => ({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key });
    for (let i = 0; i < LIMITS.maxOverlays; i++) overlays.link(subject("k" + i));
    expect(() => show(service)).toThrowError(expect.objectContaining({ code: "QUOTA_EXCEEDED" }));
    expect(service.has(subject("item-1"))).toBe(false);
    // Nor the setup made for it.
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside"]);
    expect(world.windows).toHaveLength(0);
  });

  it("takes away the per-game arrange keys and the keys of panels over the game of Tavora 0.21.0 and before, when it starts", async () => {
    const { service, world, key } = await setup({ file: { version: 1, overlays: [] } });
    const arrange = key({ owner: "tavora", moduleId: "tavora", workspaceId: "elden", action: "$arrange", target: "arrange" });
    const panelToggle = key({ owner: "official", moduleId: TODOS.manifest.id, workspaceId: "elden", action: OVERLAY_TOGGLE_ACTION, target: `panel-${PANEL}` });
    const keep = key(toggleBinding({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }));
    service.start();
    expect(world.removedKeys).toEqual([arrange, panelToggle]);
    expect(world.removedKeys).not.toContain(keep);
    await service.shutdown();
  });

  it("hands the arrange key set last to the layer key when migrating, and does nothing for a file of version 2", async () => {
    const old = await setup({ file: { version: 1, overlays: [] } });
    old.key({ owner: "tavora", moduleId: "tavora", workspaceId: "elden", action: "$arrange", target: "arrange" });
    const newest = old.key({ owner: "tavora", moduleId: "tavora", workspaceId: "other", action: "$arrange", target: "arrange" });
    old.service.start();
    expect(old.world.movedKeys).toEqual([{ from: newest, to: layerBinding() }]);
    await old.service.shutdown();

    const current = await setup({ file: { version: 2, overlays: [], panels: [] } });
    current.key({ owner: "tavora", moduleId: "tavora", workspaceId: "elden", action: "$arrange", target: "arrange" });
    current.service.start();
    expect(current.world.movedKeys).toEqual([]);
    expect(current.world.removedKeys).toEqual([]);
    await current.service.shutdown();
  });

  it("refuses overlay keys behind the reserved panel- prefix", async () => {
    const { service, world } = await setup();
    expect(() => show(service, CLOCK, "elden", `panel-${PANEL}`)).toThrow(/reserved/);
    expect(world.windows).toHaveLength(0);
  });

  const OTHER: StreamingModule = { ...CLOCK, manifest: { ...CLOCK.manifest, id: "tavora.other" } };

  it("hides one overlay of the module and lists the module's keys in its workspace scope", async () => {
    const { service } = await setup();
    show(service);
    show(service, CLOCK, "elden", "item-2");
    show(service, CLOCK, "personal", "item-9");
    show(service, OTHER, "elden", "other-module");
    expect(service.keysOf(CLOCK, "elden")).toEqual(["item-1", "item-2"]);
    expect(service.keysOf(CLOCK, "personal")).toEqual(["item-9"]);
    service.hide(CLOCK, "elden", "item-1");
    service.hide(CLOCK, "elden", "never-there");
    expect(service.keysOf(CLOCK, "elden")).toEqual(["item-2"]);
    expect(service.keysOf(OTHER, "elden")).toEqual(["other-module"]);
  });

  it("closes the window of a game that stays out of the front for 30 seconds, and makes it again when it is back", async () => {
    const { service, world, live } = await setup();
    show(service);
    const now = vi.spyOn(Date, "now");
    try {
      const start = Date.now();
      now.mockReturnValue(start);
      world.foreground = null;
      service.tick();
      expect(world.windows[0]).toMatchObject({ shown: false, destroyed: false });
      now.mockReturnValue(start + 29_000);
      service.tick();
      expect(live()).toHaveLength(1);
      now.mockReturnValue(start + 31_000);
      service.tick();
      expect(live()).toHaveLength(0);
      world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
      service.tick();
      expect(live()).toHaveLength(1);
      expect(live()[0]!.shown).toBe(true);
    } finally {
      now.mockRestore();
    }
  });

  it("keeps the window of a toggled-off overlay while its game is in front", async () => {
    const { service, live } = await setup();
    show(service);
    service.update({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }, { mode: "toggle" });
    const now = vi.spyOn(Date, "now");
    try {
      now.mockReturnValue(Date.now() + 10 * 60_000);
      service.tick();
      expect(live()).toHaveLength(1);
    } finally {
      now.mockRestore();
    }
  });
});

describe("hotkey actions", () => {
  it("tells overlay actions from a module's", () => {
    expect(isOverlayAction(OVERLAY_TOGGLE_ACTION)).toBe(true);
    expect(isOverlayAction(OVERLAY_LAYER_ACTION)).toBe(true);
    expect(isOverlayAction("start-pause")).toBe(false);
  });

  it("names them for the hotkey dialog", async () => {
    const { service } = await setup();
    show(service);
    show(service, CLOCK, "personal", "item-1");
    expect(service.dialogNames(layerBinding())).toEqual({ label: "Tavora over game", module: "Tavora", action: "Open or close" });
    expect(service.dialogNames(toggleBinding({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }))).toEqual({
      label: "Clock & Counter",
      module: "Elden Ring",
      action: "Show or hide",
    });
    expect(service.dialogNames(toggleBinding({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "personal", key: "item-1" })).module).toBe("All games");
  });
});

describe("a panel in the game", () => {
  const add = (service: GameOverlays, instanceId = PANEL, workspaceId = "elden") => service.showPanel({ owner: "official", moduleId: TODOS.manifest.id, workspaceId, instanceId });
  const panelWindows = (world: { windows: FakeWindow[] }) => world.windows.filter((window) => window.panel !== undefined);
  const SECOND = "0a1b2c3d-0000-4000-8000-000000000002";

  it("is not over the game until the layer opens, and goes back to its slot when it closes", async () => {
    const { service, world, key } = await setup();
    expect(add(service)).toBe("shown");
    expect(service.hasPanel(PANEL)).toBe(true);
    expect(panelWindows(world)).toHaveLength(0);
    expect(world.views.views.isLent(PANEL)).toBe(false);

    service.pressed(layerKey(key));
    const [window] = panelWindows(world);
    expect(window).toMatchObject({ shown: true, mode: "use", destroyed: false });
    expect(world.views.views.isLent(PANEL)).toBe(true);
    expect(window!.focusedPanel).toBe(1);

    world.registered.get("Escape")!();
    expect(window!.destroyed).toBe(true);
    expect(world.views.views.isLent(PANEL)).toBe(false);
    // Still one the user shows in the game: it comes up again with the next layer.
    expect(service.hasPanel(PANEL)).toBe(true);
    service.pressed(layerKey(key));
    expect(panelWindows(world)).toHaveLength(2);
  });

  it("asks Panel views for the panel's view when the layer opens, holds it in the window, and gives it back when the layer closes", async () => {
    const { service, world, key } = await setup();
    add(service);
    // Nothing is lent until the layer opens: the panel stays in its slot.
    expect(world.views.log).toEqual([]);
    service.pressed(layerKey(key));
    expect(world.views.made).toEqual([{ instanceId: PANEL, workspaceId: "elden" }]);
    const [window] = panelWindows(world);
    expect(window!.panel).toBe(world.views.views.get(PANEL));
    expect(world.views.log).toEqual([`lend ${PANEL}`]);
    // The layer's later looks do not lend it again.
    service.tick();
    expect(world.views.log).toEqual([`lend ${PANEL}`]);
    world.registered.get("Escape")!();
    expect(world.views.log).toEqual([`lend ${PANEL}`, `return ${PANEL}`]);
    // Lent again, once, with the next layer.
    service.pressed(layerKey(key));
    expect(world.views.log).toEqual([`lend ${PANEL}`, `return ${PANEL}`, `lend ${PANEL}`]);
  });

  it("gives the view back when the user stops showing the panel, and when overlays are switched off", async () => {
    const { service, world, key } = await setup();
    add(service);
    service.pressed(layerKey(key));
    panelWindows(world)[0]!.request.closeRequested();
    expect(service.hasPanel(PANEL)).toBe(false);
    expect(world.views.views.isLent(PANEL)).toBe(false);
    expect(world.views.log.at(-1)).toBe(`return ${PANEL}`);

    add(service);
    service.pressed(layerKey(key));
    expect(world.views.views.isLent(PANEL)).toBe(true);
    world.enabled = false;
    service.tick();
    expect(world.views.views.isLent(PANEL)).toBe(false);
    expect(world.views.log.filter((line) => line.startsWith("return"))).toHaveLength(2);
  });

  it("lets go of the panel when it closes for good while lent, and never gives back the view that closed", async () => {
    const { service, world, key } = await setup();
    add(service);
    service.pressed(layerKey(key));
    const [window] = panelWindows(world);
    const view = window!.panel as MemoryPanelView;
    world.views.views.close(PANEL);
    expect(service.hasPanel(PANEL)).toBe(false);
    expect(window!.destroyed).toBe(true);
    expect(world.views.views.isLent(PANEL)).toBe(false);
    expect(world.views.log).toEqual([`lend ${PANEL}`]);
    // The view that closed is gone: disposed, and never put back in Tavora's window.
    expect(view.disposed).toBe(true);
    expect(world.views.mounted.has(view.view)).toBe(false);
    service.tick();
    expect(world.views.mounted.has(view.view)).toBe(false);
  });

  it("gives the view back when its window ended on its own, and keeps the panel for the next layer", async () => {
    const { service, world, key } = await setup();
    add(service);
    service.pressed(layerKey(key));
    panelWindows(world)[0]!.request.ended();
    expect(world.views.views.isLent(PANEL)).toBe(false);
    expect(service.hasPanel(PANEL)).toBe(true);
  });

  it("is no longer lent at every look once its window keeps dying over the game, until the user shows it again (hunt 2026-11-25 A15)", async () => {
    const { service, world, key } = await setup();
    add(service);
    service.pressed(layerKey(key));
    for (let i = 0; i < 2; i++) {
      panelWindows(world).at(-1)!.request.ended();
      service.tick();
    }
    const lends = () => world.views.log.filter((entry) => entry.startsWith("lend ")).length;
    const lent = lends();
    expect(lent).toBe(3);
    panelWindows(world).at(-1)!.request.ended();
    for (let i = 0; i < 3; i++) service.tick();
    // Three times in a few minutes: it stays in its slot (with its crash screen), and the user is told once.
    expect(lends()).toBe(lent);
    expect(world.views.views.isLent(PANEL)).toBe(false);
    expect(service.hasPanel(PANEL)).toBe(true);
    expect(world.notices).toEqual(["This overlay stopped working. Show it in the game again to try once more."]);
    // Show in game again gives it another chance.
    expect(add(service)).toBe("shown");
    service.tick();
    expect(lends()).toBe(lent + 1);
  });

  it("keeps its setups and key when it can't be lent for a moment, and comes up on the next look", async () => {
    const { service, world, key } = await setup();
    add(service);
    const toggle = key(toggleBinding(service.panelSubject(PANEL)!));
    world.views.refused.add(PANEL);
    service.pressed(layerKey(key));
    expect(panelWindows(world)).toHaveLength(0);
    expect(world.views.log).toEqual([]);
    expect(service.hasPanel(PANEL)).toBe(true);
    expect(world.removedKeys).not.toContainEqual(toggle);
    world.views.refused.delete(PANEL);
    service.tick();
    expect(panelWindows(world)).toHaveLength(1);
    expect(world.views.log).toEqual([`lend ${PANEL}`]);
  });

  it("comes back to Tavora when it opens its dialog: the layer closes and the game doesn't get the keyboard", async () => {
    const { service, world, key } = await setup();
    add(service, PANEL, "elden");
    expect(service.panelWorkspace(PANEL)).toBe("elden");
    expect(service.panelWorkspace(SECOND)).toBeNull();

    service.pressed(layerKey(key));
    const [window] = panelWindows(world);
    service.endLayer();
    expect(service.layerOpen).toBe(false);
    expect(window!.destroyed).toBe(true);
    expect(world.views.views.isLent(PANEL)).toBe(false);
    expect(world.focused).toBe(0);
    expect(service.hasPanel(PANEL)).toBe(true);
  });

  it("starts at the size its module prefers", async () => {
    const { service, world, key } = await setup();
    show(service);
    service.showPanel({ owner: "official", moduleId: TODOS.manifest.id, workspaceId: "elden", instanceId: PANEL }, { width: 360, height: 200 });
    service.pressed(layerKey(key));
    expect(panelWindows(world)[0]!.rect).toMatchObject({ width: 360, height: 200 });
  });

  it("opens the layer even with only a panel, and puts the panel above the veil and the frames", async () => {
    const { service, world, key } = await setup();
    add(service);
    show(service);
    service.pressed(layerKey(key));
    const [panel] = panelWindows(world);
    const overlay = world.windows.find((window) => window.panel === undefined)!;
    expect(world.veils).toHaveLength(1);
    // Overlays are raised first, panels last.
    expect(overlay.log).toContain("raise");
    expect(panel!.log.at(-1)).toBe("focus");
    expect(panel!.log.indexOf("raise")).toBeGreaterThan(-1);
  });

  it("gives the keyboard to the panel used last, only once; a panel is placed and shown before it takes input and the keyboard", async () => {
    const { service, world, key } = await setup();
    world.panelNames.set(SECOND, "Notes");
    add(service);
    add(service, SECOND);
    world.panelUsed.set(PANEL, 100);
    world.panelUsed.set(SECOND, 50);
    service.pressed(layerKey(key));
    const [first, second] = panelWindows(world);
    expect(first!.focusedPanel).toBe(1);
    expect(second!.focusedPanel).toBe(0);
    expect(first!.log.filter((step, at) => first!.log.indexOf(step) === at)).toEqual(["rect", "show", "use", "raise", "focus"]);
  });

  describe("opened by its module's own hotkey (panel.toggleOverGame)", () => {
    const asking = (instanceId = PANEL, workspaceId = "elden") => ({ owner: "official", moduleId: TODOS.manifest.id, workspaceId, instanceId });

    it("opens the layer with just that panel, which takes the keyboard, and the next press or Esc closes it for the game", async () => {
      const { service, world } = await setup();
      world.panelNames.set(SECOND, "Notes");
      add(service);
      add(service, SECOND);
      world.panelUsed.set(PANEL, 100);
      // The one asking wins over the one used last.
      expect(service.toggleOverGame(asking(SECOND))).toBe("opened");
      expect(service.layerMode).toBe("use");
      const [window] = panelWindows(world);
      expect(panelWindows(world)).toHaveLength(1);
      expect(window!.request.id).toBe(panelWindowId(SECOND));
      expect(window!.focusedPanel).toBe(1);
      const focused = world.focused;
      expect(service.toggleOverGame(asking(SECOND))).toBe("closed");
      expect(window!.destroyed).toBe(true);
      expect(world.focused).toBe(focused + 1);
      // Esc too.
      expect(service.toggleOverGame(asking())).toBe("opened");
      world.registered.get("Escape")!();
      expect(service.layerOpen).toBe(false);
    });

    it("takes the panel of the module used last when the one asking isn't over this game, and never one of another workspace", async () => {
      const { service, world } = await setup();
      world.panelNames.set(SECOND, "Notes");
      add(service);
      add(service, SECOND);
      world.panelUsed.set(SECOND, 100);
      expect(service.toggleOverGame(asking("0a1b2c3d-0000-4000-8000-0000000000ff"))).toBe("opened");
      expect(panelWindows(world).map((window) => window.request.id)).toEqual([panelWindowId(SECOND)]);
      service.toggleOverGame(asking());
      expect(service.toggleOverGame(asking(PANEL, "personal"))).toBe("unavailable");
      expect(service.layerOpen).toBe(false);
    });

    it("closes a layer the layer key opened, and the layer key closes one it opened", async () => {
      const { service, world, key } = await setup();
      add(service);
      service.pressed(layerKey(key));
      expect(service.toggleOverGame(asking())).toBe("closed");
      expect(service.toggleOverGame(asking())).toBe("opened");
      service.pressed(layerKey(key));
      expect(service.layerOpen).toBe(false);
      expect(world.notices).toEqual([]);
    });

    it("says where to add the panel over a game without one, nothing elsewhere, and does nothing while overlays are off", async () => {
      const { service, world } = await setup();
      show(service);
      expect(service.toggleOverGame(asking())).toBe("unavailable");
      expect(world.notices).toEqual(["Add To-Dos to this game on the Overlay page first."]);
      world.foreground = null;
      service.tick();
      expect(service.toggleOverGame(asking())).toBe("unavailable");
      expect(world.notices).toHaveLength(1);
      service.setHidden(true);
      expect(service.toggleOverGame(asking())).toBe("off");
      service.setHidden(false);
      world.enabled = false;
      expect(service.toggleOverGame(asking())).toBe("off");
    });

    it("says why instead over a game that owns the screen", async () => {
      const { service, world } = await setup();
      add(service);
      world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: EXCLUSIVE_FULLSCREEN };
      service.tick();
      const before = world.notices.length;
      expect(service.toggleOverGame(asking())).toBe("unavailable");
      expect(service.layerOpen).toBe(false);
      expect(world.notices.length).toBeGreaterThan(before);
    });
  });

  it("is kept where the user put it, relative to the game, and closing its frame stops showing it in game", async () => {
    const { service, world, key } = await setup();
    add(service);
    service.pressed(layerKey(key));
    const [window] = panelWindows(world);
    window!.request.moved({ x: 960, y: 540, width: 480, height: 270 });
    world.registered.get("Escape")!();
    service.pressed(layerKey(key));
    expect(panelWindows(world)[1]!.rect).toEqual({ x: 960, y: 540, width: 480, height: 270 });
    panelWindows(world)[1]!.request.closeRequested();
    expect(service.hasPanel(PANEL)).toBe(false);
    expect(panelWindows(world)[1]!.destroyed).toBe(true);
  });

  it("says the right close label for the frame, and the panel's tab for its name", async () => {
    const { service, world, key } = await setup();
    add(service);
    service.pressed(layerKey(key));
    expect(panelWindows(world)[0]!.request.frameText()).toEqual({ name: "To-Dos", closeLabel: "Stop showing this panel in game", layoutLabel: "Open the Overlay page" });
  });

  it("stopPanel keeps it in its slot, forgets it in the game", async () => {
    const { service, world, key } = await setup();
    add(service);
    service.stopPanel(PANEL);
    expect(service.hasPanel(PANEL)).toBe(false);
    service.pressed(layerKey(key));
    expect(panelWindows(world)).toHaveLength(0);
  });

  it("says off and opens Settings > Overlays while the switch is off, and where overlays can't be drawn says off and nothing else", async () => {
    const off = await setup({ enabled: false });
    expect(add(off.service)).toBe("off");
    expect(off.world.opened).toEqual(["game-overlays"]);
    expect(off.service.hasPanel(PANEL)).toBe(false);
    const unsupported = await setup({ supported: false });
    expect(add(unsupported.service)).toBe("off");
    expect(unsupported.world.opened).toEqual([]);
  });

  it("counts toward the game's eight with module overlays, and general panels toward the general eight", async () => {
    const { service } = await setup();
    for (let i = 0; i < LIMITS.maxGameOverlays - 1; i++) show(service, CLOCK, "elden", `item-${i}`);
    expect(add(service)).toBe("shown");
    expect(add(service, SECOND)).toBe("full");
    expect(add(service, SECOND, "personal")).toBe("shown");
  });

  it("is over any library game in front when it comes from a workspace that is no game", async () => {
    const { service, world, key } = await setup();
    add(service, PANEL, "personal");
    expect(service.layout.items("$all")).toMatchObject([{ name: "To-Dos", scope: "all", mode: "always", opacity: 100, hotkey: null, source: null, ref: { kind: "panel", instanceId: PANEL } }]);
    world.foreground = { program: "D:\\Games\\Other\\other.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    service.pressed(layerKey(key));
    expect(panelWindows(world)).toHaveLength(1);
  });

  it("is a game's own panel only over its own game", async () => {
    const { service, world, key } = await setup();
    add(service);
    show(service, CLOCK, "other");
    world.foreground = { program: "D:\\Games\\Other\\other.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    service.pressed(layerKey(key));
    expect(panelWindows(world)).toHaveLength(0);
  });

  it("is dropped when the panel is gone, and only has no window while it can't be made", async () => {
    const { service, world, key } = await setup();
    add(service);
    world.gone.add(PANEL);
    service.tick();
    expect(service.hasPanel(PANEL)).toBe(false);
    world.gone.delete(PANEL);
    world.panelNames.delete(PANEL);
    add(service);
    service.pressed(layerKey(key));
    expect(panelWindows(world)).toHaveLength(0);
    expect(service.hasPanel(PANEL)).toBe(true);
    world.gone.add(PANEL);
    service.tick();
    expect(service.hasPanel(PANEL)).toBe(false);
  });

  it("goes with a removed module, a deleted game, and a module another publisher replaced", async () => {
    const { service, world } = await setup();
    add(service);
    service.forgetModule(TODOS.manifest.id, "official");
    expect(service.hasPanel(PANEL)).toBe(false);
    add(service);
    service.forgetWorkspace("elden");
    expect(service.hasPanel(PANEL)).toBe(false);
    add(service);
    world.modules.set(TODOS.manifest.id, { ...TODOS, owner: "someone-else" });
    service.tick();
    expect(service.hasPanel(PANEL)).toBe(false);
  });

  it("drops a panel whose type no longer allows being shown in the game", async () => {
    const { service, world } = await setup();
    add(service);
    add(service, SECOND);
    service.tick();
    expect(service.hasPanel(PANEL)).toBe(true);
    world.notAllowed.add(PANEL);
    service.tick();
    expect(service.hasPanel(PANEL)).toBe(false);
    expect(service.hasPanel(SECOND)).toBe(true);
  });

  it("shows the Live badge when it is in the game or its module has an overlay over the game", async () => {
    const { service } = await setup();
    expect(service.liveFor(PANEL, "official", TODOS.manifest.id, "elden")).toBe(false);
    add(service);
    expect(service.liveFor(PANEL, "official", TODOS.manifest.id, "elden")).toBe(true);
    // A tab of the clock: no panel in the game, but the module has an overlay.
    expect(service.liveFor(SECOND, "official", CLOCK.manifest.id, "elden")).toBe(false);
    show(service);
    expect(service.liveFor(SECOND, "official", CLOCK.manifest.id, "elden")).toBe(true);
    // Another game's overlay doesn't count; a general one does.
    expect(service.liveFor(SECOND, "official", CLOCK.manifest.id, "other")).toBe(false);
    show(service, CLOCK, "personal", "item-9");
    expect(service.liveFor(SECOND, "official", CLOCK.manifest.id, "other")).toBe(true);
  });

  it("keeps the game in front while its window has the keyboard, and ends the layer when Tavora's window is in front with no panel focused", async () => {
    const { service, world, key } = await setup();
    add(service);
    service.pressed(layerKey(key));
    panelWindows(world)[0]!.focused = true;
    world.foreground = { program: "C:\\Program Files\\Tavora\\Tavora.exe", bounds: { x: 5, y: 5, width: 300, height: 200 }, notification: 0, own: true };
    service.tick();
    expect(service.frontGame()).toBe("elden");
    expect(service.layerOpen).toBe(true);
    panelWindows(world)[0]!.focused = false;
    service.tick();
    expect(service.layerOpen).toBe(false);
    expect(panelWindows(world)[0]!.destroyed).toBe(true);
  });

  it("closes the layer when the game exits while a panel has the keyboard", async () => {
    const { service, world, key } = await setup();
    add(service);
    service.pressed(layerKey(key));
    panelWindows(world)[0]!.focused = true;
    world.foreground = null;
    service.tick();
    expect(service.layerOpen).toBe(false);
    expect(world.registered.has("Escape")).toBe(false);
  });

  it("gives the game the keyboard back before the panels go, so the panel that had it doesn't hide for a moment", async () => {
    const { service, world, key } = await setup();
    add(service);
    service.pressed(layerKey(key));
    panelWindows(world)[0]!.focused = true;
    world.focused = 0;
    world.registered.get("Escape")!();
    expect(world.focused).toBe(1);
  });

  it("closes every window and the veil, unregisters Escape and stops looking on shutdown", async () => {
    const { service, world, live, key } = await setup();
    service.start();
    add(service);
    show(service);
    service.pressed(layerKey(key));
    const windows = [...world.windows];
    await service.shutdown();
    expect(windows.every((window) => window.destroyed)).toBe(true);
    expect(world.veils[0]!.destroyed).toBe(true);
    expect(live()).toHaveLength(0);
    expect(world.registered.has("Escape")).toBe(false);
    expect(service.frontGame()).toBe(null);
  });

  it("is kept across a restart by its instance id", async () => {
    const { service } = await setup();
    add(service);
    await service.shutdown();
    const again = await GameOverlayStore.load(dir);
    expect(again.panelOf(PANEL, "elden")).toMatchObject({ instanceId: PANEL, workspaceId: "elden" });
  });
});

describe("a panel's live view", () => {
  // A panel of a module with an overlay page, shown in the game.
  const add = (service: GameOverlays, module = CLOCK, instanceId = PANEL) => service.showPanel({ owner: module.owner, moduleId: module.manifest.id, workspaceId: "elden", instanceId });
  const liveWindows = (world: { windows: FakeWindow[] }) => world.windows.filter((window) => window.request.id.startsWith("live\n") && !window.destroyed);
  const panelWindows = (world: { windows: FakeWindow[] }) => world.windows.filter((window) => window.panel !== undefined);
  const flush = () => new Promise((resolve) => setTimeout(resolve, 5));
  const feed = async (service: GameOverlays, state: JsonValue | null, owner = "official") => {
    service.setLive(PANEL, owner, state);
    await flush();
  };

  it("shows nothing until the panel passes a state, then the overlay page in the panel's spot with that state", async () => {
    const { service, world } = await setup();
    add(service);
    expect(liveWindows(world)).toHaveLength(0);
    await feed(service, { hp: 3 });
    const [window] = liveWindows(world);
    expect(window).toMatchObject({ shown: true, arranging: false, opacity: 100 });
    expect(window!.rect).toEqual({ x: expect.any(Number), y: expect.any(Number), width: expect.any(Number), height: expect.any(Number) });
    expect(window!.request.page()).toEqual({ root: "/nowhere", entry: "dist/overlay.html" });
    expect(window!.request.state()).toEqual({ hp: 3 });
    expect(window!.request.gameBounds()).toEqual(SCREEN);
  });

  it("feeds the page every new state, and hides the view when the state goes", async () => {
    const { service, world } = await setup();
    add(service);
    await feed(service, 1);
    const [window] = liveWindows(world);
    const heard: unknown[] = [];
    const stop = window!.request.watch((state) => heard.push(state));
    await feed(service, 2);
    expect(heard).toEqual([2]);
    expect(window!.request.state()).toBe(2);
    stop?.();
    await feed(service, 3);
    expect(heard).toEqual([2]);
    await feed(service, null);
    expect(window!.shown).toBe(false);
    await feed(service, 4);
    expect(window!.shown).toBe(true);
  });

  it("gives way to the full panel while the layer is open, drawing on see-through, and returns current in the new spot", async () => {
    const { service, world, key } = await setup();
    add(service);
    await feed(service, "x");
    const [view] = liveWindows(world);
    const before = view!.log.length;
    service.pressed(layerKey(key));
    // Not hidden: a hidden window came back with its last picture for a frame. See-through, so the panel is what shows.
    expect(view!).toMatchObject({ shown: true, veiled: true });
    expect(panelWindows(world)).toHaveLength(1);
    // What the panel changes meanwhile reaches the page while it is veiled.
    await feed(service, "ticked");
    expect(view!.request.state()).toBe("ticked");
    panelWindows(world)[0]!.request.moved({ x: 960, y: 540, width: 480, height: 270 });
    world.registered.get("Escape")!();
    expect(liveWindows(world)).toEqual([view]);
    expect(view!).toMatchObject({ shown: true, veiled: false });
    // It was never hidden and shown again, so nothing from before can flash.
    expect(view!.log.slice(before).filter((step) => step === "hide" || step === "show")).toEqual([]);
    expect(view!.rect).toEqual({ x: 960, y: 540, width: 480, height: 270 });
  });

  it("isn't made or shown for the layer when it wasn't on screen before it opened", async () => {
    const { service, world, key } = await setup();
    add(service);
    service.pressed(layerKey(key));
    await feed(service, "x");
    expect(liveWindows(world).filter((window) => window.shown)).toHaveLength(0);
    world.registered.get("Escape")!();
    expect(liveWindows(world)).toMatchObject([{ shown: true, veiled: false }]);
  });

  it("is click-through and read-only: it is never arranged and has no frame actions", async () => {
    const { service, world, key } = await setup();
    add(service);
    await feed(service, "x");
    const [view] = liveWindows(world);
    service.pressed(layerKey(key));
    world.registered.get("Escape")!();
    expect(view!.log).not.toContain("arrange");
    view!.request.closeRequested();
    view!.request.moved({ x: 1, y: 1, width: 10, height: 10 });
    expect(service.hasPanel(PANEL)).toBe(true);
    expect(view!.rect).not.toEqual({ x: 1, y: 1, width: 10, height: 10 });
  });

  it("shows only with the toggle key in toggle mode, and the key belongs to the panel", async () => {
    const { service, world } = await setup();
    add(service);
    await feed(service, "x");
    service.updatePanelView(PANEL, { mode: "toggle" });
    expect(liveWindows(world).every((window) => !window.shown)).toBe(true);
    const subject = service.panelSubject(PANEL)!;
    expect(subject).toEqual({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: PANEL });
    expect(service.hasKey(subject)).toBe(true);
    expect(service.has(subject)).toBe(false);
    const record: HotkeyRecord = { ...toggleBinding(subject), label: "x", accelerator: "F8" };
    expect(service.wants(record)).toBe(true);
    expect(service.general(record)).toBe(false);
    expect(service.dialogNames(toggleBinding(subject))).toEqual({ label: "To-Dos", module: "Elden Ring", action: "Show or hide" });
    service.pressed(record);
    expect(liveWindows(world)[0]!.shown).toBe(true);
    service.pressed(record);
    expect(liveWindows(world)[0]!.shown).toBe(false);
    service.updatePanelView(PANEL, { mode: "always" });
    expect(liveWindows(world)[0]!.shown).toBe(true);
    expect(service.wants(record)).toBe(false);
  });

  it("applies opacity, and lists it in the layout", async () => {
    const { service, world } = await setup();
    add(service);
    await feed(service, "x");
    service.updatePanelView(PANEL, { opacity: 50 });
    expect(liveWindows(world)[0]).toMatchObject({ opacity: 50 });
    expect(service.layout.items("elden")).toMatchObject([{ name: "To-Dos", scope: "game", mode: "always", opacity: 50, hotkey: null, source: expect.anything() }]);
  });

  it("is not there for a module without an overlay page", async () => {
    const { service, world } = await setup();
    world.modules.set(NO_OVERLAY.manifest.id, NO_OVERLAY);
    add(service, NO_OVERLAY);
    await feed(service, "x");
    expect(liveWindows(world)).toHaveLength(0);
    expect(service.layout.items("elden")[0]!.source).toBeNull();
  });

  it("is not there when the game is not in front, or Game overlays are off", async () => {
    const { service, world } = await setup();
    add(service);
    await feed(service, "x");
    world.enabled = false;
    service.tick();
    expect(liveWindows(world)).toHaveLength(0);
    world.enabled = true;
    service.tick();
    expect(liveWindows(world)).toHaveLength(1);
    world.foreground = { program: "D:\\Games\\Other\\other.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(liveWindows(world).every((window) => !window.shown)).toBe(true);
  });

  it("goes with the panel: stop showing or closing for good, with its key and its state", async () => {
    const { service, world, key } = await setup();
    add(service);
    await feed(service, "x");
    key(toggleBinding(service.panelSubject(PANEL)!));
    service.stopPanel(PANEL);
    expect(liveWindows(world)).toHaveLength(0);
    expect(world.removedKeys.map((record) => record.target)).toEqual([PANEL]);
    // Shown in the game again later: nothing until the panel passes a state again.
    service.forgetLive(PANEL);
    add(service);
    expect(liveWindows(world)).toHaveLength(0);
    await feed(service, "y");
    expect(liveWindows(world)).toHaveLength(1);
    service.forgetLive(PANEL);
    await flush();
    expect(liveWindows(world).every((window) => !window.shown)).toBe(true);
  });

  it("goes with its key and state for every reason a panel is pruned", async () => {
    const reasons: [string, (world: Awaited<ReturnType<typeof setup>>["world"]) => void][] = [
      ["the panel is gone", (world) => world.gone.add(PANEL)],
      ["its type no longer allows being in game", (world) => world.notAllowed.add(PANEL)],
      ["its module was replaced by another publisher's", (world) => world.modules.set(CLOCK.manifest.id, { ...CLOCK, owner: "someone-else" })],
    ];
    for (const [, apply] of reasons) {
      const { service, world, key } = await setup();
      add(service);
      await feed(service, "x");
      key(toggleBinding(service.panelSubject(PANEL)!));
      apply(world);
      service.tick();
      expect(service.hasPanel(PANEL)).toBe(false);
      expect(world.removedKeys.map((record) => record.target)).toEqual([PANEL]);
      expect(liveWindows(world)).toHaveLength(0);
      // Back to normal and shown again: the old state doesn't come back.
      world.gone.clear();
      world.notAllowed.clear();
      world.modules.set(CLOCK.manifest.id, CLOCK);
      add(service);
      expect(liveWindows(world)).toHaveLength(0);
    }
  });

  it("goes with a removed module or game, and with it the state", async () => {
    const module = await setup();
    add(module.service);
    await feed(module.service, "x");
    module.key(toggleBinding(module.service.panelSubject(PANEL)!));
    module.service.forgetModule(CLOCK.manifest.id);
    expect(liveWindows(module.world)).toHaveLength(0);
    expect(module.world.removedKeys.map((record) => record.target)).toEqual([PANEL]);
    add(module.service);
    expect(liveWindows(module.world)).toHaveLength(0);
    const game = await setup();
    add(game.service);
    await feed(game.service, "x");
    game.service.forgetWorkspace("elden");
    expect(liveWindows(game.world)).toHaveLength(0);
    add(game.service);
    expect(liveWindows(game.world)).toHaveLength(0);
  });

  it("looks once for any number of calls in a row", async () => {
    const { service, world } = await setup();
    add(service);
    const before = world.probeCalls;
    for (let i = 0; i < 50; i++) {
      service.setLive(PANEL, "official", i % 2 === 0 ? "x" : null);
      service.setLive(PANEL, "official", i % 2 === 0 ? null : "y");
    }
    expect(world.probeCalls).toBe(before);
    await flush();
    expect(world.probeCalls).toBe(before + 1);
    expect(liveWindows(world)).toHaveLength(1);
  });

  it("keeps showing the last state, also when the panel isn't running", async () => {
    const { service, world } = await setup();
    add(service);
    await feed(service, "x");
    await flush();
    service.tick();
    expect(liveWindows(world)[0]!.shown).toBe(true);
    expect(liveWindows(world)[0]!.request.state()).toBe("x");
  });

  it("ignores a state from another publisher's module, and never serves it to a page", async () => {
    const { service, world } = await setup();
    add(service);
    await feed(service, "x", "someone-else");
    expect(liveWindows(world)).toHaveLength(0);
    await feed(service, "mine");
    expect(liveWindows(world)[0]!.request.state()).toBe("mine");
  });

  it("gives a view whose page crashed too often another chance when the user shows the panel again", async () => {
    const { service, world } = await setup();
    add(service);
    await feed(service, "x");
    for (let i = 0; i < 3; i++) {
      liveWindows(world)[0]!.request.ended();
      service.tick();
    }
    expect(liveWindows(world)).toHaveLength(0);
    expect(world.notices).toEqual(["This overlay stopped working. Show it in the game again to try once more."]);
    add(service);
    expect(liveWindows(world)).toHaveLength(1);
  });
});

describe("positions that scale with the game window", () => {
  const subject = { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" };

  it("gives the content the zoom of the game window's height, and follows when the window changes", async () => {
    const { service, world, live } = await setup();
    show(service);
    expect(live()[0]!.zoom).toBe(1);
    world.foreground = { program: GAME_EXE, bounds: { x: 0, y: 0, width: 2560, height: 1440 }, notification: 0 };
    service.tick();
    expect(live()[0]!.zoom).toBeCloseTo(1440 / 1080, 5);
    world.foreground = { program: GAME_EXE, bounds: { x: 0, y: 0, width: 640, height: 360 }, notification: 0 };
    service.tick();
    // A tiny window doesn't make the content unreadable.
    expect(live()[0]!.zoom).toBe(0.5);
  });

  it("keeps a corner overlay in its corner at the same size when the window gets wider", async () => {
    const { service, world, live } = await setup();
    show(service);
    const narrow = { ...live()[0]!.rect! };
    world.foreground = { program: GAME_EXE, bounds: { x: 0, y: 0, width: 2520, height: 1080 }, notification: 0 };
    service.tick();
    expect(live()[0]!.rect).toEqual(narrow);
  });

  it("remembers the size of the game's window as last seen, and says so", async () => {
    const { service, world } = await setup();
    show(service);
    expect(service.layout.seenSize("elden")).toEqual({ width: 1920, height: 1080 });
    const before = world.changes;
    service.tick();
    expect(world.changes).toBe(before);
    world.foreground = { program: GAME_EXE, bounds: { x: 0, y: 0, width: 2560, height: 1080 }, notification: 0 };
    service.tick();
    expect(service.layout.seenSize("elden")).toEqual({ width: 2560, height: 1080 });
    expect(world.changes).toBeGreaterThan(before);
    await service.shutdown();
    const again = await GameOverlayStore.load(dir);
    expect(again.seenSize("elden")).toEqual({ width: 2560, height: 1080 });
    service.forgetWorkspace("elden");
    expect(service.layout.seenSize("elden")).toBeUndefined();
  });

  it("places a version 2 file's items the old way on a window of any shape, and converts them to the pixel on the first real size", async () => {
    // Older Tavoras never wrote a window size.
    const legacy = { x: 0.7, y: 0.6, width: 0.25, height: 0.3 };
    const old = { owner: "official", moduleId: "tavora.clock-counter", gameId: "elden", key: "item-1", scope: "game", mode: "always", opacity: 100, hideFromCapture: false, rect: legacy };
    const { service, world, live } = await setup({ file: { version: 2, overlays: [old], panels: [] } });
    const wide = { x: 0, y: 0, width: 3440, height: 1440 };
    world.foreground = { program: GAME_EXE, bounds: wide, notification: 0 };
    service.tick();
    // On the same pixels as before, and anchored now.
    expect(live()[0]!.rect).toEqual(placeLegacy(legacy, wide));
    expect(service.layout.items("elden")[0]!.legacy).toBeUndefined();
    expect(service.layout.seenSize("elden")).toEqual({ width: 3440, height: 1440 });
    // On another window it follows the anchor, not the fractions.
    world.foreground = { program: GAME_EXE, bounds: { x: 0, y: 0, width: 2560, height: 1080 }, notification: 0 };
    service.tick();
    // 860 x 432 of the 1440 high window is 645 x 324 of a 1080 high one; its right edge is 129 from the window's.
    expect(live()[0]!.rect).toMatchObject({ width: 645, height: 324, x: 2560 - 645 - 129 });
  });

  it("does not convert on a launcher's window, and places the old way on it", async () => {
    const legacy = { x: 0.7, y: 0.6, width: 0.25, height: 0.3 };
    const old = { owner: "official", moduleId: "tavora.clock-counter", gameId: "elden", key: "item-1", scope: "game", mode: "always", opacity: 100, hideFromCapture: false, rect: legacy };
    const { service, world, live } = await setup({ file: { version: 2, overlays: [old], panels: [] } });
    const splash = { x: 100, y: 100, width: 600, height: 400 };
    world.foreground = { program: GAME_EXE, bounds: splash, notification: 0 };
    service.tick();
    expect(live()[0]!.rect).toEqual(placeLegacy(legacy, splash));
    expect(service.layout.items("elden")[0]!.legacy).toEqual(legacy);
    expect(service.layout.seenSize("elden")).toBeUndefined();
    // The real window comes: converted for it, the very same place as the old way.
    const real = { x: 0, y: 0, width: 2560, height: 1440 };
    world.foreground = { program: GAME_EXE, bounds: real, notification: 0 };
    service.tick();
    expect(live()[0]!.rect).toEqual(placeLegacy(legacy, real));
    expect(service.layout.items("elden")[0]!.legacy).toBeUndefined();
    await service.shutdown();
    const saved = await GameOverlayStore.load(dir);
    expect(saved.find({ owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", key: "item-1" })!.legacy).toBeUndefined();
  });

  it("writes where the user left it in the frame as an anchored place", async () => {
    const { service, live } = await setup();
    show(service);
    live()[0]!.request.moved({ x: 1400, y: 700, width: 480, height: 270 });
    const rect = service.layout.items("elden")[0]!.rect;
    expect(rect).toMatchObject({ h: "right", v: "bottom" });
    expect(rect.width).toBeCloseTo(480 / 1080, 5);
  });

  it("opens the Overlay layout from the frame's button, on the game in front", async () => {
    const { service, world, live } = await setup();
    show(service);
    live()[0]!.request.layoutRequested();
    expect(world.layouts).toEqual(["elden"]);
  });

  it("takes a new place from the layout at once", async () => {
    const { service, live } = await setup();
    show(service);
    const ref = service.layout.items("elden")[0]!.ref;
    expect(service.layout.setRect("elden", ref, { h: "right", v: "bottom", x: 0.05, y: 0.05, width: 0.3, height: 0.2 })).toBe(true);
    expect(live()[0]!.rect).toEqual({ x: 1920 - 324 - 54, y: 1080 - 216 - 54, width: 324, height: 216 });
    expect(service.layout.setRect("elden", { kind: "overlay", subject: { ...subject, key: "gone" } }, { h: "left", v: "top", x: 0, y: 0, width: 0.1, height: 0.1 })).toBe(false);
    // Not in that setup: All games has nothing.
    expect(service.layout.setRect("$all", ref, { h: "left", v: "top", x: 0, y: 0, width: 0.1, height: 0.1 })).toBe(false);
  });

  it("gives the size a new overlay or panel starts with, as when it was made, for Reset size", async () => {
    const { service, world } = await setup();
    const sizedModule = { ...CLOCK, manifest: { ...CLOCK.manifest, overlaySize: { width: 440, height: 100 } } };
    show(service, sizedModule);
    world.modules.set(CLOCK.manifest.id, sizedModule);
    service.showPanel({ owner: "official", moduleId: TODOS.manifest.id, workspaceId: "elden", instanceId: PANEL }, { width: 360, height: 200 });
    world.preferred.set(PANEL, { width: 360, height: 200 });
    const [sized, panel] = service.layout.items("elden");
    const window = { width: 1920, height: 1080 };
    expect(service.layout.startSize(sized!.ref, window)).toEqual({ width: 440 / 1080, height: 100 / 1080 });
    // Without a size of its own an overlay gets the usual one, a panel the usual panel size.
    world.modules.set(CLOCK.manifest.id, CLOCK);
    expect(service.layout.startSize(sized!.ref, window)).toEqual({ width: 0.356, height: 0.16 });
    world.modules.set(CLOCK.manifest.id, sizedModule);
    expect(service.layout.startSize(panel!.ref, window)).toEqual({ width: 360 / 1080, height: 200 / 1080 });
    world.preferred.clear();
    expect(service.layout.startSize(panel!.ref, window)).toEqual({ width: 0.39, height: 0.4 });
    // A window of another height: the same pixels are a different share of it.
    expect(service.layout.startSize(sized!.ref, { width: 2560, height: 1440 })).toEqual({ width: 440 / 1440, height: 100 / 1440 });
  });

  it("knows the window of each game as last seen in front, to take its picture on a click, while the game runs", async () => {
    const { service, world } = await setup();
    expect(service.layout.handleOf("elden")).toBeNull();
    show(service);
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0, handle: "123456" };
    service.tick();
    // Seen in front, but the watcher doesn't say the game runs (yet): no picture.
    expect(service.layout.handleOf("elden")).toBeNull();
    expect(service.layout.gameRunning("elden")).toBe(false);
    service.gamesRunning(new Set(["elden"]));
    expect(service.layout.gameRunning("elden")).toBe(true);
    expect(service.layout.handleOf("elden")).toBe("123456");
    service.forgetWorkspace("elden");
    expect(service.layout.handleOf("elden")).toBeNull();
  });

  it("still has the window of a running game when another window (Tavora's own layout) is in front", async () => {
    const { service, world } = await setup();
    show(service);
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0, handle: "123456" };
    service.gamesRunning(new Set(["elden"]));
    service.tick();
    world.foreground = { program: "C:\Tavora\Tavora.exe", bounds: { x: 100, y: 100, width: 1200, height: 800 }, notification: 0, handle: "999", own: true };
    service.tick();
    service.tick();
    expect(service.layout.handleOf("elden")).toBe("123456");
  });

  it("asks the layout to look again when a game's window is first seen, and when games start or stop", async () => {
    const { service, world } = await setup();
    show(service);
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0, handle: "123456" };
    const before = world.windowsChanged;
    service.tick();
    expect(world.windowsChanged).toBe(before + 1);
    // Looking at the same window again changes nothing.
    service.tick();
    expect(world.windowsChanged).toBe(before + 1);
    service.gamesRunning(new Set(["elden"]));
    expect(world.windowsChanged).toBe(before + 2);
    service.gamesRunning(new Set());
    expect(world.windowsChanged).toBe(before + 3);
  });

  it("forgets a game's window when the watcher reports the game stopped", async () => {
    const { service, world } = await setup();
    show(service);
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0, handle: "123456" };
    service.tick();
    service.gamesRunning(new Set(["elden"]));
    expect(service.layout.handleOf("elden")).toBe("123456");
    service.gamesRunning(new Set());
    expect(service.layout.handleOf("elden")).toBeNull();
  });

  it("tells the layout when a toggle key switched an overlay on or off", async () => {
    const { service, world, key } = await setup();
    show(service);
    service.update(subject, { mode: "toggle" });
    expect(service.layout.items("elden")[0]).toMatchObject({ mode: "toggle", toggledOn: false });
    const before = world.changes;
    service.pressed(key(toggleBinding(subject)));
    expect(service.layout.items("elden")[0]!.toggledOn).toBe(true);
    expect(world.changes).toBeGreaterThan(before);
  });
});

describe("setups on screen", () => {
  const NOTEPAD = "C:\\Windows\\notepad.exe";
  const TAVORA = "C:\\Program Files\\Tavora\\Tavora.exe";
  const anchored = (x = 0.05, y = 0.05) => ({ h: "left", v: "top", x, y, width: 0.2, height: 0.1 });
  const item = (key: string, workspaceId = "personal", extra: object = {}) => ({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId, key, mode: "always", opacity: 100, hideFromCapture: false, anchor: anchored(), ...extra });
  const panelItem = (instanceId = PANEL, workspaceId = "personal", extra: object = {}) => ({ owner: "official", moduleId: TODOS.manifest.id, workspaceId, instanceId, mode: "always", opacity: 100, hideFromCapture: false, anchor: anchored(), ...extra });
  const file = (setups: { id: string; overlays?: unknown[]; panels?: unknown[] }[]) => ({ version: 5, setups: setups.map((setup) => ({ overlays: [], panels: [], ...setup })) });
  const byKey = (windows: FakeWindow[], key: string) => windows.find((window) => window.request.id.endsWith(`\n${key}`));
  const panelWindows = (world: { windows: FakeWindow[] }) => world.windows.filter((window) => window.panel !== undefined && !window.destroyed);

  it("shows Everywhere over any app and the desktop, on the main screen, and hides it while Tavora's own window is in front", async () => {
    const { service, world, live } = await setup({ file: file([{ id: "$everywhere", overlays: [item("clock")] }]) });
    world.foreground = { program: NOTEPAD, bounds: { x: 300, y: 200, width: 800, height: 600 }, notification: 0 };
    service.tick();
    expect(live()).toHaveLength(1);
    // On the screen, not on the app's window.
    expect(live()[0]).toMatchObject({ shown: true, rect: { x: 54, y: 54, width: 216, height: 108 } });
    world.foreground = null;
    service.tick();
    expect(live()[0]!.shown).toBe(true);
    world.foreground = { program: GAME_EXE, bounds: { x: 0, y: 0, width: 1280, height: 720 }, notification: 0 };
    service.tick();
    expect(live()[0]).toMatchObject({ shown: true, rect: { x: 54, y: 54 } });
    world.tavora = true;
    service.tick();
    expect(live()[0]!.shown).toBe(false);
    world.tavora = false;
    service.tick();
    expect(live()[0]!.shown).toBe(true);
    // Nothing of it needs the game watcher.
    expect(service.needsWatcher()).toBe(false);
  });

  it("shows Everywhere next to the game's own setup or else All games, never All games next to a game's own", async () => {
    const { service, world, live } = await setup({
      file: file([
        { id: "$everywhere", overlays: [item("everywhere")] },
        { id: "$all", overlays: [item("general")] },
        { id: "elden", overlays: [item("own", "elden")] },
      ]),
    });
    const shown = () => ["everywhere", "general", "own"].filter((key) => byKey(live(), key)?.shown);
    service.tick();
    expect(shown()).toEqual(["everywhere", "own"]);
    world.foreground = { program: "D:\\Games\\Other\\other.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(shown()).toEqual(["everywhere", "general"]);
    world.foreground = { program: NOTEPAD, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(shown()).toEqual(["everywhere"]);
    expect(service.needsWatcher()).toBe(true);
  });

  it("shows an item in Everywhere and in the game's setup once, as the game's setup has it", async () => {
    const { service, world, live, key } = await setup({
      file: file([
        { id: "$everywhere", overlays: [item("clock")], panels: [panelItem()] },
        { id: "elden", overlays: [item("clock", "personal", { anchor: anchored(0.5, 0.5), opacity: 50 })], panels: [panelItem(PANEL, "personal", { anchor: anchored(0.5, 0.5) })] },
      ]),
    });
    service.tick();
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({ opacity: 50, rect: { x: 540, y: 540 } });
    world.foreground = { program: NOTEPAD, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({ opacity: 100, rect: { x: 54, y: 54 } });
    // The panel too: one window in the layer, where the game's setup has it.
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    service.pressed(layerKey(key));
    expect(panelWindows(world)).toHaveLength(1);
    expect(panelWindows(world)[0]!.rect).toMatchObject({ x: 540, y: 540 });
  });

  it("shows Outside games over any app and the desktop, on the main screen, and hides it for every game, with or without a setup, and while Tavora's own window is in front", async () => {
    const { service, world, live } = await setup({
      file: file([
        { id: "$everywhere", overlays: [item("everywhere")] },
        { id: "$outside", overlays: [item("outside")] },
        { id: "elden", overlays: [item("own", "elden")] },
      ]),
    });
    const shown = () => ["everywhere", "outside", "own"].filter((key) => byKey(live(), key)?.shown);
    world.foreground = { program: NOTEPAD, bounds: { x: 300, y: 200, width: 800, height: 600 }, notification: 0 };
    service.tick();
    expect(shown()).toEqual(["everywhere", "outside"]);
    // On the screen, not on the app's window.
    expect(byKey(live(), "outside")).toMatchObject({ rect: { x: 54, y: 54, width: 216, height: 108 } });
    world.foreground = null;
    service.tick();
    expect(shown()).toEqual(["everywhere", "outside"]);
    // A game with a setup of its own, and one without: Outside games is gone for both.
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(shown()).toEqual(["everywhere", "own"]);
    world.foreground = { program: "D:\\Games\\Other\\other.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(shown()).toEqual(["everywhere"]);
    world.foreground = { program: NOTEPAD, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(shown()).toEqual(["everywhere", "outside"]);
    world.tavora = true;
    service.tick();
    expect(shown()).toEqual([]);
    world.tavora = false;
    service.tick();
    expect(shown()).toEqual(["everywhere", "outside"]);
  });

  it("needs the game watcher for Outside games, since only the watcher can tell a game came in front", async () => {
    const { service } = await setup({ file: file([{ id: "$outside", overlays: [item("outside")] }]) });
    expect(service.needsWatcher()).toBe(true);
    const none = await setup({ file: file([{ id: "$everywhere", overlays: [item("clock")] }]) });
    expect(none.service.needsWatcher()).toBe(false);
  });

  it("hides Outside games for any library game when it is the only setup with items, one without a setup included", async () => {
    const { service, world, live } = await setup({ file: file([{ id: "$outside", overlays: [item("outside")] }]) });
    world.foreground = { program: NOTEPAD, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(byKey(live(), "outside")?.shown).toBe(true);
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(byKey(live(), "outside")?.shown).toBe(false);
    world.foreground = { program: NOTEPAD, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(byKey(live(), "outside")?.shown).toBe(true);
  });

  it("shows an item in Everywhere and in Outside games once, as Outside games has it", async () => {
    const { service, world, live } = await setup({
      file: file([
        { id: "$everywhere", overlays: [item("clock")] },
        { id: "$outside", overlays: [item("clock", "personal", { anchor: anchored(0.5, 0.5), opacity: 50 })] },
      ]),
    });
    world.foreground = { program: NOTEPAD, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({ shown: true, opacity: 50, rect: { x: 540, y: 540 } });
    // Over a game only Everywhere has it.
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(live()[0]).toMatchObject({ shown: true, opacity: 100, rect: { x: 54, y: 54 } });
  });

  it("keeps Outside games hidden while a game's items stay over its window, and shows it when they don't stay", async () => {
    const { service, world, live } = await setup({ file: file([{ id: "$outside", overlays: [item("outside")] }, { id: "elden", overlays: [item("own", "elden")] }]) });
    const shown = () => ["outside", "own"].filter((key) => byKey(live(), key)?.shown);
    world.stay = true;
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(shown()).toEqual(["own"]);
    // Alt-tab to another app: the game's items stay over it, so the two would meet.
    world.foreground = { program: NOTEPAD, bounds: { x: 300, y: 200, width: 800, height: 600 }, notification: 0 };
    service.tick();
    expect(shown()).toEqual(["own"]);
    // Its keys are not the browser's either: Outside games' key doesn't work while its items are hidden.
    expect(service.showing()).toBe(false);
    world.stay = false;
    world.kept = null;
    service.tick();
    expect(shown()).toEqual(["outside"]);
    expect(service.showing()).toBe(true);
  });

  it("tells the keys when Outside games comes back after a game's items that stayed are gone, though Everywhere keeps something showing", async () => {
    const { service, world } = await setup({
      file: file([
        { id: "$everywhere", overlays: [item("clock")] },
        { id: "$outside", overlays: [item("outside", "personal", { mode: "toggle" })] },
        { id: "elden", overlays: [item("own", "elden")] },
      ]),
    });
    world.stay = true;
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    world.foreground = { program: NOTEPAD, bounds: { x: 300, y: 200, width: 800, height: 600 }, notification: 0 };
    service.tick();
    // The game's items stay over its window: Outside games' keys are not taken, and Everywhere's items still show.
    expect(service.showing()).toBe(true);
    const before = world.changes;
    world.kept = null;
    service.tick();
    // Nothing in front changed and something showed before and after, but Outside games' keys are due again.
    expect(world.changes).toBeGreaterThan(before);
  });

  it("gives no exclusive full screen hint for a game when only Outside games has items: nothing would show over it", async () => {
    const { service, world } = await setup({ file: file([{ id: "$outside", overlays: [item("outside")] }]) });
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 3 };
    service.tick();
    service.tick();
    expect(world.notices).toEqual([]);
  });

  it("opens the layer over the screen for Outside games, and not over a game", async () => {
    const { service, world, key } = await setup({ file: file([{ id: "$outside", overlays: [item("outside")], panels: [panelItem()] }]) });
    world.foreground = { program: NOTEPAD, handle: "0x1", bounds: { x: 300, y: 200, width: 800, height: 600 }, notification: 0 };
    service.tick();
    const layer = layerKey(key);
    expect(service.wants(layer)).toBe(true);
    service.pressed(layer);
    expect(service.layerOpen).toBe(true);
    expect(world.veils[0]).toMatchObject({ rect: SCREEN });
    expect(panelWindows(world)).toHaveLength(1);
    expect(panelWindows(world)[0]).toMatchObject({ shown: true, mode: "use", rect: { x: 54, y: 54 } });
    // A game coming in front takes both away: Outside games has nothing there.
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(service.showing()).toBe(false);
    expect(service.layerOpen).toBe(false);
  });

  it("opens the layer over the screen with only Everywhere, Esc closes it, and the keys rest while Tavora's window is in front", async () => {
    const { service, world, live, key } = await setup({ file: file([{ id: "$everywhere", overlays: [item("clock")], panels: [panelItem()] }]) });
    world.foreground = { program: NOTEPAD, handle: "0x1", bounds: { x: 300, y: 200, width: 800, height: 600 }, notification: 0 };
    service.tick();
    const layer = layerKey(key);
    expect(service.wants(layer)).toBe(true);
    service.pressed(layer);
    expect(service.layerOpen).toBe(true);
    expect(world.veils[0]).toMatchObject({ rect: SCREEN, destroyed: false });
    expect(live().find((window) => window.panel === undefined)).toMatchObject({ shown: true, mode: "off" });
    expect(panelWindows(world)).toHaveLength(1);
    expect(panelWindows(world)[0]).toMatchObject({ shown: true, mode: "use", rect: { x: 54, y: 54 } });
    expect(world.cards[0]!.area).toEqual(SCREEN);
    // A panel that took the keyboard keeps the layer open.
    panelWindows(world)[0]!.focused = true;
    world.foreground = { program: TAVORA, bounds: { ...SCREEN }, notification: 0, own: true, handle: "0x1" };
    world.tavora = true;
    service.tick();
    expect(service.layerOpen).toBe(true);
    world.registered.get("Escape")!();
    expect(service.layerOpen).toBe(false);
    expect(world.veils[0]!.destroyed).toBe(true);
    expect(panelWindows(world)).toHaveLength(0);
    // Tavora's own window in front: nothing shows, so the keys rest.
    world.foreground = { program: TAVORA, bounds: { ...SCREEN }, notification: 0, own: true };
    service.tick();
    expect(service.wants(layer)).toBe(false);
    service.pressed(layer);
    expect(service.layerOpen).toBe(false);
  });

  it("opens the layer over the screen with Everywhere only while a game's items stay over its spot", async () => {
    const { service, world, key } = await setup({ file: file([{ id: "$everywhere", overlays: [item("clock")] }, { id: "elden", panels: [panelItem(PANEL, "elden")] }]) });
    world.stay = true;
    service.tick();
    world.foreground = { program: NOTEPAD, handle: "0x1", bounds: { x: 300, y: 200, width: 800, height: 600 }, notification: 0 };
    service.tick();
    const layer = layerKey(key);
    expect(service.wants(layer)).toBe(true);
    service.pressed(layer);
    expect(service.layerOpen).toBe(true);
    expect(world.veils[0]).toMatchObject({ rect: SCREEN });
    // Elden Ring's panel isn't brought over the notepad.
    expect(panelWindows(world)).toHaveLength(0);
    world.registered.get("Escape")!();
    expect(service.layerOpen).toBe(false);
  });

  it("while you are elsewhere and overlays stay, the game's sit right above its window and Everywhere's stay above every window", async () => {
    const { service, world } = await setup({ file: file([{ id: "$everywhere", overlays: [item("clock")] }, { id: "elden", overlays: [item("own", "elden")] }]) });
    world.stay = true;
    service.tick();
    const byKey = (key: string) => world.windows.find((window) => window.request.id.endsWith(key) && !window.destroyed)!;
    expect(byKey("own").topmost).toBe(true);
    world.foreground = { program: NOTEPAD, handle: "0x1", bounds: { x: 300, y: 200, width: 800, height: 600 }, notification: 0 };
    service.tick();
    expect(byKey("own").shown).toBe(true);
    expect(byKey("own").topmost).toBe(false);
    expect(byKey("clock").topmost).toBe(true);
    expect(world.stackedAboveGame.at(-1)).toEqual({ game: 4242, windows: [byKey("own").handle] });
    // A game that is always on top itself can't be covered: its overlays stay above every window, as before.
    world.gameOnTop = true;
    const before = world.stackedAboveGame.length;
    service.tick();
    expect(byKey("own").topmost).toBe(true);
    expect(world.stackedAboveGame).toHaveLength(before);
    world.gameOnTop = false;
    // Windows won't stack them: above every window rather than lost under the game.
    world.stackFails = true;
    service.tick();
    expect(byKey("own").topmost).toBe(true);
    world.stackFails = false;
    service.tick();
    expect(byKey("own").topmost).toBe(false);
    // Keep off: nothing stays, so nothing is stacked over the game.
    world.stay = false;
    const stacked = world.stackedAboveGame.length;
    service.tick();
    expect(byKey("own").shown).toBe(false);
    expect(world.stackedAboveGame).toHaveLength(stacked);
  });

  it("closes the layer over the screen when another window, a game or Tavora's own comes in front", async () => {
    const { service, world, key } = await setup({ file: file([{ id: "$everywhere", overlays: [item("clock")] }, { id: "$all", overlays: [item("general")] }]) });
    const layer = layerKey(key);
    const open = () => {
      world.foreground = { program: NOTEPAD, handle: "0x1", bounds: { ...SCREEN }, notification: 0 };
      world.tavora = false;
      service.tick();
      service.pressed(layer);
      expect(service.layerOpen).toBe(true);
    };
    open();
    world.foreground = { program: "C:\\Browser\\browser.exe", handle: "0x2", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(service.layerOpen).toBe(false);
    open();
    world.foreground = { program: GAME_EXE, handle: "0x3", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(service.layerOpen).toBe(false);
    open();
    world.foreground = { program: TAVORA, handle: "0x1", bounds: { ...SCREEN }, notification: 0, own: true };
    world.tavora = true;
    service.tick();
    expect(service.layerOpen).toBe(false);
    expect(world.focused).toBe(0);
  });

  it("tells the hotkeys when something starts or stops showing", async () => {
    const { service, world } = await setup({ file: file([{ id: "$everywhere", overlays: [item("clock")] }]) });
    world.foreground = { program: NOTEPAD, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(service.showing()).toBe(true);
    const before = world.changes;
    world.tavora = true;
    service.tick();
    expect(service.showing()).toBe(false);
    expect(world.changes).toBeGreaterThan(before);
    const after = world.changes;
    service.tick();
    expect(world.changes).toBe(after);
  });

  it("lands a game workspace's overlay in its game's setup and a personal one in All games, never in Everywhere", async () => {
    const { service } = await setup();
    show(service, CLOCK, "personal", "general");
    show(service, CLOCK, "elden", "own");
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside", "elden"]);
    expect(service.layout.items("$all").map((info) => info.name)).toEqual(["Clock & Counter"]);
    expect(service.layout.items("elden").map((info) => info.ref)).toEqual([
      { kind: "overlay", subject: { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "personal", key: "general" } },
      { kind: "overlay", subject: { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "own" } },
    ]);
    expect(service.layout.items("$everywhere")).toEqual([]);
    // Shown again: it stays where it is, wherever that is.
    expect(show(service, CLOCK, "personal", "general")).toBe("shown");
    expect(service.layout.items("$all")).toHaveLength(1);
  });

  it("takes an item out of one setup from the layout or its frame, and out of every setup when its panel closes or its module hides it", async () => {
    const { service, world, key } = await setup({
      file: file([
        { id: "$everywhere", overlays: [item("clock")], panels: [panelItem()] },
        { id: "$all", overlays: [item("clock")], panels: [panelItem()] },
      ]),
    });
    world.foreground = { program: "D:\\Games\\Other\\other.exe", bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    service.pressed(layerKey(key));
    // The frame of the panel shown from All games.
    panelWindows(world)[0]!.request.closeRequested();
    expect(service.layout.items("$all").map((info) => info.ref.kind)).toEqual(["overlay"]);
    expect(service.hasPanel(PANEL)).toBe(true);
    service.layout.remove("$everywhere", { kind: "overlay", subject: { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "personal", key: "clock" } });
    expect(service.layout.items("$all")).toHaveLength(1);
    expect(service.layout.items("$everywhere").map((info) => info.ref.kind)).toEqual(["panel"]);
    service.stopPanel(PANEL);
    expect(service.hasPanel(PANEL)).toBe(false);
    service.hide(CLOCK, "personal", "clock");
    expect(service.layout.items("$all")).toEqual([]);
  });

  it("keeps an item's key while another setup still has it, and takes it when the last one lets go", async () => {
    const { service, world, key } = await setup({ file: file([{ id: "$everywhere", overlays: [item("clock")] }, { id: "$all", overlays: [item("clock")] }]) });
    const subject = { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "personal", key: "clock" };
    const record = key(toggleBinding(subject));
    expect(service.general(record)).toBe(true);
    service.layout.remove("$all", { kind: "overlay", subject });
    expect(world.removedKeys).toEqual([]);
    service.layout.remove("$everywhere", { kind: "overlay", subject });
    expect(world.removedKeys).toEqual([record]);
  });

  it("takes the key of an item whose last setup goes with its game workspace", async () => {
    const { service, world, key } = await setup({ file: file([{ id: "$all", overlays: [item("clock")] }, { id: "elden", overlays: [item("clock")] }]) });
    const subject = { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "personal", key: "clock" };
    const record = key(toggleBinding(subject));
    service.layout.remove("$all", { kind: "overlay", subject });
    expect(world.removedKeys).toEqual([]);
    service.forgetWorkspace("elden");
    expect(world.removedKeys).toEqual([record]);
    expect(service.has(subject)).toBe(false);
  });

  it("changes an item in the setup the layout shows only", async () => {
    const { service, live } = await setup({ file: file([{ id: "$everywhere", overlays: [item("clock")] }, { id: "elden", overlays: [item("clock")] }]) });
    service.tick();
    const subject = { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "personal", key: "clock" };
    service.layout.setOverlay("$everywhere", subject, { opacity: 25 });
    expect(live()[0]!.opacity).toBe(100);
    service.layout.setOverlay("elden", subject, { opacity: 50 });
    expect(live()[0]!.opacity).toBe(50);
    expect(service.layout.items("$everywhere")[0]!.opacity).toBe(25);
  });
});

describe("which setups can show now", () => {
  const NOTEPAD = "C:\\Windows\\notepad.exe";
  const OTHER = "D:\\Games\\Other\\other.exe";
  const item = (key: string, workspaceId = "personal") => ({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId, key, mode: "always", opacity: 100, hideFromCapture: false, anchor: { h: "left", v: "top", x: 0.05, y: 0.05, width: 0.2, height: 0.1 } });
  const file = (setups: { id: string; overlays?: unknown[] }[]) => ({ version: 5, setups: setups.map((setup) => ({ overlays: [], panels: [], ...setup })) });
  const three = file([
    { id: "$everywhere", overlays: [item("everywhere")] },
    { id: "$all", overlays: [item("general")] },
    { id: "elden", overlays: [item("own", "elden")] },
  ]);
  const setups = (service: GameOverlays) => [...service.liveSetups()].sort();
  /** Started with no game: only Everywhere and Outside games can show. */
  const idle = async (from = three) => {
    const rig = await setup({ file: from });
    rig.world.foreground = { program: NOTEPAD, bounds: { ...SCREEN }, notification: 0 };
    rig.service.tick();
    rig.world.liveTold.length = 0;
    return rig;
  };

  it("is Everywhere and Outside games with no game running, also while Tavora's window is in front", async () => {
    const { service, world } = await idle();
    expect(setups(service)).toEqual(["$everywhere", "$outside"]);
    world.tavora = true;
    service.tick();
    expect(setups(service)).toEqual(["$everywhere", "$outside"]);
    expect(world.liveTold).toEqual([]);
  });

  it("takes in the game's setup when it starts, and tells the host before its items show", async () => {
    const { service, world } = await idle();
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(world.liveTold).toHaveLength(1);
    expect(world.liveTold[0]!.setups).toEqual(["$everywhere", "elden"]);
    // Told during the look, before the windows of its items were shown.
    expect(world.liveTold[0]!.shown.some((id) => id.endsWith("\nown"))).toBe(false);
    expect(world.windows.some((window) => window.shown && window.request.id.endsWith("\nown"))).toBe(true);
    // The watcher saying so as well changes nothing more.
    service.gamesRunning(new Set(["elden"]));
    expect(world.liveTold).toHaveLength(1);
  });

  it("keeps the setup of a game that runs while the user is in another window, and lets it go when the game quits", async () => {
    const { service, world } = await idle();
    service.gamesRunning(new Set(["elden"]));
    // Outside games shows over the desktop while the game runs behind it, so its panels run too.
    expect(setups(service)).toEqual(["$everywhere", "$outside", "elden"]);
    world.foreground = { program: NOTEPAD, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(setups(service)).toEqual(["$everywhere", "$outside", "elden"]);
    service.gamesRunning(new Set());
    expect(setups(service)).toEqual(["$everywhere", "$outside"]);
    expect(world.liveTold.map((told) => told.setups)).toEqual([["$everywhere", "$outside", "elden"], ["$everywhere", "$outside"]]);
  });

  it("keeps both setups while two games run, whichever is in front", async () => {
    const { service, world } = await idle();
    service.gamesRunning(new Set(["elden", "other"]));
    expect(setups(service)).toEqual(["$all", "$everywhere", "$outside", "elden"]);
    for (const program of [GAME_EXE, OTHER, GAME_EXE]) {
      world.foreground = { program, bounds: { ...SCREEN }, notification: 0 };
      service.tick();
    }
    // Told when they started, and once more when the first came in front and Outside games rested; not for the switches between them.
    expect(world.liveTold.map((told) => told.setups)).toEqual([["$all", "$everywhere", "$outside", "elden"], ["$all", "$everywhere", "elden"]]);
    // One quits: All games has nothing to show for the other.
    service.gamesRunning(new Set(["elden"]));
    expect(setups(service)).toEqual(["$everywhere", "elden"]);
  });

  it("leaves All games out while only a game with a setup of its own runs, and takes it in for one without", async () => {
    const { service, world } = await idle();
    service.gamesRunning(new Set(["elden"]));
    expect(setups(service)).not.toContain("$all");
    service.gamesRunning(new Set(["other"]));
    expect(setups(service)).toEqual(["$all", "$everywhere", "$outside"]);
    // That game gets a setup of its own: All games has nothing to show any more.
    world.liveTold.length = 0;
    service.addSetup("other");
    expect(setups(service)).toEqual(["$everywhere", "$outside", "other"]);
    expect(world.liveTold.map((told) => told.setups)).toEqual([["$everywhere", "$outside", "other"]]);
  });

  it("keeps All games while a game without a setup runs next to one with its own in front", async () => {
    const { service, world } = await idle();
    service.gamesRunning(new Set(["elden", "other"]));
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(setups(service)).toEqual(["$all", "$everywhere", "elden"]);
  });

  it("tries again at the next look when following the setups failed", async () => {
    const { service, world } = await idle();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const told = world.liveTold.length;
    let fail = true;
    const push = world.liveTold.push.bind(world.liveTold);
    world.liveTold.push = (...items) => {
      if (fail) throw new Error("no view");
      return push(...items);
    };
    service.gamesRunning(new Set(["elden"]));
    expect(warn).toHaveBeenCalled();
    fail = false;
    service.tick();
    expect(world.liveTold.length).toBe(told + 1);
    expect(world.liveTold.at(-1)!.setups).toEqual(["$everywhere", "$outside", "elden"]);
    warn.mockRestore();
  });

  it("lets Outside games' panels rest while a game is in front or its items stay over its window, and run when neither", async () => {
    const { service, world } = await idle();
    world.stay = true;
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(setups(service)).toEqual(["$everywhere", "elden"]);
    // Alt-tab: the game's items stay over its window, so Outside games stays away.
    world.foreground = { program: NOTEPAD, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(setups(service)).toEqual(["$everywhere", "elden"]);
    // The game's window is gone: nothing stays, and Outside games is back.
    world.kept = null;
    service.tick();
    expect(setups(service)).toEqual(["$everywhere", "$outside"]);
  });

  it("doesn't hold Outside games back for a game that has nothing to show when its items would stay", async () => {
    // Only Outside games has items: no game has a setup, All games is empty. Alt-tabbing out of a game leaves nothing to stay over it.
    const { service, world, live } = await setup({ file: file([{ id: "$outside", overlays: [item("outside")] }]) });
    const byKey = (key: string) => live().find((window) => window.request.id.endsWith(`\n${key}`));
    world.stay = true;
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    expect(byKey("outside")?.shown).toBe(false);
    world.foreground = { program: NOTEPAD, bounds: { x: 300, y: 200, width: 800, height: 600 }, notification: 0 };
    service.tick();
    expect(byKey("outside")?.shown).toBe(true);
    // Its panels run: Outside games is on screen (All games is only along for the game that was left).
    expect(setups(service)).toContain("$outside");
  });

  it("doesn't change with the in-game layer open or closed", async () => {
    const { service, world, key } = await idle();
    const layer = layerKey(key);
    service.pressed(layer);
    expect(service.layerOpen).toBe(true);
    service.pressed(layer);
    expect(service.layerOpen).toBe(false);
    expect(setups(service)).toEqual(["$everywhere", "$outside"]);
    world.foreground = { program: GAME_EXE, bounds: { ...SCREEN }, notification: 0 };
    service.tick();
    service.pressed(layer);
    expect(service.layerOpen).toBe(true);
    service.pressed(layer);
    expect(setups(service)).toEqual(["$everywhere", "elden"]);
    expect(world.liveTold).toHaveLength(1);
  });
});

describe("the Overlay page", () => {
  const OTHER = "0a1b2c3d-0000-4000-8000-000000000002";

  it("gives a game a setup of its own with Add overlay, and takes it away with Remove overlay", async () => {
    const { service, world } = await setup();
    expect(service.view().gameSetups).toEqual([]);
    expect(service.addSetup("elden")).toBe(true);
    expect(service.addSetup("elden")).toBe(false);
    expect(service.view().gameSetups).toEqual(["elden"]);
    expect(service.layout.setups()).toContain("elden");
    expect(world.changes).toBeGreaterThan(0);
    expect(service.removeSetup("elden")).toBe(true);
    expect(service.removeSetup("elden")).toBe(false);
    expect(service.view().gameSetups).toEqual([]);
  });

  it("takes the keys of what only the removed setup held, and keeps those of what other setups have", async () => {
    const { service, world, key } = await setup();
    show(service);
    service.layout.addPanel("$all", { owner: "official", moduleId: TODOS.manifest.id, workspaceId: "personal", instanceId: PANEL });
    service.addSetup("elden");
    key(toggleBinding({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" }));
    key(toggleBinding({ owner: "official", moduleId: TODOS.manifest.id, workspaceId: "personal", key: PANEL }));
    expect(service.removeSetup("elden")).toBe(true);
    // The panel is still in All games, so its key stays; the game's own overlay went with its setup.
    const removed = world.removedKeys.map((record) => record.target);
    expect(removed).toContain("item-1");
    expect(removed).not.toContain(PANEL);
    expect(service.layout.items("$all").map((item) => item.ref.kind)).toEqual(["panel"]);
    expect(service.layout.setups()).not.toContain("elden");
  });

  /** A game's setup with an overlay and a panel, each with settings of their own, a key on the overlay, and a second game's setup after it. */
  async function deletable() {
    const made = await setup();
    const { service, key } = made;
    const panel = { owner: "official", moduleId: TODOS.manifest.id, workspaceId: "personal", instanceId: PANEL };
    service.layout.addPanel("$all", panel);
    show(service);
    show(service, CLOCK, "elden", "item-2");
    service.addSetup("other");
    const subject = { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "elden", key: "item-1" };
    service.update(subject, { opacity: 50, mode: "toggle" });
    service.layout.setRect("elden", { kind: "overlay", subject }, { h: "right", v: "bottom", x: 0.1, y: 0.2, width: 0.3, height: 0.15 });
    service.layout.setPanel("elden", PANEL, { opacity: 25 });
    const record = key(toggleBinding(subject));
    /** Every item of the setup as undo keeps it. */
    const states = () => service.layout.items("elden").map((info) => service.layout.state("elden", info.ref));
    return { ...made, record, states, subject };
  }

  it("takes a game's setup with a way back, and never Everywhere, All games or a game without one", async () => {
    const { service } = await setup();
    expect(service.takeSetup("$everywhere")).toBeNull();
    expect(service.takeSetup("$all")).toBeNull();
    expect(service.takeSetup("elden")).toBeNull();
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside"]);
    service.addSetup("elden");
    expect(service.takeSetup("elden")).toBeTypeOf("function");
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside"]);
  });

  it("puts a deleted setup back exactly: its place in the list, every item with place and settings, and the keys that went", async () => {
    const { service, world, live, record, states } = await deletable();
    const before = states();
    expect(before).toHaveLength(3);
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside", "elden", "other"]);
    const shownWindows = () => live().filter((window) => window.shown).length;
    const windows = shownWindows();
    const restore = service.takeSetup("elden")!;
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside", "other"]);
    expect(shownWindows()).toBeLessThan(windows);
    // The overlay is in no other setup, so its key went; the panel is still in All games, so its key stays.
    expect(world.removedKeys).toEqual([record]);
    const changes = world.changes;

    expect(restore()).toBe(true);
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside", "elden", "other"]);
    expect(states()).toEqual(before);
    expect(world.restoredKeys).toEqual([record]);
    expect(world.changes).toBeGreaterThan(changes);
    expect(shownWindows()).toBe(windows);
    // Back once only: a second go finds the setup there.
    expect(restore()).toBe(false);
    expect(states()).toEqual(before);
  });

  // While the Undo is open, the game can get a setup again on its own (a game workspace's overlay or panel lands in its own
  // game's setup, Copy to… makes one). Undo must not lose the deleted frames then: they merge into the new setup.
  const name = (info: { ref: { kind: string; subject?: { key: string } } }) => (info.ref.kind === "overlay" ? info.ref.subject!.key : "panel");

  it("merges a deleted setup back into the one an overlay made for the game meanwhile", async () => {
    const { service, world, record, states, subject } = await deletable();
    const before = states();
    const restore = service.takeSetup("elden")!;
    // A module shows an overlay for the game: its setup is made again, with a copy of the panel from All games.
    show(service, CLOCK, "elden", "fresh");
    expect(service.layout.items("elden").map(name)).toEqual(["fresh", "panel"]);
    service.layout.setPanel("elden", PANEL, { opacity: 75 });

    expect(restore()).toBe(true);
    const back = service.layout.items("elden");
    // Nothing is lost: the deleted overlays are back as they were, the panel copy has its old settings again, the new overlay stays.
    expect(back.map(name).sort()).toEqual(["fresh", "item-1", "item-2", "panel"]);
    const byName = (key: string) => service.layout.state("elden", back.find((info) => name(info) === key)!.ref)!;
    expect(byName("item-1")).toMatchObject({ item: { opacity: 50, mode: "toggle" }, key: record });
    expect(byName("panel").item).toEqual(before.find((state) => "instanceId" in state!.item)!.item);
    expect(world.restoredKeys).toContainEqual(record);
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside", "other", "elden"]);
    expect(service.layout.state("elden", { kind: "overlay", subject })).not.toBeNull();
    // Back once: a second go does nothing, so the merge never doubles or overwrites later changes.
    service.update(subject, { opacity: 25 });
    expect(restore()).toBe(false);
    expect(service.layout.state("elden", { kind: "overlay", subject })!.item.opacity).toBe(25);
  });

  it("merges into the setup a panel of the game's own workspace made meanwhile", async () => {
    const { service, world, states } = await deletable();
    const restore = service.takeSetup("elden")!;
    const OTHER_PANEL = "0a1b2c3d-0000-4000-8000-000000000009";
    world.panelNames.set(OTHER_PANEL, "Notes");
    expect(service.showPanel({ owner: "official", moduleId: TODOS.manifest.id, workspaceId: "elden", instanceId: OTHER_PANEL })).toBe("shown");
    expect(service.layout.items("elden")).toHaveLength(2);
    expect(restore()).toBe(true);
    expect(states().map((state) => ("instanceId" in state!.item ? state!.item.instanceId : state!.item.key)).sort()).toEqual([OTHER_PANEL, PANEL, "item-1", "item-2"].sort());
  });

  it("drops only an empty game setup and makes an empty one again, for undo and redo of a copy", async () => {
    const { service } = await deletable();
    service.removeSetup("elden");
    // A game that left the library gets none.
    expect(service.layout.makeSetup("gone")).toBe(false);
    const items = () => service.layout.items("elden").length;
    expect(service.layout.makeSetup("elden")).toBe(true);
    // Empty: no copies of All games, unlike Add overlay.
    expect(items()).toBe(0);
    expect(service.layout.makeSetup("elden")).toBe(false);
    service.layout.dropSetup("elden");
    expect(service.hasSetup("elden")).toBe(false);
    expect(service.layout.copy("$all", "elden", "add")).toMatchObject({ copied: 1 });
    service.layout.dropSetup("elden");
    expect(service.hasSetup("elden")).toBe(true);
    service.layout.dropSetup("$all");
    expect(service.layout.setups()).toContain("$all");
  });

  it("merges into the setup Copy to… made meanwhile, and keeps what does not fit out", async () => {
    const { service, states } = await deletable();
    const restore = service.takeSetup("elden")!;
    // Copy to… makes the game's setup again, with the panel from All games.
    expect(service.layout.copy("$all", "elden", "add")).toMatchObject({ copied: 1 });
    for (let index = 0; index < LIMITS.maxGameOverlays - 2; index++) show(service, CLOCK, "elden", `fill-${index}`);
    expect(service.layout.items("elden")).toHaveLength(LIMITS.maxGameOverlays - 1);
    expect(restore()).toBe(true);
    // Room for one more: the panel copy goes back to its old settings, one overlay fits, the other stays out.
    expect(service.layout.items("elden")).toHaveLength(LIMITS.maxGameOverlays);
    expect(states().filter((state) => "key" in state!.item && ["item-1", "item-2"].includes(state!.item.key))).toHaveLength(1);
  });

  it("can't bring a deleted setup back when its workspace is gone", async () => {
    const { service, world } = await deletable();
    const restore = service.takeSetup("elden")!;
    world.goneWorkspaces.add("elden");
    expect(restore()).toBe(false);
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside", "other"]);
  });

  it("brings back the items that can be shown again", async () => {
    const { service, world, states } = await deletable();
    const restore = service.takeSetup("elden")!;
    // The panel was closed meanwhile; the overlays still show.
    world.gone.add(PANEL);
    expect(restore()).toBe(true);
    expect(service.layout.items("elden").map((info) => info.ref.kind)).toEqual(["overlay", "overlay"]);
    expect(states()).toHaveLength(2);
  });

  it("keeps a deleted setup gone when none of its items can be shown again", async () => {
    const { service, world } = await deletable();
    const restore = service.takeSetup("elden")!;
    world.gone.add(PANEL);
    world.modules.delete(CLOCK.manifest.id);
    expect(restore()).toBe(false);
    expect(service.layout.setups()).toEqual(["$everywhere", "$all", "$outside", "other"]);
  });

  it("starts a new game setup with copies of the items All games has", async () => {
    const { service } = await setup();
    service.layout.addPanel("$all", { owner: "official", moduleId: TODOS.manifest.id, workspaceId: "personal", instanceId: PANEL });
    service.addSetup("elden");
    expect(service.layout.items("elden").map((item) => item.id)).toEqual([`panel\n${PANEL}`]);
  });

  it("copies a setup to a game with place and settings, takes the keys of what a replace removed for good, and shows the result at once", async () => {
    const { service, world, key } = await setup();
    show(service);
    const panel = { owner: "official", moduleId: TODOS.manifest.id, workspaceId: "personal", instanceId: PANEL };
    service.layout.addPanel("$all", panel);
    service.layout.setPanel("$all", PANEL, { opacity: 50, mode: "toggle" });
    service.addSetup("poe2");
    // poe2 has its own overlay (only for poe2) and the copy of the panel from All games; Elden Ring has its own overlay too.
    service.show(CLOCK, "poe2", "mine");
    key(toggleBinding({ owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "poe2", key: "mine" }));
    const changes = world.changes;
    const outcome = service.layout.copy("elden", "poe2", "replace");
    // Elden Ring's overlay only works in Elden Ring; poe2 has nothing else of Elden Ring's to take, so its own stays.
    expect(outcome).toMatchObject({ copied: 0, skipped: [{ reason: "game-only", workspaceId: "elden" }] });
    expect(service.layout.items("poe2").map((item) => item.name)).toContain("Clock & Counter");
    expect(world.removedKeys).toEqual([]);

    // All games to poe2: the panel replaces poe2's setup, and poe2's own overlay loses its key (no other setup has it).
    const copied = service.layout.copy("$all", "poe2", "replace")!;
    expect(copied.copied).toBe(1);
    expect(service.layout.items("poe2").map((item) => item.ref.kind)).toEqual(["panel"]);
    expect(service.layout.items("poe2")[0]).toMatchObject({ opacity: 50, mode: "toggle" });
    expect(world.removedKeys.map((record) => record.target)).toEqual(["mine"]);
    expect(world.changes).toBeGreaterThan(changes);
  });

  it("copies nothing a panel's type does not allow in game, and a copy with nothing in it changes nothing", async () => {
    const { service, world } = await setup();
    const panel = { owner: "official", moduleId: TODOS.manifest.id, workspaceId: "personal", instanceId: PANEL };
    service.layout.addPanel("$everywhere", panel);
    world.notAllowed.add(PANEL);
    const changes = world.changes;
    expect(service.layout.copy("$everywhere", "poe2", "replace")).toMatchObject({ copied: 0, skipped: [{ reason: "not-in-game", workspaceId: "personal" }] });
    expect(service.layout.setups()).not.toContain("poe2");
    expect(world.changes).toBe(changes);
    expect(service.layout.copy("$everywhere", "$all", "replace")).toBeNull();
  });

  it("puts a panel into a setup at the size its module prefers, once", async () => {
    const { service, world } = await setup();
    world.preferred.set(PANEL, { width: 360, height: 200 });
    const panel = { owner: "official", moduleId: TODOS.manifest.id, workspaceId: "personal", instanceId: PANEL };
    expect(service.layout.addPanel("$everywhere", panel)).toBe("added");
    expect(service.layout.addPanel("$everywhere", panel)).toBe("exists");
    expect(service.layout.items("$everywhere").map((item) => item.ref)).toEqual([{ kind: "panel", instanceId: PANEL }]);
    const sized = service.layout.items("$everywhere")[0]!.rect;
    expect(sized.width).toBeCloseTo(360 / 1080, 3);
    expect(world.changes).toBeGreaterThan(0);
  });

  it("refuses a game's panel in a setup that is not its game's", async () => {
    const { service } = await setup();
    const panel = { owner: "official", moduleId: TODOS.manifest.id, workspaceId: "elden", instanceId: PANEL };
    expect(service.layout.addPanel("$everywhere", panel)).toBe("refused");
    expect(service.layout.addPanel("$all", panel)).toBe("refused");
    expect(service.layout.addPanel("elden", panel)).toBe("added");
  });

  it("moves a personal item between Everywhere and All games with its place and settings, and never into a game's own setup", async () => {
    const { service } = await setup();
    const panel = { owner: "official", moduleId: TODOS.manifest.id, workspaceId: "personal", instanceId: PANEL };
    const ref = { kind: "panel" as const, instanceId: PANEL };
    service.layout.addPanel("$everywhere", panel);
    service.layout.setRect("$everywhere", ref, { h: "right", v: "bottom", x: 0.1, y: 0.1, width: 0.3, height: 0.2 });
    service.layout.setPanel("$everywhere", PANEL, { opacity: 50 });
    expect(service.layout.move(ref, "$everywhere", "$all")).toBe("added");
    expect(service.layout.items("$everywhere")).toEqual([]);
    expect(service.layout.items("$all")[0]).toMatchObject({ opacity: 50, rect: { h: "right", v: "bottom", x: 0.1, y: 0.1, width: 0.3, height: 0.2 } });
    expect(service.layout.move(ref, "$everywhere", "$all")).toBe("missing");
    expect(service.layout.move({ kind: "panel", instanceId: OTHER }, "$all", "$everywhere")).toBe("missing");
  });

  it("lists the games running, the one in front first", async () => {
    const { service } = await setup();
    show(service);
    service.gamesRunning(new Set(["other", "elden"]));
    expect(service.layout.running().sort()).toEqual(["elden", "other"]);
    service.tick();
    expect(service.layout.running()).toEqual(["elden", "other"]);
  });
});

describe("what a panel lists", () => {
  it("keeps each panel's list apart, for its own publisher only, until the panel goes", async () => {
    const { service } = await setup();
    const list = [{ key: "a", name: "Countdown", size: { width: 100, height: 50 } }];
    service.setSources("p1", "official", list);
    expect(service.sourcesOf("p1", "official")).toEqual(list);
    expect(service.sourcesOf("p1", "someone-else")).toBeNull();
    expect(service.sourcesOf("p2", "official")).toBeNull();
    // An empty list is still a list: the panel is not offered as a whole.
    service.setSources("p1", "official", []);
    expect(service.sourcesOf("p1", "official")).toEqual([]);
    service.forgetLive("p1");
    expect(service.sourcesOf("p1", "official")).toBeNull();
  });

  it("puts a source into the setup the Overlay page shows, not the one it would land in", async () => {
    const { service } = await setup();
    const subject = { owner: "official", moduleId: CLOCK.manifest.id, workspaceId: "personal", key: "item-9" };
    expect(service.layout.addOverlay("$everywhere", subject)).toBe("added");
    expect(service.layout.items("$everywhere").map((info) => info.ref.kind)).toEqual(["overlay"]);
    expect(service.layout.items("$all")).toEqual([]);
    expect(service.layout.addOverlay("$everywhere", subject)).toBe("exists");
    // Another setup may have it too; a module that isn't installed has no overlay to add.
    expect(service.layout.addOverlay("$all", subject)).toBe("added");
    expect(service.layout.addOverlay("$all", { ...subject, moduleId: "nobody.nothing" })).toBe("refused");
  });
});

describe("the smallest size of a frame", () => {
  const where = { moduleId: CLOCK.manifest.id, workspaceId: "elden" };
  const listed = (grows?: boolean) => [{ key: "item-1", name: "Deaths", size: { width: 200, height: 50 }, ...(grows === undefined ? {} : { grows }) }];
  const card = { width: 240, height: 0 };
  const none = { width: 0, height: 0 };

  it("is a card's, over the game and on the Overlay page, until its panel says it is a text", async () => {
    const { service, live } = await setup();
    show(service);
    const both = () => [service.layout.items("elden")[0]!.min, live()[0]!.request.minimum!()];
    expect(both()).toEqual([card, card]);
    service.setSources("p1", "official", listed(), where);
    expect(both()).toEqual([card, card]);
    // A box the user sizes, then one that grows with its text.
    service.setSources("p1", "official", listed(false), where);
    expect(both()).toEqual([none, none]);
    service.setSources("p1", "official", listed(true), where);
    expect(both()).toEqual([none, none]);
    // Its panel closed: the frame still knows it holds a text.
    service.setSources("p1", "official", [], where);
    expect(both()).toEqual([none, none]);
  });

  it("is a panel's own", async () => {
    const { service, world } = await setup();
    world.minimums.set(PANEL, { width: 300, height: 320 });
    service.showPanel({ owner: "official", moduleId: TODOS.manifest.id, workspaceId: "elden", instanceId: PANEL }, { width: 360, height: 400 });
    expect(service.layout.items("elden")[0]!.min).toEqual({ width: 300, height: 320 });
  });

  it("is where a new frame and Reset size start at the least, also on a high game window", async () => {
    const { service, world } = await setup();
    world.minimums.set(PANEL, { width: 300, height: 320 });
    // 200 pixels of this module on a window twice as high would be 100 of a 1080 one: under both minimums.
    service.showPanel({ owner: "official", moduleId: TODOS.manifest.id, workspaceId: "elden", instanceId: PANEL }, { width: 200, height: 200 });
    const saved = service.layout.items("elden")[0]!.rect;
    expect(saved.width * 1080).toBeCloseTo(300);
    expect(saved.height * 1080).toBeCloseTo(320);
    world.preferred.set(PANEL, { width: 200, height: 200 });
    expect(service.layout.startSize({ kind: "panel", instanceId: PANEL }, { width: 3840, height: 2160 }).width * 1080).toBeCloseTo(300);
  });
});

describe("frames that follow their content", () => {
  const where = { moduleId: CLOCK.manifest.id, workspaceId: "elden" };
  const text = (width: number, grows = true) => [{ key: "item-1", name: "Deaths", size: { width, height: 50 }, ...(grows ? { grows } : {}) }];
  const frame = (service: GameOverlays) => service.layout.items("elden")[0]!;

  it("takes over a frame from before at the size its text looked, then grows and shrinks with the text and keeps that scale", async () => {
    const { service, live, world } = await setup();
    show(service);
    expect(frame(service).scale).toBeUndefined();
    const changes = world.changes;
    service.setSources("p1", "official", text(200), where);
    const scale = fillScale({ width: DEFAULT_RECT.width * 1080, height: DEFAULT_RECT.height * 1080 }, { width: 200, height: 50 });
    expect(frame(service).scale).toBeCloseTo(scale);
    expect(frame(service).rect.width * 1080).toBeCloseTo(200 * scale + 16);
    expect(frame(service).rect.height * 1080).toBeCloseTo(50 * scale + 16);
    expect(world.changes).toBeGreaterThan(changes);
    // Over the game at once, on a 1080 p window.
    expect(live()[0]!.rect!.width).toBe(Math.round(200 * scale + 16));
    // The counter got longer: the frame grows, from its left edge, at the same scale.
    const left = frame(service).rect.x;
    service.setSources("p1", "official", text(260), where);
    expect(frame(service).scale).toBeCloseTo(scale);
    expect(frame(service).rect.width * 1080).toBeCloseTo(260 * scale + 16);
    expect(frame(service).rect.x).toBe(left);
    expect(live()[0]!.rect!.width).toBe(Math.round(260 * scale + 16));
  });

  it("leaves a frame alone whose content doesn't grow, and frames of other workspaces", async () => {
    const { service } = await setup();
    show(service);
    const before = { ...frame(service).rect };
    service.setSources("p1", "official", text(200, false), where);
    service.setSources("p2", "official", text(200), { ...where, workspaceId: "personal" });
    service.setSources("p3", "someone-else", text(200), where);
    expect(frame(service).rect).toEqual(before);
    expect(frame(service).scale).toBeUndefined();
  });

  it("remembers 100 % for a fixed box, so its text keeps its size when it is switched to grow", async () => {
    const { service } = await setup();
    show(service);
    const box = { ...frame(service).rect };
    service.setSources("p1", "official", [{ key: "item-1", name: "Deaths", size: { width: 200, height: 50 }, grows: false }], where);
    // The box stays as the user made it.
    expect(frame(service).rect).toEqual(box);
    expect(frame(service).scale).toBe(1);
    service.setSources("p1", "official", text(200), where);
    expect(frame(service).scale).toBe(1);
    expect(frame(service).rect.width * 1080).toBeCloseTo(216);
  });

  it("starts a new frame for growing content at 100 %", async () => {
    const { service } = await setup();
    service.setSources("p1", "official", text(200), where);
    show(service);
    expect(frame(service).scale).toBe(1);
    expect(frame(service).rect.width * 1080).toBeCloseTo(216);
    expect(frame(service).rect.height * 1080).toBeCloseTo(66);
  });

  it("scales with a drag in the game layer and keeps the text's shape", async () => {
    const { service, live } = await setup();
    service.setSources("p1", "official", text(200), where);
    show(service);
    const start = live()[0]!.rect!;
    // The bottom right corner pulled out: twice as wide, not quite twice as high.
    live()[0]!.request.moved({ x: start.x, y: start.y, width: 416, height: 90 });
    expect(frame(service).scale).toBeCloseTo(2);
    expect(live()[0]!.rect).toEqual({ x: start.x, y: start.y, width: 416, height: 116 });
    // A move keeps the scale.
    live()[0]!.request.moved({ x: start.x + 100, y: start.y, width: 416, height: 116 });
    expect(frame(service).scale).toBeCloseTo(2);
  });

  it("saves the scale with the frame and reads it back", async () => {
    const { service } = await setup();
    service.setSources("p1", "official", text(200), where);
    show(service);
    service.layout.setRect("elden", frame(service).ref, frame(service).rect, 2.5);
    await service.shutdown();
    const again = await GameOverlayStore.load(dir);
    expect(again.overlaysIn("elden")[0]!.scale).toBe(2.5);
    expect(again.overlaysIn("elden")[0]!.rect).toEqual(frame(service).rect);
  });
});

describe("the start or stop key", () => {
  const pressedKey = (): HotkeyRecord => ({ ...startStopBinding(), label: "Overlays", accelerator: "Ctrl+Shift+O" });

  it("works while stopped and with nothing over a game, and does what the header button does", async () => {
    const { service } = await setup();
    service.setHidden(true);
    expect(service.showing()).toBe(false);
    expect(service.wants(pressedKey())).toBe(true);
    service.pressed(pressedKey());
    expect(service.hidden).toBe(false);
    service.pressed(pressedKey());
    expect(service.hidden).toBe(true);
  });

  it("does nothing while game overlays are off in Settings, or after quitting", async () => {
    const { service, world } = await setup();
    world.enabled = false;
    expect(service.wants(pressedKey())).toBe(false);
    service.pressed(pressedKey());
    expect(service.hidden).toBe(false);
    world.enabled = true;
    service.closeNow();
    expect(service.wants(pressedKey())).toBe(false);
  });

  it("is an overlay action that works in every game, with its own words in the dialog", async () => {
    const { service } = await setup();
    expect(isOverlayAction(startStopBinding().action)).toBe(true);
    expect(service.general(startStopBinding())).toBe(true);
    expect(service.dialogNames(startStopBinding())).toEqual({ label: "Overlays", module: "Tavora", action: "Start or stop" });
  });
});
