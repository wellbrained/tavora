// The Stream Deck keys Tavora knows (stream-deck.json in the data folder, this PC's own: never in the cloud copy or a
// backup, as device ids belong to this PC): every Tavora key the plugin has shown, on which device, where and on which
// page, and what it does everywhere and per game. Elgato's app can't tell the plugin a page's or profile's name, nor
// that a key was deleted, so a key stays until the user forgets it; its page is the keys seen together with it.
import path from "node:path";
import { isRecord } from "../shared/is-record";
import type { DeckDevice, DeckKey } from "../shared/stream-deck-protocol";
import { SAVED_FILES, SavedFile } from "./saved-file";

export const STREAM_DECK_FILE = "stream-deck.json";

/** Most keys kept; the oldest seen go first. */
export const MAX_SAVED_KEYS = 400;
/** Most games one key has an action for. */
export const MAX_KEY_GAMES = 100;

/** What a key does: one of the hotkey actions (hotkeys.ts, game-overlays.ts), or opening Tavora. */
export type DeckAction =
  | { type: "start-stop" }
  | { type: "layer" }
  | { type: "open" }
  /** Shows or hides one game overlay or panel that is on a key ($overlay): its module, workspace and key or panel. */
  | { type: "overlay"; owner: string; moduleId: string; workspaceId: string; target: string }
  /** One of a module's manifest actions on one of its targets, in the workspace it was set for. */
  | { type: "module"; owner: string; moduleId: string; workspaceId: string; action: string; target: string; label: string };

export interface SavedKey {
  id: string;
  device: string;
  column: number;
  row: number;
  /** The keys seen together: a page in Stream Deck's app (its name can't be known). */
  page: string;
  /** When the key last showed on its device. */
  seenAt: number;
  everywhere: DeckAction | null;
  /** By workspace id. */
  games: Record<string, DeckAction>;
}

/** A device as last seen, so a key on one that isn't plugged in can still be shown. */
export type SavedDevice = Omit<DeckDevice, "connected">;

const text = (value: unknown, max = 200): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
const cell = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 15;

export function readAction(value: unknown): DeckAction | null {
  if (!isRecord(value)) return null;
  switch (value.type) {
    case "start-stop":
    case "layer":
    case "open":
      return { type: value.type };
    case "overlay":
      return text(value.owner) && text(value.moduleId) && text(value.workspaceId) && text(value.target)
        ? { type: "overlay", owner: value.owner, moduleId: value.moduleId, workspaceId: value.workspaceId, target: value.target }
        : null;
    case "module":
      return text(value.owner) && text(value.moduleId) && text(value.workspaceId) && text(value.action) && text(value.target) && typeof value.label === "string" && value.label.length <= 200
        ? { type: "module", owner: value.owner, moduleId: value.moduleId, workspaceId: value.workspaceId, action: value.action, target: value.target, label: value.label }
        : null;
    default:
      return null;
  }
}

function readKey(value: unknown): SavedKey | null {
  if (!isRecord(value) || !text(value.id, 64) || !text(value.device, 128) || !cell(value.column) || !cell(value.row) || !text(value.page, 64)) return null;
  const games: Record<string, DeckAction> = {};
  if (isRecord(value.games)) {
    for (const [workspaceId, saved] of Object.entries(value.games).slice(0, MAX_KEY_GAMES)) {
      const action = readAction(saved);
      if (action && text(workspaceId)) games[workspaceId] = action;
    }
  }
  return {
    id: value.id,
    device: value.device,
    column: value.column,
    row: value.row,
    page: value.page,
    seenAt: typeof value.seenAt === "number" && Number.isFinite(value.seenAt) ? value.seenAt : 0,
    everywhere: readAction(value.everywhere),
    games,
  };
}

function readDevice(value: unknown): SavedDevice | null {
  if (!isRecord(value) || !text(value.id, 128) || typeof value.name !== "string" || value.name.length > 200) return null;
  if (!Number.isInteger(value.type) || !cell(value.columns) || !cell(value.rows)) return null;
  return { id: value.id, name: value.name, type: value.type as number, columns: value.columns, rows: value.rows };
}

/** A new id for a page or key: 16 letters and digits. */
export const newId = (): string => crypto.randomUUID().replace(/-/g, "").slice(0, 16);

export class StreamDeckStore {
  private constructor(
    private readonly file: SavedFile,
    private keys: SavedKey[],
    private devices: SavedDevice[],
  ) {}

  static async load(userData: string): Promise<StreamDeckStore> {
    const file = new SavedFile(path.join(userData, STREAM_DECK_FILE), SAVED_FILES[STREAM_DECK_FILE]);
    const raw = (await file.read()) as Record<string, unknown> | null;
    const keys: SavedKey[] = [];
    const ids = new Set<string>();
    for (const entry of Array.isArray(raw?.keys) ? raw.keys : []) {
      const key = readKey(entry);
      if (key && !ids.has(key.id)) {
        ids.add(key.id);
        keys.push(key);
      }
    }
    const devices = (Array.isArray(raw?.devices) ? raw.devices : []).map(readDevice).filter((device): device is SavedDevice => device !== null);
    return new StreamDeckStore(file, keys.slice(-MAX_SAVED_KEYS), devices.slice(0, 32));
  }

