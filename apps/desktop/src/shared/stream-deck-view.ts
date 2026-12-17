// What Settings > Connections > Stream Deck shows and asks for (main/stream-deck.ts keeps it, renderer
// components/settings/StreamDeckSection.vue shows it).
import { hasReadyProfile } from "./stream-deck-protocol";

/** Where the guide's picture sits among a device's pictures (`TavoraHostApi.streamDeckPictures`); "$" can't be in a key's id. */
export const GUIDE_PICTURE = "$guide";

/** What a key does: one of the hotkey actions (main/hotkeys.ts, main/game-overlays.ts), or opening Tavora. */
export type DeckAction =
  | { type: "start-stop" }
  | { type: "layer" }
  | { type: "open" }
  /** Shows or hides one game overlay or panel that is on a key ($overlay): its module, workspace and key or panel. */
  | { type: "overlay"; owner: string; moduleId: string; workspaceId: string; target: string }
  /** One of a module's manifest actions on one of its targets, in the workspace it was set for. */
  | { type: "module"; owner: string; moduleId: string; workspaceId: string; action: string; target: string; label: string };

/** Where the plugin stands. */
export type DeckPluginStatus = "off" | "waiting" | "connected" | "update-tavora" | "update-plugin";

export interface DeckDeviceView {
  id: string;
  name: string;
  /** Elgato's device type (0 Stream Deck, 1 Mini, 2 XL, 5 Pedal, 9 Neo, …). */
  type: number;
  columns: number;
  rows: number;
  connected: boolean;
}

/** Elgato's device types, by the name of the model. The original 15-key Stream Deck is told apart from the MK.2 by nothing, so it reads MK.2. */
const MODELS: Record<number, string> = {
  0: "Stream Deck MK.2",
  1: "Stream Deck Mini",
  2: "Stream Deck XL",
  5: "Stream Deck Pedal",
  7: "Stream Deck Plus",
  9: "Stream Deck Neo",
};

/**
 * The names of devices, in the order given: the model from the device type (Elgato's app names its decks "Stream Deck",
 * "Stream Deck 2", …), a second one of the same model with " (2)", a third with " (3)". A type without a model keeps the
 * name Elgato's app gave.
 */
export function deviceNames(devices: readonly { id: string; name: string; type: number }[]): Map<string, string> {
  const seen = new Map<string, number>();
  const names = new Map<string, string>();
  // Pass the devices in a steady order (the order Tavora first saw them), so one going or coming never renumbers the others.
  for (const device of devices) {
    const model = MODELS[device.type] ?? device.name;
    const count = (seen.get(model) ?? 0) + 1;
    seen.set(model, count);
    names.set(device.id, count > 1 ? `${model} (${count})` : model);
  }
  return names;
}

export interface DeckKeyView {
  id: string;
  device: string;
  column: number;
  row: number;
  /** The keys seen together: a page in Stream Deck's app. */
  page: string;
  /** On the device's page shown now. */
  showing: boolean;
  everywhere: DeckAction | null;
  /** By workspace id. */
  games: Record<string, DeckAction>;
}

/** An action Settings offers for a key. `value` names it in the Picker; `workspaceId` is the game it belongs to, null for any. */
export interface DeckActionOption {
  value: string;
  action: DeckAction;
  label: string;
  group: string;
  workspaceId: string | null;
}

export interface StreamDeckView {
  enabled: boolean;
  /** Switch to the Tavora profile while a game runs (on unless turned off). */
  profileSwitch: boolean;
  status: DeckPluginStatus;
  /** The connected plugin's version. */
  plugin: string | null;
  /** The devices connected now first, then those seen before. */
  devices: DeckDeviceView[];
  keys: DeckKeyView[];
  /** Raised when any key's picture may have changed: the page asks for them again (TavoraHostApi.streamDeckPictures). */
  pictures: number;
  actions: DeckActionOption[];
  /** A key the user pressed to set it up: the page opens at it. `seq` tells one press from the next. */
  focus: { keyId: string; seq: number } | null;
}

/** The same action with its fields in one order, so two copies compare equal as text. */
export function canonicalAction(action: DeckAction): DeckAction {
  switch (action.type) {
    case "start-stop":
    case "layer":
    case "open":
      return { type: action.type };
    case "overlay":
      return { type: "overlay", owner: action.owner, moduleId: action.moduleId, workspaceId: action.workspaceId, target: action.target };
    case "module":
      return { type: "module", owner: action.owner, moduleId: action.moduleId, workspaceId: action.workspaceId, action: action.action, target: action.target, label: action.label };
  }
}

/** What a device's side of the page shows: the guide until it has a first Tavora key, then the grid (or the pedals). */
export function deckContent(keyCount: number, pedal: boolean): "guide" | "grid" | "pedals" {
  return keyCount === 0 ? "guide" : pedal ? "pedals" : "grid";
}

/** Whether "Use the Tavora profile" is offered for a device: connected, with a ready-made profile (not the Stream Deck + or the Pedal). */
export function canUseProfile(device: Pick<DeckDeviceView, "type" | "connected"> | null): boolean {
  return device !== null && device.connected && hasReadyProfile(device.type);
}

/** Whether the key does the same in a game as everywhere: only when it does something everywhere, and the row has an action. */
export function sameAsEverywhere(key: Pick<DeckKeyView, "everywhere" | "games">, game: string): boolean {
  const row = key.games[game];
  return key.everywhere !== null && row !== undefined && actionValue(row) === actionValue(key.everywhere);
}

/** The games a key has a row for: those with an action and those just added (no action yet), each once. */
export function gameRowIds(key: Pick<DeckKeyView, "games"> | null, pending: readonly string[]): string[] {
  return [...new Set([...Object.keys(key?.games ?? {}), ...pending])];
}

/** The games just added, with one more: its row waits empty and nothing is saved until an action is picked. */
export function withPendingGame(pending: readonly string[], game: string): string[] {
  return pending.includes(game) ? [...pending] : [...pending, game];
}

/** The value of an action in a Picker: the action itself (without its label, which may change), as text; "none" for none. */
export function actionValue(action: DeckAction | null): string {
  if (!action) return "none";
  const { label: _label, ...rest } = canonicalAction(action) as DeckAction & { label?: string };
  return JSON.stringify(rest);
}
