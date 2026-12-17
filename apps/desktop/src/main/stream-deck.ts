// Stream Deck (decided with Nik 2026-12-14; security.md, "Stream Deck"): Tavora's plugin for Elgato's app places a
// "Tavora key" anywhere, and Tavora decides what each one does and shows. Off until the user turns it on in Settings;
// while off, nothing listens and the plugin's keys say "Turn on in Tavora". On, the plugin connects through a named pipe
// (stream-deck-pipe.ts) and tells which keys show and which are pressed. A key does its action for the game played now
// (the game in front, else the workspace open in Tavora), or its action for everywhere. It runs it as its hotkey would
// (Streaming.runBinding): a press counts like a click. One that can't do anything gets Stream Deck's alert and a line
// in Tavora saying why; one with no action opens Tavora at the key, to set it up.
import type { JsonValue } from "@tavora/sdk/protocol";
import { translate, type Language, type MessageKey } from "../shared/i18n";
import { CLOCK_COUNTER, clockFace, type ClockFace } from "./stream-deck-clock";
import type { Library } from "./library";
import { MAX_KEYS, hasReadyProfile, type DeckDevice, type DeckKey, type PluginMessage } from "../shared/stream-deck-protocol";
import { GUIDE_PICTURE, deviceNames, type DeckActionOption, type DeckDeviceView, type StreamDeckView } from "../shared/stream-deck-view";
import { OVERLAY_LAYER_ACTION, OVERLAY_START_ACTION, OVERLAY_TOGGLE_ACTION } from "./game-overlays";
import { layerBinding, startStopBinding, toggleBinding } from "./game-overlay-service";
import type { BindingPress, Streaming } from "./streaming";
import { DeckPipe } from "./stream-deck-pipe";
import { StreamDeckStore, newId, type DeckAction, type SavedKey } from "./stream-deck-store";

export interface StreamDeckOptions {
  userData: string;
  version: string;
  /** The program that starts Tavora (process.execPath), or "" when a key can't start it (a development Tavora). */
  app: string;
  /** Whether Stream Deck is on, on this PC (library.pc). */
  enabled(): boolean;
  saveEnabled(on: boolean): void;
  /** Whether keys switch to the Tavora profile while a game runs (library.pc; off until the user turns it on). */
  profileSwitch?(): boolean;
  saveProfileSwitch?(on: boolean): void;
  /** Whether a game of the library runs now (the game watcher's). */
  gamePlaying?(): boolean;
  /** The actions Settings offers for keys (host.ts: Tavora's, the overlays on a key, the module actions it knows). */
  actionOptions?(): DeckActionOption[];
  /** `asked` and `answeredOnDeck`: a key pressed while Tavora's hotkey dialog is open takes its action instead. */
  streaming: Pick<Streaming, "runBinding"> & Partial<Pick<Streaming, "asked" | "answeredOnDeck">>;
  /** The game in front now (game overlays know it while they look), or null. */
  gameInFront(): string | null;
  /** The library games running now (the game watcher's), for when game overlays aren't looking. */
  gamesRunning(): ReadonlySet<string>;
  /** The workspace open in Tavora now, or null. */
  workspaceShown(): string | null;
  /** Whether a workspace is one of the library's (a key's action for one is kept only then); left out, any is. */
  isWorkspace?(workspaceId: string): boolean;
  /** A workspace's name, for the words of a press that couldn't act. */
  workspaceName(workspaceId: string): string | null;
  /** A module's name in Tavora's language, or null when it isn't installed. */
  moduleName(moduleId: string): string | null;
  /** Brings Tavora's window to the front. */
  showWindow(): void;
  /** Opens the Stream Deck page at a key, to set it up. */
  openKey(keyId: string): void;
  /** Tells the user something in Tavora's window. */
  notify(message: string): void;
  language(): Language;
  /** Something Settings shows changed. */
  changed(): void;
  /**
   * What a key with this action shows now (see KeyFace). Left out, keys show what they do, without their state.
   */
  face?(action: DeckAction): KeyFace;
  /** Draws a key's picture as an SVG document; null leaves the key as the plugin shows it. */
  paint?(face: KeyFace, language: Language): string | null;
  /** What drawing needs first (the letters, stream-deck-text.ts loadGlyphs): done once a plugin connects, before any picture. */
  prepare?(): Promise<void>;
  /** Tests: a clock for the wait between pictures, which only goes forward (performance.now). */
  clock?(): number;
  /** Tests: how long a game starting or ending has to hold before the profile follows (PROFILE_DEBOUNCE_MS). */
  profileDelay?: number;
  /** Tests: the pipe's name. */
  pipeName?: string;
  now?(): number;
}

