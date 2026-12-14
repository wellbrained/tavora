import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GridSetting } from "../shared/layout-math";
import { normalizeToolbar, type ToolbarSetting } from "../shared/layout-toolbar";
import { LAYOUT_ALL_GAMES, LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, type LayoutMessage, type LayoutView } from "../shared/layout-view";
import type { Monitor } from "../shared/layout-preview";
import { DEFAULT_PANEL_ANCHORED, DEFAULT_RECT, placeAnchored, placeLegacy, type AnchoredRect, type LegacyRect } from "../shared/overlay-anchor";
import type { LayoutItemInfo, LayoutItemRef, LayoutSource } from "./game-overlay-service";
import type { CopyOutcome, SeenSize } from "./game-overlays";
import { LayoutPictures } from "./layout-pictures";
import { OverlayLayout, edgesToBounds, freeSpot, type LayoutFrame, type LayoutWindow, type SourcePanel } from "./overlay-layout";

let dir: string;
const layouts: OverlayLayout[] = [];
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "tavora-overlay-layout-"));
});
afterEach(async () => {
  // The folder goes only after every picture write of the test has landed.
  await Promise.all(layouts.splice(0).map((layout) => layout.settled()));
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("picture")]);
const SOURCE = { page: () => null, state: () => null, watch: () => null, picture: () => null };
let setups = 0;
const at = (x: number, y: number, width: number, height: number): AnchoredRect => ({ h: "left", v: "top", x, y, width, height });

interface Item {
  key: string;
  /** The workspace the item was made in (a game workspace's id is its game's). */
  gameId: string;
  /** "all": made in a personal workspace. */
  scope: "game" | "all";
  /** The setup it is in: by default its game's, or All games for a general one. */
  setup?: string;
  rect: AnchoredRect;
  /** Not converted yet: the fractions of the window. */
  legacy?: LegacyRect;
  mode?: "always" | "toggle";
  toggledOn?: boolean;
  panel?: boolean;
  page?: boolean;
  opacity?: 100 | 75 | 50 | 25;
  locked?: boolean;
  z?: number;
  /** A frame that follows its content: its scale. */
  scale?: number;
  min?: { width: number; height: number };
}

function setup(items: Item[], options: { seen?: Record<string, SeenSize>; handles?: Record<string, string>; running?: string[]; sources?: SourcePanel[]; startSizes?: { overlay?: { width: number; height: number }; panel?: { width: number; height: number } }; monitors?: Monitor[]; capture?: Buffer | null | "throws"; /** The capture waits for this before it answers. */ gate?: Promise<void>; choose?: Buffer | "cancelled" | "bad"; enabled?: boolean } = {}) {
  const sent: LayoutView[] = [];
  const placed: { frames: LayoutFrame[]; layer: { x: number; y: number; width: number; height: number } | null; covered: boolean }[] = [];
  const world = {
    items,
    grid: "normal" as GridSetting,
    samples: true,
    toolbar: { show: true, buttons: ["settings", "hide", "reset", "reset-size", "remove"] } as ToolbarSetting,
    /** The games that have a setup; one stays when its last item goes. */
    gameSetups: [...new Set(items.map((item) => setupOf(item)).filter((id) => id !== LAYOUT_ALL_GAMES && id !== LAYOUT_EVERYWHERE && id !== LAYOUT_OUTSIDE_GAMES))],
    seen: { ...options.seen },
    opened: 0,
    destroyed: 0,
    left: 0,
    settingsOpened: [] as { workspaceId: string; moduleId: string; instanceId: string | null; key: string | null }[],
    keysAsked: [] as { owner: string; moduleId: string; workspaceId: string; key: string }[],
    /** Each time the layer was told to grow (true) or go back to the canvas (false). */
    grown: [] as boolean[],
    overlaysAdded: [] as { setup: string; key: string }[],
    added: [] as { setup: string; instanceId: string }[],
    moved: [] as { from: string; to: string }[],
    /** The copies asked for, and what the next one answers with. */
    copies: [] as { from: string; to: string; mode: string; only?: readonly unknown[] }[],
    copyOutcome: { copied: 1, skipped: [], removed: { overlays: [], panels: [] } } as CopyOutcome | null,
    /** The copy really copies the items (Copy to… undo). */
    copyItems: false,
    closedWindow: () => {},
    captured: [] as { handle: string; size: { width: number; height: number } }[],
    enabled: options.enabled ?? true,
    changed: [] as { overlay?: unknown; panel?: unknown }[],
    removed: [] as LayoutItemRef[],
    /** The window handles seen, and the games the watcher says run (by default those with a handle). */
    handles: { ...options.handles } as Record<string, string>,
    running: new Set(options.running ?? Object.keys(options.handles ?? {})),
    /** Sizes asked for by Reset size: the window they were worked out on. */
    sizedOn: [] as { width: number; height: number }[],
    /** What undo and redo wrote: the setup, and whether the item is there after. */
    puts: [] as { setupId: string; there: boolean }[],
    /** Undo can't put an item back (its setup is full now). */
    refusePut: false,
  };
  const info = (item: Item): LayoutItemInfo => {
    const subject = { owner: "official", moduleId: "tavora.clock-counter", workspaceId: item.gameId, key: item.key };
    return {
      id: item.panel ? `panel\n${item.key}` : [subject.owner, subject.moduleId, subject.workspaceId, subject.key].join("\n"),
      ref: item.panel ? { kind: "panel", instanceId: item.key } : { kind: "overlay", subject },
      name: item.key,
      moduleId: "tavora.clock-counter",
      scope: item.scope,
      mode: item.mode ?? "always",
      opacity: item.opacity ?? 100,
      rect: item.rect,
      locked: item.locked ?? false,
      z: item.z ?? null,
      ...(item.legacy ? { legacy: item.legacy } : {}),
      ...(item.scale === undefined ? {} : { scale: item.scale }),
      min: item.min ?? { width: 0, height: 0 },
      hotkey: null,
      toggledOn: item.toggledOn ?? false,
      source: item.page === false ? null : SOURCE,
      keyTarget: subject,
    };
  };
  const find = (setupId: string, ref: LayoutItemRef) =>
    world.items.find((item) => setupOf(item) === setupId && (ref.kind === "panel" ? item.panel && item.key === ref.instanceId : !item.panel && item.key === ref.subject.key && item.gameId === ref.subject.workspaceId));
  const source: LayoutSource = {
    items: (setupId) => world.items.filter((item) => setupOf(item) === setupId).map(info),
    setups: () => [LAYOUT_EVERYWHERE, LAYOUT_ALL_GAMES, LAYOUT_OUTSIDE_GAMES, ...world.gameSetups],
    seenSize: (gameId) => world.seen[gameId],
    handleOf: (gameId) => (world.running.has(gameId) ? (world.handles[gameId] ?? null) : null),
    gameRunning: (gameId) => world.running.has(gameId),
    gameWindow: () => null,
    grid: () => world.grid,
    setGrid: (grid) => void (world.grid = grid),
    toolbar: () => world.toolbar,
    setToolbar: (change) => void (world.toolbar = normalizeToolbar({ ...world.toolbar, ...change })),
    samples: () => world.samples,
    setSamples: (show) => void (world.samples = show),
    setFlags: (setupId, ref, change) => {
      const item = find(setupId, ref);
      if (!item) return false;
      if (change.locked !== undefined) item.locked = change.locked;
      if (change.z !== undefined) item.z = change.z;
      return true;
    },
    running: () => [...world.running],
    addOverlay: (setupId, overlay) => {
      world.overlaysAdded.push({ setup: setupId, key: overlay.key });
      if (world.items.some((item) => setupOf(item) === setupId && !item.panel && item.key === overlay.key && item.gameId === overlay.workspaceId)) return "exists";
      world.items.push({ key: overlay.key, gameId: overlay.workspaceId, scope: overlay.workspaceId === "personal" ? "all" : "game", setup: setupId, rect: at(0.036, 0.03, 0.356, 0.16) });
      return "added";
    },
    addPanel: (setupId, panel) => {
      world.added.push({ setup: setupId, instanceId: panel.instanceId });
      world.items.push({ key: panel.instanceId, gameId: panel.workspaceId, scope: panel.workspaceId === "personal" ? "all" : "game", setup: setupId, rect: DEFAULT_PANEL_ANCHORED, panel: true });
      return "added";
    },
    move: (ref, from, to) => {
      const item = find(from, ref);
      if (!item) return "missing";
      world.moved.push({ from, to });
      item.setup = to;
      return "added";
    },
    setRect: (setupId, ref, rect, scale) => {
      const item = find(setupId, ref);
      if (item) {
        item.rect = rect;
        delete item.legacy;
        if (scale !== undefined) item.scale = scale;
      }
      return item !== undefined;
    },
    copy: (from, to, mode, only) => {
      world.copies.push({ from, to, mode, ...(only ? { only } : {}) });
      if (world.copyItems) {
        if (!world.gameSetups.includes(to)) world.gameSetups.push(to);
        if (mode === "replace") world.items = world.items.filter((item) => setupOf(item) !== to);
        const picked = (item: Item) => !only || only.some((ref) => ref.kind === "overlay" && ref.subject.key === item.key);
        world.items.push(...world.items.filter((item) => setupOf(item) === from && picked(item)).map((item) => ({ ...item, setup: to })));
      }
      return world.copyOutcome;
    },
    makeSetup: (gameId) => {
      if (world.gameSetups.includes(gameId)) return false;
      world.gameSetups.push(gameId);
      return true;
    },
    dropSetup: (gameId) => {
      if (!world.items.some((item) => setupOf(item) === gameId)) world.gameSetups = world.gameSetups.filter((id) => id !== gameId);
    },
    startSize: (ref, size) => {
      world.sizedOn.push(size);
      return ref.kind === "panel" ? (options.startSizes?.panel ?? { width: DEFAULT_PANEL_ANCHORED.width, height: DEFAULT_PANEL_ANCHORED.height }) : (options.startSizes?.overlay ?? { width: DEFAULT_RECT.width, height: DEFAULT_RECT.height });
    },
    setOverlay: (setupId, subject, change) => {
      world.changed.push({ overlay: change });
      const item = find(setupId, { kind: "overlay", subject });
      if (item) Object.assign(item, change);
    },
    setPanel: (setupId, instanceId, change) => {
      world.changed.push({ panel: change });
      const item = find(setupId, { kind: "panel", instanceId });
      if (item) Object.assign(item, change);
    },
    remove: (setupId, ref) => {
      world.removed.push(ref);
      const item = find(setupId, ref);
      if (item) world.items = world.items.filter((other) => other !== item);
    },
    state: (setupId, ref) => {
      const item = find(setupId, ref);
      if (!item) return null;
      const settings = { mode: item.mode ?? "always", opacity: item.opacity ?? 100, hideFromCapture: false, rect: { ...item.rect }, ...(item.locked ? { locked: true } : {}), ...(item.z !== undefined ? { z: item.z } : {}), ...(item.legacy ? { legacy: { ...item.legacy } } : {}), ...(item.scale === undefined ? {} : { scale: item.scale }) };
      const who = { owner: "official", moduleId: "tavora.clock-counter", workspaceId: item.gameId };
      return { item: item.panel ? { ...who, instanceId: item.key, ...settings } : { ...who, key: item.key, ...settings }, index: world.items.indexOf(item), key: null };
    },
    put: (setupId, ref, state) => {
      world.puts.push({ setupId, there: state !== null });
      const item = find(setupId, ref);
      if (!state) {
        if (item) world.items = world.items.filter((other) => other !== item);
        return true;
      }
      if (world.refusePut) return false;
      const { mode, opacity, rect, legacy, locked, z, scale } = state.item;
      const settings = { mode, opacity, rect: { ...rect }, ...(legacy ? { legacy: { ...legacy } } : {}), ...(scale === undefined ? {} : { scale }) };
      if (item) {
        delete item.legacy;
        delete item.scale;
        item.locked = locked === true;
        if (z === undefined) delete item.z;
        else item.z = z;
        Object.assign(item, settings);
        return true;
      }
      const key = "instanceId" in state.item ? state.item.instanceId : state.item.key;
      const back: Item = { key, gameId: state.item.workspaceId, scope: state.item.workspaceId === "personal" ? "all" : "game", setup: setupId, ...settings, ...(ref.kind === "panel" ? { panel: true } : {}) };
      world.items.splice(Math.min(state.index, world.items.length), 0, back);
      return true;
    },
    layerOpen: () => false,
  };
  const window: LayoutWindow = {
    destroy: () => void world.destroyed++,
    send: (view) => void sent.push(view),
    place: (frames, layer, covered) => void placed.push({ frames, layer, covered }),
    growLayer: (open) => void world.grown.push(open),
  };
  const pictures = new LayoutPictures(path.join(dir, `pictures-${setups++}`));
  const layout = new OverlayLayout({
    source,
    pictures,
    workspaces: {
      name: (id) => ({ elden: "Elden Ring", poe2: "Path of Exile 2", valheim: "Valheim", personal: "Personal" })[id] ?? null,
      games: () => [{ id: "poe2", name: "Path of Exile 2" }, { id: "valheim", name: "Valheim" }, { id: "elden", name: "Elden Ring" }],
    },
    sources: () => options.sources ?? [],
    leave: () => void world.left++,
    openSettings: (target) => void world.settingsOpened.push(target),
    askKey: (target) => void world.keysAsked.push(target),
    screen: () => ({ x: 0, y: 0, width: 2560, height: 1440 }),
    monitors: () => options.monitors ?? [],
    settings: {
      get gameOverlays() {
        return world.enabled;
      },
    },
    language: () => "en",
    keepRunning: (panels) => panels.map(() => true),
    openWindow: (request) => {
      world.opened++;
      world.closedWindow = request.closed;
      return window;
    },
    capture: async (handle, size) => {
      world.captured.push({ handle, size });
      await options.gate;
      if (options.capture === "throws") throw new Error("no capture");
      return options.capture === undefined ? PNG : options.capture;
    },
    choose: async () => options.choose ?? "cancelled",
  });
  layouts.push(layout);
  const last = () => sent.at(-1)!;
  const lastPlace = () => placed.at(-1)!;
  /** Lets the shell report where the canvas is: 1080 px high is the reference, so scale 1 for a 1920x1080 game. */
  const bounds = (height = 540, x = 300, y = 50) => layout.handle({ type: "bounds", bounds: { x, y, width: Math.round((height * 16) / 9), height } }, true);
  // The pictures are files: wait for the layout's own picture work, not for a guess of how long it takes.
  const flush = () => layout.settled();
  return { layout, world, sent, placed, last, lastPlace, bounds, flush, pictures };
}

/** The setup an item is in. */
const setupOf = (item: Item) => item.setup ?? (item.scope === "all" ? LAYOUT_ALL_GAMES : item.gameId);

const clock = (key: string, gameId = "elden", rect = at(0.036, 0.03, 0.356, 0.16)): Item => ({ key, gameId, scope: "game", rect });

describe("the views over the canvas", () => {
  it("never reach past the canvas by a rounding pixel", () => {
    const layer = { x: 97, y: 241, width: 918, height: 516 };
    const scale = layer.height / 1080;
    // 1536 + 384 is the canvas's right edge: the view ends where the layer ends, however the two numbers round.
    const bounds = edgesToBounds(layer, { x: 1536, y: 30, width: 384, height: 173 }, scale);
    expect(bounds.x + bounds.width).toBe(layer.x + Math.round(1920 * scale));
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(layer.x + layer.width);
    expect(edgesToBounds(layer, { x: 0, y: 0, width: 1, height: 1 }, scale)).toMatchObject({ width: 1, height: 1 });
  });
});