  all(): readonly SavedKey[] {
    return this.keys;
  }

  key(id: string): SavedKey | undefined {
    return this.keys.find((key) => key.id === id);
  }

  knownDevices(): readonly SavedDevice[] {
    return this.devices;
  }

  /** The plugin listed its devices: the connected ones are remembered as they are named now. */
  sawDevices(devices: readonly DeckDevice[]): void {
    let changed = false;
    for (const device of devices) {
      const saved: SavedDevice = { id: device.id, name: device.name, type: device.type, columns: device.columns, rows: device.rows };
      const index = this.devices.findIndex((item) => item.id === device.id);
      if (index < 0) {
        this.devices.push(saved);
        changed = true;
      } else if (JSON.stringify(this.devices[index]) !== JSON.stringify(saved)) {
        this.devices[index] = saved;
        changed = true;
      }
    }
    if (changed) void this.save();
  }

  /**
   * A key showed on its device, next to `shown` (the other keys showing there now). It keeps its actions; it moves to
   * where it is now; its page is theirs (the oldest page, when keys of several show together: they were one all along).
   */
  sawKey(key: DeckKey, shown: readonly string[], now: number): SavedKey {
    const together = shown.map((id) => this.key(id)).filter((item): item is SavedKey => item !== undefined && item.device === key.device && item.id !== key.id);
    const pages = [...new Set(together.map((item) => item.page))];
    let saved = this.key(key.id);
    const page = pages.length ? this.oldestPage(pages) : (saved?.page ?? newId());
    if (pages.length > 1) for (const item of this.keys) if (pages.includes(item.page)) item.page = page;
    if (!saved) {
      saved = { id: key.id, device: key.device, column: key.column, row: key.row, page, seenAt: now, everywhere: null, games: {} };
      this.keys.push(saved);
      if (this.keys.length > MAX_SAVED_KEYS) this.keys = [...this.keys].sort((a, b) => b.seenAt - a.seenAt).slice(0, MAX_SAVED_KEYS);
    } else {
      // Another key of the same page took this spot before it moved here: that one isn't there any more.
      Object.assign(saved, { device: key.device, column: key.column, row: key.row, page, seenAt: now });
    }
    this.dropHidden(saved);
    void this.save();
    return saved;
  }

  /** The page that was seen first of these (the one most keys are likely on). */
  private oldestPage(pages: readonly string[]): string {
    const first = (page: string) => Math.min(...this.keys.filter((key) => key.page === page).map((key) => key.seenAt));
    return [...pages].sort((a, b) => first(a) - first(b) || (a < b ? -1 : 1))[0]!;
  }

  /** Keys of the same page at the same spot as `key` are gone (the user put another key there). */
  private dropHidden(key: SavedKey): void {
    this.keys = this.keys.filter((other) => other === key || other.device !== key.device || other.page !== key.page || other.column !== key.column || other.row !== key.row);
  }

  /** Sets what a key does everywhere (`game` null) or in one game; null takes it away. False when the key is unknown. */
  assign(id: string, game: string | null, action: DeckAction | null): boolean {
    const key = this.key(id);
    if (!key) return false;
    if (game === null) key.everywhere = action;
    else if (action) {
      if (!(game in key.games) && Object.keys(key.games).length >= MAX_KEY_GAMES) return false;
      key.games[game] = action;
    } else delete key.games[game];
    void this.save();
    return true;
  }

  /** Forgets keys (the user removed them in Elgato's app, or a whole page). */
  forget(test: (key: SavedKey) => boolean): boolean {
    const kept = this.keys.filter((key) => !test(key));
    if (kept.length === this.keys.length) return false;
    this.keys = kept;
    void this.save();
    return true;
  }

  /** Takes away actions that match `test` (their workspace or module is gone for good). */
  dropActions(test: (action: DeckAction, game: string | null) => boolean): void {
    let changed = false;
    for (const key of this.keys) {
      if (key.everywhere && test(key.everywhere, null)) {
        key.everywhere = null;
        changed = true;
      }
      for (const [game, action] of Object.entries(key.games)) {
        if (test(action, game)) {
          delete key.games[game];
          changed = true;
        }
      }
    }
    if (changed) void this.save();
  }

  flush(): Promise<void> {
    return this.file.flush();
  }

  private save(): Promise<void> {
    return this.file.write({ keys: this.keys, devices: this.devices }).catch((error: unknown) => console.error("[tavora] saving Stream Deck keys failed", error));
  }
}