/** Where Stream Deck's switch is kept: in the library's `pc`, as it belongs to this PC (an older Tavora keeps it). */
const PC_KEY = "streamDeck";

/** Whether Stream Deck is on, on this PC. Off until the user turns it on. */
export const streamDeckOn = (library: Pick<Library, "pc">): boolean => library.pc[PC_KEY] === true;

export function setStreamDeckOn(library: Pick<Library, "pc">, on: boolean): void {
  if (on) library.pc = { ...library.pc, [PC_KEY]: true };
  else {
    const { [PC_KEY]: _gone, ...rest } = library.pc;
    library.pc = rest;
  }
}

/** Where the plugin stands, for Settings. */
export type PluginStatus = "off" | "waiting" | "connected" | "update-tavora" | "update-plugin";

/**
 * Where the profile switch is kept: in the library's `pc`, "on" when the user turned it on. It is off until then: Tavora
 * changes nothing on the user's Stream Deck they didn't ask for (Nik, 2026-12-17). An "off" from before counts as off.
 */
const PROFILE_KEY = "streamDeckProfiles";

export const streamDeckProfilesOn = (library: Pick<Library, "pc">): boolean => library.pc[PROFILE_KEY] === "on";

export function setStreamDeckProfilesOn(library: Pick<Library, "pc">, on: boolean): void {
  if (on) library.pc = { ...library.pc, [PROFILE_KEY]: "on" };
  else {
    const { [PROFILE_KEY]: _gone, ...rest } = library.pc;
    library.pc = rest;
  }
}

const PRESS_WORDS: Record<Exclude<BindingPress, "done">, MessageKey> = {
  "overlays-off": "streamDeck.press.overlaysOff",
  "nothing-shows": "streamDeck.press.nothingShows",
  "not-on-key": "streamDeck.press.notOnKey",
  "module-missing": "streamDeck.press.moduleMissing",
  "action-missing": "streamDeck.press.actionMissing",
  "module-not-running": "streamDeck.press.moduleNotRunning",
};

/**
 * What a key shows, before it is drawn (the picture comes from `paint`): with no action, "Set up"; Open Tavora; one of
 * the overlay keys with whether it is on now (`on` null: it can't act here now); a module's action by its name and what
 * it works on.
 */
export type KeyFace =
  | { kind: "set-up" }
  | { kind: "open" }
  /** The Tavora key as the page's guide draws it: the flame with its name. */
  | { kind: "guide" }
  | { kind: "overlays"; on: boolean | null }
  | { kind: "layer"; on: boolean | null }
  /** An overlay or panel: the item's own name, with its module's icon (an eye when the module has none). */
  | { kind: "overlay"; label: string; on: boolean | null; icon?: KeyIcon | null }
  /** A module's action: its icon (a Lucide line icon of a built-in module, or the module's own picture by its id), the action's name, and what Clock & Counter shows of the item now. */
  | { kind: "module"; owner: string; moduleId: string; action: string; label: string; icon: KeyIcon | null; live?: ClockFace };

/** A module's icon on a key: one of the line icons of the built-in modules, or the module's own picture (drawn by `paint`). */
export type KeyIcon = { line: string } | { picture: string };

/** The quickest a key's picture changes: at most once a second (the performance budget, and Elgato's guidelines). */
export const PICTURE_MS = 1_000;

/** What a key with this action shows when nothing tells its state. */
export function plainFace(action: DeckAction | null): KeyFace {
  if (!action) return { kind: "set-up" };
  switch (action.type) {
    case "open":
      return { kind: "open" };
    case "start-stop":
      return { kind: "overlays", on: null };
    case "layer":
      return { kind: "layer", on: null };
    case "overlay":
      return { kind: "overlay", label: action.target, on: null };
    case "module":
      return { kind: "module", owner: action.owner, moduleId: action.moduleId, action: action.action, label: action.label, icon: null };
  }
}

/** Where a key's live face comes from (host.ts gives Tavora's game overlays and installed modules). */
export interface FaceSources {
  /** Whether an overlay key's thing is on now, or null when it can't act here now (GameOverlays.keyState). */
  keyState(binding: NonNullable<ReturnType<typeof bindingOf>>): { on: boolean } | null;
  /** An overlay's name, as Tavora's hotkey dialog names it. */
  overlayName(binding: NonNullable<ReturnType<typeof bindingOf>>): string;
  /** A module action's name in Tavora's language, or null when the module isn't installed as it was set. */
  actionName(owner: string, moduleId: string, action: string): string | null;
  /** A module's icon on a key, or null for none. */
  icon?(owner: string, moduleId: string): KeyIcon | null;
  /** What a module last told the overlay of one of its items (Clock & Counter), or undefined. */
  published?(subject: { owner: string; moduleId: string; workspaceId: string; key: string }): JsonValue | undefined;
  now?(): number;
}