describe("opening", () => {
  it("goes back to the workspace only when the page asks", () => {
    const { layout, world } = setup([clock("a")]);
    layout.open();
    layout.handle({ type: "done" }, false);
    expect(world.left).toBe(0);
    layout.handle({ type: "done" }, true);
    expect(world.left).toBe(1);
  });
  it("offers All games alongside a game and shows only general items there", () => {
    const { layout } = setup([clock("own"), { ...clock("general", "personal"), scope: "all" }]);
    layout.open("elden");
    layout.handle({ type: "game", gameId: LAYOUT_ALL_GAMES }, true);
    expect(layout.view().games.map((game) => game.id)).toEqual([LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, LAYOUT_ALL_GAMES, "elden"]);
    expect(layout.view().items.map((item) => item.name)).toEqual(["general"]);
  });

  it("answers every drop with a view that names it, also one that moved nothing", () => {
    const { layout, sent } = setup([clock("a")]);
    layout.open("elden");
    const item = layout.view().items[0]!;
    expect(layout.view().dropped).toBeNull();
    const before = sent.length;
    layout.handle({ type: "commit", id: item.id, rect: item.placed, drop: 7 }, false);
    expect(sent.length).toBe(before + 1);
    expect(sent.at(-1)!.dropped).toBe(7);
    expect(sent.at(-1)!.items[0]!.placed).toEqual(item.placed);
  });

  it("moves an item in the setup shown only, and undoes it there", () => {
    const general = { ...clock("general", "personal"), scope: "all" as const };
    const { layout, world } = setup([general, { ...general, rect: { ...general.rect }, setup: "elden" }]);
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    const base = { ...world.items[0]!.rect };
    layout.handle({ type: "commit", id, rect: { x: 600, y: 400, width: 300, height: 200 } }, false);
    expect(world.items[1]!.rect).not.toEqual(base);
    expect(world.items[0]!.rect).toEqual(base);
    layout.handle({ type: "undo" }, true);
    expect(world.items[1]!.rect).toEqual(base);
    layout.handle({ type: "redo" }, true);
    expect(world.items[1]!.rect).not.toEqual(base);
    expect(world.items[0]!.rect).toEqual(base);
    // Opened on another setup while open (from the rail, say): the steps of the one before stay with it.
    layout.handle({ type: "undo" }, true);
    layout.open("$all");
    expect(layout.view().gameId).toBe("$all");
    layout.handle({ type: "redo" }, true);
    expect(world.items[0]!.rect).toEqual(base);
    expect(world.items[1]!.rect).toEqual(base);
  });
  it("opens one canvas and only changes the setup when opened again", () => {
    const { layout, world } = setup([clock("a"), clock("b", "poe2")]);
    layout.open("elden");
    layout.open("poe2");
    expect(world.opened).toBe(1);
    expect(layout.view().gameId).toBe("poe2");
    expect(layout.isOpen).toBe(true);
  });

  it("opens on the running game's setup, else All games while a game runs, else Everywhere", () => {
    const own = setup([clock("a")], { running: ["elden"] });
    own.layout.open();
    expect(own.layout.view().gameId).toBe("elden");
    const other = setup([clock("a")], { running: ["poe2"] });
    other.layout.open();
    expect(other.layout.view().gameId).toBe(LAYOUT_ALL_GAMES);
    const none = setup([clock("a")]);
    none.layout.open();
    expect(none.layout.view().gameId).toBe(LAYOUT_EVERYWHERE);
  });

  it("stays on the setup it shows when opened again without one", () => {
    const { layout } = setup([clock("a")]);
    layout.open("elden");
    layout.open();
    expect(layout.view().gameId).toBe("elden");
  });

  it("opens again after the window was closed, with a fresh start", () => {
    const { layout, world } = setup([clock("a")]);
    layout.open("elden");
    layout.handle({ type: "select", id: layout.view().items[0]!.id }, true);
    world.closedWindow();
    expect(layout.isOpen).toBe(false);
    layout.open("elden");
    expect(world.opened).toBe(2);
    expect(layout.view().selection).toBeNull();
  });

  it("closes the window with Tavora", () => {
    const { layout, world } = setup([clock("a")]);
    layout.open();
    layout.close();
    expect(world.destroyed).toBe(1);
    expect(layout.isOpen).toBe(false);
  });

  it("ignores messages while closed", () => {
    const { layout, world } = setup([clock("a")]);
    layout.handle({ type: "grid", grid: "fine" }, true);
    expect(world.grid).toBe("normal");
  });
});

describe("the setups of the picker", () => {
  it("lists Everywhere, All games and the games that have a setup, each with its own items", () => {
    const { layout } = setup([clock("a", "elden"), clock("b", "poe2"), { key: "g", gameId: "personal", scope: "all", rect: at(0.1, 0.1, 0.2, 0.2) }]);
    layout.open("elden");
    const view = layout.view();
    expect(view.games).toEqual([{ id: LAYOUT_EVERYWHERE, name: "Everywhere" }, { id: LAYOUT_OUTSIDE_GAMES, name: "Outside games" }, { id: LAYOUT_ALL_GAMES, name: "All games" }, { id: "elden", name: "Elden Ring" }, { id: "poe2", name: "Path of Exile 2" }]);
    expect(view.gameId).toBe("elden");
    expect(view.items.map((item) => item.name)).toEqual(["a"]);
    layout.handle({ type: "game", gameId: "poe2" }, true);
    expect(layout.view().items.map((item) => item.name)).toEqual(["b"]);
    layout.handle({ type: "game", gameId: LAYOUT_ALL_GAMES }, true);
    expect(layout.view().items.map((item) => item.name)).toEqual(["g"]);
  });

  it("shows All games for a game that has no setup of its own: that is what shows over it", () => {
    const { layout } = setup([{ key: "g", gameId: "personal", scope: "all", rect: at(0.1, 0.1, 0.2, 0.2) }, clock("b", "poe2")]);
    layout.open("elden");
    expect(layout.view().games.map((game) => game.id)).toEqual([LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, LAYOUT_ALL_GAMES, "poe2"]);
    expect(layout.view().gameId).toBe(LAYOUT_ALL_GAMES);
    expect(layout.view().items.map((item) => item.name)).toEqual(["g"]);
  });

  it("always lists Everywhere, on the main screen's shape", () => {
    const { layout, world } = setup([{ key: "e", gameId: "personal", scope: "all", setup: LAYOUT_EVERYWHERE, rect: at(0.1, 0.1, 0.2, 0.2) }]);
    layout.open(LAYOUT_EVERYWHERE);
    expect(layout.view().games).toEqual([{ id: LAYOUT_EVERYWHERE, name: "Everywhere" }, { id: LAYOUT_OUTSIDE_GAMES, name: "Outside games" }, { id: LAYOUT_ALL_GAMES, name: "All games" }]);
    expect(layout.view()).toMatchObject({ gameId: LAYOUT_EVERYWHERE, canTakePicture: false, seen: false, canvas: { width: 1920, height: 1080 } });
    world.items = [];
    layout.refresh();
    expect(layout.view().games.map((game) => game.id)).toEqual([LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, LAYOUT_ALL_GAMES]);
  });

  it("shows Outside games like Everywhere: on the main screen's shape, no picture to take and no game to delete", () => {
    const { layout } = setup([{ key: "o", gameId: "personal", scope: "all", setup: LAYOUT_OUTSIDE_GAMES, rect: at(0.1, 0.1, 0.2, 0.2) }, clock("own", "elden")]);
    layout.open(LAYOUT_OUTSIDE_GAMES);
    expect(layout.view()).toMatchObject({ gameId: LAYOUT_OUTSIDE_GAMES, canTakePicture: false, seen: false, canvas: { width: 1920, height: 1080 } });
    expect(layout.view().items.map((item) => item.name)).toEqual(["o"]);
    expect(layout.view().items[0]!.moveTargets.map((target) => target.id)).toEqual([LAYOUT_EVERYWHERE, LAYOUT_ALL_GAMES, "elden"]);
    // Its own game-only items never come here.
    layout.handle({ type: "game", gameId: "elden" }, true);
    expect(layout.view().items.map((item) => item.name)).toEqual(["own"]);
  });

  it("lists Outside games second, between Everywhere and All games, whether or not it has items", () => {
    const { layout } = setup([]);
    layout.open(LAYOUT_EVERYWHERE);
    expect(layout.view().games.map((game) => game.id).slice(0, 3)).toEqual([LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, LAYOUT_ALL_GAMES]);
  });

  it("shows All games with its general items and no picture to take", () => {
    const { layout } = setup([{ key: "g", gameId: "personal", scope: "all", rect: at(0.1, 0.1, 0.2, 0.2) }]);
    layout.open(LAYOUT_ALL_GAMES);
    expect(layout.view().games).toEqual([{ id: LAYOUT_EVERYWHERE, name: "Everywhere" }, { id: LAYOUT_OUTSIDE_GAMES, name: "Outside games" }, { id: LAYOUT_ALL_GAMES, name: "All games" }]);
    expect(layout.view().gameId).toBe(LAYOUT_ALL_GAMES);
    expect(layout.view().canTakePicture).toBe(false);
  });

  it("stays on the game shown when its last item goes, so the canvas doesn't jump", () => {
    const { layout, world } = setup([clock("a", "elden"), clock("b", "poe2")]);
    layout.open("elden");
    world.items = world.items.filter((item) => item.gameId !== "elden");
    layout.refresh();
    expect(layout.view().gameId).toBe("elden");
    expect(layout.view().items).toEqual([]);
    expect(layout.view().games.map((game) => game.id)).toEqual([LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, LAYOUT_ALL_GAMES, "elden", "poe2"]);
  });

  it("shows All games when the setup asked for is not one it knows", () => {
    const { layout } = setup([clock("b", "poe2")]);
    layout.open("nowhere");
    expect(layout.view().gameId).toBe(LAYOUT_ALL_GAMES);
  });

  it("falls back to All games when the setup shown is deleted, and stays there when the setup comes back", () => {
    const { layout, world } = setup([clock("a", "elden"), clock("b", "poe2"), { key: "g", gameId: "personal", scope: "all", rect: at(0.1, 0.1, 0.2, 0.2) }]);
    layout.open("elden");
    layout.handle({ type: "select", id: layout.view().items[0]!.id }, true);
    // The game's overlay is deleted (here or on the rail): its setup and frames are gone.
    world.gameSetups = world.gameSetups.filter((id) => id !== "elden");
    world.items = world.items.filter((item) => item.gameId !== "elden");
    layout.refresh();
    expect(layout.view()).toMatchObject({ gameId: LAYOUT_ALL_GAMES, selected: [] });
    expect(layout.view().games.map((game) => game.id)).toEqual([LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, LAYOUT_ALL_GAMES, "poe2"]);
    expect(layout.view().items.map((item) => item.name)).toEqual(["g"]);
    // Its Undo brings it back: the picker lists it again, and the page does not jump by itself.
    world.gameSetups.push("elden");
    world.items.push(clock("a", "elden"));
    layout.refresh();
    expect(layout.view().games.map((game) => game.id)).toEqual([LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, LAYOUT_ALL_GAMES, "elden", "poe2"]);
    expect(layout.view().gameId).toBe(LAYOUT_ALL_GAMES);
    layout.handle({ type: "game", gameId: "elden" }, true);
    expect(layout.view().items.map((item) => item.name)).toEqual(["a"]);
  });
});

describe("the canvas", () => {
  it("has the shape of the game window last seen, 1080 units high", () => {
    const { layout } = setup([clock("a")], { seen: { elden: { width: 3440, height: 1440 } } });
    layout.open("elden");
    expect(layout.view()).toMatchObject({ canvas: { width: 2580, height: 1080 }, seen: true });
  });

  it("takes the shape of the main screen until the game was seen", () => {
    const { layout } = setup([clock("a")]);
    layout.open("elden");
    expect(layout.view()).toMatchObject({ canvas: { width: 1920, height: 1080 }, seen: false });
  });

  it("places an item where it sits in the game window, in canvas units", () => {
    const { layout } = setup([clock("a", "elden", { h: "right", v: "bottom", x: 0.05, y: 0.05, width: 0.3, height: 0.2 })], { seen: { elden: { width: 1920, height: 1080 } } });
    layout.open("elden");
    expect(layout.view().items[0]!.placed).toEqual({ x: 1920 - 324 - 54, y: 1080 - 216 - 54, width: 324, height: 216 });
  });

  it("keeps a corner item in its corner on a wider canvas, at the same size", () => {
    const rect: AnchoredRect = { h: "right", v: "top", x: 0.05, y: 0.04, width: 0.3, height: 0.2 };
    const narrow = setup([clock("a", "elden", rect)], { seen: { elden: { width: 1920, height: 1080 } } });
    narrow.layout.open("elden");
    const wide = setup([clock("a", "elden", rect)], { seen: { elden: { width: 2520, height: 1080 } } });
    wide.layout.open("elden");
    const a = narrow.layout.view().items[0]!.placed;
    const b = wide.layout.view().items[0]!.placed;
    expect([b.width, b.height, b.y]).toEqual([a.width, a.height, a.y]);
    expect(b.x + b.width).toBe(2520 - 54);
  });

  it("shows an item that is not converted yet the old way on the canvas, whatever the canvas's shape", () => {
    const legacy = { x: 0.7, y: 0.6, width: 0.25, height: 0.3 };
    for (const size of [{ width: 3440, height: 1440 }, { width: 1920, height: 1080 }]) {
      const { layout } = setup([{ ...clock("a"), legacy }], { seen: { elden: size } });
      layout.open("elden");
      const canvas = layout.view().canvas;
      expect(layout.view().items[0]!.placed).toEqual(placeLegacy(legacy, { x: 0, y: 0, ...canvas }));
    }
    // Before the game was seen too: the canvas takes the main screen's shape.
    const { layout } = setup([{ ...clock("a"), legacy }]);
    layout.open("elden");
    expect(layout.view().items[0]!.placed).toEqual(placeLegacy(legacy, { x: 0, y: 0, ...layout.view().canvas }));
  });

  it("anchors an unconverted item where it stands on the canvas when it is moved, and undo goes back to that place", () => {
    const legacy = { x: 0.7, y: 0.6, width: 0.25, height: 0.3 };
    const { layout, world } = setup([{ ...clock("a"), legacy }], { seen: { elden: { width: 1920, height: 1080 } } });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    const before = layout.view().items[0]!.placed;
    layout.handle({ type: "commit", id, rect: { x: 100, y: 100, width: 400, height: 200 } }, false);
    expect(world.items[0]!.legacy).toBeUndefined();
    expect(layout.view().items[0]!.placed).toEqual({ x: 100, y: 100, width: 400, height: 200 });
    layout.handle({ type: "undo" }, false);
    expect(layout.view().items[0]!.placed).toEqual(before);
  });

  it("has the grid cell the setting says, and remembers the setting", () => {
    const { layout, world } = setup([clock("a")]);
    layout.open("elden");
    expect(layout.view()).toMatchObject({ grid: "normal", cell: 30 });
    for (const [grid, cell] of [["fine", 15], ["coarse", 60], ["off", 0]] as const) {
      layout.handle({ type: "grid", grid }, true);
      expect(world.grid).toBe(grid);
      expect(layout.view()).toMatchObject({ grid, cell });
    }
  });

  it("makes the smallest size the 48 pixels of the game window, in canvas units", () => {
    const { layout } = setup([clock("a")], { seen: { elden: { width: 2560, height: 1440 } } });
    layout.open("elden");
    expect(layout.view().minSize).toBeCloseTo(36, 5);
  });
});

