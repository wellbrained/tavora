// What Tavora and its Stream Deck plugin (packages/stream-deck-plugin) say to each other: one JSON object per line over
// a Windows named pipe, only on this PC. The plugin reads where to connect, and the key to show, from a file Tavora
// writes into its data folder while Stream Deck is on in Settings (main/stream-deck/link.ts); without the right key
// Tavora closes the pipe. Both sides check every message they read: anything they don't understand is dropped.
//
// A key is one placed "Tavora key" in Stream Deck's app. The plugin gives each one an id of its own, kept in the key's
// settings (so it survives restarts and moves; Stream Deck's own `context` doesn't), and tells Tavora when a key shows
// up on a device, goes away (another page, profile or folder) or is pressed. Tavora decides what each key does and
// draws its picture.
import { isRecord } from "./is-record";

/** Raised when a message changes in a way the other side can't read. Both sides say which one is older. */
export const STREAM_DECK_PROTOCOL = 1;

/** The longest line either side reads; a key picture (SVG) is the largest message. */
export const MAX_LINE = 256 * 1024;
/** Most keys and devices one plugin tells about. */
export const MAX_KEYS = 512;
export const MAX_DEVICES = 16;

/**
 * The ids of the keys in the plugin's ready-made profiles that come set up: Tavora gives a key with one of these ids its
 * action the first time it sees it (main/stream-deck-store.ts). Their other keys have no id and get one as usual.
 */
export const READY_KEYS = { overlays: "tavora-overlays", inGame: "tavora-in-game" } as const;

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);
const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const isCount = (value: unknown, max: number): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;

/** A Stream Deck as Elgato's app names it. `type` is Elgato's device type (0 Stream Deck, 1 Mini, 2 XL, 5 Pedal, 9 Neo, …). */
export interface DeckDevice {
  id: string;
  name: string;
  type: number;
  columns: number;
  rows: number;
  connected: boolean;
}

/** A Tavora key on a device's page shown now. */
export interface DeckKey {
  /** Stream Deck's id for the key while it shows; it can change between runs. */
  context: string;
  /** The plugin's own id for the key, kept in the key's settings. */
  id: string;
  device: string;
  column: number;
  row: number;
}

/** What the plugin sends. */
export type PluginMessage =
  | { t: "hello"; protocol: number; plugin: string; key: string; language: string }
  | { t: "devices"; devices: DeckDevice[] }
  | { t: "appear"; key: DeckKey }
  | { t: "disappear"; context: string }
  | { t: "press"; context: string }
  /** The Open Tavora key was pressed. */
  | { t: "show" };

/** Why Tavora won't talk to this plugin. */
export type RefusedReason = "key" | "update-tavora" | "update-plugin";

/** What Tavora sends. */
export type TavoraMessage =
  | { t: "welcome"; tavora: string }
  | { t: "refused"; reason: RefusedReason }
  /** A key's picture: an SVG document, 144 × 144. */
  | { t: "picture"; context: string; svg: string }
  /** Stream Deck's own alert on the key: the press couldn't do anything (Tavora says why in its window). */
  | { t: "alert"; context: string }
  /** Another key had this key's id (a copied key or profile): the plugin keeps this one from now on. */
  | { t: "new-id"; context: string; id: string }
  /**
   * Show the Tavora profile on every device that has one (a game runs and the user wants it), or go back to the profile
   * shown before. Sent when it changes and once after the welcome. An older plugin drops it, as anything it doesn't know.
   */
  | { t: "profile"; show: boolean }
  /**
   * The user pressed "Use the Tavora profile" in Settings: switch this device to its ready-made profile and leave it
   * there (nothing goes back by itself). An older plugin drops it, as anything it doesn't know.
   */
  | { t: "use-profile"; device: string };

/** Elgato's device types that come with a ready-made Tavora profile (the plugin's `PROFILES`): Stream Deck, Mini, XL and Neo. */
export const READY_PROFILE_TYPES: readonly number[] = [0, 1, 2, 9];

/** Whether a device of this type has a ready-made Tavora profile (not the Stream Deck + or the Pedal). */
export const hasReadyProfile = (type: number): boolean => READY_PROFILE_TYPES.includes(type);

function device(value: unknown): DeckDevice | null {
  if (!isRecord(value) || !isText(value.id, 128) || value.id === "" || !isText(value.name, 200) || !isCount(value.type, 255)) return null;
  if (!isCount(value.columns, 16) || !isCount(value.rows, 16) || typeof value.connected !== "boolean") return null;
  return { id: value.id, name: value.name, type: value.type, columns: value.columns, rows: value.rows, connected: value.connected };
}

function key(value: unknown): DeckKey | null {
  if (!isRecord(value) || !isText(value.context, 128) || value.context === "" || !isId(value.id) || !isText(value.device, 128) || value.device === "") return null;
  if (!isCount(value.column, 15) || !isCount(value.row, 15)) return null;
  return { context: value.context, id: value.id, device: value.device, column: value.column, row: value.row };
}

/** A line from the plugin as a message, or null when it isn't one Tavora understands. */
export function readPluginMessage(line: string): PluginMessage | null {
  if (line.length > MAX_LINE) return null;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  switch (value.t) {
    case "hello":
      if (!Number.isInteger(value.protocol) || !isText(value.plugin, 32) || !isText(value.key, 128) || !isText(value.language, 16)) return null;
      return { t: "hello", protocol: value.protocol as number, plugin: value.plugin, key: value.key, language: value.language };
    case "devices": {
      if (!Array.isArray(value.devices) || value.devices.length > MAX_DEVICES) return null;
      const devices = value.devices.map(device);
      return devices.every((item) => item !== null) ? { t: "devices", devices: devices as DeckDevice[] } : null;
    }
    case "appear": {
      const read = key(value.key);
      return read ? { t: "appear", key: read } : null;
    }
    case "disappear":
    case "press":
      return isText(value.context, 128) && value.context !== "" ? { t: value.t, context: value.context } : null;
    case "show":
      return { t: "show" };
    default:
      return null;
  }
}

/** A line from Tavora as a message, or null when it isn't one the plugin understands. */
export function readTavoraMessage(line: string): TavoraMessage | null {
  if (line.length > MAX_LINE) return null;
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  switch (value.t) {
    case "welcome":
      return isText(value.tavora, 32) ? { t: "welcome", tavora: value.tavora } : null;
    case "refused":
      return value.reason === "key" || value.reason === "update-tavora" || value.reason === "update-plugin" ? { t: "refused", reason: value.reason } : null;
    case "picture":
      return isText(value.context, 128) && typeof value.svg === "string" && value.svg.length <= MAX_LINE - 512 ? { t: "picture", context: value.context, svg: value.svg } : null;
    case "alert":
      return isText(value.context, 128) ? { t: "alert", context: value.context } : null;
    case "new-id":
      return isText(value.context, 128) && isId(value.id) ? { t: "new-id", context: value.context, id: value.id } : null;
    case "profile":
      return typeof value.show === "boolean" ? { t: "profile", show: value.show } : null;
    case "use-profile":
      return isText(value.device, 128) && value.device !== "" ? { t: "use-profile", device: value.device } : null;
    default:
      return null;
  }
}

/** Which side has to be updated for these two to talk, or null when both speak the same protocol. */
export function protocolGap(plugin: number): Exclude<RefusedReason, "key"> | null {
  if (plugin === STREAM_DECK_PROTOCOL) return null;
  return plugin > STREAM_DECK_PROTOCOL ? "update-tavora" : "update-plugin";
}