/** What a key with this action shows now: the state of Tavora's overlay keys, and a module action's name. */
export function liveFace(action: DeckAction | null, sources: FaceSources): KeyFace {
  if (!action) return plainFace(action);
  const binding = bindingOf(action);
  switch (action.type) {
    case "start-stop":
      return { kind: "overlays", on: sources.keyState(binding!)?.on ?? null };
    case "layer":
      return { kind: "layer", on: sources.keyState(binding!)?.on ?? null };
    case "overlay":
      return { kind: "overlay", label: sources.overlayName(binding!), on: sources.keyState(binding!)?.on ?? null, icon: sources.icon?.(action.owner, action.moduleId) ?? null };
    case "module": {
      const face: KeyFace = {
        kind: "module",
        owner: action.owner,
        moduleId: action.moduleId,
        action: sources.actionName(action.owner, action.moduleId, action.action) ?? action.action,
        label: action.label,
        icon: sources.icon?.(action.owner, action.moduleId) ?? null,
      };
      if (action.moduleId !== CLOCK_COUNTER) return face;
      const live = clockFace(sources.published?.({ owner: action.owner, moduleId: action.moduleId, workspaceId: action.workspaceId, key: action.target }), sources.now?.() ?? Date.now());
      return live ? { ...face, live } : face;
    }
    case "open":
      return plainFace(action);
  }
}

/** Most item states kept for keys. */
export const MAX_STATES = 500;
const stateId = (subject: { owner: string; moduleId: string; workspaceId: string; key: string }) => JSON.stringify([subject.owner, subject.moduleId, subject.workspaceId, subject.key]);

/** How long "a game runs" has to stay changed before it counts as a game starting or ending (a short flicker doesn't). */
export const PROFILE_DEBOUNCE_MS = 2_500;

/** How long after the last key showed on a device its page is settled: Elgato's app shows a page's keys in one go. */
export const SETTLE_MS = 300;

/**
 * What a key does when it is pressed while Tavora's hotkey dialog is open for `binding` (Q1, decided with Nik
 * 2026-12-15): Tavora's own keys everywhere, an overlay's or a module's for its workspace. Null for a key a Stream Deck
 * key can't take.
 */
export function deckActionFor(binding: { owner: string; moduleId: string; workspaceId: string; action: string; target: string }, label: string): { action: DeckAction; workspace: string | null } | null {
  switch (binding.action) {
    case OVERLAY_START_ACTION:
      return { action: { type: "start-stop" }, workspace: null };
    case OVERLAY_LAYER_ACTION:
      return { action: { type: "layer" }, workspace: null };
    case OVERLAY_TOGGLE_ACTION:
      return { action: { type: "overlay", owner: binding.owner, moduleId: binding.moduleId, workspaceId: binding.workspaceId, target: binding.target }, workspace: binding.workspaceId };
  }
  if (binding.action.startsWith("$")) return null;
  return {
    action: { type: "module", owner: binding.owner, moduleId: binding.moduleId, workspaceId: binding.workspaceId, action: binding.action, target: binding.target, label },
    workspace: binding.workspaceId,
  };
}

/** The hotkey binding an action runs, or null for opening Tavora. */
export function bindingOf(action: DeckAction) {
  switch (action.type) {
    case "start-stop":
      return startStopBinding();
    case "layer":
      return layerBinding();
    case "overlay":
      return toggleBinding({ owner: action.owner, moduleId: action.moduleId, workspaceId: action.workspaceId, key: action.target });
    case "module":
      return { owner: action.owner, moduleId: action.moduleId, workspaceId: action.workspaceId, action: action.action, target: action.target };
    case "open":
      return null;
  }
}