describe("the live pages on the canvas", () => {
  it("puts each page where its item is, scaled to the canvas, with the zoom of the game window's height", () => {
    const { layout, lastPlace, bounds } = setup([clock("a", "elden", at(0.1, 0.1, 0.3, 0.2))], { seen: { elden: { width: 2560, height: 1440 } } });
    layout.open("elden");
    // Nothing to place before the shell says where the canvas is.
    expect(lastPlace()).toMatchObject({ frames: [], layer: null });
    bounds(540);
    const { frames, layer } = lastPlace();
    expect(layer).toEqual({ x: 300, y: 50, width: 960, height: 540 });
    expect(frames).toHaveLength(1);
    // Canvas units are 1080 high, the canvas is 540 px high: half. 0.1 of 1080 = 108 units = 54 px.
    expect(frames[0]!.bounds).toEqual({ x: 300 + 54, y: 50 + 54, width: 162, height: 108 });
    // Content is at its natural size in a 1080 px window; this game window is 1440 px high and the canvas draws it at 540 px.
    expect(frames[0]!.zoom).toBeCloseTo((1440 / 1080) * (540 / 1440), 5);
    expect(frames[0]).toMatchObject({ opacity: 1, visible: true });
  });

  it("gives a page with nothing published the sample its panel listed, marked, and one without a sample nothing", () => {
    const listed = panel("cc", "elden", { moduleId: "tavora.clock-counter", sources: [{ key: "a", name: "Card", sample: { mode: "build" } }, { key: "b", name: "Versus" }] });
    const { layout, lastPlace, bounds } = setup([clock("a"), clock("b")], { sources: [listed] });
    layout.open("elden");
    bounds();
    expect(layout.view().items.map((item) => [item.name, item.sample, item.idle])).toEqual([
      ["Card", "shown", null],
      ["Versus", null, "empty"],
    ]);
    const [a, b] = lastPlace().frames;
    expect(a!.source.state()).toEqual({ mode: "build" });
    expect(b!.source.state()).toBeNull();
  });

  it("gives no sample while Samples is off, and tells a page that is open at once", () => {
    const listed = panel("cc", "elden", { moduleId: "tavora.clock-counter", sources: [{ key: "a", name: "Card", sample: { mode: "build" } }] });
    const { layout, lastPlace, bounds, world } = setup([clock("a")], { sources: [listed] });
    layout.open("elden");
    bounds();
    const heard: unknown[] = [];
    const stop = lastPlace().frames[0]!.source.watch((state) => heard.push(state))!;
    // The layer's "Show samples" sends it too, so it is not the list page's alone.
    layout.handle({ type: "samples", show: false }, false);
    expect(world.samples).toBe(false);
    expect(layout.view().samples).toBe(false);
    expect(layout.view().items.map((item) => [item.sample, item.idle])).toEqual([["hidden", null]]);
    expect(lastPlace().frames[0]!.source.state()).toBeNull();
    layout.handle({ type: "samples", show: true }, true);
    expect(layout.view().items[0]!.sample).toBe("shown");
    expect(heard).toEqual([null, { mode: "build" }]);
    stop();
  });

  it("draws toggle items faded when they are off, and with their opacity setting", () => {
    const { layout, lastPlace, bounds } = setup([
      { ...clock("on"), mode: "toggle", toggledOn: true },
      { ...clock("off"), mode: "toggle", toggledOn: false },
      { ...clock("soft"), opacity: 50 },
      { ...clock("both"), mode: "toggle", opacity: 50 },
    ]);
    layout.open("elden");
    bounds();
    expect(lastPlace().frames.map((frame) => frame.opacity)).toEqual([1, 0.5, 0.5, 0.25]);
    expect(layout.view().items.map((item) => item.off)).toEqual([false, true, false, true]);
  });

  it("shows a panel with no overlay page as a box, not a page", () => {
    const { layout, lastPlace, bounds } = setup([clock("a"), { ...clock("p"), panel: true, page: false }]);
    layout.open("elden");
    bounds();
    expect(lastPlace().frames).toHaveLength(1);
    expect(layout.view().items.map((item) => [item.kind, item.live])).toEqual([["overlay", true], ["panel", false]]);
  });

  it("hides an item on the canvas only, and brings it back", () => {
    const { layout, lastPlace, bounds, world } = setup([clock("a"), clock("b")]);
    layout.open("elden");
    bounds();
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "canvas-hidden", id, hidden: true }, true);
    expect(lastPlace().frames.map((frame) => frame.visible)).toEqual([false, true]);
    expect(layout.view().items[0]).toMatchObject({ hiddenOnCanvas: true });
    // Nothing changed over the game.
    expect(world.items[0]!.rect).toEqual(at(0.036, 0.03, 0.356, 0.16));
    layout.handle({ type: "canvas-hidden", id, hidden: false }, true);
    expect(lastPlace().frames.map((frame) => frame.visible)).toEqual([true, true]);
  });

  it("steps the pages aside while a list or menu is open over the canvas", () => {
    const { layout, lastPlace, bounds } = setup([clock("a")]);
    layout.open("elden");
    bounds();
    layout.handle({ type: "cover", covered: true }, true);
    expect(lastPlace().covered).toBe(true);
    layout.handle({ type: "cover", covered: false }, true);
    expect(lastPlace().covered).toBe(false);
    // Only the shell knows what is open over the page.
    layout.handle({ type: "cover", covered: true }, false);
    expect(lastPlace().covered).toBe(false);
  });

  it("places nothing while the canvas can't be drawn", () => {
    const { layout, lastPlace, bounds } = setup([clock("a")]);
    layout.open("elden");
    bounds();
    layout.handle({ type: "bounds", bounds: { x: 0, y: 0, width: 0, height: 0 } }, true);
    expect(lastPlace()).toMatchObject({ frames: [], layer: null });
    layout.handle({ type: "bounds", bounds: { x: 1, y: 1, width: 100, height: 50 } }, false);
    expect(lastPlace().layer).toBeNull();
  });
});

describe("moving and resizing", () => {
  const SEEN = { elden: { width: 1920, height: 1080 } };

  it("follows a drag with the live page, without keeping anything", () => {
    const { layout, lastPlace, bounds, world } = setup([clock("a")], { seen: SEEN });
    layout.open("elden");
    bounds();
    layout.handle({ type: "drag", id: layout.view().items[0]!.id, rect: { x: 600, y: 400, width: 384, height: 173 } }, false);
    expect(lastPlace().frames[0]!.bounds).toEqual({ x: 300 + 300, y: 50 + 200, width: 192, height: 87 });
    expect(world.items[0]!.rect).toEqual(at(0.036, 0.03, 0.356, 0.16));
    expect(layout.view().canUndo).toBe(false);
  });

  it("keeps a dropped item as an anchored place, which the game shows at once", () => {
    const { layout, world } = setup([clock("a")], { seen: SEEN });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "commit", id, rect: { x: 1400, y: 800, width: 400, height: 200 } }, false);
    expect(world.items[0]!.rect).toMatchObject({ h: "right", v: "bottom" });
    expect(placeAnchored(world.items[0]!.rect, { x: 0, y: 0, width: 1920, height: 1080 })).toEqual({ x: 1400, y: 800, width: 400, height: 200 });
    expect(layout.view().items[0]!.placed).toEqual({ x: 1400, y: 800, width: 400, height: 200 });
  });

  it("keeps a move of an item in one game's setup apart from the same item in another setup", () => {
    const general = (setupId: string): Item => ({ key: "g", gameId: "personal", scope: "all", setup: setupId, rect: at(0.1, 0.1, 0.2, 0.2) });
    const { layout } = setup([general(LAYOUT_ALL_GAMES), general("elden"), general("poe2")], { seen: { elden: { width: 1920, height: 1080 }, poe2: { width: 2560, height: 1080 } } });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "commit", id, rect: { x: 700, y: 300, width: 300, height: 200 } }, false);
    expect(layout.view().items[0]!.placed).toMatchObject({ x: 700, width: 300 });
    layout.handle({ type: "game", gameId: "poe2" }, true);
    expect(layout.view().items[0]!.rect).toEqual(at(0.1, 0.1, 0.2, 0.2));
    expect(layout.view().items[0]!.placed.width).toBe(216);
    layout.handle({ type: "game", gameId: LAYOUT_ALL_GAMES }, true);
    expect(layout.view().items[0]!.rect).toEqual(at(0.1, 0.1, 0.2, 0.2));
  });

  it("holds a resize at the frame's own minimum, and leaves a smaller one as it is", () => {
    const card = { ...clock("a"), min: { width: 240, height: 0 } };
    const { layout, world } = setup([card], { seen: SEEN });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    expect(layout.view().items[0]!.min).toEqual({ width: 240, height: 0 });
    layout.handle({ type: "commit", id, rect: { x: 100, y: 100, width: 500, height: 200 } }, false);
    layout.handle({ type: "commit", id, rect: { x: 100, y: 100, width: 90, height: 200 } }, false);
    expect(layout.view().items[0]!.placed.width).toBe(240);
    // Saved smaller than the minimum: it opens as it is, moves as it is, and only grows.
    world.items[0]!.rect = at(0.1, 0.1, 160 / 1080, 0.2);
    expect(layout.view().items[0]!.placed.width).toBe(160);
    layout.handle({ type: "commit", id, rect: { x: 300, y: 300, width: 160, height: 216 } }, false);
    expect(layout.view().items[0]!.placed).toMatchObject({ x: 300, width: 160 });
    layout.handle({ type: "commit", id, rect: { x: 300, y: 300, width: 100, height: 216 } }, false);
    expect(layout.view().items[0]!.placed.width).toBe(160);
    layout.handle({ type: "commit", id, rect: { x: 300, y: 300, width: 200, height: 216 } }, false);
    expect(layout.view().items[0]!.placed.width).toBe(200);
  });

  it("puts Reset size back no smaller than the frame's minimum", () => {
    const source = { key: "a", name: "a", size: { width: 120, height: 60 } };
    const panel: SourcePanel = { instanceId: "p", name: "Live", owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", workspaceName: "Elden", scope: "game", inGame: true, sources: [source] };
    const { layout } = setup([{ ...clock("a"), min: { width: 240, height: 0 } }], { seen: SEEN, sources: [panel] });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "reset-size", id }, false);
    expect(layout.view().items[0]!.placed.width).toBe(240);
  });

  it("keeps an item on the canvas and above the smallest size", () => {
    const { layout } = setup([clock("a")], { seen: SEEN });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "commit", id, rect: { x: -500, y: 5000, width: 3, height: 99999 } }, false);
    const placed = layout.view().items[0]!.placed;
    expect(placed.x).toBe(0);
    expect(placed.width).toBe(48);
    expect(placed.y + placed.height).toBe(1080);
    expect(placed.height).toBe(1080);
  });

  it("ignores a drop that changes nothing, and an item that isn't there", () => {
    const { layout } = setup([clock("a")], { seen: SEEN });
    layout.open("elden");
    const item = layout.view().items[0]!;
    layout.handle({ type: "commit", id: item.id, rect: item.placed }, false);
    expect(layout.view().canUndo).toBe(false);
    layout.handle({ type: "commit", id: "nothing", rect: { x: 1, y: 1, width: 100, height: 100 } }, false);
    expect(layout.view().canUndo).toBe(false);
  });
});

describe("undo and redo", () => {
  const SEEN = { elden: { width: 1920, height: 1080 } };

  it("takes a move back and does it again", () => {
    const { layout, world } = setup([clock("a")], { seen: SEEN });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    const first = world.items[0]!.rect;
    layout.handle({ type: "commit", id, rect: { x: 500, y: 500, width: 400, height: 200 } }, false);
    const second = world.items[0]!.rect;
    layout.handle({ type: "commit", id, rect: { x: 900, y: 100, width: 400, height: 200 } }, false);
    const third = world.items[0]!.rect;
    expect(layout.view()).toMatchObject({ canUndo: true, canRedo: false });
    layout.handle({ type: "undo" }, false);
    expect(world.items[0]!.rect).toEqual(second);
    layout.handle({ type: "undo" }, true);
    expect(world.items[0]!.rect).toEqual(first);
    expect(layout.view()).toMatchObject({ canUndo: false, canRedo: true, selection: id });
    layout.handle({ type: "redo" }, false);
    layout.handle({ type: "redo" }, false);
    expect(world.items[0]!.rect).toEqual(third);
    // Nothing left to do again, nothing happens.
    layout.handle({ type: "redo" }, false);
    expect(world.items[0]!.rect).toEqual(third);
  });

  it("forgets what could be done again after a new change", () => {
    const { layout } = setup([clock("a")], { seen: SEEN });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "commit", id, rect: { x: 500, y: 500, width: 400, height: 200 } }, false);
    layout.handle({ type: "undo" }, false);
    expect(layout.view().canRedo).toBe(true);
    layout.handle({ type: "commit", id, rect: { x: 700, y: 300, width: 400, height: 200 } }, false);
    expect(layout.view().canRedo).toBe(false);
  });

  it("counts Reset position as a change that can be taken back, and keeps the size", () => {
    const { layout, world } = setup([clock("a", "elden", at(0.5, 0.5, 0.2, 0.3))], { seen: SEEN });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "reset", id }, true);
    expect(world.items[0]!.rect).toEqual({ ...DEFAULT_RECT, width: 0.2, height: 0.3 });
    // The canvas shows it in the corner where a new one starts, at the size it had.
    expect(layout.view().items[0]!.placed).toMatchObject({ x: 39, y: 32, width: 216, height: 324 });
    layout.handle({ type: "undo" }, true);
    expect(world.items[0]!.rect).toEqual(at(0.5, 0.5, 0.2, 0.3));
    layout.handle({ type: "redo" }, true);
    expect(world.items[0]!.rect).toEqual({ ...DEFAULT_RECT, width: 0.2, height: 0.3 });
  });

  it("moves an item anchored to another corner back to the top left with Reset position, a panel too", () => {
    const { layout, world } = setup([clock("a", "elden", { h: "right", v: "bottom", x: 0.1, y: 0.1, width: 0.2, height: 0.2 }), { ...clock("p", "elden", at(0.4, 0.4, 0.3, 0.5)), panel: true }], { seen: SEEN });
    layout.open("elden");
    for (const item of layout.view().items) layout.handle({ type: "reset", id: item.id }, true);
    expect(world.items[0]!.rect).toEqual({ ...DEFAULT_RECT, width: 0.2, height: 0.2 });
    expect(world.items[1]!.rect).toEqual({ ...DEFAULT_RECT, width: 0.3, height: 0.5 });
  });

  it("makes no undo step when Reset position changes nothing", () => {
    const { layout } = setup([clock("a", "elden", { ...DEFAULT_RECT })], { seen: SEEN });
    layout.open("elden");
    layout.handle({ type: "reset", id: layout.view().items[0]!.id }, true);
    expect(layout.view().canUndo).toBe(false);
  });

  it("resets the size to what a new item of its kind gets, where it is, and can be taken back", () => {
    const { layout, world } = setup([clock("a", "elden", { h: "right", v: "bottom", x: 0.05, y: 0.06, width: 0.1, height: 0.1 }), { ...clock("p", "elden", at(0.4, 0.2, 0.1, 0.1)), panel: true }], {
      seen: SEEN,
      startSizes: { overlay: { width: 0.407, height: 0.093 }, panel: { width: 0.333, height: 0.185 } },
    });
    layout.open("elden");
    const [overlay, panel] = layout.view().items;
    layout.handle({ type: "reset-size", id: overlay!.id }, true);
    layout.handle({ type: "reset-size", id: panel!.id }, true);
    expect(world.items[0]!.rect).toEqual({ h: "right", v: "bottom", x: 0.05, y: 0.06, width: 0.407, height: 0.093 });
    expect(world.items[1]!.rect).toEqual(at(0.4, 0.2, 0.333, 0.185));
    // Worked out on the game's window.
    expect(world.sizedOn[0]).toEqual({ width: 1920, height: 1080 });
    layout.handle({ type: "undo" }, true);
    expect(world.items[1]!.rect).toEqual(at(0.4, 0.2, 0.1, 0.1));
    layout.handle({ type: "undo" }, true);
    expect(world.items[0]!.rect).toEqual({ h: "right", v: "bottom", x: 0.05, y: 0.06, width: 0.1, height: 0.1 });
    layout.handle({ type: "redo" }, true);
    expect(world.items[0]!.rect.width).toBe(0.407);
  });

  it("works Reset size out on the main screen's size while the game's window was never seen", () => {
    const { layout, world } = setup([clock("a", "elden", at(0.1, 0.1, 0.1, 0.1))]);
    layout.open("elden");
    layout.handle({ type: "reset-size", id: layout.view().items[0]!.id }, true);
    expect(world.sizedOn).toEqual([{ width: 2560, height: 1440 }]);
  });

  it("does not undo over a place the item was given since (moved in the game), and drops that step", () => {
    const { layout, world } = setup([clock("a")], { seen: SEEN });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    const first = world.items[0]!.rect;
    layout.handle({ type: "commit", id, rect: { x: 500, y: 500, width: 400, height: 200 } }, false);
    const second = world.items[0]!.rect;
    layout.handle({ type: "commit", id, rect: { x: 900, y: 300, width: 400, height: 200 } }, false);
    // Moved in the game, not in the layout.
    const inGame = at(0.3, 0.3, 0.2, 0.2);
    world.items[0]!.rect = inGame;
    // The newest step (to the third place) is stale: it is dropped, and the one before it is tried: also stale (the item is not at its place either).
    layout.handle({ type: "undo" }, false);
    expect(world.items[0]!.rect).toEqual(inGame);
    expect(layout.view().canUndo).toBe(false);
    expect(layout.view().canRedo).toBe(false);
    expect(first).not.toEqual(second);
  });

  it("undoes the step the item is still at, and skips a stale one on the way", () => {
    const { layout, world } = setup([clock("a")], { seen: SEEN });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    const first = world.items[0]!.rect;
    layout.handle({ type: "commit", id, rect: { x: 500, y: 500, width: 400, height: 200 } }, false);
    const second = world.items[0]!.rect;
    layout.handle({ type: "undo" }, false);
    expect(world.items[0]!.rect).toEqual(first);
    // Moved elsewhere while the step could be done again: redo is dropped, not applied over that place.
    const elsewhere = at(0.3, 0.3, 0.2, 0.2);
    world.items[0]!.rect = elsewhere;
    layout.handle({ type: "redo" }, false);
    expect(world.items[0]!.rect).toEqual(elsewhere);
    expect(layout.view().canRedo).toBe(false);
    expect(second).not.toEqual(first);
  });

  it("forgets where an item was dragged to when the drag ends without a drop", () => {
    const { layout, lastPlace, bounds } = setup([clock("a")], { seen: SEEN });
    layout.open("elden");
    bounds();
    const item = layout.view().items[0]!;
    const home = lastPlace().frames[0]!.bounds;
    layout.handle({ type: "drag", id: item.id, rect: { x: 600, y: 400, width: 384, height: 173 } }, false);
    expect(lastPlace().frames[0]!.bounds).not.toEqual(home);
    layout.handle({ type: "drag-end" }, false);
    expect(lastPlace().frames[0]!.bounds).toEqual(home);
    expect(layout.view().items[0]!.placed).toEqual(item.placed);
  });

  it("drops the step of an item that was removed elsewhere, and keeps each setup's own steps", () => {
    const { layout, world } = setup([clock("a"), clock("b", "poe2")], { seen: { ...SEEN, poe2: { width: 1920, height: 1080 } } });
    layout.open("elden");
    layout.handle({ type: "commit", id: layout.view().items[0]!.id, rect: { x: 500, y: 500, width: 400, height: 200 } }, false);
    // Its module took it out: the step can't be taken back, and goes when tried.
    world.items = world.items.filter((item) => item.key !== "a");
    layout.refresh();
    layout.handle({ type: "undo" }, true);
    expect(layout.view().canUndo).toBe(false);
    expect(world.items.map((item) => item.key)).toEqual(["b"]);
    world.items.push(clock("c", "elden"));
    layout.handle({ type: "commit", id: layout.view().items[0]!.id, rect: { x: 500, y: 500, width: 400, height: 200 } }, false);
    layout.handle({ type: "game", gameId: "poe2" }, true);
    expect(layout.view()).toMatchObject({ canUndo: false, canRedo: false });
    layout.handle({ type: "game", gameId: "elden" }, true);
    expect(layout.view().canUndo).toBe(true);
    // A new visit of the page starts over.
    layout.close();
    layout.open("elden");
    expect(layout.view().canUndo).toBe(false);
  });
});

