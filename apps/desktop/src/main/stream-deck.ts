// Stream Deck (decided with Nik 2026-12-14; security.md, "Stream Deck"): Tavora's plugin for Elgato's app places a
// "Tavora key" anywhere, and Tavora decides what each one does and shows. Off until the user turns it on in Settings;
// while off, nothing listens and the plugin's keys say "Turn on in Tavora". On, the plugin connects through a named pipe
// (stream-deck-pipe.ts) and tells which keys show and which are pressed. A key does its action for the game played now
// (the game in front, else the workspace open in Tavora), or its action for everywhere. It runs it as its hotkey would
// (Streaming.runBinding): a press counts like a click. One that can't do anything gets Stream Deck's alert and a line
// in Tavora saying why; one with no action opens Tavora at the key, to set it up.
import { translate, type Language, type MessageKey } from "../shared/i18n";
import type { Library } from "./library";
import type { DeckDevice, DeckKey, PluginMessage } from "../shared/stream-deck-protocol";
import { layerBinding, startStopBinding, toggleBinding } from "./game-overlay-service";
import type { BindingPress, Streaming } from "./streaming";
import { DeckPipe } from "./stream-deck-pipe";
import { StreamDeckStore, newId, type DeckAction, type SavedKey } from "./stream-deck-store";

export interface StreamDeckOptions {
  userData: string;
  version: string;
  /** The program that starts Tavora (process.execPath). */
  app: string;
  /** Whether Stream Deck is on, on this PC (library.pc). */
  enabled(): boolean;
  saveEnabled(on: boolean): void;
  streaming: Pick<Streaming, "runBinding">;
  /** The game played now (the one in front), or null. */
  gameInFront(): string | null;
  /** The workspace open in Tavora now, or null. */
  workspaceShown(): string | null;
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

const PRESS_WORDS: Record<Exclude<BindingPress, "done">, MessageKey> = {
  "overlays-off": "streamDeck.press.overlaysOff",
  "nothing-shows": "streamDeck.press.nothingShows",
  "not-on-key": "streamDeck.press.notOnKey",
  "module-missing": "streamDeck.press.moduleMissing",
  "module-not-running": "streamDeck.press.moduleNotRunning",
};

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
        },
        closed: () => {
          this.shown.clear();
          this.devices = [];
          if (this.status === "connected") this.setStatus(this.options.enabled() ? "waiting" : "off");
        },
        outdated: (side) => this.setStatus(side),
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
      if (this.status === "off") this.setStatus("waiting");
    } catch (error) {
      console.warn("[tavora] Stream Deck couldn't listen", error);
    }
  }

  /** The switch in Settings. Off lets the plugin go and removes where it connects; on makes a new key. */
  async setEnabled(on: boolean): Promise<void> {
    this.options.saveEnabled(on);
    if (on) return this.start();
    await this.pipe.stop();
    this.setStatus("off");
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
        if (this.shown.delete(message.context)) this.options.changed();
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
    let id = key.id;
    // A copied key (or a copied profile) has the id of the key it was copied from: it gets one of its own, and does what that one does.
    const twin = [...this.shown].find(([context, shownId]) => shownId === id && context !== key.context);
    if (twin) {
      const original = this.store.key(id);
      id = newId();
      this.pipe.send({ t: "new-id", context: key.context, id });
      this.store.sawKey({ ...key, id }, this.shownOn(key.device), this.now());
      if (original) {
        for (const [game, action] of Object.entries(original.games)) this.store.assign(id, game, action);
        this.store.assign(id, null, original.everywhere);
      }
    } else {
      this.store.sawKey(key, this.shownOn(key.device), this.now());
    }
    this.shown.set(key.context, id);
    this.options.changed();
  }

  /** The ids of the keys showing on a device now. */
  private shownOn(device: string): string[] {
    return [...this.shown.values()].filter((id) => this.store.key(id)?.device === device);
  }

  /** The game whose actions keys use now: the one played, else the workspace open in Tavora. */
  currentGame(): string | null {
    return this.options.gameInFront() ?? this.options.workspaceShown();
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
    const action = this.actionOf(key);
    if (!action) return this.options.openKey(key.id);
    const binding = bindingOf(action);
    if (!binding) return this.options.showWindow();
    const result = this.options.streaming.runBinding(binding);
    if (result === "done") return;
    this.pipe.send({ t: "alert", context });
    const module = action.type === "module" || action.type === "overlay" ? (this.options.moduleName(action.moduleId) ?? action.moduleId) : "";
    const game = action.type === "module" ? (this.options.workspaceName(action.workspaceId) ?? "") : "";
    this.options.notify(translate(this.options.language(), PRESS_WORDS[result], { module, game }));
  }

  // ── What Settings does ───────────────────────────────────────────────

  /** Sets what a key does everywhere (`game` null) or in one game; null takes it away. */
  assign(keyId: string, game: string | null, action: DeckAction | null): boolean {
    const done = this.store.assign(keyId, game, action);
    if (done) this.options.changed();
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
  }

  /** A module's data was deleted: keys drop its actions. */
  forgetModule(owner: string, moduleId: string): void {
    this.store.dropActions((action) => (action.type === "module" || action.type === "overlay") && action.owner === owner && action.moduleId === moduleId);
  }

  /** What Settings shows. */
  view() {
    return {
      enabled: this.options.enabled(),
      status: this.status,
      plugin: this.pluginVersion,
      devices: this.devices,
      knownDevices: this.store.knownDevices(),
      keys: this.store.all().map((key) => ({ ...key, showing: [...this.shown.values()].includes(key.id) })),
      game: this.currentGame(),
    };
  }

  /** Quitting: the plugin goes and its keys say Tavora is closed; the link file stays, so a key can start Tavora. */
  async shutdown(): Promise<void> {
    await this.pipe.stop(true);
    await this.store.flush();
  }
}