export class StreamDeck {
  private readonly pipe: DeckPipe;
  private status: PluginStatus = "off";
  private pluginVersion: string | null = null;
  private devices: DeckDevice[] = [];
  /** The keys showing now: Stream Deck's context → the key's id. */
  private readonly shown = new Map<string, string>();
  /** The context each key id was first seen with while this plugin is connected: the same id at another context is a copy. */
  private readonly contexts = new Map<string, string>();
  /** What each key showing now was last sent (its face and the language, as JSON), and when (`clock`). */
  private readonly sent = new Map<string, { face: string; at: number }>();
  /** What modules last told the overlays of their items, for keys that show them (Clock & Counter): in memory only. */
  private readonly states = new Map<string, JsonValue>();
  /** Whether a game session counts as running: a game runs (and the switch is on) for PROFILE_DEBOUNCE_MS without a break. */
  private session = false;
  /** Whether the plugin was told to show the Tavora profile and not yet told to go back. */
  private profileShown = false;
  /** Waits for a change of "a game runs" to hold before it counts as a start or an end. */
  private sessionTimer: ReturnType<typeof setTimeout> | null = null;
  /** Raised whenever a key's picture may have changed, so Settings asks for them again. */
  private pictureRound = 0;
  /** A key the user pressed to set it up, for Settings to open at. */
  private focus: { keyId: string; seq: number } | null = null;
  /** A refresh after publishes waits for the next microtask. */
  private refreshing = false;
  /** Runs once a second while a key shows a running clock. */
  private ticking: ReturnType<typeof setInterval> | null = null;
  /** Whether drawing is ready (`prepare` done) for the plugin connected now. */
  private ready = false;
  /** Whether a face or picture failed already (said once in the log, not at every push). */
  private failed = false;
  /** Keys whose next picture waits for PICTURE_MS since their last. */
  private readonly waiting = new Map<string, ReturnType<typeof setTimeout>>();
  /** Devices whose shown keys wait to be settled into a page. */
  private readonly settling = new Map<string, ReturnType<typeof setTimeout>>();

  private constructor(
    private readonly options: StreamDeckOptions,
    readonly store: StreamDeckStore,
  ) {
    this.pipe = new DeckPipe({
      userData: options.userData,
      version: options.version,
      app: options.app,
      ...(options.pipeName ? { pipeName: options.pipeName } : {}),
      events: {
        connected: (plugin) => {
          this.pluginVersion = plugin.version;
          this.setStatus("connected");
          // A plugin that connects (again) is told nothing about a game already running: it keeps what it shows, so a
          // restart or a dropped line never moves the profile. It only hears a game end it missed.
          this.catchUpProfile();
          this.ready = false;
          const prepared = this.options.prepare?.() ?? Promise.resolve();
          void prepared.then(
            () => {
              this.ready = true;
              this.refresh();
            },
            (error: unknown) => console.warn("[tavora] Stream Deck pictures couldn't be prepared", error),
          );
        },
        closed: () => {
          this.settleAll();
          this.shown.clear();
          this.contexts.clear();
          this.forgetPictures();
          this.devices = [];
          if (this.status === "connected") this.setStatus(this.pipe.listens ? "waiting" : "off");
          this.tickWhileRunning();
        },
        // A plugin that can't talk to this Tavora says so, unless one that can is connected.
        outdated: (side) => {
          if (this.status !== "connected") this.setStatus(side);
        },
        message: (message) => this.heard(message),
      },
    });
  }

  static async create(options: StreamDeckOptions): Promise<StreamDeck> {
    const deck = new StreamDeck(options, await StreamDeckStore.load(options.userData));
    if (options.enabled()) await deck.start();
    else await deck.pipe.stop(); // A link file a crash left behind goes.
    return deck;
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }

  private setStatus(status: PluginStatus): void {
    if (status === this.status) return;
    this.status = status;
    this.options.changed();
  }

  private async start(): Promise<void> {
    try {
      await this.pipe.start();
    } catch (error) {
      console.warn("[tavora] Stream Deck couldn't listen", error);
    }
    this.statusFromPipe();
  }

  /** After a start or stop: what the pipe does now decides (a start a later stop overtook is off). */
  private statusFromPipe(): void {
    if (!this.pipe.listens) this.setStatus("off");
    else if (this.status === "off") this.setStatus("waiting");
  }

  /** The switch in Settings. Off lets the plugin go and removes where it connects; on makes a new key. */
  async setEnabled(on: boolean): Promise<void> {
    this.options.saveEnabled(on);
    if (on) return this.start();
    this.profileBack();
    this.stopSession();
    await this.pipe.stop();
    this.statusFromPipe();
  }

  // ── What the plugin says ─────────────────────────────────────────────

  private heard(message: Exclude<PluginMessage, { t: "hello" }>): void {
    switch (message.t) {
      case "devices":
        this.devices = message.devices;
        this.store.sawDevices(message.devices.filter((device) => device.connected));
        this.options.changed();
        return;
      case "appear":
        this.appeared(message.key);
        return;
      case "disappear":
        this.forgetPictures(message.context);
        if (this.shown.delete(message.context)) this.options.changed();
        this.tickWhileRunning();
        return;
      case "press":
        this.pressed(message.context);
        return;
      case "show":
        this.options.showWindow();
        return;
    }
  }