describe("selection", () => {
  it("selects from the list or the canvas, and lets go when the item is gone", () => {
    const { layout, world } = setup([clock("a"), clock("b")]);
    layout.open("elden");
    const ids = layout.view().items.map((item) => item.id);
    layout.handle({ type: "select", id: ids[1]! }, true);
    expect(layout.view().selection).toBe(ids[1]);
    layout.handle({ type: "select", id: ids[0]! }, false);
    expect(layout.view().selection).toBe(ids[0]);
    world.items = world.items.filter((item) => item.key !== "a");
    layout.refresh();
    expect(layout.view().selection).toBeNull();
    layout.handle({ type: "select", id: null }, false);
    expect(layout.view().selection).toBeNull();
  });
});


// A remove gets a toast with Undo on the page (renderer/components/layout/removal-undo.ts); the view lists the removes
// that can still be undone, and `undo-removal` takes back exactly one.
describe("Undo after a remove", () => {
  it("lists each remove and takes back only the one asked for, even from another setup", () => {
    const { layout, world } = setup([clock("a"), clock("b"), clock("c", "poe2")]);
    layout.open("elden");
    const [a, b] = layout.view().items.map((item) => item.id);
    layout.handle({ type: "remove", id: a! }, false);
    layout.handle({ type: "remove", ids: [b!] }, false);
    const [first, second] = layout.view().removals;
    expect(layout.view().removals).toEqual([
      { step: first!.step, count: 1 },
      { step: second!.step, count: 1 },
    ]);
    // The user looks at another game meanwhile; Undo still puts the frame back where it was taken out.
    layout.handle({ type: "game", gameId: "poe2" }, true);
    layout.handle({ type: "undo-removal", step: first!.step }, false);
    expect(layout.view()).toMatchObject({ undone: { step: first!.step, ok: true }, removals: [{ step: second!.step, count: 1 }], gameId: "poe2" });
    layout.handle({ type: "game", gameId: "elden" }, true);
    expect(layout.view().items.map((item) => item.id)).toEqual([a]);
    expect(world.items.map((item) => item.key).sort()).toEqual(["a", "c"]);
  });

  it("never undoes twice: after Ctrl+Z took the remove back, its Undo does nothing", () => {
    const { layout } = setup([clock("a"), clock("b")]);
    layout.open("elden");
    const [a, b] = layout.view().items.map((item) => item.id);
    layout.handle({ type: "commit", id: b!, rect: { x: 600, y: 400, width: 300, height: 200 } }, false);
    layout.handle({ type: "remove", id: a! }, false);
    const { step } = layout.view().removals[0]!;
    layout.handle({ type: "undo" }, false);
    expect(layout.view().removals).toEqual([]);
    layout.handle({ type: "undo-removal", step }, false);
    expect(layout.view().undone).toEqual({ step, ok: false });
    // The move before it is still done: the toast didn't take a second step back.
    expect(layout.view().items.find((item) => item.id === b)!.placed).toMatchObject({ x: 600, y: 400 });
  });

  it("lets the removes of a deleted setup go: no toast to undo, and no frame comes back into a setup that is gone", () => {
    const { layout, world } = setup([clock("a"), clock("b"), clock("c", "poe2")]);
    layout.open("elden");
    layout.handle({ type: "remove", id: layout.view().items[0]!.id }, false);
    layout.handle({ type: "game", gameId: "poe2" }, true);
    layout.handle({ type: "remove", id: layout.view().items[0]!.id }, false);
    const [elden, poe2] = layout.view().removals;
    expect(layout.view().removals).toHaveLength(2);
    // The game's overlay is deleted: its remove leaves the list, the other game's stays.
    world.gameSetups = world.gameSetups.filter((id) => id !== "elden");
    world.items = world.items.filter((item) => item.gameId !== "elden");
    layout.refresh();
    expect(layout.view().removals).toEqual([{ step: poe2!.step, count: 1 }]);
    layout.handle({ type: "undo-removal", step: elden!.step }, false);
    expect(layout.view().undone).toEqual({ step: elden!.step, ok: false });
    expect(world.items.filter((item) => item.gameId === "elden")).toEqual([]);
    expect(world.puts).toEqual([]);
  });

  it("never makes a deleted setup again by Ctrl+Y of a step that touched it", () => {
    const { layout, world } = setup([clock("a", "elden"), { key: "g", gameId: "personal", scope: "all", rect: at(0.1, 0.1, 0.2, 0.2) }]);
    layout.open(LAYOUT_ALL_GAMES);
    const general = layout.view().items[0]!.id;
    // Move to… the game, and take it back with Ctrl+Z: Ctrl+Y would move it there again.
    layout.handle({ type: "move", id: general, to: "elden" }, true);
    layout.handle({ type: "undo" }, false);
    expect(world.items.find((item) => item.key === "g")!.setup).toBe(LAYOUT_ALL_GAMES);
    expect(layout.view().canRedo).toBe(true);
    // The game's overlay is deleted meanwhile.
    world.gameSetups = world.gameSetups.filter((id) => id !== "elden");
    world.items = world.items.filter((item) => item.gameId !== "elden");
    layout.refresh();
    const puts = world.puts.length;
    layout.handle({ type: "redo" }, false);
    expect(world.puts.slice(puts).filter((put) => put.setupId === "elden" && put.there)).toEqual([]);
    expect(world.items.find((item) => item.key === "g")!.setup).toBe(LAYOUT_ALL_GAMES);
  });

  it("starts over when the page opens again: earlier removes can't be undone from there", () => {
    const { layout } = setup([clock("a")]);
    layout.open("elden");
    layout.handle({ type: "remove", id: layout.view().items[0]!.id }, false);
    const { step } = layout.view().removals[0]!;
    layout.close();
    layout.open("elden");
    expect(layout.view().removals).toEqual([]);
    layout.handle({ type: "undo-removal", step }, false);
    expect(layout.view()).toMatchObject({ undone: { step, ok: false }, items: [] });
  });
});

describe("the toolbar and Del", () => {
  it("removes an item from the setup shown and lets go of the selection", () => {
    const { layout, world } = setup([clock("a"), clock("b")]);
    layout.open("elden");
    const ids = layout.view().items.map((item) => item.id);
    layout.handle({ type: "select", id: ids[0]! }, false);
    layout.handle({ type: "remove", id: ids[0]! }, false);
    expect(world.removed).toHaveLength(1);
    expect(layout.view().selection).toBeNull();
    // An id that is not in the setup changes nothing.
    layout.handle({ type: "remove", id: "nope" }, false);
    expect(world.removed).toHaveLength(1);
  });
  it("opens the settings of the thing an item shows", () => {
    const { layout, world } = setup([clock("a")]);
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "settings", id }, false);
    expect(world.settingsOpened).toEqual([{ workspaceId: "elden", moduleId: "tavora.clock-counter", instanceId: null, key: "a" }]);
    layout.handle({ type: "settings", id: "nope" }, false);
    expect(world.settingsOpened).toHaveLength(1);
  });
  it("asks for an item's key from either page, as the frame's menu is on both", () => {
    const { layout, world } = setup([clock("a")]);
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "key", id }, false);
    layout.handle({ type: "key", id }, true);
    expect(world.keysAsked).toEqual([
      { owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", key: "a" },
      { owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", key: "a" },
    ]);
    layout.handle({ type: "key", id: "nope" }, false);
    expect(world.keysAsked).toHaveLength(2);
  });
  it("lets the layer grow over the window while its menu is open, and only the layer", () => {
    const { layout, world } = setup([clock("a")]);
    layout.open("elden");
    layout.handle({ type: "menu", open: true }, false);
    layout.handle({ type: "menu", open: true }, true);
    layout.handle({ type: "menu", open: false }, false);
    expect(world.grown).toEqual([true, false]);
  });
});
describe("what the pages are told", () => {
  it("sends a view only when it changed", () => {
    const { layout, sent } = setup([clock("a")]);
    layout.open("elden");
    const count = sent.length;
    layout.refresh();
    layout.refresh();
    expect(sent.length).toBe(count);
    layout.handle({ type: "grid", grid: "fine" }, true);
    expect(sent.length).toBe(count + 1);
  });

  it("says when Game overlays are off", () => {
    const { layout } = setup([clock("a")], { enabled: false });
    layout.open("elden");
    expect(layout.view().enabled).toBe(false);
  });
});

