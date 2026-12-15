// What Settings > Connections > Stream Deck shows and asks for (main/stream-deck.ts keeps it, renderer
// components/settings/StreamDeckSection.vue shows it).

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

/** The value of an action in a Picker: the action itself (without its label, which may change), as text; "none" for none. */
export function actionValue(action: DeckAction | null): string {
  if (!action) return "none";
  const { label: _label, ...rest } = canonicalAction(action) as DeckAction & { label?: string };
  return JSON.stringify(rest);
}