  private appeared(key: DeckKey): void {
    if (!this.shown.has(key.context) && this.shown.size >= MAX_KEYS) return;
    let id = key.id;
    // A copied key (or a copied profile) has the id of the key it was copied from: it gets one of its own, and does what
    // that one does. Elgato's app keeps a key's context while it runs, so the same id at another context is a copy.
    const first = this.contexts.get(id);
    if (first !== undefined && first !== key.context) {
      id = newId();
      this.pipe.send({ t: "new-id", context: key.context, id });
      this.store.sawKey({ ...key, id }, this.now());
      this.store.copyActions(key.id, id);
    } else {
      this.store.sawKey(key, this.now());
    }
    this.contexts.set(id, key.context);
    this.shown.set(key.context, id);
    // A key showing again (another page) is drawn anew: Elgato's app may show it as it was before.
    this.sent.delete(key.context);
    this.picture(key.context);
    this.tickWhileRunning();
    this.settleLater(key.device);
    this.options.changed();
  }

  /** Settles the page of a device's shown keys once no more have come for a moment. */
  private settleLater(device: string): void {
    clearTimeout(this.settling.get(device));
    this.settling.set(
      device,
      setTimeout(() => this.settle(device), SETTLE_MS),
    );
  }

  private settle(device: string): void {
    clearTimeout(this.settling.get(device));
    this.settling.delete(device);
    this.store.settlePage(this.shownOn(device));
    this.options.changed();
  }

  /** Settles every device now (the plugin went, or Tavora quits). */
  private settleAll(): void {
    for (const device of [...this.settling.keys()]) this.settle(device);
  }

  /** The ids of the keys showing on a device now. */
  private shownOn(device: string): string[] {
    return [...this.shown.values()].filter((id) => this.store.key(id)?.device === device);
  }

  /** Whether the game watcher has to run for Stream Deck: on, with a key that does something in one game. */
  needsWatcher(): boolean {
    return this.options.enabled() && (this.profileSwitchOn() || this.store.all().some((key) => Object.keys(key.games).length > 0));
  }

  private profileSwitchOn(): boolean {
    return this.options.profileSwitch?.() ?? false;
  }

  /** Whether a game runs now and the switch is on. */
  private wantsProfile(): boolean {
    return this.profileSwitchOn() && (this.options.gamePlaying?.() ?? false);
  }

  /**
   * Tells the plugin once when a game session starts (show the Tavora profile) and once when it ends (go back), never
   * in between: a plugin that reconnects, restarts or wakes keeps its own state, and a profile the user picked during
   * the game stays. A change of "a game runs" counts only after it held for PROFILE_DEBOUNCE_MS (`now`: at once, for
   * the user's own switch).
   */
  private syncProfile(now = false): void {
    if (this.wantsProfile() === this.session) {
      // Back to how it was before the change held: the change doesn't count.
      if (this.sessionTimer) clearTimeout(this.sessionTimer);
      this.sessionTimer = null;
      return;
    }
    if (now) return this.settleSession();
    if (this.sessionTimer) return;
    this.sessionTimer = setTimeout(() => {
      this.sessionTimer = null;
      this.settleSession();
    }, this.options.profileDelay ?? PROFILE_DEBOUNCE_MS);
    this.sessionTimer.unref?.();
  }

  private settleSession(): void {
    if (this.sessionTimer) clearTimeout(this.sessionTimer);
    this.sessionTimer = null;
    const session = this.wantsProfile();
    if (session === this.session) return;
    this.session = session;
    if (session) {
      // A start the plugin isn't there to hear is missed: the user's own profile stays, which is fine.
      if (this.status !== "connected") return;
      this.profileShown = true;
      this.pipe.send({ t: "profile", show: true });
    } else {
      this.catchUpProfile();
    }
  }

  /** The plugin hears that the game ended, if it was told to show the Tavora profile and no session runs now. */
  private catchUpProfile(): void {
    if (this.session || !this.profileShown || this.status !== "connected") return;
    this.profileShown = false;
    this.pipe.send({ t: "profile", show: false });
  }

  /** Before the plugin goes (turned off, Tavora quits): back to the user's own profile, if the Tavora one shows. */
  private profileBack(): void {
    if (this.status !== "connected" || !this.profileShown) return;
    this.profileShown = false;
    this.pipe.send({ t: "profile", show: false });
  }