describe("the game picture", () => {
  const SEEN = { elden: { width: 1920, height: 1080 }, poe2: { width: 1920, height: 1080 } };

  it("takes it from the game's window by the handle seen, and shows it", async () => {
    const { layout, world, flush, pictures } = setup([clock("a")], { handles: { elden: "131416" }, seen: { elden: { width: 2560, height: 1440 } } });
    layout.open("elden");
    expect(layout.view().canTakePicture).toBe(true);
    layout.handle({ type: "take-picture" }, true);
    await flush();
    expect(world.captured).toEqual([{ handle: "131416", size: { width: 2560, height: 1440 } }]);
    expect(await pictures.has("elden")).toBe(true);
    expect(layout.view().picture).toMatch(/^overlay-pictures\/[0-9a-f]{24}\.png\?v=\d+$/);
    expect(layout.view().notice).toBeNull();
  });

  it("says the picture is being taken from the click until it is kept, and takes one at a time", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const { layout, world, flush, sent } = setup([clock("a")], { handles: { elden: "131416" }, seen: { elden: { width: 2560, height: 1440 } }, gate });
    layout.open("elden");
    expect(layout.view().pictureStatus).toBe("idle");
    layout.handle({ type: "take-picture" }, true);
    // The page is told at once, before the window gave anything.
    expect(layout.view().pictureStatus).toBe("taking");
    expect(sent.at(-1)).toMatchObject({ pictureStatus: "taking" });
    // A second click meanwhile asks for nothing more.
    layout.handle({ type: "take-picture" }, true);
    release();
    await flush();
    expect(world.captured).toHaveLength(1);
    expect(layout.view()).toMatchObject({ pictureStatus: "idle", notice: null });
    expect(sent.at(-1)).toMatchObject({ pictureStatus: "idle" });
  });

  it("goes back to idle, with the reason, when the picture could not be taken", async () => {
    for (const capture of [null, "throws"] as const) {
      const { layout, flush, sent } = setup([clock("a")], { handles: { elden: "5" }, capture });
      layout.open("elden");
      layout.handle({ type: "take-picture" }, true);
      expect(layout.view().pictureStatus).toBe("taking");
      await flush();
      expect(layout.view()).toMatchObject({ pictureStatus: "idle", notice: "Couldn't take a picture. Is the game window open, and not minimized?" });
      expect(sent.at(-1)).toMatchObject({ pictureStatus: "idle", notice: "Couldn't take a picture. Is the game window open, and not minimized?" });
    }
  });

  it("asks for the shape of the main screen when the game's window was never seen, like the canvas", async () => {
    const { layout, world, flush } = setup([clock("a")], { handles: { elden: "131416" } });
    layout.open("elden");
    expect(layout.view().canvas).toEqual({ width: 1920, height: 1080 });
    layout.handle({ type: "take-picture" }, true);
    await flush();
    // The screen of this test is 2560 x 1440.
    expect(world.captured).toEqual([{ handle: "131416", size: { width: 2560, height: 1440 } }]);
  });

  it("refuses with a short notice when the game isn't running", async () => {
    const none = setup([clock("a")]);
    none.layout.open("elden");
    expect(none.layout.view().canTakePicture).toBe(false);
    expect(none.layout.view().pictureHint).toBe("start");
    none.layout.handle({ type: "take-picture" }, true);
    await none.flush();
    expect(none.world.captured).toEqual([]);
    expect(none.layout.view().notice).toBe("Start the game first.");
    expect(none.layout.view().picture).toBeNull();
    none.layout.handle({ type: "dismiss-notice" }, true);
    expect(none.layout.view().notice).toBeNull();

    // The handle is old: the window is gone and nothing can be captured.
    for (const capture of [null, "throws"] as const) {
      const gone = setup([clock("a")], { handles: { elden: "5" }, capture });
      gone.layout.open("elden");
      gone.layout.handle({ type: "take-picture" }, true);
      await gone.flush();
      expect(gone.layout.view().notice).toBe("Couldn't take a picture. Is the game window open, and not minimized?");
      expect(await gone.pictures.has("elden")).toBe(false);
    }
  });

  it("can take a picture only while the game chosen runs and its window was seen, whichever window is in front", () => {
    const { layout, world } = setup([clock("a"), clock("b", "poe2")], { seen: SEEN, handles: { elden: "131416", poe2: "77" }, running: ["elden"] });
    layout.open("elden");
    expect(layout.view()).toMatchObject({ canTakePicture: true, pictureHint: null });
    // Another game in the picker: its window was seen once, but it doesn't run now.
    layout.handle({ type: "game", gameId: "poe2" }, true);
    expect(layout.view()).toMatchObject({ canTakePicture: false, pictureHint: "start" });
    // It runs but its window was never seen in front: asked to switch to it once.
    world.running.add("poe2");
    delete world.handles.poe2;
    layout.refresh();
    expect(layout.view()).toMatchObject({ canTakePicture: false, pictureHint: "switch" });
    // The window is seen later: the open window hears of it without anything else happening.
    world.handles.poe2 = "77";
    layout.refresh();
    expect(layout.view()).toMatchObject({ canTakePicture: true, pictureHint: null });
  });

  it("follows the game starting and stopping while the window is open", () => {
    const { layout, world, sent } = setup([clock("a")], { seen: SEEN });
    layout.open("elden");
    expect(sent.at(-1)).toMatchObject({ canTakePicture: false, pictureHint: "start" });
    world.handles.elden = "131416";
    world.running.add("elden");
    layout.refresh();
    expect(sent.at(-1)).toMatchObject({ canTakePicture: true });
    world.running.delete("elden");
    delete world.handles.elden;
    layout.refresh();
    expect(sent.at(-1)).toMatchObject({ canTakePicture: false, pictureHint: "start" });
  });

  it("has no picture to take for All games", () => {
    const { layout } = setup([{ ...clock("g", "personal"), scope: "all" }], { handles: { elden: "5" } });
    layout.open(LAYOUT_ALL_GAMES);
    expect(layout.view()).toMatchObject({ gameId: LAYOUT_ALL_GAMES, canTakePicture: false });
  });

  it("takes a picture only on the shell's click, never a message from the layer", async () => {
    const { layout, world, flush } = setup([clock("a")], { handles: { elden: "5" } });
    layout.open("elden");
    layout.handle({ type: "take-picture" }, false);
    layout.handle({ type: "choose-picture" }, false);
    await flush();
    expect(world.captured).toEqual([]);
  });

  it("keeps a picture the user chose, tells when it can't be used, and does nothing when they cancel", async () => {
    const chosen = setup([clock("a")], { choose: PNG });
    chosen.layout.open("elden");
    chosen.layout.handle({ type: "choose-picture" }, true);
    await chosen.flush();
    expect(chosen.layout.view().picture).not.toBeNull();

    const bad = setup([clock("a")], { choose: "bad" });
    bad.layout.open("elden");
    bad.layout.handle({ type: "choose-picture" }, true);
    await bad.flush();
    expect(bad.layout.view()).toMatchObject({ picture: null, notice: "Can't use this picture." });

    const notPng = setup([clock("a")], { choose: Buffer.from("this is text") });
    notPng.layout.open("elden");
    notPng.layout.handle({ type: "choose-picture" }, true);
    await notPng.flush();
    expect(notPng.layout.view()).toMatchObject({ picture: null, notice: "Can't use this picture." });

    const cancelled = setup([clock("a")], { choose: "cancelled" });
    cancelled.layout.open("elden");
    cancelled.layout.handle({ type: "choose-picture" }, true);
    await cancelled.flush();
    expect(cancelled.layout.view()).toMatchObject({ picture: null, notice: null });
  });

  it("removes it, and keeps one picture per game", async () => {
    const { layout, flush, pictures } = setup([clock("a"), clock("b", "poe2")], { choose: PNG });
    layout.open("elden");
    layout.handle({ type: "choose-picture" }, true);
    await flush();
    expect(layout.view().picture).not.toBeNull();
    layout.handle({ type: "game", gameId: "poe2" }, true);
    await flush();
    expect(layout.view().picture).toBeNull();
    layout.handle({ type: "game", gameId: "elden" }, true);
    await flush();
    expect(layout.view().picture).not.toBeNull();
    const restore = (await layout.removePicture())!;
    await flush();
    expect(layout.view().picture).toBeNull();
    expect(await pictures.has("elden")).toBe(false);
    // Undo puts it back once; a second try finds a picture there already.
    expect(await restore()).toBe(true);
    await flush();
    expect(layout.view().picture).not.toBeNull();
    expect(await restore()).toBe(false);
    // After the workspace left the library, no Undo brings it back.
    const again = (await layout.removePicture())!;
    layout.forgetWorkspace("elden");
    expect(await again()).toBe(false);
    expect(await pictures.has("elden")).toBe(false);
  });

  it("undoes a removal for a game added again, never one from before it left", async () => {
    const { layout, flush, pictures } = setup([clock("a")], { choose: PNG });
    const choose = async () => {
      layout.handle({ type: "choose-picture" }, true);
      await flush();
    };
    layout.open("elden");
    await choose();
    const before = (await layout.removePicture())!;
    layout.forgetWorkspace("elden");
    await flush();
    // The same id is given out again, with a new picture.
    await choose();
    const after = (await layout.removePicture())!;
    expect(await before()).toBe(false);
    expect(await after()).toBe(true);
    expect(await pictures.has("elden")).toBe(true);
  });

  it("is removed with the game", async () => {
    const { layout, flush, pictures } = setup([clock("a")], { choose: PNG });
    layout.open("elden");
    layout.handle({ type: "choose-picture" }, true);
    await flush();
    layout.forgetWorkspace("elden");
    await flush();
    expect(await pictures.has("elden")).toBe(false);
  });
});

const panel = (instanceId: string, workspaceId: string, over: Partial<SourcePanel> = {}): SourcePanel => ({
  instanceId,
  name: instanceId,
  owner: "official",
  moduleId: "tavora.notes",
  workspaceId,
  workspaceName: workspaceId === "personal" ? "Personal" : workspaceId === "elden" ? "Elden Ring" : "Path of Exile 2",
  scope: workspaceId === "personal" ? "all" : "game",
  inGame: true,
  sources: null,
  ...over,
});

describe("a picture for every setup", () => {
  it("keeps one for Everywhere and one for All games, apart from each other and from the games'", async () => {
    const { layout, flush, pictures } = setup([clock("a")], { choose: PNG });
    layout.open(LAYOUT_EVERYWHERE);
    expect(layout.view().picture).toBeNull();
    layout.handle({ type: "choose-picture" }, true);
    await flush();
    expect(layout.view().picture).toMatch(/^overlay-pictures\/[0-9a-f]{24}\.png\?v=\d+$/);
    expect(await pictures.has(LAYOUT_EVERYWHERE)).toBe(true);
    expect(await pictures.has(LAYOUT_ALL_GAMES)).toBe(false);
    layout.handle({ type: "game", gameId: LAYOUT_ALL_GAMES }, true);
    await flush();
    expect(layout.view().picture).toBeNull();
    layout.handle({ type: "choose-picture" }, true);
    await flush();
    expect(layout.view().picture).not.toBeNull();
    layout.handle({ type: "game", gameId: "elden" }, true);
    await flush();
    expect(layout.view().picture).toBeNull();
    layout.handle({ type: "game", gameId: LAYOUT_EVERYWHERE }, true);
    await flush();
    await layout.removePicture();
    await flush();
    expect(layout.view().picture).toBeNull();
    expect(await pictures.has(LAYOUT_EVERYWHERE)).toBe(false);
    expect(await pictures.has(LAYOUT_ALL_GAMES)).toBe(true);
  });

  it("takes no picture of the screen for Everywhere and All games", async () => {
    const { layout, world, flush } = setup([clock("a")], { handles: { elden: "5" } });
    layout.open(LAYOUT_EVERYWHERE);
    layout.handle({ type: "take-picture" }, true);
    await flush();
    expect(world.captured).toEqual([]);
    expect(layout.view().picture).toBeNull();
  });
});

describe("Preview as", () => {
  const MONITORS = [
    { id: 7, x: 0, y: 0, width: 2560, height: 1440, primary: true, model: "XF272U" },
    { id: 9, x: 2560, y: 0, width: 3440, height: 1440, primary: false },
  ];
  const find = (view: LayoutView, choice: string) => view.preview.options.find((option) => option.id === choice);

  it("lists the setup's own shape, the usual ratios and every monitor", () => {
    const { layout } = setup([clock("a")], { seen: { elden: { width: 2560, height: 1080 } }, monitors: MONITORS });
    layout.open("elden");
    const { choice, options } = layout.view().preview;
    expect(choice).toBe("default");
    expect(options.map((option) => [option.id, option.group, option.label, option.description])).toEqual([
      ["default", "current", "Game window · 21:9", undefined],
      ["16:9", "shapes", "Widescreen · 16:9", undefined],
      ["16:10", "shapes", "Tall widescreen · 16:10", undefined],
      ["21:9", "shapes", "Ultrawide · 21:9", undefined],
      ["32:9", "shapes", "Super ultrawide · 32:9", undefined],
      ["monitor:7", "monitors", "Monitor 1 · 16:9", "XF272U · Left · Main screen · 2560×1440"],
      ["monitor:9", "monitors", "Monitor 2 · 21:9", "Right · 3440×1440"],
    ]);
    // A monitor is drawn among the others with itself filled; a shape alone.
    expect(find(layout.view(), "monitor:9")).toMatchObject({ active: 1, screens: [{ x: 0, y: 0, width: 2560, height: 1440 }, { x: 2560, y: 0, width: 3440, height: 1440 }] });
    expect(find(layout.view(), "21:9")?.screens).toHaveLength(1);
    layout.open(LAYOUT_EVERYWHERE);
    expect(layout.view().preview.options[0]).toMatchObject({ id: "default", label: "Main screen · 16:9" });
  });

  it("changes only the canvas's shape, never what is saved", () => {
    const { layout, world } = setup([{ ...clock("a"), rect: { h: "right", v: "bottom", x: 0.05, y: 0.04, width: 0.2, height: 0.1 } }], { seen: { elden: { width: 1920, height: 1080 } }, monitors: MONITORS });
    layout.open("elden");
    const before = layout.view().items[0]!;
    expect(before.placed).toMatchObject({ x: 1920 - 216 - 54 });
    layout.handle({ type: "preview", choice: "32:9" }, true);
    const wide = layout.view();
    expect(wide.canvas).toEqual({ width: 3840, height: 1080 });
    expect(wide.preview.choice).toBe("32:9");
    // Anchored to the right and bottom edges: the frame follows them to the wider canvas.
    expect(wide.items[0]!.placed).toMatchObject({ x: 3840 - 216 - 54, y: 1080 - 108 - 43, width: 216, height: 108 });
    expect(wide.items[0]!.rect).toEqual(before.rect);
    expect(world.items[0]!.rect).toEqual(before.rect);
    layout.handle({ type: "preview", choice: "monitor:9" }, true);
    expect(layout.view().canvas).toEqual({ width: Math.round((1080 * 3440) / 1440), height: 1080 });
    layout.handle({ type: "preview", choice: "default" }, true);
    expect(layout.view().canvas).toEqual({ width: 1920, height: 1080 });
    expect(layout.view().items[0]!.placed).toEqual(before.placed);
  });

  it("saves a drag in another shape through the anchored rectangle, so it lands right in the real one", () => {
    const { layout, world } = setup([clock("a")], { seen: { elden: { width: 1920, height: 1080 } } });
    layout.open("elden");
    layout.handle({ type: "preview", choice: "21:9" }, true);
    const { id } = layout.view().items[0]!;
    // 2520 wide: dropped 40 from the right edge of the wide canvas, 100 from the top.
    layout.handle({ type: "commit", id, rect: { x: 2520 - 40 - 300, y: 100, width: 300, height: 200 } }, false);
    expect(world.items[0]!.rect).toMatchObject({ h: "right", v: "top", width: 300 / 1080, height: 200 / 1080 });
    expect(world.items[0]!.rect.x).toBeCloseTo(40 / 1080);
    expect(layout.view().items[0]!.placed).toEqual({ x: 2520 - 40 - 300, y: 100, width: 300, height: 200 });
    layout.handle({ type: "preview", choice: "default" }, true);
    expect(layout.view().items[0]!.placed).toEqual({ x: 1920 - 40 - 300, y: 100, width: 300, height: 200 });
    // And undo goes back through the same rectangle.
    layout.handle({ type: "undo" }, true);
    expect(layout.view().items[0]!.placed).toMatchObject({ x: 39, y: 32 });
  });

  it("saves a resize, Reset position and Reset size in another shape through the anchored rectangle, and undo takes them back", () => {
    const start: AnchoredRect = { h: "right", v: "bottom", x: 0.05, y: 0.06, width: 0.1, height: 0.1 };
    const { layout, world } = setup([{ ...clock("a"), rect: start }], { seen: { elden: { width: 1920, height: 1080 } }, startSizes: { overlay: { width: 0.2, height: 0.12 } } });
    layout.open("elden");
    layout.handle({ type: "preview", choice: "32:9" }, true);
    const { id, placed } = layout.view().items[0]!;
    expect(placed).toEqual({ x: 3840 - 108 - 54, y: 1080 - 108 - 65, width: 108, height: 108 });
    // Wider on its left side (the layer's resize handle): still anchored to the right and bottom, now 300 wide.
    layout.handle({ type: "commit", id, rect: { x: placed.x - 192, y: placed.y, width: 300, height: placed.height } }, false);
    expect(world.items[0]!.rect).toMatchObject({ h: "right", v: "bottom", width: 300 / 1080, height: 0.1 });
    expect(world.items[0]!.rect.x).toBeCloseTo(0.05);
    expect(layout.view().items[0]!.placed).toEqual({ x: 3840 - 300 - 54, y: placed.y, width: 300, height: 108 });
    layout.handle({ type: "reset-size", id }, true);
    expect(world.items[0]!.rect).toMatchObject({ h: "right", v: "bottom", width: 0.2, height: 0.12 });
    layout.handle({ type: "reset", id }, true);
    expect(world.items[0]!.rect).toEqual({ ...DEFAULT_RECT, width: 0.2, height: 0.12 });
    layout.handle({ type: "undo" }, true);
    layout.handle({ type: "undo" }, true);
    layout.handle({ type: "undo" }, true);
    expect(world.items[0]!.rect).toEqual(start);
    layout.handle({ type: "preview", choice: "default" }, true);
    expect(layout.view().items[0]!.placed).toEqual({ x: 1920 - 108 - 54, y: 1080 - 108 - 65, width: 108, height: 108 });
  });

  it("starts a frame added in another shape inside the setup's real window, as without the preview", () => {
    const things = [{ key: "d-1", name: "Countdown", size: { width: 120, height: 48 } }];
    const rects = [] as AnchoredRect[];
    for (const choice of ["default", "32:9"]) {
      const { layout, world } = setup([], { sources: [panel("cc", "personal", { moduleId: "tavora.clock-counter", sources: things })] });
      layout.open(LAYOUT_EVERYWHERE);
      layout.handle({ type: "preview", choice }, true);
      layout.handle({ type: "add-source", id: "cc", key: "d-1" }, true);
      rects.push(world.items[0]!.rect);
    }
    expect(rects[1]).toEqual(rects[0]);
  });

  it("is remembered per setup, only from the page, and only for choices the setup has", () => {
    const { layout } = setup([clock("a"), clock("b", "poe2")], { seen: { elden: { width: 1920, height: 1080 } }, monitors: MONITORS });
    layout.open("elden");
    layout.handle({ type: "preview", choice: "21:9" }, false);
    expect(layout.view().preview.choice).toBe("default");
    layout.handle({ type: "preview", choice: "4:3" }, true);
    layout.handle({ type: "preview", choice: "monitor:99" }, true);
    expect(layout.view().preview.choice).toBe("default");
    layout.handle({ type: "preview", choice: "21:9" }, true);
    layout.handle({ type: "game", gameId: "poe2" }, true);
    expect(layout.view().preview.choice).toBe("default");
    layout.handle({ type: "preview", choice: "16:10" }, true);
    layout.handle({ type: "game", gameId: "elden" }, true);
    expect(layout.view()).toMatchObject({ preview: { choice: "21:9" }, canvas: { width: 2520 } });
    layout.handle({ type: "game", gameId: "poe2" }, true);
    expect(layout.view().preview.choice).toBe("16:10");
  });

  it("falls back to the setup's own shape when the monitor is unplugged", () => {
    const monitors = [...MONITORS];
    const { layout } = setup([clock("a")], { monitors });
    layout.open(LAYOUT_EVERYWHERE);
    layout.handle({ type: "preview", choice: "monitor:9" }, true);
    expect(find(layout.view(), "monitor:9")).toBeDefined();
    monitors.pop();
    layout.refresh();
    expect(layout.view()).toMatchObject({ preview: { choice: "default" }, canvas: { width: 1920, height: 1080 } });
  });

  it("places an item that isn't converted yet by its real shape, then anchors it", () => {
    const { layout } = setup([{ ...clock("a"), legacy: { x: 0.75, y: 0.1, width: 0.2, height: 0.2 } }], { seen: { elden: { width: 1920, height: 1080 } } });
    layout.open("elden");
    const real = layout.view().items[0]!;
    expect(real.placed).toMatchObject({ x: 1440, width: 384 });
    layout.handle({ type: "preview", choice: "32:9" }, true);
    // It was nearest the right edge in the real shape, so it stays 96 from it.
    expect(layout.view().items[0]!.placed).toMatchObject({ x: 3840 - 384 - 96, y: 108, width: 384, height: 216 });
    expect(layout.view().items[0]!.rect).toEqual(real.rect);
  });
});

