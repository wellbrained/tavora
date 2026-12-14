// The Overlay page: the state behind the page in the main window where the user arranges the items of one overlay setup
// on a canvas shaped like the game's window (a plain screen-sized one for Everywhere, Outside games and All games)
// (overlay-canvas.ts puts the live pages on the canvas, the renderer's OverlayPage is the page).
// This file holds what the page shows (the setup, the selection, the grid, undo, the picture, the sources) and does what
// its messages ask: it moves nothing itself, it writes the new position into the overlays (LayoutSource) so the game
// shows exactly what the canvas shows at once, and it tells the canvas where to put the live pages.
import { LIMITS, type JsonValue, type OverlaySource } from "@tavora/sdk/protocol";
import { translate, type Language, type MessageKey } from "../shared/i18n";
import { LayoutHistory, type Part } from "../shared/layout-history";
import { alignRect, canvasFor, gridCell, type AlignEdge, type Canvas } from "../shared/layout-math";
import { arrange, stackOrder, type ArrangeTo } from "../shared/layout-stack";
import { monitorPlaces, PREVIEW_DEFAULT, PREVIEW_MONITOR, PREVIEW_RATIOS, previewAspect, ratioLabel, type Monitor, type MonitorPlace } from "../shared/layout-preview";
import { LAYOUT_ALL_GAMES, LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES, idsOf, rectsOf, type LayoutItemChange, type LayoutItemView, type LayoutMessage, type LayoutPreviewOption, type LayoutSourceChild, type LayoutSourceView, type LayoutView, type PlacedRect, type SourceBlock } from "../shared/layout-view";
import type { ToolbarSetting } from "../shared/layout-toolbar";
import { DEFAULT_RECT, MIN_OVERLAY_SIZE, REFERENCE_HEIGHT, anchorIn, anchorOf, contentScale, placeAnchored, placeLegacy, type AnchoredRect, type Rect } from "../shared/overlay-anchor";
import { contentFrameSize, resizeContentRect, type Size } from "../shared/overlay-content";
import { atLeast, resizeFloor, type Minimum } from "../shared/overlay-minimum";
import { sampledSource, type GameOverlaySource } from "./game-overlay-page";
import type { LayoutItemInfo, LayoutItemRef, LayoutItemState, LayoutSource } from "./game-overlay-service";
import { DEFAULT_GAME_SIZE, allowedIn, isGameSetup, panelWindowId, placeItem, type OverlayScope } from "./game-overlays";
import { captureSize, type LayoutPictures } from "./layout-pictures";
import type { Library } from "./library";
import type { WorkspaceNames } from "./workspace-lookup";

/** A live page on the canvas, as the window puts it: where, how big the content is drawn, how faded, and whether it shows. */
export interface LayoutFrame {
  id: string;
  source: GameOverlaySource;
  /** Pixels in the window, from its top left. */
  bounds: Rect;
  zoom: number;
  /** 0 to 1. */
  opacity: number;
  visible: boolean;
}

/** One panel of some workspace, as the Sources list gets it. */
export interface SourcePanel {
  instanceId: string;
  name: string;
  owner: string;
  moduleId: string;
  workspaceId: string;
  workspaceName: string;
  scope: OverlayScope;
  /** Its type allows being shown over a game (`inGame`). */
  inGame: boolean;
  /** What the panel told overlay.setSources, in its order; null when it never did. */
  sources: readonly OverlaySource[] | null;
}

/** The part of the canvas the controller drives (a test stands in for Electron). */
export interface LayoutWindow {
  destroy(): void;
  /** Hands the pages their new view. */
  send(view: LayoutView): void;
  /**
   * Puts the live pages and the layer on the canvas where they belong. `layer` is the canvas area in the window;
   * `covered`: a list or menu is open over it, so the page shows still pictures of them and they step aside.
   */
  place(frames: LayoutFrame[], layer: Rect | null, covered: boolean): void;
  /** The layer's own menu opened (or closed): the layer takes the whole window meanwhile, so the menu isn't cut off at the canvas. */
  growLayer(open: boolean): void;
}

export interface OverlayLayoutOptions<W extends LayoutWindow = LayoutWindow> {
  source: LayoutSource;
  pictures: LayoutPictures;
  /** The library's workspaces: a game's name, null once it is gone. */
  workspaces: Pick<WorkspaceNames, "name" | "games">;
  /** The main screen, whole (DIPs): the canvas takes its shape for a game whose window was never seen. */
  screen(): Rect;
  /** The connected monitors in their own pixels, the main one first: the choices of "Preview as". */
  monitors(): Monitor[];
  /** The Game overlays switch in Settings > Overlays, read as it is now. */
  settings: Pick<Library, "gameOverlays">;
  language(): Language;
  /** Every panel from every workspace. */
  sources(): SourcePanel[];
  openWindow(request: { closed(): void }): W;
  /** The panels behind the items shown: they have to run for their pages to have anything to show, whichever workspace they are in. */
  keepRunning(panels: { workspaceId: string; moduleId: string; instanceId: string | null; key?: string | null }[]): boolean[];
  /** The page asked to go back to the workspace. */
  leave(): void;
  /** The toolbar's Settings: the panel behind an item shows in its dialog over the page, with the settings of `key` (an overlay's key; null for a panel's own item). */
  openSettings(target: { workspaceId: string; moduleId: string; instanceId: string | null; key: string | null }): void;
  /** The Key row of a frame's menu: the dialog that sets the key an overlay shows and hides with. */
  askKey(target: LayoutItemInfo["keyTarget"]): void;
  /** The picture of the window with this handle (physical pixels at most `size`), as PNG bytes; null when it can't be taken. */
  capture(handle: string, size: { width: number; height: number }): Promise<Buffer | null>;
  /** The picture the user picks from a file, as PNG bytes; "cancelled" when they closed the dialog, "bad" when the file isn't a picture. */
  choose(): Promise<Buffer | "cancelled" | "bad">;
}

/** The game window's height the layout works with: the one seen, or the main screen's. */
interface Shape {
  /** The canvas as shown: the shape of the game's window or the main screen, or the one picked in "Preview as". */
  canvas: Canvas;
  /** The canvas in the shape the setup really has. Positions that aren't anchored yet are converted on this one. */
  real: Canvas;
  gameHeight: number;
  seen: boolean;
}

/** A canvas rectangle in window pixels. Each edge is rounded on its own, so a view never reaches past the canvas by a pixel. */
export function edgesToBounds(layer: Rect, placed: Rect, scale: number): Rect {
  const left = Math.round(layer.x + placed.x * scale);
  const top = Math.round(layer.y + placed.y * scale);
  return { x: left, y: top, width: Math.max(1, Math.round(layer.x + (placed.x + placed.width) * scale) - left), height: Math.max(1, Math.round(layer.y + (placed.y + placed.height) * scale) - top) };
}

/** The words of "Preview as": a fixed shape's name, and where a monitor sits. */
const SHAPE_TEXT = { "16:9": "overlays.layout.shape.wide", "16:10": "overlays.layout.shape.tall", "21:9": "overlays.layout.shape.ultra", "32:9": "overlays.layout.shape.super" } as const satisfies Record<(typeof PREVIEW_RATIOS)[number]["id"], MessageKey>;
const PLACE_TEXT = {
  left: "overlays.layout.place.left",
  right: "overlays.layout.place.right",
  top: "overlays.layout.place.top",
  bottom: "overlays.layout.place.bottom",
  middle: "overlays.layout.place.middle",
} as const satisfies Record<MonitorPlace, MessageKey>;