  /** No game session counts any more (Stream Deck turned off or Tavora quits). */
  private stopSession(): void {
    if (this.sessionTimer) clearTimeout(this.sessionTimer);
    this.sessionTimer = null;
    this.session = false;
    this.profileShown = false;
  }

  /** The switch "Tavora profile in games". Off while a game runs goes back to the profile from before. */
  setProfileSwitch(on: boolean): void {
    this.options.saveProfileSwitch?.(on);
    this.syncProfile(true);
    this.options.changed();
  }

  /**
   * "Use the Tavora profile" in Settings: this device switches to its ready-made profile and stays there. It is the
   * user's own click, so it is fine that Tavora changes the device's profile. False when it can't (the plugin isn't
   * connected, the device isn't connected or has no ready-made profile).
   */
  useProfile(deviceId: string): boolean {
    const device = this.devices.find((item) => item.id === deviceId && item.connected);
    if (this.status !== "connected" || !device || !hasReadyProfile(device.type)) return false;
    this.pipe.send({ t: "use-profile", device: device.id });
    return true;
  }

  /** Settings opens at this key (a press on a key that does nothing yet). */
  focusKey(keyId: string): void {
    this.focus = { keyId, seq: (this.focus?.seq ?? 0) + 1 };
    this.options.changed();
  }

  /** The pictures of a device's keys (every key Tavora knows there, showing or not), for Settings' grid. */
  pictures(device: string): Record<string, string> {
    const pictures: Record<string, string> = {};
    if (!this.options.paint) return pictures;
    // The guide for a device with no Tavora key yet shows the key to look for ("$" can't be in a key's id).
    try {
      const guide = this.options.paint({ kind: "guide" }, this.options.language());
      if (guide !== null) pictures[GUIDE_PICTURE] = guide;
    } catch (error) {
      this.failedOnce(error);
    }
    for (const key of this.store.all()) {
      if (key.device !== device) continue;
      const face = this.safeFace(key);
      if (!face) continue;
      try {
        const svg = this.options.paint(face, this.options.language());
        if (svg !== null) pictures[key.id] = svg;
      } catch (error) {
        this.failedOnce(error);
      }
    }
    return pictures;
  }

  /**
   * The game whose actions keys use now: the one played (in front, as game overlays see it; else the game running, the
   * one open in Tavora when several run), else the workspace open in Tavora.
   */
  currentGame(): string | null {
    const front = this.options.gameInFront();
    if (front !== null) return front;
    const running = this.options.gamesRunning();
    const shown = this.options.workspaceShown();
    if (shown !== null && running.has(shown)) return shown;
    if (running.size === 1) return [...running][0]!;
    return shown;
  }

  /** What a key does now: its action for the current game, else its action for everywhere. */
  actionOf(key: SavedKey): DeckAction | null {
    const game = this.currentGame();
    return (game !== null ? key.games[game] : undefined) ?? key.everywhere;
  }

  private pressed(context: string): void {
    const id = this.shown.get(context);
    const key = id ? this.store.key(id) : undefined;
    if (!key) return;
    if (this.takeDialog(key, context)) return;
    const action = this.actionOf(key);
    if (!action) return this.options.openKey(key.id);
    const binding = bindingOf(action);
    if (!binding) return this.options.showWindow();
    const result = this.options.streaming.runBinding(binding);
    if (result === "done") return;
    this.pipe.send({ t: "alert", context });
    const module = action.type === "module" || action.type === "overlay" ? (this.options.moduleName(action.moduleId) ?? action.moduleId) : "";
    const game = action.type === "module" ? this.options.workspaceName(action.workspaceId) : null;
    const words = result === "module-not-running" && game === null ? "streamDeck.press.moduleNotRunningHere" : PRESS_WORDS[result];
    this.options.notify(translate(this.options.language(), words, { module, game: game ?? "" }));
  }

  /** What a key pressed now would take from Tavora's hotkey dialog, or null (none open, or one a key can't take). */
  private dialogAction(): ReturnType<typeof deckActionFor> {
    const asked = this.options.streaming.asked?.();
    const taken = asked ? deckActionFor(asked.binding, asked.label) : null;
    return taken && (taken.workspace === null || (this.options.isWorkspace?.(taken.workspace) ?? true)) ? taken : null;
  }

  /** Whether Tavora's hotkey dialog can take a key now: says so ("Or press a key on your Stream Deck"). */
  takesDialogKey(): boolean {
    return this.status === "connected" && this.shown.size > 0 && this.dialogAction() !== null;
  }