describe("the sources", () => {
  const sources = [panel("notes", "personal"), panel("map", "elden"), panel("build", "poe2"), panel("timer", "personal", { inGame: false })];

  it("lists every panel of every workspace with its workspace and why one cannot be added", () => {
    const { layout } = setup([clock("a", "elden"), clock("b", "poe2")], { sources });
    layout.open("elden");
    expect(layout.view().sources).toEqual([
      { id: "notes", name: "notes", moduleId: "tavora.notes", workspaceId: "personal", from: "Personal", game: null, block: null, children: null },
      { id: "map", name: "map", moduleId: "tavora.notes", workspaceId: "elden", from: "Elden Ring", game: "Elden Ring", block: null, children: null },
      { id: "build", name: "build", moduleId: "tavora.notes", workspaceId: "poe2", from: "Path of Exile 2", game: "Path of Exile 2", block: "game-only", children: null },
      { id: "timer", name: "timer", moduleId: "tavora.notes", workspaceId: "personal", from: "Personal", game: null, block: "not-in-game", children: null },
    ]);
  });

  it("lets a personal panel go into Everywhere and All games, and a game panel only into its own setup", () => {
    const { layout } = setup([clock("a", "elden")], { sources });
    for (const setupId of [LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, LAYOUT_ALL_GAMES]) {
      layout.open(setupId);
      const blocks = Object.fromEntries(layout.view().sources.map((source) => [source.id, source.block]));
      expect(blocks).toEqual({ notes: null, map: "game-only", build: "game-only", timer: "not-in-game" });
    }
  });

  it("marks a panel the setup holds and a setup that is full", () => {
    const items = Array.from({ length: 8 }, (_, index) => ({ ...clock(`c${index}`, "elden"), ...(index === 0 ? { key: "notes", panel: true } : {}) }));
    const { layout } = setup(items, { sources });
    layout.open("elden");
    const blocks = Object.fromEntries(layout.view().sources.map((source) => [source.id, source.block]));
    expect(blocks).toMatchObject({ notes: "in-setup", map: "full" });
    expect(layout.view().limit).toBe(8);
  });

  it("adds a panel to the setup shown and selects it", () => {
    const { layout, world } = setup([clock("a", "elden")], { sources });
    layout.open("elden");
    layout.handle({ type: "add-source", id: "map" }, true);
    expect(world.added).toEqual([{ setup: "elden", instanceId: "map" }]);
    expect(layout.view().items.map((item) => item.name)).toEqual(["a", "map"]);
    expect(layout.view().selection).toBe("panel\nmap");
  });

  it("adds a personal panel to Everywhere", () => {
    const { layout, world } = setup([], { sources });
    layout.open(LAYOUT_EVERYWHERE);
    layout.handle({ type: "add-source", id: "notes" }, true);
    expect(world.added).toEqual([{ setup: LAYOUT_EVERYWHERE, instanceId: "notes" }]);
  });

  it("adds nothing that cannot go there, that is unknown, or on the layer's word", () => {
    const { layout, world } = setup([clock("a", "elden")], { sources });
    layout.open("elden");
    for (const id of ["build", "timer", "nothing"]) layout.handle({ type: "add-source", id }, true);
    layout.handle({ type: "add-source", id: "map" }, false);
    expect(world.added).toEqual([]);
  });

  it("says so when the setup is full", () => {
    const items = Array.from({ length: 8 }, (_, index) => clock(`c${index}`, "elden"));
    const { layout, world } = setup(items, { sources });
    layout.open("elden");
    layout.handle({ type: "add-source", id: "map" }, true);
    expect(world.added).toEqual([]);
    expect(layout.view().notice).toMatch(/room/i);
  });
});

describe("what a panel lists", () => {
  const things = [
    { key: "d-1", name: "Countdown", size: { width: 120, height: 48 } },
    { key: "g-1", name: "7 Deaths", group: true, size: { width: 200, height: 48 } },
  ];
  const counter = (over: Partial<SourcePanel> = {}) => panel("cc", "personal", { moduleId: "tavora.clock-counter", sources: things, ...over });
  const overlaps = (a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

  it("lists the panel's things one by one, in the panel's order", () => {
    const { layout } = setup([], { sources: [counter(), panel("notes", "elden")] });
    layout.open(LAYOUT_EVERYWHERE);
    const [header, notes] = layout.view().sources;
    expect(header).toMatchObject({
      id: "cc",
      block: null,
      children: [
        { key: "d-1", name: "Countdown", group: false, item: null, block: null },
        { key: "g-1", name: "7 Deaths", group: true, item: null, block: null },
      ],
    });
    expect(notes!.children).toBeNull();
  });

  it("adds a thing by its key, never the panel as a whole", () => {
    const { layout, world } = setup([], { sources: [counter()] });
    layout.open(LAYOUT_EVERYWHERE);
    layout.handle({ type: "add-source", id: "cc" }, true);
    layout.handle({ type: "add-source", id: "cc", key: "nope" }, true);
    expect(world.overlaysAdded).toEqual([]);
    expect(world.added).toEqual([]);
    layout.handle({ type: "add-source", id: "cc", key: "d-1" }, true);
    expect(world.overlaysAdded).toEqual([{ setup: LAYOUT_EVERYWHERE, key: "d-1" }]);
    const view = layout.view();
    expect(view.items.map((item) => item.name)).toEqual(["Countdown"]);
    expect(view.selection).toBe(view.items[0]!.id);
    expect(view.sources[0]!.children![0]).toMatchObject({ key: "d-1", item: view.items[0]!.id, block: "in-setup" });
    expect(view.sources[0]!.block).toBe("in-setup");
    // Again: it is selected, not added a second time.
    layout.handle({ type: "select", id: null }, true);
    layout.handle({ type: "add-source", id: "cc", key: "d-1" }, true);
    expect(world.overlaysAdded).toHaveLength(1);
    expect(layout.view().selection).toBe(view.items[0]!.id);
  });

  it("starts a new frame at the size its content needs, on the grid, and where no other frame is", () => {
    const { layout } = setup([], { sources: [counter()] });
    layout.open(LAYOUT_EVERYWHERE);
    layout.handle({ type: "add-source", id: "cc", key: "d-1" }, true);
    layout.handle({ type: "add-source", id: "cc", key: "g-1" }, true);
    const [first, second] = layout.view().items.map((item) => item.placed);
    // The content and a little room around it, snapped up to the grid: not the size a panel starts with.
    expect(first!.width).toBeGreaterThanOrEqual(136);
    expect(first!.width).toBeLessThan(180);
    expect(first!.height).toBeGreaterThanOrEqual(64);
    expect(first!.height).toBeLessThan(110);
    expect(second!.width).toBeGreaterThanOrEqual(216);
    expect(overlaps(first!, second!)).toBe(false);
  });

  it("leaves a frame its panel said nothing about at the size it starts with", () => {
    const { layout } = setup([], { sources: [counter({ sources: [{ key: "d-1", name: "Countdown" }] })] });
    layout.open(LAYOUT_EVERYWHERE);
    layout.handle({ type: "add-source", id: "cc", key: "d-1" }, true);
    expect(layout.view().items[0]!.placed.width).toBeGreaterThan(300);
  });

  it("puts Reset size back to what the content needs, where the frame is", () => {
    const { layout } = setup([], { sources: [counter()] });
    layout.open(LAYOUT_EVERYWHERE);
    layout.handle({ type: "add-source", id: "cc", key: "d-1" }, true);
    const item = layout.view().items[0]!;
    layout.handle({ type: "commit", id: item.id, rect: { x: 400, y: 300, width: 500, height: 400 } }, false);
    expect(layout.view().items[0]!.placed.width).toBe(500);
    layout.handle({ type: "reset-size", id: item.id }, false);
    expect(layout.view().items[0]!.placed).toMatchObject({ x: 400, y: 300, width: item.placed.width, height: item.placed.height });
  });
});

describe("freeSpot", () => {
  const canvas = { width: 1920, height: 1080 };
  it("is the corner where new items start while nothing is there", () => {
    expect(freeSpot({ width: 100, height: 50 }, canvas, [], 0)).toEqual({ x: 39, y: 32 });
  });
  it("goes down past what is there, then across", () => {
    const first = { x: 39, y: 32, width: 100, height: 50 };
    expect(freeSpot({ width: 100, height: 50 }, canvas, [first], 0).y).toBeGreaterThanOrEqual(90);
    const column = Array.from({ length: 20 }, (_, index) => ({ x: 39, y: 32 + index * 58, width: 100, height: 50 }));
    const spot = freeSpot({ width: 100, height: 50 }, canvas, column, 0);
    expect(spot.x).toBeGreaterThanOrEqual(147);
  });
  it("snaps to the grid", () => {
    expect(freeSpot({ width: 100, height: 50 }, canvas, [], 24)).toEqual({ x: 48, y: 24 });
  });
});

describe("adding and moving", () => {
  it("has no way to add a game's setup: that is only on the rail", () => {
    const { layout, world } = setup([clock("a", "elden")]);
    layout.open("elden");
    layout.handle({ type: "add-setup", gameId: "poe2" } as unknown as LayoutMessage, true);
    expect(world.gameSetups).toEqual(["elden"]);
    expect(layout.view().gameId).toBe("elden");
  });

  it("offers a personal item every other setup, and a game's own item none", () => {
    const personal = (setupId: string): Item => ({ key: "p", gameId: "personal", scope: "all", setup: setupId, rect: at(0.1, 0.1, 0.2, 0.2) });
    const everywhere = setup([personal(LAYOUT_EVERYWHERE), clock("own", "elden")]);
    everywhere.layout.open(LAYOUT_EVERYWHERE);
    expect(everywhere.layout.view().items[0]!.moveTargets.map((target) => target.id)).toEqual([LAYOUT_OUTSIDE_GAMES, LAYOUT_ALL_GAMES, "elden"]);
    expect(everywhere.layout.view().items[0]!.moveTargets[2]!.name).toBe("Elden Ring");
    expect(everywhere.layout.view().items[0]!.moveTargets[0]!.name).toBe("Outside games");
    const all = setup([personal(LAYOUT_ALL_GAMES), clock("own", "elden")]);
    all.layout.open(LAYOUT_ALL_GAMES);
    expect(all.layout.view().items[0]!.moveTargets.map((target) => target.id)).toEqual([LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, "elden"]);
    all.layout.open("elden");
    expect(all.layout.view().items.map((item) => item.moveTargets)).toEqual([[]]);
  });

  it("does not offer a game's own item a move, nor a game's setup's item another game's", () => {
    const { layout } = setup([{ key: "p", gameId: "personal", scope: "all", setup: "elden", rect: at(0.1, 0.1, 0.2, 0.2) }, clock("own", "elden")]);
    layout.open("elden");
    const [personal, own] = layout.view().items;
    expect(own!.moveTargets).toEqual([]);
    expect(personal!.moveTargets.map((target) => target.id)).toEqual([LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, LAYOUT_ALL_GAMES]);
  });

  it("moves an item to the other setup and lets go of the selection", () => {
    const { layout, world } = setup([{ key: "p", gameId: "personal", scope: "all", setup: LAYOUT_EVERYWHERE, rect: at(0.1, 0.1, 0.2, 0.2) }]);
    layout.open(LAYOUT_EVERYWHERE);
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "select", id }, true);
    layout.handle({ type: "move", id, to: LAYOUT_ALL_GAMES }, true);
    expect(world.moved).toEqual([{ from: LAYOUT_EVERYWHERE, to: LAYOUT_ALL_GAMES }]);
    expect(layout.view().items).toEqual([]);
    expect(layout.view().selection).toBeNull();
  });

  it("moves nothing that cannot move", () => {
    const { layout, world } = setup([clock("own", "elden"), { key: "p", gameId: "personal", scope: "all", setup: LAYOUT_EVERYWHERE, rect: at(0.1, 0.1, 0.2, 0.2) }]);
    layout.open("elden");
    layout.handle({ type: "move", id: layout.view().items[0]!.id, to: LAYOUT_EVERYWHERE }, true);
    layout.open(LAYOUT_EVERYWHERE);
    // Nor to a setup it may not go to, from either page.
    layout.handle({ type: "move", id: layout.view().items[0]!.id, to: "nowhere" }, true);
    layout.handle({ type: "move", id: layout.view().items[0]!.id, to: "nowhere" }, false);
    expect(world.moved).toEqual([]);
  });

  it("moves an item from the frame's menu on the canvas too", () => {
    const { layout, world } = setup([{ key: "p", gameId: "personal", scope: "all", setup: LAYOUT_EVERYWHERE, rect: at(0.1, 0.1, 0.2, 0.2) }]);
    layout.open(LAYOUT_EVERYWHERE);
    layout.handle({ type: "move", id: layout.view().items[0]!.id, to: LAYOUT_ALL_GAMES }, false);
    expect(world.moved).toEqual([{ from: LAYOUT_EVERYWHERE, to: LAYOUT_ALL_GAMES }]);
  });

  it("names the workspace an item comes from", () => {
    const { layout } = setup([clock("own", "elden"), { key: "p", gameId: "personal", scope: "all", rect: at(0.1, 0.1, 0.2, 0.2) }]);
    layout.open("elden");
    expect(layout.view().items[0]!.from).toBe("Elden Ring");
    layout.open(LAYOUT_ALL_GAMES);
    expect(layout.view().items[0]!.from).toBe("Personal");
  });
});