/** How often the live pages are looked at for having something to show. */
const IDLE_CHECK_MS = 1000;
/** Room kept around what a panel says its overlay needs, on each side, in canvas units. */
const FIT_PADDING = 8;
/** The gap kept between a new frame and the others when it is placed, in canvas units. */
const PLACE_GAP = 8;
/** How many removes the page is told about at once (as many as toasts show). */
const MAX_REMOVALS = 3;

/** Whether an overlay subject is the thing `key` of this panel's module in its workspace. */
const sameSubject = (subject: { owner: string; moduleId: string; workspaceId: string; key: string }, panel: { owner: string; moduleId: string; workspaceId: string }, key: string) =>
  subject.owner === panel.owner && subject.moduleId === panel.moduleId && subject.workspaceId === panel.workspaceId && subject.key === key;

const overlaps = (a: Rect, b: Rect, gap: number) => a.x < b.x + b.width + gap && b.x < a.x + a.width + gap && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;

/**
 * Where a new frame of this size goes: the first place, going down the left side and then across, where it covers no other
 * frame (with a gap), on the grid. Where nothing is free, the corner where new items start.
 */
export function freeSpot(size: { width: number; height: number }, canvas: Canvas, others: readonly Rect[], cell: number): { x: number; y: number } {
  const snap = (value: number) => (cell > 0 ? Math.round(value / cell) * cell : Math.round(value));
  const start = { x: snap(DEFAULT_RECT.x * REFERENCE_HEIGHT), y: snap(DEFAULT_RECT.y * REFERENCE_HEIGHT) };
  const stepX = Math.max(cell, snap(size.width + PLACE_GAP), 1);
  const stepY = Math.max(cell, snap(size.height + PLACE_GAP), 1);
  for (let x = start.x; x + size.width <= canvas.width; x += stepX) {
    for (let y = start.y; y + size.height <= canvas.height; y += stepY) {
      const spot = { x, y, ...size };
      if (!others.some((other) => overlaps(spot, other, PLACE_GAP))) return { x, y };
    }
  }
  return start;
}

const sameRect = (a: AnchoredRect, b: AnchoredRect) => a.h === b.h && a.v === b.v && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** An item in one setup as an undo step keeps it: its whole saved state, and whether it is hidden on the canvas. */
interface ItemSnapshot {
  ref: LayoutItemRef;
  state: LayoutItemState;
  hidden: boolean;
}

/** Whether an item's settings and place are the same (where it is in the list, and its key, don't count: they change by themselves). */
const sameItem = (a: LayoutItemState["item"], b: LayoutItemState["item"]) =>
  a.mode === b.mode && a.opacity === b.opacity && (a.locked === true) === (b.locked === true) && (a.z ?? null) === (b.z ?? null) && a.scale === b.scale && sameRect(a.rect, b.rect) && JSON.stringify(a.legacy ?? null) === JSON.stringify(b.legacy ?? null);

/** A move of an item: its new place, and the new scale of a frame that follows its content. */
interface Move {
  info: LayoutItemInfo;
  next: AnchoredRect;
  scale?: number;
}

const sameSnapshot = (a: ItemSnapshot, b: ItemSnapshot) => a.hidden === b.hidden && sameItem(a.state.item, b.state.item);


export class OverlayLayout<W extends LayoutWindow = LayoutWindow> {
  private window: W | null = null;
  /** The setup shown (its id: Everywhere, Outside games, All games, or a game's). */
  private gameId = "";
  /** The selected items, in the order they were picked. */
  private selection: string[] = [];
  /** Hidden on the canvas only (the eye in the list), per setup; forgotten when the window closes. */
  private readonly hiddenOnCanvas = new Map<string, Set<string>>();
  /** Undo and redo, per setup, while the page is open (layout-history.ts). */
  private readonly histories = new Map<string, LayoutHistory<ItemSnapshot>>();
  /** What the last Undo on a remove's toast did (layout-view.ts `undone`). */
  private undone: { step: number; ok: boolean } | null = null;
  private bounds: Rect | null = null;
  private covered = false;
  private notice: string | null = null;
  /** The note after Copy to…: what it did and the game it went to; forgotten when another setup is shown. */
  private copied: { gameId: string; text: string } | null = null;
  /** Where an item is while it is dragged, in canvas units. */
  private readonly dragging = new Map<string, Rect>();
  /** The `drop` of the last commit that had one, said back in the view (LayoutView.dropped). */
  private dropped: number | null = null;
  private picture: string | null = null;
  /** Take picture's work: one status, so a second click while one is taken does nothing and the page shows the button busy. */
  private pictureStatus: "idle" | "taking" = "idle";
  /** The shape each setup is previewed in, for this session. A preview only: saved positions never depend on it. */
  private readonly previews = new Map<string, string>();
  /** Picture work in the background (taking, choosing, loading, removing), so a test can wait for it. */
  private readonly pending = new Set<Promise<unknown>>();
  private pictureFor = "";
  private sentView = "";
  private idleTimer: ReturnType<typeof setInterval> | undefined;
  /** Whether the panel behind each item runs, as of the last look. */
  private running = new Map<string, boolean>();
  /** The live pages drawing a sample or none, told when the Samples switch is turned. */
  private readonly sampleLooks = new Set<() => void>();

  constructor(private readonly options: OverlayLayoutOptions<W>) {}

  /** The canvas window while the page is open. */
  get canvas(): W | null {
    return this.window;
  }

  get isOpen(): boolean {
    return this.window !== null;
  }

  /**
   * Shows the page on a setup, else on the running game's setup, else on All games while a game runs, else on Everywhere.
   * Already open, it only changes the setup it shows.
   */
  open(setupId?: string | null): void {
    const first = !this.window;
    if (setupId) this.switchTo(setupId);
    else if (first) this.switchTo(this.startSetup());
    if (this.window) {
      this.refresh();
      return;
    }
    this.hiddenOnCanvas.clear();
    this.histories.clear();
    this.undone = null;
    this.selection = [];
    this.notice = null;
    this.copied = null;
    this.sentView = "";
    this.window = this.options.openWindow({ closed: () => this.closed() });
    // A page's panel starts or stops publishing without telling the layout; looked at again every second.
    this.idleTimer = setInterval(() => this.refresh(), IDLE_CHECK_MS);
    this.refresh();
  }

  /** Shows another setup: what was selected or dragged in the one before is let go; what was done there can still be undone when it is shown again. */
  private switchTo(gameId: string): void {
    if (gameId === this.gameId) return;
    this.gameId = gameId;
    this.selection = [];
    this.notice = null;
    this.copied = null;
    this.dragging.clear();
  }


  /** The setup the page opens on: the running game's, else All games while a game runs, else Everywhere. */
  private startSetup(): string {
    const running = this.options.source.running();
    if (running.length === 0) return LAYOUT_EVERYWHERE;
    return running.find((id) => this.options.source.setups().includes(id)) ?? LAYOUT_ALL_GAMES;
  }

  /** The page was left (by the user, or Tavora is quitting). */
  private closed(): void {
    clearInterval(this.idleTimer);
    this.window = null;
    this.bounds = null;
    this.dragging.clear();
  }

  close(): void {
    const window = this.window;
    this.closed();
    window?.destroy();
  }

  // ── What is shown ───────────────────────────────────────────────────

  /** The setups: Everywhere, Outside games and All games, then the games that have one, in name order. */
  private games(): { id: string; name: string }[] {
    const list = this.options.source.setups().filter(isGameSetup).map((id) => ({ id, name: this.options.workspaces.name(id) ?? id })).sort((a, b) => a.name.localeCompare(b.name));
    return [
      { id: LAYOUT_EVERYWHERE, name: this.text("overlays.everywhere") },
      { id: LAYOUT_OUTSIDE_GAMES, name: this.text("overlays.outside") },
      { id: LAYOUT_ALL_GAMES, name: this.text("overlays.allGames") },
      ...list,
    ];
  }