  /**
   * A key pressed while Tavora's hotkey dialog is open: it does the dialog's action from now on, and the dialog closes.
   * One that can't take it (it has actions for too many games) gets Stream Deck's alert and does nothing else; the
   * dialog stays open. False when no dialog a key can take is open.
   */
  private takeDialog(key: SavedKey, context: string): boolean {
    const taken = this.dialogAction();
    if (!taken) return false;
    if (this.assign(key.id, taken.workspace, taken.action)) this.options.streaming.answeredOnDeck?.();
    else this.pipe.send({ t: "alert", context });
    return true;
  }

  // ── Pictures ─────────────────────────────────────────────────────────

  /** What a key shows now. */
  faceOf(key: SavedKey): KeyFace {
    const action = this.actionOf(key);
    return action && this.options.face ? this.options.face(action) : plainFace(action);
  }

  /**
   * Something a key may show changed (Tavora's state, the game, an action): every key showing now whose face changed
   * gets its picture, at most once a second each. Nothing to do while no plugin is connected or no key shows.
   */
  refresh(): void {
    this.syncProfile();
    if (this.status !== "connected" || !this.shown.size || !this.options.paint) {
      this.tickWhileRunning();
      return;
    }
    let running = false;
    for (const context of this.shown.keys()) if (StreamDeck.runs(this.picture(context))) running = true;
    this.tickWhileRunning(running);
  }

  private clock(): number {
    return this.options.clock?.() ?? performance.now();
  }

  /** Draws a key if its face changed (and its wait is over); answers its face now, or null. */
  private picture(context: string): KeyFace | null {
    if (this.status !== "connected" || !this.ready || !this.options.paint) return null;
    const id = this.shown.get(context);
    const key = id ? this.store.key(id) : undefined;
    if (!key) return null;
    const face = this.safeFace(key);
    if (!face || this.waiting.has(context)) return face;
    const language = this.options.language();
    // Words are in Tavora's language: another language is another picture.
    const text = JSON.stringify([face, language]);
    const last = this.sent.get(context);
    if (last?.face === text) return face;
    const wait = last ? last.at + PICTURE_MS - this.clock() : 0;
    if (wait > 0) {
      // The newest face is taken when the wait is over, so a key changing fast shows where it ends up.
      const timer = setTimeout(() => {
        this.waiting.delete(context);
        this.picture(context);
      }, wait);
      timer.unref?.();
      this.waiting.set(context, timer);
      return face;
    }
    this.sent.set(context, { face: text, at: this.clock() });
    let svg: string | null = null;
    try {
      svg = this.options.paint(face, language);
    } catch (error) {
      this.failedOnce(error);
    }
    if (svg !== null) this.pipe.send({ t: "picture", context, svg });
    this.pictureRound++;
    return face;
  }

  /** A face or picture that failed leaves the key as it is: said once, never in the way of what called (a state push). */
  private failedOnce(error: unknown): void {
    if (this.failed) return;
    this.failed = true;
    console.warn("[tavora] a Stream Deck key's picture failed", error);
  }

  /**
   * A module told the overlay of one of its items what it shows (Streaming's overlay.publish): kept for keys (only
   * Clock & Counter's, the newest MAX_STATES), and the keys follow. `null` forgets it (the item is gone).
   */
  published(subject: { owner: string; moduleId: string; workspaceId: string; key: string }, state: JsonValue | null): void {
    if (subject.moduleId !== CLOCK_COUNTER) return;
    const id = stateId(subject);
    this.states.delete(id);
    if (state !== null) {
      this.states.set(id, state);
      if (this.states.size > MAX_STATES) this.states.delete(this.states.keys().next().value!);
    }
    // Many publishes in a row (a module telling every item at once) make one refresh.
    if (this.refreshing) return;
    this.refreshing = true;
    queueMicrotask(() => {
      this.refreshing = false;
      this.refresh();
    });
  }

  /** Drops the item states that match (their workspace or module is gone). */
  private forgetStates(test: (subject: [owner: string, moduleId: string, workspaceId: string, key: string]) => boolean): void {
    for (const id of [...this.states.keys()]) if (test(JSON.parse(id) as [string, string, string, string])) this.states.delete(id);
  }

  /** What a module last told an item's overlay, for liveFace. */
  stateOf(subject: { owner: string; moduleId: string; workspaceId: string; key: string }): JsonValue | undefined {
    return this.states.get(stateId(subject));
  }

  /** Whether a face is a clock that runs: its key changes every second. */
  private static runs(face: KeyFace | null): boolean {
    return face?.kind === "module" && face.live?.kind === "clock" && face.live.running;
  }