describe("several frames at once", () => {
  const SEEN = { elden: { width: 1920, height: 1080 } };
  const three = () => [clock("a", "elden", at(0.1, 0.1, 0.2, 0.2)), clock("b", "elden", { h: "right", v: "bottom", x: 0.1, y: 0.1, width: 0.2, height: 0.2 }), clock("c", "elden", at(0.5, 0.5, 0.1, 0.1))];

  it("selects several, keeps the order they were picked in, and has no one selection then", () => {
    const { layout } = setup(three(), { seen: SEEN });
    layout.open("elden");
    const [a, b] = layout.view().items.map((item) => item.id);
    layout.handle({ type: "select", ids: [b!, a!, "gone"] }, false);
    expect(layout.view()).toMatchObject({ selected: [b, a], selection: null });
    layout.handle({ type: "select", ids: [a!] }, false);
    expect(layout.view()).toMatchObject({ selected: [a], selection: a });
    layout.handle({ type: "select", id: null }, false);
    expect(layout.view().selected).toEqual([]);
  });

  it("moves several as one step, each keeping its own anchors", () => {
    const { layout, world } = setup(three(), { seen: SEEN });
    layout.open("elden");
    const [a, b] = layout.view().items;
    const before = world.items.map((item) => item.rect);
    // Both 300 to the left and 100 up: b, anchored to the bottom right, stays anchored there.
    const shift = (rect: { x: number; y: number; width: number; height: number }) => ({ ...rect, x: rect.x - 100, y: rect.y - 100 });
    layout.handle({ type: "commit", rects: [{ id: a!.id, rect: shift(a!.placed) }, { id: b!.id, rect: shift(b!.placed) }] }, false);
    expect(world.items[0]!.rect).toMatchObject({ h: "left", v: "top" });
    expect(world.items[0]!.rect.x).toBeCloseTo(0.1 - 100 / 1080, 5);
    expect(world.items[1]!.rect).toMatchObject({ h: "right", v: "bottom" });
    expect(world.items[1]!.rect.x).toBeCloseTo(0.1 + 100 / 1080, 5);
    expect(world.items[1]!.rect.y).toBeCloseTo(0.1 + 100 / 1080, 5);
    // Still the same distance apart on the canvas.
    const moved = layout.view().items;
    expect(moved[1]!.placed.x - moved[0]!.placed.x).toBe(b!.placed.x - a!.placed.x);
    layout.handle({ type: "undo" }, true);
    expect(world.items.map((item) => item.rect)).toEqual(before);
    expect(layout.view().canUndo).toBe(false);
    expect(layout.view().selected).toEqual([a!.id, b!.id]);
  });

  it("anchors one frame moved alone to its nearest edges, as before", () => {
    const { layout, world } = setup(three(), { seen: SEEN });
    layout.open("elden");
    const b = layout.view().items[1]!;
    layout.handle({ type: "commit", rects: [{ id: b.id, rect: { ...b.placed, x: 40, y: 40 } }] }, false);
    expect(world.items[1]!.rect).toMatchObject({ h: "left", v: "top" });
  });

  it("removes several as one step, and undo brings each back exactly, hidden ones too", () => {
    const items = three();
    items[0]!.opacity = 50;
    items[0]!.mode = "toggle";
    const { layout, world } = setup(items, { seen: SEEN });
    layout.open("elden");
    const [a, b, c] = layout.view().items.map((item) => item.id);
    layout.handle({ type: "canvas-hidden", id: a!, hidden: true }, false);
    const kept = layout.view().items;
    layout.handle({ type: "select", ids: [a!, c!] }, false);
    layout.handle({ type: "remove", ids: [a!, c!] }, false);
    expect(world.items.map((item) => item.key)).toEqual(["b"]);
    expect(layout.view().selected).toEqual([]);
    layout.handle({ type: "undo" }, false);
    // Back in their places in the list, with their place, opacity and mode.
    expect(layout.view().items).toEqual(kept);
    expect(layout.view().items.map((item) => [item.id, item.hiddenOnCanvas])).toEqual([
      [a, true],
      [b, false],
      [c, false],
    ]);
    expect(layout.view().selected).toEqual([a, c]);
    layout.handle({ type: "redo" }, false);
    expect(world.items.map((item) => item.key)).toEqual(["b"]);
    // Two steps back: the removal, then the hiding.
    layout.handle({ type: "undo" }, false);
    layout.handle({ type: "undo" }, false);
    expect(layout.view().items[0]!.hiddenOnCanvas).toBe(false);
    expect(layout.view().canUndo).toBe(false);
  });

  it("hides several on the canvas as one step", () => {
    const { layout } = setup(three(), { seen: SEEN });
    layout.open("elden");
    const ids = layout.view().items.map((item) => item.id);
    layout.handle({ type: "canvas-hidden", ids, hidden: true }, false);
    expect(layout.view().items.every((item) => item.hiddenOnCanvas)).toBe(true);
    layout.handle({ type: "undo" }, false);
    expect(layout.view().items.some((item) => item.hiddenOnCanvas)).toBe(false);
    expect(layout.view().canUndo).toBe(false);
  });

  it("resets the position of several as one step", () => {
    const { layout, world } = setup(three(), { seen: SEEN });
    layout.open("elden");
    const before = world.items.map((item) => item.rect);
    layout.handle({ type: "reset", ids: layout.view().items.map((item) => item.id) }, false);
    expect(world.items.every((item) => item.rect.h === "left" && item.rect.x === DEFAULT_RECT.x)).toBe(true);
    layout.handle({ type: "undo" }, false);
    expect(world.items.map((item) => item.rect)).toEqual(before);
    expect(layout.view().canUndo).toBe(false);
  });

  it("sets Show and Opacity on several as one step", () => {
    const items = three();
    items[1]!.opacity = 75;
    const { layout, world } = setup(items, { seen: SEEN });
    layout.open("elden");
    const ids = layout.view().items.map((item) => item.id);
    layout.handle({ type: "set", ids, change: { opacity: 25 } }, true);
    layout.handle({ type: "set", ids: ids.slice(0, 2), change: { mode: "toggle" } }, true);
    expect(layout.view().items.map((item) => [item.opacity, item.mode])).toEqual([
      [25, "toggle"],
      [25, "toggle"],
      [25, "always"],
    ]);
    layout.handle({ type: "undo" }, true);
    layout.handle({ type: "undo" }, true);
    expect(world.items.map((item) => item.opacity ?? 100)).toEqual([100, 75, 100]);
    expect(layout.view().items.map((item) => item.mode)).toEqual(["always", "always", "always"]);
  });

  it("sets Opacity on locked frames too: lock only keeps a frame in place", () => {
    const items = three();
    items[0]!.locked = true;
    items[0]!.opacity = 50;
    const { layout, world } = setup(items, { seen: SEEN });
    layout.open("elden");
    const ids = layout.view().items.map((item) => item.id);
    layout.handle({ type: "set", ids, change: { opacity: 25 } }, true);
    expect(layout.view().items.map((item) => [item.opacity, item.locked])).toEqual([[25, true], [25, false], [25, false]]);
    layout.handle({ type: "undo" }, true);
    expect(world.items.map((item) => item.opacity ?? 100)).toEqual([50, 100, 100]);
    expect(layout.view().canUndo).toBe(false);
  });

  it("sets Opacity on a group whose values differ, for toggle and always frames alike, as one undo step", () => {
    const items = three();
    items[0]!.opacity = 50;
    items[1]!.mode = "toggle";
    items[1]!.opacity = 75;
    const { layout, world } = setup(items, { seen: SEEN });
    layout.open("elden");
    const ids = layout.view().items.map((item) => item.id);
    expect(layout.view().items.map((item) => item.opacity)).toEqual([50, 75, 100]);
    layout.handle({ type: "set", ids, change: { opacity: 25 } }, true);
    expect(layout.view().items.map((item) => item.opacity)).toEqual([25, 25, 25]);
    // One undo gives every frame its own opacity back, and redo sets them all again.
    layout.handle({ type: "undo" }, true);
    expect(world.items.map((item) => item.opacity ?? 100)).toEqual([50, 75, 100]);
    expect(layout.view().canUndo).toBe(false);
    layout.handle({ type: "redo" }, true);
    expect(layout.view().items.map((item) => item.opacity)).toEqual([25, 25, 25]);
  });

  it("takes adding a frame back, and adds it again", () => {
    const { layout, world } = setup([clock("a", "elden")], { sources: [panel("map", "elden")] });
    layout.open("elden");
    layout.handle({ type: "add-source", id: "map" }, true);
    expect(layout.view().items).toHaveLength(2);
    layout.handle({ type: "undo" }, true);
    expect(world.items.map((item) => item.key)).toEqual(["a"]);
    layout.handle({ type: "redo" }, true);
    expect(world.items.map((item) => item.key)).toEqual(["a", "map"]);
    expect(layout.view().selection).toBe("panel\nmap");
  });

  it("takes Move to… back in both setups", () => {
    const { layout, world } = setup([{ key: "p", gameId: "personal", scope: "all", setup: LAYOUT_EVERYWHERE, rect: at(0.1, 0.1, 0.2, 0.2), opacity: 50 }]);
    layout.open(LAYOUT_EVERYWHERE);
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "move", id, to: LAYOUT_ALL_GAMES }, true);
    expect(world.items[0]!.setup).toBe(LAYOUT_ALL_GAMES);
    layout.handle({ type: "undo" }, true);
    expect(world.items.map((item) => [item.setup, item.opacity])).toEqual([[LAYOUT_EVERYWHERE, 50]]);
    expect(layout.view().selection).toBe(id);
    layout.handle({ type: "redo" }, true);
    expect(world.items.map((item) => item.setup)).toEqual([LAYOUT_ALL_GAMES]);
  });

  it("leaves the frames as they are when one can't be brought back", () => {
    const { layout, world } = setup(three(), { seen: SEEN });
    layout.open("elden");
    const ids = layout.view().items.map((item) => item.id);
    layout.handle({ type: "remove", ids: ids.slice(0, 2) }, false);
    world.refusePut = true;
    layout.handle({ type: "undo" }, false);
    expect(world.items.map((item) => item.key)).toEqual(["c"]);
    expect(layout.view().canUndo).toBe(false);
  });
});

describe("copying a setup to a game", () => {
  const outcome = (copied: number, skipped: CopyOutcome["skipped"] = []): CopyOutcome => ({ copied, skipped, removed: { overlays: [], panels: [] } });

  it("lists every game but the one shown, with the frames its setup has", () => {
    const { layout } = setup([clock("a", "elden"), clock("b", "poe2"), clock("c", "poe2", at(0.5, 0.5, 0.2, 0.2))]);
    layout.open("elden");
    expect(layout.view().copyTargets).toEqual([
      { id: "poe2", name: "Path of Exile 2", frames: 2 },
      { id: "valheim", name: "Valheim", frames: 0 },
    ]);
    layout.open(LAYOUT_ALL_GAMES);
    expect(layout.view().copyTargets.map((game) => game.id)).toEqual(["elden", "poe2", "valheim"]);
  });

  it("copies the setup shown and says where it went, with Show in the note", () => {
    const { layout, world } = setup([clock("a", "elden")]);
    layout.open("elden");
    layout.handle({ type: "copy-setup", to: "valheim", mode: "replace" }, true);
    expect(world.copies).toEqual([{ from: "elden", to: "valheim", mode: "replace" }]);
    expect(layout.view().copied).toEqual({ gameId: "valheim", text: "Copied to Valheim" });
    expect(layout.view().notice).toBeNull();
  });

  it("copies only the frames a frame's menu names, and the whole setup without names", () => {
    const { layout, world } = setup([clock("a", "elden"), clock("b", "elden", at(0.4, 0.4, 0.2, 0.2)), clock("c", "elden", at(0.7, 0.1, 0.2, 0.2))]);
    layout.open("elden");
    const [, second, third] = layout.view().items;
    layout.handle({ type: "copy-setup", to: "valheim", mode: "add", ids: [second!.id, third!.id, "gone"] }, true);
    const named = (key: string) => expect.objectContaining({ kind: "overlay", subject: expect.objectContaining({ key }) });
    expect(world.copies[0]!.only).toEqual([named("b"), named("c")]);
    layout.handle({ type: "copy-setup", to: "valheim", mode: "add" }, true);
    expect(world.copies[1]!.only).toBeUndefined();
  });

  it("takes a copy of named frames from the layer, where the frame's menu is, but not of the whole setup", () => {
    const { layout, world } = setup([clock("a", "elden")]);
    layout.open("elden");
    const ids = layout.view().items.map((item) => item.id);
    layout.handle({ type: "copy-setup", to: "valheim", mode: "add" }, false);
    expect(world.copies).toEqual([]);
    layout.handle({ type: "copy-setup", to: "valheim", mode: "add", ids }, false);
    expect(world.copies).toHaveLength(1);
    expect(layout.view().copied?.gameId).toBe("valheim");
  });

  it("passes the mode on", () => {
    const { layout, world } = setup([clock("a", "elden")]);
    layout.open("elden");
    layout.handle({ type: "copy-setup", to: "poe2", mode: "add" }, true);
    expect(world.copies).toEqual([{ from: "elden", to: "poe2", mode: "add" }]);
  });

  it("names what was left out", () => {
    const { layout, world } = setup([clock("a", "elden")]);
    layout.open("elden");
    world.copyOutcome = outcome(3, [{ reason: "game-only", workspaceId: "elden" }]);
    layout.handle({ type: "copy-setup", to: "valheim", mode: "replace" }, true);
    expect(layout.view().copied?.text).toBe("Copied 3 frames to Valheim. 1 frame only works in Elden Ring.");
    world.copyOutcome = outcome(1, [{ reason: "game-only", workspaceId: "elden" }, { reason: "game-only", workspaceId: "poe2" }, { reason: "not-in-game", workspaceId: "personal" }, { reason: "exists", workspaceId: "personal" }, { reason: "exists", workspaceId: "personal" }, { reason: "full", workspaceId: "personal" }]);
    layout.handle({ type: "copy-setup", to: "valheim", mode: "add" }, true);
    expect(layout.view().copied?.text).toBe("Copied 1 frame to Valheim. 2 frames only work in their own games. 1 frame can't show over a game. 2 frames were already there. 1 frame didn't fit.");
  });

  it("warns, without the note, when nothing could be copied", () => {
    const { layout, world } = setup([clock("a", "elden")]);
    layout.open("elden");
    world.copyOutcome = outcome(0, [{ reason: "game-only", workspaceId: "elden" }]);
    layout.handle({ type: "copy-setup", to: "valheim", mode: "replace" }, true);
    expect(layout.view().copied).toBeNull();
    expect(layout.view().notice).toBe("Nothing was copied. 1 frame only works in Elden Ring.");
    world.copyOutcome = null;
    layout.handle({ type: "copy-setup", to: "valheim", mode: "replace" }, true);
    expect(layout.view().notice).toBe("There's nothing to copy yet.");
  });

  it("only copies into a listed game, and only on the page's word", () => {
    const { layout, world } = setup([clock("a", "elden")]);
    layout.open("elden");
    layout.handle({ type: "copy-setup", to: "elden", mode: "replace" }, true);
    layout.handle({ type: "copy-setup", to: LAYOUT_ALL_GAMES, mode: "replace" }, true);
    layout.handle({ type: "copy-setup", to: "gone", mode: "replace" }, true);
    layout.handle({ type: "copy-setup", to: "valheim", mode: "replace" }, false);
    expect(world.copies).toEqual([]);
    expect(layout.view().copied).toBeNull();
  });

  it("takes a copy back in one step, and the game's setup is as it was", () => {
    const { layout, world } = setup([{ key: "p", gameId: "personal", scope: "all", setup: "elden", rect: at(0.1, 0.1, 0.2, 0.2) }, { key: "own", gameId: "poe2", scope: "game", rect: at(0.3, 0.3, 0.2, 0.2), opacity: 50 }]);
    world.copyItems = true;
    layout.open("elden");
    layout.handle({ type: "copy-setup", to: "poe2", mode: "replace" }, true);
    expect(world.items.filter((item) => setupOf(item) === "poe2").map((item) => item.key)).toEqual(["p"]);
    layout.handle({ type: "undo" }, true);
    expect(world.items.filter((item) => setupOf(item) === "poe2").map((item) => [item.key, item.opacity])).toEqual([["own", 50]]);
    layout.handle({ type: "redo" }, true);
    expect(world.items.filter((item) => setupOf(item) === "poe2").map((item) => item.key)).toEqual(["p"]);
  });

  for (const [path, frames, fromShell] of [["Copy to above the canvas", false, true], ["a frame's Copy to", true, false]] as const) {
    it(`takes the setup ${path} made away again on undo, and makes it again on redo`, () => {
      const { layout, world } = setup([clock("a", "elden"), clock("b", "elden", at(0.4, 0.4, 0.2, 0.2))]);
      world.copyItems = true;
      layout.open("elden");
      const ids = frames ? [layout.view().items[0]!.id] : undefined;
      const copied = frames ? ["a"] : ["a", "b"];
      const inValheim = () => world.items.filter((item) => setupOf(item) === "valheim").map((item) => item.key);
      layout.handle({ type: "copy-setup", to: "valheim", mode: "add", ...(ids ? { ids } : {}) }, fromShell);
      expect(world.gameSetups).toContain("valheim");
      expect(inValheim()).toEqual(copied);
      layout.handle({ type: "undo" }, true);
      expect(world.gameSetups).not.toContain("valheim");
      expect(inValheim()).toEqual([]);
      expect(layout.view().copied).toBeNull();
      layout.handle({ type: "redo" }, true);
      expect(world.gameSetups).toContain("valheim");
      expect(inValheim()).toEqual(copied);
      layout.handle({ type: "undo" }, true);
      expect(world.gameSetups).not.toContain("valheim");
    });
  }

  it("keeps a setup that was there before the copy, and one that got something else meanwhile", () => {
    const { layout, world } = setup([clock("a", "elden"), clock("own", "poe2")]);
    world.copyItems = true;
    layout.open("elden");
    world.gameSetups.push("empty");
    layout.handle({ type: "copy-setup", to: "poe2", mode: "add" }, true);
    layout.handle({ type: "undo" }, true);
    expect(world.gameSetups).toContain("poe2");
    layout.handle({ type: "copy-setup", to: "valheim", mode: "add" }, true);
    world.items.push({ ...clock("later", "valheim"), setup: "valheim" });
    layout.handle({ type: "undo" }, true);
    expect(world.gameSetups).toContain("valheim");
    expect(world.items.filter((item) => setupOf(item) === "valheim").map((item) => item.key)).toEqual(["later"]);
  });

  it("drops the note when the page is closed, shows the game it went to, or another setup is picked", () => {
    const { layout } = setup([clock("a", "elden")]);
    layout.open("elden");
    layout.handle({ type: "copy-setup", to: "valheim", mode: "replace" }, true);
    layout.handle({ type: "dismiss-notice" }, true);
    expect(layout.view().copied).toBeNull();
    layout.handle({ type: "copy-setup", to: "valheim", mode: "replace" }, true);
    layout.handle({ type: "game", gameId: "valheim" }, true);
    expect(layout.view().copied).toBeNull();
  });
});