  /** The games Copy to… lists, in name order: every game workspace but the setup shown, with the frames its own setup has. */
  private copyTargets(setupId: string): { id: string; name: string; frames: number }[] {
    return this.options.workspaces
      .games()
      .filter((game) => game.id !== setupId)
      .map((game) => ({ id: game.id, name: game.name, frames: this.itemsOf(game.id).length }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Every panel of every workspace, with why it can't go into the setup shown (if it can't). A panel that listed its things
   * (overlay.setSources) has them listed one by one: each is added on its own, the panel as a whole is not.
   */
  private sources(setupId: string, items: readonly LayoutItemInfo[], panels: readonly SourcePanel[]): LayoutSourceView[] {
    const inSetup = new Set(items.flatMap((info) => (info.ref.kind === "panel" ? [info.ref.instanceId] : [])));
    const full = items.length >= LIMITS.maxGameOverlays;
    return panels.map((panel) => {
      if (panel.sources) {
        const allowed = allowedIn(setupId, panel.workspaceId, panel.scope);
        const children = panel.sources.map((source): LayoutSourceChild => {
          const item = items.find((info) => info.ref.kind === "overlay" && sameSubject(info.ref.subject, panel, source.key));
          const block: SourceBlock | null = item ? "in-setup" : !allowed ? "game-only" : full ? "full" : null;
          return { key: source.key, name: source.name, group: source.group === true, item: item?.id ?? null, block };
        });
        const header: SourceBlock | null = children.some((child) => child.block === "in-setup") ? "in-setup" : children.some((child) => child.block === null) ? null : (children[0]?.block ?? "game-only");
        return { id: panel.instanceId, name: panel.name, moduleId: panel.moduleId, workspaceId: panel.workspaceId, from: panel.workspaceName, game: panel.scope === "game" ? panel.workspaceName : null, block: header, children };
      }
      const block: SourceBlock | null = inSetup.has(panel.instanceId)
        ? "in-setup"
        : !allowedIn(setupId, panel.workspaceId, panel.scope)
          ? "game-only"
          : !panel.inGame
            ? "not-in-game"
            : full
              ? "full"
              : null;
      return { id: panel.instanceId, name: panel.name, moduleId: panel.moduleId, workspaceId: panel.workspaceId, from: panel.workspaceName, game: panel.scope === "game" ? panel.workspaceName : null, block, children: null };
    });
  }

  /** What the panel behind an overlay told about it (overlay.setSources), when it did. */
  private sourceOf(info: LayoutItemInfo, panels: readonly SourcePanel[]): OverlaySource | undefined {
    if (info.ref.kind !== "overlay") return undefined;
    const subject = info.ref.subject;
    for (const panel of panels) {
      const found = panel.sources?.find((source) => sameSubject(subject, panel, source.key));
      if (found) return found;
    }
    return undefined;
  }

  /** The sample the panel behind an overlay listed for it (`OverlaySource.sample`), shown on the canvas while nothing is published. */
  private sampleOf(info: LayoutItemInfo, panels: readonly SourcePanel[]): JsonValue | undefined {
    return this.sourceOf(info, panels)?.sample;
  }

  /** The size of an overlay's content at 100 % when its frame follows it (its panel lists it with `grows`); null for any other frame. */
  private naturalOf(info: LayoutItemInfo, panels: readonly SourcePanel[]): Size | null {
    if (info.legacy) return null;
    const source = this.sourceOf(info, panels);
    return source?.grows && source.size ? { ...source.size } : null;
  }

  private text(key: MessageKey, params?: Record<string, string | number>): string {
    return translate(this.options.language(), key, params);
  }

  /** The setup shown: the one asked for if the picker has it, else All games (what shows over a game without its own). */
  private current(games: { id: string }[]): string {
    return games.some((game) => game.id === this.gameId) ? this.gameId : LAYOUT_ALL_GAMES;
  }

  /** The other setups an item may be moved to: the ones its workspace is allowed in (a game's own item only goes to that game's). */
  private moveTargets(info: LayoutItemInfo, setupId: string, games: readonly { id: string; name: string }[]): { id: string; name: string }[] {
    return games.filter((game) => game.id !== setupId && allowedIn(game.id, info.keyTarget.workspaceId, info.scope));
  }

  /** A game's setup takes the shape of the game's window; Everywhere, Outside games and All games the main screen's; "Preview as" can show another. */
  private shape(gameId: string): Shape {
    const seen = isGameSetup(gameId) ? this.options.source.seenSize(gameId) : undefined;
    const size = seen ?? this.screenSize();
    const real = canvasFor(size.width / size.height);
    const aspect = previewAspect(this.previews.get(gameId) ?? PREVIEW_DEFAULT, this.options.monitors());
    return { canvas: aspect === null ? real : canvasFor(aspect), real, gameHeight: size.height, seen: seen !== undefined };
  }

  /** The choices of "Preview as" for a setup, and the one in use (the default again when a monitor was unplugged). */
  private previewOf(gameId: string, shape: Shape): LayoutView["preview"] {
    const monitors = this.options.monitors();
    const own = ratioLabel(shape.real.width, shape.real.height);
    const drawn = (width: number, height: number) => [{ x: 0, y: 0, width, height }];
    const places = monitorPlaces(monitors);
    const options: LayoutPreviewOption[] = [
      {
        id: PREVIEW_DEFAULT,
        group: "current",
        label: shape.seen ? this.text("overlays.layout.previewWindow", { ratio: own }) : this.text("overlays.layout.previewScreen", { ratio: own }),
        screens: drawn(shape.real.width, shape.real.height),
      },
      ...PREVIEW_RATIOS.map((item) => ({ id: item.id, group: "shapes" as const, label: this.text(SHAPE_TEXT[item.id]), screens: drawn(item.aspect, 1) })),
      ...monitors.map((monitor, index) => {
        const place = places[index];
        const parts = [monitor.model, place ? this.text(PLACE_TEXT[place]) : undefined, monitor.primary ? this.text("overlays.layout.previewMain") : undefined, `${monitor.width}×${monitor.height}`];
        return {
          id: `${PREVIEW_MONITOR}${monitor.id}`,
          group: "monitors" as const,
          label: this.text("overlays.layout.previewMonitor", { n: index + 1, ratio: ratioLabel(monitor.width, monitor.height) }),
          description: parts.filter(Boolean).join(" · "),
          screens: monitors.map(({ x, y, width, height }) => ({ x, y, width, height })),
          active: index,
        };
      }),
    ];
    const choice = this.previews.get(gameId) ?? PREVIEW_DEFAULT;
    return { choice: options.some((option) => option.id === choice) ? choice : PREVIEW_DEFAULT, options };
  }

  private screenSize(): { width: number; height: number } {
    const { width, height } = this.options.screen();
    return width > 0 && height > 0 ? { width, height } : DEFAULT_GAME_SIZE;
  }

  /** The smallest size an item may have on the canvas: the 48 px of the game window, in canvas units. */
  private minimum(shape: Shape): number {
    return (MIN_OVERLAY_SIZE * REFERENCE_HEIGHT) / shape.gameHeight;
  }

  private itemsOf(gameId: string): LayoutItemInfo[] {
    return this.options.source.items(gameId);
  }

  /**
   * Where an item is on the canvas: one that is not converted yet (fractions of the window) the old way, on the canvas size.
   * In another preview shape it is converted on the real one first, so it is anchored like any other.
   */
  private placed(info: LayoutItemInfo, shape: Shape): Rect {
    const canvas = { x: 0, y: 0, ...shape.canvas };
    if (info.legacy && shape.canvas.width !== shape.real.width) return placeAnchored(this.rectOf(info, shape), canvas, this.minimum(shape));
    return placeItem(info, canvas, this.minimum(shape));
  }

  /** The item's position as an anchored rectangle on the canvas: what an undo step goes back to. */
  private rectOf(info: LayoutItemInfo, shape: Shape): AnchoredRect {
    if (!info.legacy) return info.rect;
    const canvas = { x: 0, y: 0, ...shape.real };
    return anchorOf(placeLegacy(info.legacy, canvas, this.minimum(shape)), canvas);
  }

  /** What the pages show now. */
  view(): LayoutView {
    const games = this.games();
    const gameId = this.current(games);
    const shape = this.shape(gameId);
    const infos = this.itemsOf(gameId);
    const panels = this.options.sources();
    const grid = this.options.source.grid();
    const samples = this.options.source.samples();
    // The game runs and its window was seen (the window in front at some look since it started), whichever window is in front now.
    const canTakePicture = isGameSetup(gameId) && this.options.source.handleOf(gameId) !== null;
    const rank = new Map(stackOrder(infos).map((info, index) => [info.id, index]));
    const items: LayoutItemView[] = infos.map((info) => {
      // Nothing published, but its panel listed a sample: the canvas shows that, marked, or says it is hidden (the Samples switch).
      const empty = info.source !== null && info.source.state() === null;
      const sample = empty && this.sampleOf(info, panels) !== undefined ? (samples ? "shown" : "hidden") : null;
      return {
        id: info.id,
        target: info.ref.kind === "panel" ? { kind: "panel", instanceId: info.ref.instanceId } : { kind: "overlay", ...info.ref.subject },
        keyTarget: { owner: info.keyTarget.owner, moduleId: info.keyTarget.moduleId, workspaceId: info.keyTarget.workspaceId, key: info.keyTarget.key },
        // A thing its panel listed goes by the name the panel gave it.
        name: this.sourceOf(info, panels)?.name ?? info.name,
        from: this.options.workspaces.name(info.keyTarget.workspaceId) ?? "",
        moduleId: info.moduleId,
        kind: info.ref.kind,
        moveTargets: this.moveTargets(info, gameId, games),
        rect: this.rectOf(info, shape),
        placed: this.dragging.get(info.id) ?? this.placed(info, shape),
        natural: this.naturalOf(info, panels),
        scale: info.scale ?? 1,
        min: info.min,
        mode: info.mode,
        opacity: info.opacity,
        hotkey: info.hotkey,
        live: info.source !== null,
        idle: !empty || sample ? null : this.running.get(info.id) === false ? "stopped" : "empty",
        sample,
        off: info.mode === "toggle" && !info.toggledOn,
        hiddenOnCanvas: this.hiddenIn(gameId).has(info.id),
        locked: info.locked,
        z: rank.get(info.id) ?? 0,
      };
    });
    const present = new Set(items.map((item) => item.id));
    const selected = this.selection.filter((id) => present.has(id));
    const history = this.history(gameId);
    return {
      games,
      sources: this.sources(gameId, infos, panels),
      copyTargets: this.copyTargets(gameId),
      limit: LIMITS.maxGameOverlays,
      gameId,
      canvas: shape.canvas,
      seen: shape.seen,
      preview: this.previewOf(gameId, shape),
      grid,
      samples,
      cell: gridCell(grid, REFERENCE_HEIGHT),
      minSize: this.minimum(shape),
      selection: selected.length === 1 ? selected[0]! : null,
      selected,
      items,
      toolbar: this.options.source.toolbar(),
      picture: this.pictureFor === gameId ? this.picture : null,
      canTakePicture,
      pictureHint: canTakePicture ? null : isGameSetup(gameId) && this.options.source.gameRunning(gameId) ? "switch" : "start",
      pictureStatus: this.pictureStatus,
      canUndo: history.canUndo,
      canRedo: history.canRedo,
      dropped: this.dropped,
      removals: this.removals(),
      undone: this.undone,
      enabled: this.options.settings.gameOverlays,
      notice: this.notice,
      copied: this.copied,
    };
  }

  /** The live pages of the items, placed on the canvas whose area in the window is `layer`. */
  private frames(view: LayoutView, layer: Rect): LayoutFrame[] {
    const scale = layer.height / REFERENCE_HEIGHT;
    const shape = this.shape(view.gameId);
    const infos = new Map(this.itemsOf(view.gameId).map((info) => [info.id, info]));
    const frames: LayoutFrame[] = [];
    // Back to front: the canvas stacks the live pages in this order.
    for (const item of [...view.items].sort((a, b) => a.z - b.z)) {
      const info = infos.get(item.id);
      if (!info?.source || !item.live) continue;
      frames.push({
        id: item.id,
        // An overlay's page gets its sample here while nothing is published (and Samples is on); never over the game or in OBS.
        source:
          info.ref.kind === "overlay"
            ? sampledSource(info.source, () => (this.options.source.samples() ? this.sampleOf(info, this.options.sources()) : undefined), (look) => {
                this.sampleLooks.add(look);
                return () => this.sampleLooks.delete(look);
              })
            : info.source,
        bounds: edgesToBounds(layer, item.placed, scale),
        // The content has its natural size in a game window of 1080 pixels' height, and the canvas shows that window smaller or bigger.
        zoom: (contentScale(shape.gameHeight) * layer.height) / shape.gameHeight,
        opacity: (item.opacity / 100) * (item.off ? 0.5 : 1),
        visible: !item.hiddenOnCanvas,
      });
    }
    return frames;
  }

  /** Looks at everything again and tells the window; called whenever something the layout shows may have changed. */
  refresh(): void {
    const window = this.window;
    if (!window) return;
    const games = this.games();
    const gameId = this.current(games);
    if (gameId) this.switchTo(gameId);
    // A setup that was deleted (on this page, on the rail, or with its workspace) takes the undo steps and eye marks the page
    // kept for it along. The Undo of its delete brings the setup back (frames, places, settings), and a new setup with its
    // name starts with a clean page history.
    const known = new Set(games.map((game) => game.id));
    for (const id of [...this.histories.keys()]) if (!known.has(id)) this.histories.delete(id);
    for (const id of [...this.hiddenOnCanvas.keys()]) if (!known.has(id)) this.hiddenOnCanvas.delete(id);
    if (this.pictureFor !== gameId) {
      this.pictureFor = gameId;
      this.picture = null;
      this.track(this.loadPicture(gameId));
    }
    const shown = this.itemsOf(this.gameId);
    // Panels that can show over a game run too while the page is open, so what they list (overlay.setSources) is known.
    const listed = this.options.sources().filter((panel) => panel.inGame && !shown.some((info) => (info.ref.kind === "panel" ? info.ref.instanceId === panel.instanceId : info.keyTarget.workspaceId === panel.workspaceId && info.moduleId === panel.moduleId)));
    const runs = this.options.keepRunning([
      ...shown.map((info) => ({ workspaceId: info.keyTarget.workspaceId, moduleId: info.moduleId, instanceId: info.ref.kind === "panel" ? info.ref.instanceId : null, key: info.ref.kind === "panel" ? null : info.keyTarget.key })),
      ...listed.map((panel) => ({ workspaceId: panel.workspaceId, moduleId: panel.moduleId, instanceId: panel.instanceId })),
    ]);
    this.running = new Map(shown.map((info, index) => [info.id, runs[index] ?? false]));
    const view = this.view();
    // An item that went is shown again when it comes back (an undo step brings back whether it was hidden).
    const present = new Set(view.items.map((item) => item.id));
    const hidden = this.hiddenIn(gameId);
    for (const id of [...hidden]) if (!present.has(id)) hidden.delete(id);
    const text = JSON.stringify(view);
    if (text !== this.sentView) {
      this.sentView = text;
      window.send(view);
    }
    window.place(this.bounds ? this.frames(view, this.bounds) : [], this.bounds, this.covered);
  }

  private track(work: Promise<unknown>): void {
    const done = work.then(
      () => void this.pending.delete(done),
      () => void this.pending.delete(done),
    );
    this.pending.add(done);
  }

  /** Resolves once the picture work started so far, and what it started in turn, has finished. */
  async settled(): Promise<void> {
    while (this.pending.size > 0) await Promise.all([...this.pending]);
  }

  private async loadPicture(gameId: string): Promise<void> {
    const address = await this.options.pictures.address(gameId);
    if (this.pictureFor !== gameId) return;
    this.picture = address;
    this.sentView = "";
    this.refresh();
  }

  // ── What the pages ask ──────────────────────────────────────────────

  /** `fromShell`: the message comes from the page with the list (the other page is the layer on the canvas). */
  handle(message: LayoutMessage, fromShell: boolean): void {
    if (!this.window) return;
    switch (message.type) {
      case "done":
        if (fromShell) this.options.leave();
        return;
      case "game":
        if (!fromShell || message.gameId === this.gameId) return;
        this.switchTo(message.gameId);
        break;
      case "add-source":
        if (!fromShell) return;
        this.addSource(message.id, message.key);
        break;
      case "copy-setup":
        // The layer (a frame's menu and toolbar) may copy the frames it names; the whole setup is the list page's.
        if (!fromShell && !message.ids) return;
        this.copySetup(message.to, message.mode, message.ids);
        break;
      case "move":
        // From the frame's menu on the canvas too: it names one item, and only a setup it may go to is taken.
        this.moveItem(message.id, message.to);
        break;
      case "grid":
        this.options.source.setGrid(message.grid);
        break;
      case "samples":
        this.options.source.setSamples(message.show);
        for (const look of this.sampleLooks) look();
        break;
      case "preview":
        if (!fromShell || !this.setPreview(message.choice)) return;
        break;
      case "select":
        this.selection = "ids" in message ? [...message.ids] : message.id === null ? [] : [message.id];
        break;
      case "bounds":
        if (!fromShell) return;
        this.bounds = message.bounds && message.bounds.width > 0 && message.bounds.height > 0 ? message.bounds : null;
        break;
      case "cover":
        if (!fromShell) return;
        this.covered = message.covered;
        break;
      case "drag":
        for (const { id, rect } of rectsOf(message)) if (!this.info(id)?.locked) this.dragging.set(id, this.fit(rect));
        // Only the live pages follow; the pages draw the drag themselves.
        this.placeOnly();
        return;
      case "commit": {
        const rects = rectsOf(message);
        for (const { id } of rects) this.dragging.delete(id);
        if (message.drop !== undefined) this.dropped = message.drop;
        this.commit(rects);
        break;
      }
      case "undo":
        this.step("before");
        break;
      case "undo-removal":
        this.undoRemoval(message.step);
        break;
      case "redo":
        this.step("after");
        break;
      case "drag-end":
        // The drag stopped without a drop (the pointer was lost, the window lost the focus, the page was loaded again).
        this.dragging.clear();
        break;
      case "canvas-hidden":
        this.hideOnCanvas(idsOf(message), message.hidden);
        break;
      case "reset":
        this.resetPosition(idsOf(message));
        break;
      case "reset-size":
        this.resetSize(idsOf(message));
        break;
      case "remove":
        this.removeItems(idsOf(message));
        break;
      case "arrange":
        this.arrangeItems(idsOf(message), message.to);
        break;
      case "align":
        this.alignItems(idsOf(message), message.edge);
        break;
      case "lock":
        this.lockItems(idsOf(message), message.locked);
        break;
      case "toolbar":
        this.options.source.setToolbar({ ...(message.show !== undefined ? { show: message.show } : {}), ...(message.buttons !== undefined ? { buttons: message.buttons as ToolbarSetting["buttons"] } : {}) });
        break;
      case "set":
        this.setItems(message.ids, message.change);
        break;
      case "settings": {
        const info = this.info(message.id);
        if (info) this.options.openSettings({ workspaceId: info.keyTarget.workspaceId, moduleId: info.moduleId, instanceId: info.ref.kind === "panel" ? info.ref.instanceId : null, key: info.ref.kind === "overlay" ? info.ref.subject.key : null });
        return;
      }
      case "key": {
        // The layer can't open the key dialog itself (host actions are the main window's), so both pages ask here.
        const info = this.info(message.id);
        if (info) this.options.askKey(info.keyTarget);
        return;
      }
      case "menu":
        if (!fromShell) this.window.growLayer(message.open);
        return;
      case "take-picture":
        if (!fromShell) return;
        this.track(this.takePicture());
        return;
      case "choose-picture":
        if (!fromShell) return;
        this.track(this.choosePicture());
        return;
      case "dismiss-notice":
        this.notice = null;
        this.copied = null;
        break;
    }
    this.refresh();
  }

  /** "Preview as": the setup shown is drawn in another shape from now on (this session); false when the choice isn't one of its choices. */
  private setPreview(choice: string): boolean {
    const gameId = this.current(this.games());
    if (!this.previewOf(gameId, this.shape(gameId)).options.some((option) => option.id === choice)) return false;
    if (choice === PREVIEW_DEFAULT) this.previews.delete(gameId);
    else this.previews.set(gameId, choice);
    // An item dragged in the old shape is let go; nothing was moved.
    this.dragging.clear();
    return true;
  }

  /**
   * A panel from the Sources goes into the setup shown, if it may, and is selected; with a `key`, one thing the panel listed
   * (a panel that listed some can't be added as a whole). A new frame starts at the size its panel said it needs, in a free place.
   */
  private addSource(instanceId: string, key?: string): void {
    const setupId = this.current(this.games());
    const infos = this.itemsOf(setupId);
    const panels = this.options.sources();
    const view = this.sources(setupId, infos, panels).find((source) => source.id === instanceId);
    const panel = panels.find((source) => source.instanceId === instanceId);
    if (!view || !panel) return;
    if (view.children !== null || key !== undefined) {
      const child = view.children?.find((one) => one.key === key);
      if (!child) return;
      if (child.item) {
        this.selection = [child.item];
        return;
      }
      if (child.block !== null) {
        if (child.block === "full") this.say("overlays.full");
        return;
      }
      const subject = { owner: panel.owner, moduleId: panel.moduleId, workspaceId: panel.workspaceId, key: child.key };
      const added = this.options.source.addOverlay(setupId, subject);
      if (added === "full") this.say("overlays.full");
      else if (added === "added") {
        const info = this.itemsOf(setupId).find((one) => one.ref.kind === "overlay" && sameSubject(one.ref.subject, panel, subject.key));
        if (info) {
          this.fitNew(setupId, info, panel.sources?.find((source) => source.key === subject.key));
          this.added(setupId, info.id);
        }
      }
      return;
    }
    if (view.block !== null) {
      if (view.block === "full") this.say("overlays.full");
      return;
    }
    const added = this.options.source.addPanel(setupId, { owner: panel.owner, moduleId: panel.moduleId, workspaceId: panel.workspaceId, instanceId });
    if (added === "full") this.say("overlays.full");
    else if (added === "added") this.added(setupId, panelWindowId(instanceId));
  }

  /** A frame just added is selected, and adding it is one step to undo. */
  private added(setupId: string, id: string): void {
    this.selection = [id];
    this.history(setupId).record([{ setupId, id, before: null, after: this.snapshot(setupId, id) }]);
  }

  /** The size an overlay needs on the canvas (what its panel said, with room around it), on the grid and never below the smallest size; null when the panel said nothing. */
  private fitSize(source: OverlaySource | undefined, shape: Shape, minimum: Minimum): { width: number; height: number } | null {
    if (!source?.size) return null;
    // A frame that follows its content is exactly as big as it at 100 %: off the grid, or the content would be drawn bigger.
    if (source.grows) {
      const size = contentFrameSize(source.size, 1, this.minimum(shape));
      return { width: Math.min(shape.canvas.width, size.width), height: Math.min(shape.canvas.height, size.height) };
    }
    const cell = gridCell(this.options.source.grid(), REFERENCE_HEIGHT);
    const snap = (value: number) => (cell > 0 ? Math.ceil(value / cell) * cell : Math.round(value));
    const min = this.minimum(shape);
    const needed = atLeast({ width: snap(source.size.width + 2 * FIT_PADDING), height: snap(source.size.height + 2 * FIT_PADDING) }, minimum);
    return { width: Math.min(shape.canvas.width, Math.max(min, needed.width)), height: Math.min(shape.canvas.height, Math.max(min, needed.height)) };
  }

  /** A frame just added gets the size its content needs and the first place where it covers no other frame. */
  private fitNew(setupId: string, info: LayoutItemInfo, source: OverlaySource | undefined): void {
    // A new frame is placed in the shape the setup really has, whatever "Preview as" shows: it must start inside the real window.
    const shape = { ...this.shape(setupId), canvas: this.shape(setupId).real };
    const size = this.fitSize(source, shape, info.min);
    if (!size) return;
    const others = this.itemsOf(setupId)
      .filter((one) => one.id !== info.id)
      .map((one) => this.placed(one, shape));
    const at = freeSpot(size, shape.canvas, others, gridCell(this.options.source.grid(), REFERENCE_HEIGHT));
    this.options.source.setRect(setupId, info.ref, anchorOf({ ...at, ...size }, { x: 0, y: 0, ...shape.canvas }), source?.grows === undefined ? undefined : 1);
  }

  // ── Undo ────────────────────────────────────────────────────────────

  /** The undo history of a setup (made when first needed). */
  private history(setupId: string): LayoutHistory<ItemSnapshot> {
    let history = this.histories.get(setupId);
    if (!history) {
      history = new LayoutHistory<ItemSnapshot>({ read: (setup, id) => this.snapshot(setup, id), write: (part, to) => this.restore(part, to), same: sameSnapshot, make: (setup) => this.makeSetup(setup), drop: (setup) => this.options.source.dropSetup(setup) });
      this.histories.set(setupId, history);
    }
    return history;
  }

  /** Redo of a copy that made a game's setup: an empty one again. */
  private makeSetup(setupId: string): "made" | "there" | "no" {
    if (this.options.source.setups().includes(setupId)) return "there";
    return this.options.source.makeSetup(setupId) ? "made" : "no";
  }

  /** The items hidden on the canvas in a setup. */
  private hiddenIn(setupId: string): Set<string> {
    let hidden = this.hiddenOnCanvas.get(setupId);
    if (!hidden) {
      hidden = new Set();
      this.hiddenOnCanvas.set(setupId, hidden);
    }
    return hidden;
  }

  /** An item as the setup has it now, whole, or null when it isn't there. */
  private snapshot(setupId: string, id: string): ItemSnapshot | null {
    const info = this.itemsOf(setupId).find((one) => one.id === id);
    const state = info ? this.options.source.state(setupId, info.ref) : null;
    return info && state ? { ref: info.ref, state, hidden: this.hiddenIn(setupId).has(id) } : null;
  }

  /** Undo and redo: makes the item in the part's setup what `to` says. */
  private restore(part: Part<ItemSnapshot>, to: ItemSnapshot | null): boolean {
    const ref = (part.before ?? part.after)!.ref;
    // A game's setup that was deleted stays deleted: a step of the page never makes it again (only its own Undo does).
    if (to !== null && isGameSetup(part.setupId) && !this.options.source.setups().includes(part.setupId)) return false;
    const now = this.snapshot(part.setupId, part.id);
    // Only hidden or shown on the canvas: nothing saved to change.
    const same = to !== null && now !== null && sameItem(now.state.item, to.state.item);
    if (!same && !this.options.source.put(part.setupId, ref, to?.state ?? null)) return false;
    if (to?.hidden) this.hiddenIn(part.setupId).add(part.id);
    else this.hiddenIn(part.setupId).delete(part.id);
    return true;
  }

  /** Does what the user asked to the items `ids` of the setup shown (and of `alsoIn`), and keeps it as one undo step. */
  private record(ids: readonly string[], run: () => void, alsoIn: readonly string[] = [], tag?: string): void {
    const setupId = this.current(this.games());
    const targets = [setupId, ...alsoIn].flatMap((setup) => ids.map((id) => ({ setupId: setup, id })));
    const before = targets.map((target) => this.snapshot(target.setupId, target.id));
    run();
    this.history(setupId).record(
      targets.map((target, index) => ({ ...target, before: before[index]!, after: this.snapshot(target.setupId, target.id) })),
      tag,
    );
  }

  /**
   * The removes that can still be undone, from every setup, newest last (at most a few: the page offers Undo on a toast
   * for each new one). One taken back by Ctrl+Z, or dropped because its frames changed, leaves the list.
   */
  private removals(): { step: number; count: number }[] {
    // A deleted setup has no frames to take back: its removes leave the list (its toasts go without a word).
    const known = new Set(this.options.source.setups());
    return [...this.histories]
      .filter(([setupId]) => known.has(setupId))
      .flatMap(([, history]) => history.steps("remove"))
      .sort((a, b) => a.id - b.id)
      .slice(-MAX_REMOVALS)
      .map((step) => ({ step: step.id, count: step.parts.length }));
  }

  /**
   * The Undo on a remove's toast: that remove only, in the setup it was made in (the page may show another one by now);
   * changes made after it stay. When the setup shown is that one, the frames that came back are selected.
   */
  private undoRemoval(stepId: number): void {
    for (const [setupId, history] of this.histories) {
      if (!history.steps("remove").some((step) => step.id === stepId)) continue;
      const step = history.undoStep(stepId);
      this.undone = { step: stepId, ok: step !== null };
      if (step && setupId === this.current(this.games())) this.selection = step.parts.map((part) => part.id);
      return;
    }
    this.undone = { step: stepId, ok: false };
  }

  /**
   * Ctrl+Z and Ctrl+Y: the newest step of the setup shown is taken back or done again, and what it touched is selected. A
   * step whose items changed since (moved in the game, say) is not put back over that: it is dropped and the one before it
   * is tried.
   */
  private step(side: "before" | "after"): void {
    const setupId = this.current(this.games());
    const history = this.history(setupId);
    const step = side === "before" ? history.undo() : history.redo();
    // The note about a copy goes with the setup that copy made.
    if (this.copied && !this.options.source.setups().includes(this.copied.gameId)) this.copied = null;
    if (step) this.selection = step.parts.filter((part) => part.setupId === setupId && part[side] !== null).map((part) => part.id);
  }

  // ── What the user does to the frames ────────────────────────────────

  /** The items of the setup shown with these ids, in that order. */
  private infos(ids: readonly string[]): LayoutItemInfo[] {
    const items = this.itemsOf(this.current(this.games()));
    return ids.flatMap((id) => items.filter((info) => info.id === id));
  }

  /** Del and the toolbar's Remove: the items leave the setup shown (not the others), and nothing is selected any more. */
  private removeItems(ids: readonly string[]): void {
    const infos = this.infos(ids);
    if (!infos.length) return;
    const setupId = this.current(this.games());
    this.record(
      infos.map((info) => info.id),
      () => {
        for (const info of infos) this.options.source.remove(setupId, info.ref);
      },
      [],
      "remove",
    );
    this.selection = [];
  }

  /** The eye: the items are hidden on the canvas only, or shown again. */
  private hideOnCanvas(ids: readonly string[], hidden: boolean): void {
    const infos = this.infos(ids);
    if (!infos.length) return;
    const set = this.hiddenIn(this.current(this.games()));
    this.record(
      infos.map((info) => info.id),
      () => {
        for (const info of infos) {
          if (hidden) set.add(info.id);
          else set.delete(info.id);
        }
      },
    );
  }

  /** The Settings box: Show or Opacity for each item, in the setup shown. */
  private setItems(ids: readonly string[], change: LayoutItemChange): void {
    const infos = this.infos(ids);
    if (!infos.length) return;
    const setupId = this.current(this.games());
    this.record(
      infos.map((info) => info.id),
      () => {
        for (const info of infos) {
          if (info.ref.kind === "panel") this.options.source.setPanel(setupId, info.ref.instanceId, change);
          else this.options.source.setOverlay(setupId, info.ref.subject, change);
        }
      },
    );
  }

  /** Copy to…: the frames of the setup shown (with `ids`, only those) go into a game's setup, and a note says what went and what could not. */
  private copySetup(to: string, mode: "replace" | "add", only?: readonly string[]): void {
    const from = this.current(this.games());
    const target = this.copyTargets(from).find((game) => game.id === to);
    if (!target) return;
    const ids = () => this.itemsOf(to).map((info) => info.id);
    const before = new Map(ids().map((id) => [id, this.snapshot(to, id)]));
    const had = this.options.source.setups().includes(to);
    const outcome = this.options.source.copy(from, to, mode, only && this.infos(only).map((info) => info.ref));
    const made = !had && this.options.source.setups().includes(to) ? to : undefined;
    // One undo step in the setup shown puts the other game's setup back as it was.
    const touched = [...new Set([...before.keys(), ...ids()])];
    this.history(from).record(touched.map((id) => ({ setupId: to, id, before: before.get(id) ?? null, after: this.snapshot(to, id) })), undefined, made);
    if (!outcome) {
      this.copied = null;
      return this.say("overlays.copy.nothing");
    }
    const skips = this.skipText(outcome.skipped);
    if (outcome.copied === 0) {
      this.copied = null;
      this.notice = [this.text("overlays.copy.none"), skips].filter(Boolean).join(" ");
    } else {
      this.notice = null;
      const name = target.name;
      this.copied = { gameId: to, text: skips ? `${translate(this.options.language(), "overlays.copy.copied", { count: outcome.copied, game: name })} ${skips}` : translate(this.options.language(), "overlays.copy.copiedTo", { game: name }) };
    }
    this.sentView = "";
    this.refresh();
  }

  /** The sentences about what a copy left out: frames that only work in one game, ones that can't show over a game, ones already there, ones that did not fit. */
  private skipText(skipped: readonly { reason: "game-only" | "not-in-game" | "exists" | "full"; workspaceId: string }[]): string {
    const language = this.options.language();
    const count = (reason: string) => skipped.filter((item) => item.reason === reason);
    const sentences: string[] = [];
    const only = count("game-only");
    if (only.length > 0) {
      const games = new Set(only.map((item) => item.workspaceId));
      const game = games.size === 1 ? (this.options.workspaces.name([...games][0]!) ?? "") : "";
      sentences.push(translate(language, game ? "overlays.copy.skipGame" : "overlays.copy.skipGames", { count: only.length, game }));
    }
    for (const [reason, key] of [["not-in-game", "overlays.copy.skipNotInGame"], ["exists", "overlays.copy.skipExists"], ["full", "overlays.copy.skipFull"]] as const) {
      const found = count(reason).length;
      if (found > 0) sentences.push(translate(language, key, { count: found, max: LIMITS.maxGameOverlays }));
    }
    return sentences.join(" ");
  }

  /** Move to…: the item goes to another setup, if its workspace may be there, with its place and settings. */
  private moveItem(id: string, to: string): void {
    const games = this.games();
    const setupId = this.current(games);
    const info = this.info(id);
    if (!info || !this.moveTargets(info, setupId, games).some((game) => game.id === to)) return;
    const result: { moved: ReturnType<LayoutSource["move"]> } = { moved: "missing" };
    this.record([id], () => (result.moved = this.options.source.move(info.ref, setupId, to)), [to]);
    const moved = result.moved;
    if (moved === "full") this.say("overlays.full");
    else if (moved === "added" || moved === "exists") this.selection = [];
  }

  /** Moves the live pages to the dragged rectangles without a new view. */
  private placeOnly(): void {
    if (!this.window || !this.bounds) return;
    this.window.place(this.frames(this.view(), this.bounds), this.bounds, this.covered);
  }

  private info(id: string): LayoutItemInfo | undefined {
    return this.itemsOf(this.current(this.games())).find((info) => info.id === id);
  }

  /** A rectangle from the canvas, kept on it and not smaller than `floor`, else the smallest size. */
  private fit(rect: Rect, floor?: Size): Rect {
    const shape = this.shape(this.current(this.games()));
    const min = this.minimum(shape);
    const width = Math.min(shape.canvas.width, Math.max(floor?.width ?? min, Math.round(rect.width)));
    const height = Math.min(shape.canvas.height, Math.max(floor?.height ?? min, Math.round(rect.height)));
    return {
      x: Math.min(shape.canvas.width - width, Math.max(0, Math.round(rect.x))),
      y: Math.min(shape.canvas.height - height, Math.max(0, Math.round(rect.y))),
      width,
      height,
    };
  }

  /**
   * Items were dropped (canvas units), one undo step for all. One alone is anchored to its nearest edges; several moved
   * together keep their own anchors, so each stays tied to the edge it was.
   */
  private commit(rects: readonly PlacedRect[]): void {
    const shape = this.shape(this.current(this.games()));
    const canvas = { x: 0, y: 0, ...shape.canvas };
    const moves: Move[] = [];
    const panels = this.options.sources();
    for (const { id, rect } of rects) {
      const info = this.info(id);
      // A locked frame stays where it is.
      if (!info || info.locked) continue;
      const now = this.placed(info, shape);
      let fitted = this.fit(rect, resizeFloor(info.min, now, this.minimum(shape)));
      // Dropped where it already is: nothing to keep, and no rounding of its place.
      if (fitted.x === now.x && fitted.y === now.y && fitted.width === now.width && fitted.height === now.height) continue;
      const before = this.rectOf(info, shape);
      // A frame that follows its content: the drag sets its scale, and it keeps the content's shape.
      const natural = this.naturalOf(info, panels);
      if (natural && (fitted.width !== now.width || fitted.height !== now.height)) {
        const resized = resizeContentRect(now, fitted, natural, info.scale ?? 1, 1, this.minimum(shape));
        fitted = this.fit(resized.rect);
        moves.push({ info, next: anchorOf(fitted, canvas), scale: resized.scale });
        continue;
      }
      const next = rects.length > 1 ? anchorIn(fitted, canvas, before.h, before.v) : anchorOf(fitted, canvas);
      if (!sameRect(next, before)) moves.push({ info, next });
    }
    this.change(moves);
  }

  /** Reset position: back to the corner where a new item starts, at the size each has. */
  private resetPosition(ids: readonly string[]): void {
    const shape = this.shape(this.current(this.games()));
    this.change(
      this.infos(ids).filter((info) => !info.locked).map((info) => {
        const before = this.rectOf(info, shape);
        return { info, next: { ...before, h: DEFAULT_RECT.h, v: DEFAULT_RECT.v, x: DEFAULT_RECT.x, y: DEFAULT_RECT.y } };
      }),
    );
  }

  /** Reset size: the size a new item of its kind gets (an overlay's from its module, a panel's from its viewport), where it is. */
  private resetSize(ids: readonly string[]): void {
    const gameId = this.current(this.games());
    const shape = this.shape(gameId);
    const panels = this.options.sources();
    this.change(
      this.infos(ids).filter((info) => !info.locked).map((info) => {
        const before = this.rectOf(info, shape);
        // An overlay whose panel said what it needs goes back to that, where it is; one that follows its content to 100 %.
        const source = this.sourceOf(info, panels);
        const need = this.fitSize(source, shape, info.min);
        if (need) {
          const placed = this.placed(info, shape);
          const next = anchorOf(this.fit({ x: placed.x, y: placed.y, ...need }), { x: 0, y: 0, ...shape.canvas });
          return source?.grows && !info.legacy ? { info, next, scale: 1 } : { info, next };
        }
        // The size is in units of the window's height: it is worked out on the game's window, else the main screen.
        const size = this.options.source.seenSize(gameId) ?? this.screenSize();
        return { info, next: { ...before, ...this.options.source.startSize(info.ref, size) } };
      }),
    );
  }

  /** Arrange: the frames move in the stacking order of the setup shown, one undo step; nothing is kept when the order stays. */
  private arrangeItems(ids: readonly string[], to: ArrangeTo): void {
    const setupId = this.current(this.games());
    const infos = this.itemsOf(setupId);
    const moving = this.infos(ids).map((info) => info.id);
    if (!moving.length) return;
    const order = stackOrder(infos).map((info) => info.id);
    const next = arrange(order, moving, to);
    if (next.every((id, index) => id === order[index])) return;
    this.record(
      infos.map((info) => info.id),
      () => {
        next.forEach((id, index) => {
          const info = infos.find((one) => one.id === id)!;
          if (info.z !== index) this.options.source.setFlags(setupId, info.ref, { z: index });
        });
      },
    );
  }

  /** Align on screen: each frame goes against that side (or the middle) of the canvas; locked ones stay. */
  private alignItems(ids: readonly string[], edge: AlignEdge): void {
    const shape = this.shape(this.current(this.games()));
    const canvas = { x: 0, y: 0, ...shape.canvas };
    this.change(
      this.infos(ids)
        .filter((info) => !info.locked)
        .flatMap((info) => {
          const now = this.placed(info, shape);
          const fitted = this.fit(alignRect(now, shape.canvas, edge));
          return fitted.x === now.x && fitted.y === now.y ? [] : [{ info, next: anchorOf(fitted, canvas) }];
        }),
    );
  }

  /** Lock position on or off, one undo step. */
  private lockItems(ids: readonly string[], locked: boolean): void {
    const infos = this.infos(ids).filter((info) => info.locked !== locked);
    if (!infos.length) return;
    const setupId = this.current(this.games());
    this.record(
      infos.map((info) => info.id),
      () => {
        for (const info of infos) this.options.source.setFlags(setupId, info.ref, { locked });
      },
    );
  }

  /** Keeps the new positions of the items in the setup shown, where they differ, as one undo step. */
  private change(moves: readonly Move[]): void {
    const shape = this.shape(this.current(this.games()));
    const changed = moves.filter((move) => !sameRect(this.rectOf(move.info, shape), move.next) || (move.scale !== undefined && move.scale !== (move.info.scale ?? 1)));
    if (!changed.length) return;
    const setupId = this.current(this.games());
    this.record(
      changed.map((move) => move.info.id),
      () => {
        for (const move of changed) this.options.source.setRect(setupId, move.info.ref, move.next, move.scale);
      },
    );
  }

  // ── The game's picture ──────────────────────────────────────────────

  private async takePicture(): Promise<void> {
    if (this.pictureStatus === "taking") return;
    const gameId = this.gameId;
    const handle = isGameSetup(gameId) ? this.options.source.handleOf(gameId) : null;
    if (!handle) return this.say("overlays.layout.noGame");
    const seen = this.options.source.seenSize(gameId);
    // The window's own size when it was seen, else the main screen's: the shape the canvas has.
    const known = seen ?? this.screenSize();
    const size = captureSize(known.width, known.height);
    // The page shows the button busy from here until the picture is kept or it failed, whichever way it goes.
    this.pictureStatus = "taking";
    this.sentView = "";
    this.refresh();
    try {
      let png: Buffer | null = null;
      try {
        png = await this.options.capture(handle, size);
      } catch {
        png = null;
      }
      // The game's window is not there (closed, minimized) or gave no picture.
      if (!png) return this.say("overlays.layout.pictureFailed");
      await this.keep(gameId, png);
    } finally {
      this.pictureStatus = "idle";
      this.sentView = "";
      this.refresh();
    }
  }

  private async choosePicture(): Promise<void> {
    const gameId = this.gameId;
    const picked = await this.options.choose();
    if (picked === "cancelled") return;
    if (picked === "bad") return this.say("overlays.layout.badPicture");
    await this.keep(gameId, picked);
  }

  private async keep(gameId: string, png: Buffer): Promise<void> {
    const result = await this.options.pictures.save(gameId, png);
    if (result !== "saved") return this.say(result === "too-big" ? "overlays.layout.bigPicture" : "overlays.layout.badPicture");
    this.notice = null;
    await this.loadPicture(gameId);
  }

  private say(key: MessageKey): void {
    this.notice = this.text(key);
    this.sentView = "";
    this.refresh();
  }

  /**
   * The user removed the picture of the setup shown. Answers with how to put it back (for Undo), or null when there was
   * none; that says false once the setup has a picture again or its workspace left the library since.
   */
  async removePicture(): Promise<(() => Promise<boolean>) | null> {
    const gameId = this.gameId;
    // Noted before the first wait, so a workspace that leaves meanwhile cancels this Undo too.
    const removal = { gameId };
    this.removedPictures.add(removal);
    const png = await this.options.pictures.read(gameId);
    await this.options.pictures.remove(gameId);
    await this.loadPicture(gameId);
    if (!png) {
      this.removedPictures.delete(removal);
      return null;
    }
    return async () => {
      if ((await this.options.pictures.has(gameId)) || !this.removedPictures.delete(removal)) return false;
      const saved = (await this.options.pictures.save(gameId, png)) === "saved";
      await this.loadPicture(gameId);
      return saved;
    };
  }

  /** Removed pictures that Undo may still bring back. */
  private readonly removedPictures = new Set<{ gameId: string }>();

  /** A workspace left the library: the picture of its game goes. */
  forgetWorkspace(workspaceId: string): void {
    // Only the Undos open now: the id may be given out again, and a later removal under it can be undone.
    for (const removal of this.removedPictures) if (removal.gameId === workspaceId) this.removedPictures.delete(removal);
    this.track(this.options.pictures.remove(workspaceId));
  }
}