  /** A key's face, or null when working it out failed (said once). */
  private safeFace(key: SavedKey): KeyFace | null {
    try {
      return this.faceOf(key);
    } catch (error) {
      this.failedOnce(error);
      return null;
    }
  }

  /** A running clock on a key counts every second; nothing runs while none does. `known` says it, when refresh worked it out. */
  private tickWhileRunning(known?: boolean): void {
    const running =
      known ??
      (this.status === "connected" &&
        [...this.shown.values()].some((id) => {
          const key = this.store.key(id);
          return key !== undefined && StreamDeck.runs(this.safeFace(key));
        }));
    if (running && !this.ticking) {
      this.ticking = setInterval(() => this.refresh(), PICTURE_MS);
      this.ticking.unref?.();
    } else if (!running && this.ticking) {
      clearInterval(this.ticking);
      this.ticking = null;
    }
  }

  /** Forgets what was sent to a key (or every key), and its waiting picture. */
  private forgetPictures(context?: string): void {
    for (const [waiting, timer] of this.waiting) {
      if (context !== undefined && waiting !== context) continue;
      clearTimeout(timer);
      this.waiting.delete(waiting);
    }
    if (context === undefined) this.sent.clear();
    else this.sent.delete(context);
  }

  // ── What Settings does ───────────────────────────────────────────────

  /** Sets what a key does everywhere (`game` null) or in one game; null takes it away. */
  assign(keyId: string, game: string | null, action: DeckAction | null): boolean {
    const done = this.store.assign(keyId, game, action);
    if (done) {
      this.pictureRound++;
      this.refresh();
      this.options.changed();
    }
    return done;
  }

  /** Forgets a key, or every key of a page, that isn't showing now. */
  forget(test: (key: SavedKey) => boolean): void {
    const showing = new Set(this.shown.values());
    if (this.store.forget((key) => !showing.has(key.id) && test(key))) this.options.changed();
  }

  /** A workspace left the library for good: keys drop what they did in it. */
  forgetWorkspace(workspaceId: string): void {
    this.store.dropActions((action, game) => game === workspaceId || ((action.type === "module" || action.type === "overlay") && action.workspaceId === workspaceId));
    this.forgetStates(([, , workspace]) => workspace === workspaceId);
    this.refresh();
  }

  /** A module's data was deleted: keys drop its actions. */
  forgetModule(owner: string, moduleId: string): void {
    this.store.dropActions((action) => (action.type === "module" || action.type === "overlay") && action.owner === owner && action.moduleId === moduleId);
    this.forgetStates(([stateOwner, module]) => stateOwner === owner && module === moduleId);
    this.refresh();
  }

  /** What Settings shows. */
  view(): StreamDeckView {
    const showing = new Set(this.shown.values());
    const connected = new Set(this.devices.filter((device) => device.connected).map((device) => device.id));
    // The devices connected now first, then the ones seen before (an unplugged one says Not connected).
    const listed: DeckDeviceView[] = [
      ...this.devices.filter((device) => device.connected),
      ...this.store
        .knownDevices()
        .filter((device) => !connected.has(device.id))
        .map((device) => ({ ...device, connected: false })),
    ];
    // Numbered in the order Tavora first saw the devices, not in the order shown: unplugging the first of two keeps each name.
    const stable = [...this.store.knownDevices(), ...listed.filter((device) => !this.store.knownDevices().some((known) => known.id === device.id))];
    const names = deviceNames(stable);
    const devices = listed.map((device) => ({ ...device, name: names.get(device.id) ?? device.name }));
    return {
      enabled: this.options.enabled(),
      profileSwitch: this.profileSwitchOn(),
      status: this.status,
      plugin: this.pluginVersion,
      devices,
      keys: this.store.all().map((key) => ({ id: key.id, device: key.device, column: key.column, row: key.row, page: key.page, showing: showing.has(key.id), everywhere: key.everywhere, games: { ...key.games } })),
      pictures: this.pictureRound,
      actions: this.options.enabled() ? (this.options.actionOptions?.() ?? []) : [],
      focus: this.focus,
    };
  }

  /** Quitting: the plugin goes and its keys say Tavora is closed; the link file stays, so a key can start Tavora. */
  async shutdown(): Promise<void> {
    this.profileBack();
    this.stopSession();
    this.settleAll();
    this.forgetPictures();
    if (this.ticking) clearInterval(this.ticking);
    this.ticking = null;
    await this.pipe.stop(true);
    await this.store.flush();
  }
}