describe("the frame menu", () => {
  const SEEN = { elden: { width: 1920, height: 1080 } };
  const three = () => {
    const made = setup([clock("a"), clock("b", "elden", at(0.4, 0.4, 0.2, 0.2)), clock("c", "elden", at(0.7, 0.1, 0.2, 0.2))], { seen: SEEN });
    made.layout.open("elden");
    const ids = made.layout.view().items.map((item) => item.id);
    /** The frames back to front, by key. */
    const stack = () => [...made.layout.view().items].sort((x, y) => x.z - y.z).map((item) => item.name);
    return { ...made, ids, stack };
  };

  it("stacks frames in the order they were added until one is arranged", () => {
    const { stack } = three();
    expect(stack()).toEqual(["a", "b", "c"]);
  });

  it("brings a frame to the front and sends it to the back, each one undo step", () => {
    const { layout, ids, stack } = three();
    layout.handle({ type: "arrange", id: ids[0]!, to: "front" }, false);
    expect(stack()).toEqual(["b", "c", "a"]);
    layout.handle({ type: "arrange", id: ids[2]!, to: "back" }, false);
    expect(stack()).toEqual(["c", "b", "a"]);
    layout.handle({ type: "undo" }, false);
    expect(stack()).toEqual(["b", "c", "a"]);
    layout.handle({ type: "undo" }, false);
    expect(stack()).toEqual(["a", "b", "c"]);
    layout.handle({ type: "redo" }, false);
    expect(stack()).toEqual(["b", "c", "a"]);
  });

  it("moves a frame one step forward or backward", () => {
    const { layout, ids, stack } = three();
    layout.handle({ type: "arrange", id: ids[0]!, to: "forward" }, false);
    expect(stack()).toEqual(["b", "a", "c"]);
    layout.handle({ type: "arrange", id: ids[2]!, to: "backward" }, false);
    expect(stack()).toEqual(["b", "c", "a"]);
  });

  it("keeps the order of frames arranged together, and makes no step where nothing moves", () => {
    const { layout, ids, stack } = three();
    layout.handle({ type: "arrange", ids: [ids[0]!, ids[1]!], to: "front" }, false);
    expect(stack()).toEqual(["c", "a", "b"]);
    layout.handle({ type: "undo" }, false);
    layout.handle({ type: "arrange", id: ids[2]!, to: "front" }, false);
    expect(layout.view().canUndo).toBe(false);
    layout.handle({ type: "arrange", id: ids[0]!, to: "back" }, false);
    expect(layout.view().canUndo).toBe(false);
  });

  it("puts a new frame on top of an arranged setup", () => {
    const { layout, world, ids, stack } = three();
    layout.handle({ type: "arrange", id: ids[0]!, to: "front" }, false);
    world.items.push(clock("d"));
    expect(stack()).toEqual(["b", "c", "a", "d"]);
  });

  it("aligns frames on the screen, each one undo step, and leaves the size", () => {
    const { layout, world, ids } = three();
    const before = layout.view().items[1]!.placed;
    layout.handle({ type: "align", id: ids[1]!, edge: "left" }, false);
    expect(layout.view().items[1]!.placed).toEqual({ ...before, x: 0 });
    layout.handle({ type: "align", id: ids[1]!, edge: "center" }, false);
    expect(layout.view().items[1]!.placed.x).toBe(Math.round((1920 - before.width) / 2));
    layout.handle({ type: "align", id: ids[1]!, edge: "bottom" }, false);
    expect(layout.view().items[1]!.placed.y + before.height).toBe(1080);
    layout.handle({ type: "undo" }, false);
    layout.handle({ type: "undo" }, false);
    layout.handle({ type: "undo" }, false);
    expect(layout.view().items[1]!.placed).toEqual(before);
    // Already there: no step.
    layout.handle({ type: "align", id: ids[0]!, edge: "top" }, false);
    layout.handle({ type: "align", id: ids[0]!, edge: "top" }, false);
    expect(world.items).toHaveLength(3);
    layout.handle({ type: "undo" }, false);
    expect(layout.view().canUndo).toBe(false);
  });

  it("aligns several frames at once as one step", () => {
    const { layout, ids } = three();
    layout.handle({ type: "align", ids, edge: "right" }, false);
    for (const item of layout.view().items) expect(item.placed.x + item.placed.width).toBe(1920);
    layout.handle({ type: "undo" }, false);
    expect(layout.view().canUndo).toBe(false);
  });

  it("locks a frame: it stays when dropped, reset or aligned, and unlocking is an undo step", () => {
    const { layout, ids } = three();
    const before = layout.view().items[1]!.placed;
    layout.handle({ type: "lock", id: ids[1]!, locked: true }, false);
    expect(layout.view().items[1]!.locked).toBe(true);
    layout.handle({ type: "commit", id: ids[1]!, rect: { x: 5, y: 5, width: 300, height: 200 } }, false);
    layout.handle({ type: "reset", id: ids[1]! }, false);
    layout.handle({ type: "reset-size", id: ids[1]! }, false);
    layout.handle({ type: "align", id: ids[1]!, edge: "left" }, false);
    expect(layout.view().items[1]!.placed).toEqual(before);
    // Locking again changes nothing.
    layout.handle({ type: "lock", id: ids[1]!, locked: true }, false);
    layout.handle({ type: "undo" }, false);
    expect(layout.view().items[1]!.locked).toBe(false);
    expect(layout.view().canUndo).toBe(false);
    layout.handle({ type: "redo" }, false);
    expect(layout.view().items[1]!.locked).toBe(true);
  });

  it("moves the others of a selection and leaves a locked one", () => {
    const { layout, ids } = three();
    layout.handle({ type: "lock", id: ids[0]!, locked: true }, false);
    const [a, b] = layout.view().items;
    layout.handle({ type: "commit", rects: [{ id: ids[0]!, rect: { ...a!.placed, x: a!.placed.x + 100 } }, { id: ids[1]!, rect: { ...b!.placed, x: b!.placed.x + 100 } }] }, false);
    expect(layout.view().items[0]!.placed).toEqual(a!.placed);
    expect(layout.view().items[1]!.placed.x).toBe(b!.placed.x + 100);
  });

  it("skips a locked frame when several are reset or aligned, and acts on the rest", () => {
    const { layout, ids } = three();
    layout.handle({ type: "lock", id: ids[0]!, locked: true }, false);
    const [a, b, c] = layout.view().items.map((item) => item.placed);
    layout.handle({ type: "align", ids, edge: "right" }, false);
    const after = layout.view().items;
    expect(after[0]!.placed).toEqual(a);
    expect(after[1]!.placed.x + b!.width).toBe(1920);
    expect(after[2]!.placed.x + c!.width).toBe(1920);
    layout.handle({ type: "reset", ids }, false);
    expect(layout.view().items[0]!.placed).toEqual(a);
    expect(layout.view().items[1]!.placed.x).not.toBe(after[1]!.placed.x);
    // One undo step for the rest.
    layout.handle({ type: "undo" }, false);
    expect(layout.view().items[1]!.placed.x + b!.width).toBe(1920);
  });

  it("still arranges, hides and removes a locked frame", () => {
    const { layout, ids, stack } = three();
    layout.handle({ type: "lock", id: ids[0]!, locked: true }, false);
    layout.handle({ type: "arrange", id: ids[0]!, to: "front" }, false);
    expect(stack()).toEqual(["b", "c", "a"]);
    layout.handle({ type: "canvas-hidden", id: ids[0]!, hidden: true }, false);
    expect(layout.view().items[0]!.hiddenOnCanvas).toBe(true);
    layout.handle({ type: "remove", id: ids[0]!, }, false);
    expect(layout.view().items).toHaveLength(2);
  });

  it("puts the live pages on the canvas back to front", () => {
    const { layout, ids, bounds, lastPlace } = three();
    bounds();
    layout.handle({ type: "arrange", id: ids[0]!, to: "front" }, false);
    expect(lastPlace().frames.map((frame) => frame.id)).toEqual([ids[1], ids[2], ids[0]]);
  });

  it("keeps the toolbar setting for every frame and setup, without an undo step", () => {
    const { layout, world } = three();
    expect(layout.view().toolbar).toEqual({ show: true, buttons: ["settings", "hide", "reset", "reset-size", "remove"] });
    layout.handle({ type: "toolbar", buttons: ["remove", "lock", "front", "bogus"] as never }, false);
    expect(layout.view().toolbar.buttons).toEqual(["lock", "remove"]);
    layout.handle({ type: "toolbar", show: false }, false);
    expect(layout.view().toolbar).toEqual({ show: false, buttons: ["lock", "remove"] });
    expect(world.toolbar.show).toBe(false);
    expect(layout.view().canUndo).toBe(false);
  });
});

describe("frames that follow their content", () => {
  const SEEN = { elden: { width: 1920, height: 1080 } };
  const growing = (size = { width: 200, height: 50 }) => panel("cc", "elden", { moduleId: "tavora.clock-counter", sources: [{ key: "a", name: "Deaths", size, grows: true }] });
  const framed = (scale: number, x = 100, y = 100) => ({ ...clock("a"), rect: placeRect(x, y, 200 * scale + 16, 50 * scale + 16), scale });
  const placeRect = (x: number, y: number, width: number, height: number): AnchoredRect => at(x / 1080, y / 1080, width / 1080, height / 1080);

  it("tells the canvas the content's size and the frame's scale, and nothing for other frames", () => {
    const { layout } = setup([framed(2), clock("b")], { seen: SEEN, sources: [growing()] });
    layout.open("elden");
    const [a, b] = layout.view().items;
    expect(a).toMatchObject({ natural: { width: 200, height: 50 }, scale: 2 });
    expect(b).toMatchObject({ natural: null, scale: 1 });
  });

  it("starts a new frame at exactly the content's size at 100 %, off the grid", () => {
    const { layout, world } = setup([], { sources: [panel("cc", "personal", { moduleId: "tavora.clock-counter", sources: [{ key: "a", name: "Deaths", size: { width: 203, height: 51 }, grows: true }] })] });
    layout.open(LAYOUT_EVERYWHERE);
    layout.handle({ type: "add-source", id: "cc", key: "a" }, true);
    expect(world.items[0]!.scale).toBe(1);
    expect(layout.view().items[0]!.placed).toMatchObject({ width: 219, height: 67 });
  });

  it("scales with a corner drag, in the content's shape, as one step to undo", () => {
    const { layout, world } = setup([framed(1)], { seen: SEEN, sources: [growing()] });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "commit", id, rect: { x: 100, y: 100, width: 416, height: 90 } }, false);
    expect(world.items[0]!.scale).toBeCloseTo(2);
    expect(layout.view().items[0]!.placed).toMatchObject({ x: 100, y: 100, width: 416, height: 116 });
    layout.handle({ type: "undo" }, true);
    expect(world.items[0]!.scale).toBe(1);
    expect(layout.view().items[0]!.placed).toMatchObject({ width: 216, height: 66 });
  });

  it("keeps the scale when the frame is only moved", () => {
    const { layout, world } = setup([framed(1.5)], { seen: SEEN, sources: [growing()] });
    layout.open("elden");
    const item = layout.view().items[0]!;
    layout.handle({ type: "commit", id: item.id, rect: { ...item.placed, x: 500 } }, false);
    expect(world.items[0]!.scale).toBe(1.5);
    expect(layout.view().items[0]!.placed).toMatchObject({ x: 500, width: item.placed.width, height: item.placed.height });
  });

  it("puts the scale back to 100 % with Reset size, where the frame is", () => {
    const { layout, world } = setup([framed(3)], { seen: SEEN, sources: [growing()] });
    layout.open("elden");
    const id = layout.view().items[0]!.id;
    layout.handle({ type: "reset-size", id }, true);
    expect(world.items[0]!.scale).toBe(1);
    expect(layout.view().items[0]!.placed).toEqual({ x: 100, y: 100, width: 216, height: 66 });
    layout.handle({ type: "undo" }, true);
    expect(world.items[0]!.scale).toBe(3);
  });
});
