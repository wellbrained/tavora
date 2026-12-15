// Settings > Streaming and what modules use of it: Stream overlays (overlays.ts) and hotkeys for module actions
// (hotkeys.ts). The host lends it the library, the installed modules, the workspace shown now and its panels; this keeps
// the stores, the overlay server, the keys registered with the system and Tavora's hotkey dialog.
import type { ModuleManifest } from "@tavora/module-schema";
import type { HotkeyBinding, HotkeySetResult, JsonValue, OverlayLinkResult } from "@tavora/sdk/protocol";
import type { ActionResult, HotkeyRequestView, StreamingView } from "../shared/host-api";
import { isHotkey } from "../shared/hotkey-keys";
import { translate, type Language } from "../shared/i18n";
import { HostError } from "./errors";
import { isOverlayAction, type OverlayPress } from "./game-overlay-service";
import { OVERLAY_LAYER_ACTION, OVERLAY_START_ACTION } from "./game-overlays";
import { HotkeyRegistrar, HotkeyStore, sameBinding, type HotkeyRecord, type ShortcutRegistry } from "./hotkeys";
import { OverlayServer, OverlayStore, overlayUrl, type OverlayLink, type OverlaySubject } from "./overlays";
import type { OverlayPictures } from "./overlay-pictures";
import type { GrantSubject } from "./grants";
import type { GrantStore } from "./grants";
import type { ConnectorQuestions } from "./panel-gate";
import type { Shell } from "./shell";
import type { WorkspaceNames } from "./workspace-lookup";

/** A module as streaming needs it: who owns it, its manifest and the real path of its package. */
export interface StreamingModule {
  owner: string;
  root: string;
  manifest: Pick<ModuleManifest, "id" | "name" | "overlay" | "overlaySize" | "actions" | "permissions">;
}

/** A panel of the workspace shown now that hears a hotkey. */
export interface HotkeyListener {
  moduleId: string;
  /** When the user last used the panel; a press goes to the module's panel used last. */
  usedAt: number;
  /** False while it runs only with its game, out of sight: a press goes to a panel in sight first. True when left out. */
  inSight?(): boolean;
  /** The panel's workspace: a press goes only to a panel of the key's own workspace (not one lent or kept from another). */
  readonly workspaceId?: string;
  hotkeyPressed(binding: HotkeyBinding): void;
}

/** A module whose grant can be looked up: the manifest carries the version and permissions grants are kept by. */
export type GrantedModule = StreamingModule & { manifest: GrantSubject["manifest"] };

export interface StreamingOptions {
  userData: string;
  settings(): { streamOverlays: boolean; overlayPort: number };
  saveSettings(next: { streamOverlays?: boolean; overlayPort?: number }): void;
  /** The modules installed now: `shown` for their names in Tavora's language, `get` for what the user granted them. */
  installed: { shown(moduleId: string): StreamingModule | undefined; get(moduleId: string): GrantedModule | undefined };
  /** What the user granted each module (the stream-overlay connector is checked here). */
  grants: Pick<GrantStore, "allowed">;
  /** Asks the user in Tavora's consent dialog for a connector the module asks for on request; whether they allowed it (ConnectorQuestions.ask). */
  askConnector: ConnectorQuestions["ask"];
  /** The workspace shown now, or null. */
  workspaceId(): string | null;
  workspaces: Pick<WorkspaceNames, "name">;
  /** Every open panel's view; the module panels among them hear the hotkeys. */
  panels: { adapters(): readonly { hotkeys?: HotkeyListener }[] };
  shortcuts: ShortcutRegistry;
  writeClipboard(text: string): void;
  shell: Pick<Shell, "openSetting" | "focus">;
  language(): Language;
  changed(): void;
  /** Which overlay links OBS has open changed (streamedSubjects): the panels feeding them follow. */
  streamsChanged?(): void;
  /**
   * What a module told the overlay of one of its items (overlay.publish; null: overlay.remove), whatever the grants:
   * Stream Deck keys show some of it (stream-deck.ts, Clock & Counter), in memory only.
   */
  published?(subject: OverlaySubject, state: JsonValue | null): void;
  /** The pictures modules handed over for their overlay pages (overlay-pictures.ts), the one store the host keeps; a link's page shows its module's. */
  pictures: Pick<OverlayPictures, "get">;
}

/** What game overlays need of the hotkeys: which of their keys work now, and what a press does (game-overlay-service.ts). */
export interface OverlayKeys {
  /** Whether something shows over a game or the screen now; the keys of game overlays work only then, but for the start or stop key. */
  showing(): boolean;
  wants(record: HotkeyRecord): boolean;
  /** Whether the user has a game overlay for this key. */
  has(subject: OverlaySubject): boolean;
  pressed(record: HotkeyRecord): void;
  /** Does what the key does, saying why when it can't (a Stream Deck key, which shows an alert then). */
  tryPress?(record: Omit<HotkeyRecord, "label" | "accelerator">): OverlayPress;
  /** Whether the key works over every game (the layer key, a general overlay's key): it collides with any workspace's keys. */
  general(binding: Omit<HotkeyRecord, "label" | "accelerator">): boolean;
  /**
   * Whether an item of this module from this workspace (an overlay, or a panel's live view) is in a setup whose keys work
   * now: the module's own keys work then too, also while its workspace isn't shown in Tavora.
   */
  moduleShowing(module: Pick<HotkeyRecord, "owner" | "moduleId" | "workspaceId">): boolean;
}

interface PendingHotkey {
  id: number;
  binding: Omit<HotkeyRecord, "label" | "accelerator">;
  /** For a key of game overlays: the words the dialog uses; the dialog stays open when the workspace shown changes. */
  overlay?: { module: string; action: string };
  label: string;
  error: string | null;
  resolve(result: HotkeySetResult): void;
}

/** What a binding run from a Stream Deck key did (Streaming.runBinding). */
export type BindingPress = OverlayPress | "module-missing" | "action-missing" | "module-not-running";

export class Streaming {
  private readonly server: OverlayServer;
  private readonly registrar: HotkeyRegistrar;
  /** The overlay states and links, which game overlays read the same way (game-overlay-service.ts). */
  get overlayStore(): OverlayStore {
    return this.overlays;
  }

  /**
   * Whether the user granted `owner`'s module the stream-overlay connector, as it is installed now. A copy of another
   * owner installed under the same id (a development folder over a catalog copy) has its own grant, never this one.
   */
  private overlayGranted(moduleId: string, owner: string): boolean {
    const module = this.options.installed.get(moduleId);
    return module !== undefined && module.owner === owner && this.options.grants.allowed(module).connectors.includes("stream-overlay");
  }

  /**
   * Every module panel with a page: those of the workspace shown, and those running elsewhere (lent to the game layer,
   * running for an overlay or with their game, or kept hidden from the workspace just left).
   */
  private panelListeners(): HotkeyListener[] {
    return this.options.panels.adapters().flatMap((view) => (view.hotkeys ? [view.hotkeys] : []));
  }

  private pending: PendingHotkey | null = null;
  private nextRequest = 1;
  private overlayKeys: OverlayKeys | null = null;

  private constructor(
    private readonly options: StreamingOptions,
    private readonly overlays: OverlayStore,
    private readonly hotkeys: HotkeyStore,
  ) {
    // A link's page gets only the pictures of its own module (publisher and id) in its own workspace.
    this.server = new OverlayServer({
      store: overlays,
      page: (link) => this.pageOf(link),
      picture: (link, id) => options.pictures.get(link, id),
      streamsChanged: () => options.streamsChanged?.(),
    });
    this.registrar = new HotkeyRegistrar(options.shortcuts, (record) => this.pressed(record));
  }

  static async create(options: StreamingOptions): Promise<Streaming> {
    const streaming = new Streaming(options, await OverlayStore.load(options.userData), await HotkeyStore.load(options.userData));
    if (options.settings().streamOverlays) await streaming.server.start(options.settings().overlayPort);
    return streaming;
  }

  /** The overlay page of a link's module, while it may serve one: installed under the link's owner, with the connector granted. */
  private pageOf(link: OverlayLink): { root: string; entry: string } | null {
    const module = this.options.installed.shown(link.moduleId);
    if (!module || module.owner !== link.owner || !module.manifest.overlay || !this.overlayGranted(link.moduleId, link.owner)) return null;
    return { root: module.root, entry: module.manifest.overlay };
  }

  /** The overlays OBS has open now (or had a moment ago): their panels keep running, as for a game overlay. */
  streamedSubjects(): OverlaySubject[] {
    return this.server.streamed().map(({ owner, moduleId, workspaceId, key }) => ({ owner, moduleId, workspaceId, key }));
  }

  /** Ends open Stream overlay pages of modules that may no longer serve one; called when grants or modules change. */
  recheckStreams(): void {
    this.server.recheck();
  }

  /** Lets game overlays have keys (game-overlay-service.ts); made after Streaming, which it needs. */
  useOverlayKeys(keys: OverlayKeys): void {
    this.overlayKeys = keys;
  }

  // ── What a module panel gets ─────────────────────────────────────────

  /**
   * overlay.* for a panel of `module` in `workspaceId`; the bridge checked the keys, and the capability for resetLink.
   * copyLink needs the connector too: a module that asks for it on request gets Tavora's consent dialog there the first
   * time. publish and remove need no capability: they only set what a link or a game overlay shows.
   */
  overlayFor(module: StreamingModule, workspaceId: string) {
    const subject = (key: string): OverlaySubject => ({ owner: module.owner, moduleId: module.manifest.id, workspaceId, key });
    const granted = async (): Promise<boolean> => {
      if (this.overlayGranted(module.manifest.id, module.owner)) return true;
      // Refused as without the grant unless the module asks for it on request; then Tavora asks the user.
      return this.options.askConnector(module, "stream-overlay", { name: "overlay.copyLink", capability: "overlay" });
    };
    return {
      publish: (key: string, state: JsonValue) => {
        // Without the connector nothing reads a link, so state is kept only for a key that a game overlay shows.
        // Otherwise a module could fill the disk, or keep feeding a link it lost the right to.
        const own = subject(key);
        if (this.overlayGranted(module.manifest.id, module.owner) || this.overlayKeys?.has(own)) this.overlays.publish(own, state);
        this.options.published?.(own, state);
      },
      remove: (key: string) => {
        this.overlays.remove(subject(key));
        this.options.published?.(subject(key), null);
      },
      copyLink: async (key: string): Promise<OverlayLinkResult> => {
        if (!(await granted())) return "denied";
        const link = this.overlays.link(subject(key));
        const port = this.server.port;
        if (!this.options.settings().streamOverlays || port === null) {
          this.options.shell.openSetting("stream-overlays");
          return "off";
        }
        this.options.writeClipboard(overlayUrl(port, link.token));
        return "copied";
      },
      resetLink: (key: string) => this.overlays.reset(subject(key)),
      /** Whether copyLink would open Tavora's own window now: the consent dialog, or the setting that is off. */
      copyNeedsWindow: (): boolean =>
        !this.overlayGranted(module.manifest.id, module.owner) || !this.options.settings().streamOverlays || this.server.port === null,
    };
  }

  /** hotkeys.* for a panel of `module` in `workspaceId`; the module view checked the action and the click. */
  hotkeysFor(module: StreamingModule, workspaceId: string) {
    // The user's own keys for the module's overlays ($overlay, $layer) are Tavora's: the module neither sees nor removes them.
    const own = (record: HotkeyRecord) => record.owner === module.owner && record.moduleId === module.manifest.id && record.workspaceId === workspaceId && !isOverlayAction(record.action);
    return {
      list: (): HotkeyBinding[] => this.hotkeys.of(module.owner, module.manifest.id, workspaceId).filter((record) => !isOverlayAction(record.action)).map(({ action, target }) => ({ action, target })),
      set: (action: string, target: string, label: string) => this.ask({ owner: module.owner, moduleId: module.manifest.id, workspaceId, action, target }, label),
      remove: (target: string, action: string | null) => {
        const matches = (record: HotkeyRecord) => own(record) && record.target === target && (action === null || record.action === action);
        // The module took the item's key itself: an Undo from Settings has nothing of it to bring back.
        this.dropRemovedKeys(matches);
        if (this.hotkeys.remove(matches)) this.changed();
      },
    };
  }

  // ── The hotkey dialog ────────────────────────────────────────────────

  /** Opens Tavora's hotkey dialog; resolves with what the user did there. Only for the workspace shown now. */
  private ask(binding: PendingHotkey["binding"], label: string, overlay?: PendingHotkey["overlay"]): Promise<HotkeySetResult> {
    if (!overlay && this.options.workspaceId() !== binding.workspaceId) throw new HostError("PERMISSION_DENIED", "hotkeys.set works only in the workspace shown now");
    this.pending?.resolve("cancelled");
    // Every key goes free while the dialog is open, so it can catch keys set already.
    this.registrar.pause();
    return new Promise<HotkeySetResult>((resolve) => {
      this.pending = { id: this.nextRequest++, binding, label, error: null, resolve, ...(overlay ? { overlay } : {}) };
      this.options.shell.focus();
      this.changed();
    });
  }

  /** Opens the hotkey dialog for a key of game overlays (Settings > Overlays), which is set for any workspace, not only the one shown. */
  askOverlayKey(binding: PendingHotkey["binding"], label: string, words: { module: string; action: string }): Promise<HotkeySetResult> {
    return this.ask(binding, label, words);
  }

  /** The key set for a binding, and whether another program holds it. */
  keyOf(binding: Omit<HotkeyRecord, "label" | "accelerator">): { accelerator: string; taken: boolean } | null {
    const record = this.hotkeys.find(binding);
    return record ? { accelerator: record.accelerator, taken: this.registrar.taken.has(record.accelerator) } : null;
  }

  /** The whole record of a binding's key (a copy), or null; what undo keeps to give an item its key back. */
  keyRecord(binding: Omit<HotkeyRecord, "label" | "accelerator">): HotkeyRecord | null {
    const record = this.hotkeys.find(binding);
    return record ? { ...record } : null;
  }

  /** Gives a binding its key back as it was (undo brought its item back), unless it has one again or another key uses it now. */
  restoreKey(record: HotkeyRecord): boolean {
    if (this.hotkeys.find(record) || this.hotkeys.conflict(record, record.accelerator, (key) => this.overlayKeys?.general(key) ?? false)) return false;
    if (!this.hotkeys.set(record)) return false;
    this.changed();
    return true;
  }

  /** Takes away the hotkeys matching `test`. */
  removeKeys(test: (record: HotkeyRecord) => boolean): void {
    if (this.hotkeys.remove(test)) this.changed();
  }

  /**
   * Takes away the hotkeys matching `test`; when none is set for `to` yet, the one set last (the last of the file)
   * is given to `to` instead, if no other key uses it. For keys that a newer Tavora replaced by another.
   */
  moveKey(test: (record: HotkeyRecord) => boolean, to: Omit<HotkeyRecord, "label" | "accelerator">): void {
    const last = this.hotkeys.all().filter(test).at(-1);
    const removed = this.hotkeys.remove(test);
    if (last && !this.hotkeys.find(to) && !this.hotkeys.conflict(to, last.accelerator, (key) => this.overlayKeys?.general(key) ?? false)) {
      this.hotkeys.set({ ...to, label: last.label, accelerator: last.accelerator });
      this.changed();
    } else if (removed) this.changed();
  }

  /** The user's answer in the hotkey dialog. A refused key keeps the dialog open with the reason. */
  answer(id: number, choice: "set" | "remove" | "cancel", accelerator?: string): ActionResult {
    const pending = this.pending;
    if (!pending || pending.id !== id) return { ok: true };
    const say = (key: Parameters<typeof translate>[1], params?: Record<string, string>) => translate(this.options.language(), key, params);
    if (choice === "set") {
      if (!isHotkey(accelerator)) {
        pending.error = say("hotkey.unsupported");
        this.changed();
        return { ok: true };
      }
      const other = this.hotkeys.conflict(pending.binding, accelerator, (key) => this.overlayKeys?.general(key) ?? false);
      if (other) {
        pending.error = say("hotkey.inUse", { label: other.label, action: this.actionName(other) });
        this.changed();
        return { ok: true };
      }
      if (this.registrar.isTaken(accelerator)) {
        pending.error = say("hotkey.taken");
        this.changed();
        return { ok: true };
      }
      if (!this.hotkeys.set({ ...pending.binding, label: pending.label, accelerator })) {
        pending.error = say("hotkey.tooMany");
        this.changed();
        return { ok: true };
      }
    } else if (choice === "remove") {
      this.hotkeys.remove((record) => sameBinding(record, pending.binding));
    }
    this.close(choice === "set" ? "set" : choice === "remove" ? "removed" : "cancelled");
    return { ok: true };
  }

  private close(result: HotkeySetResult): void {
    const pending = this.pending;
    this.pending = null;
    this.registrar.resume();
    pending?.resolve(result);
    this.changed();
  }

  /** The workspace changed or its panel went away while the dialog was open: it closes. */
  private dropStalePending(): void {
    const pending = this.pending;
    if (pending && !pending.overlay && (this.options.workspaceId() !== pending.binding.workspaceId || !this.panelListeners().some((panel) => panel.moduleId === pending.binding.moduleId))) this.close("cancelled");
  }

  // ── Keys registered with the system ──────────────────────────────────

  /**
   * Registers the hotkeys that should work now: the workspace shown now, modules with a panel in it; and, while
   * something shows over a game or the screen, the keys of a module whose item is on screen there and whose panel runs
   * for it (from any workspace). Cheap when nothing changed, so the host calls it on every state push.
   */
  sync(): void {
    this.dropStalePending();
    const workspaceId = this.options.workspaceId();
    const listeners = this.panelListeners();
    // Only a panel of the workspace itself needs its keys: not one kept hidden from another workspace, or lent from it.
    const open = new Set(listeners.filter((panel) => (panel.workspaceId ?? workspaceId) === workspaceId).map((panel) => panel.moduleId));
    const installed = (record: HotkeyRecord) => this.options.installed.shown(record.moduleId)?.owner === record.owner;
    const wanted = workspaceId === null ? [] : this.hotkeys.all().filter((record) => record.workspaceId === workspaceId && !isOverlayAction(record.action) && open.has(record.moduleId) && installed(record));
    // The keys of game overlays follow what shows instead (a game's setup, All games, Everywhere), so they take no key
    // from other programs while nothing does. An item's key works where the item shows. The start or stop key is wanted
    // while stopped too.
    const showing = this.overlayKeys?.showing() ?? false;
    const overlayWanted = this.hotkeys.all().filter((record) => isOverlayAction(record.action) && (showing || record.action === OVERLAY_START_ACTION) && this.overlayKeys?.wants(record));
    if (showing) {
      // A counter's or a song's key works in game while its overlay is there, whatever Tavora shows. A key the workspace
      // shown has, one of a game overlay, or one taken by an earlier overlay's module wins: one press, one action.
      const taken = new Set([...wanted, ...overlayWanted].map((record) => record.accelerator));
      for (const record of this.hotkeys.all()) {
        if (record.workspaceId === workspaceId || isOverlayAction(record.action) || taken.has(record.accelerator) || !installed(record) || !this.runsForOverlay(record, listeners)) continue;
        taken.add(record.accelerator);
        wanted.push(record);
      }
    }
    wanted.push(...overlayWanted);
    this.registrar.apply(wanted);
  }

  /** Whether the record's module has an item on screen over a game or the screen, and a panel of its workspace runs for it. */
  private runsForOverlay(record: Omit<HotkeyRecord, "label" | "accelerator">, listeners: readonly HotkeyListener[]): boolean {
    if (!this.overlayKeys?.showing() || !this.overlayKeys.moduleShowing(record)) return false;
    return listeners.some((panel) => panel.moduleId === record.moduleId && panel.workspaceId === record.workspaceId);
  }

  /**
   * One press is one action: it goes to one panel of the module, the one used last, so several panels don't each act on
   * it, and always to a panel of the key's own workspace (never one lent from, or kept hidden from, another workspace);
   * for a key of a workspace not shown, only while its module's item is on screen. A panel in sight comes first: one
   * running only with its game can't act on what needs the user (PanelGate), so the press would be lost there.
   */
  private pressed(record: HotkeyRecord): void {
    if (isOverlayAction(record.action)) return this.overlayKeys?.pressed(record);
    this.pressModule(record);
  }

  /** A module's action, to the panel the press goes to; whether there was one. */
  private pressModule(record: Omit<HotkeyRecord, "label" | "accelerator">): boolean {
    const listeners = this.panelListeners();
    // A key of a workspace not shown works only for a panel of that workspace running behind the module's item on screen.
    const shown = this.options.workspaceId() === record.workspaceId;
    if (!shown && !this.runsForOverlay(record, listeners)) return false;
    const inSight = (item: HotkeyListener) => (item.inSight?.() ?? true ? 1 : 0);
    const panel = listeners
      .filter((item) => item.moduleId === record.moduleId && (item.workspaceId ?? record.workspaceId) === record.workspaceId)
      .sort((a, b) => inSight(b) - inSight(a) || b.usedAt - a.usedAt)[0];
    panel?.hotkeyPressed({ action: record.action, target: record.target });
    return panel !== undefined;
  }

  /**
   * Runs what a hotkey of this binding runs, by the same rules, for a Stream Deck key (stream-deck.ts), which has no key
   * of the keyboard: `done`, or why it couldn't, so the key can say so. A module's action needs the module installed as
   * it was set and one of its panels running in the binding's workspace, as a hotkey does.
   */
  runBinding(binding: Omit<HotkeyRecord, "label" | "accelerator">): BindingPress {
    if (isOverlayAction(binding.action)) return this.overlayKeys?.tryPress?.(binding) ?? "overlays-off";
    if (this.options.installed.shown(binding.moduleId)?.owner !== binding.owner) return "module-missing";
    if (!this.options.installed.shown(binding.moduleId)?.manifest.actions?.some((action) => action.id === binding.action)) return "action-missing";
    return this.pressModule(binding) ? "done" : "module-not-running";
  }

  private changed(): void {
    this.options.changed();
  }

  // ── Settings > Streaming ─────────────────────────────────────────────

  async setOverlays(enabled: boolean): Promise<void> {
    this.options.saveSettings({ streamOverlays: enabled });
    if (enabled) await this.server.start(this.options.settings().overlayPort);
    else await this.server.stop();
  }

  async setPort(port: number): Promise<void> {
    this.options.saveSettings({ overlayPort: port });
    if (this.options.settings().streamOverlays) await this.server.start(port);
  }

  /** Every overlay link gets a new address; the old ones stop working. */
  resetLinks(): void {
    this.overlays.resetAll();
  }

  /**
   * The user removed a hotkey in Settings. Answers with how to give it back (for Undo), or null when it wasn't set; that
   * says false once the binding has a key again, another one uses it, or its workspace or module is gone.
   */
  removeHotkey(binding: Omit<HotkeyRecord, "label" | "accelerator">): (() => boolean) | null {
    const record = this.keyRecord(binding);
    if (!record) return null;
    this.removeKeys((other) => sameBinding(other, binding));
    this.removedKeys.add(record);
    return () => this.removedKeys.delete(record) && this.restoreKey(record);
  }

  /** Keys removed in Settings that Undo may still give back. */
  private readonly removedKeys = new Set<HotkeyRecord>();

  private dropRemovedKeys(test: (record: HotkeyRecord) => boolean): void {
    for (const record of this.removedKeys) if (test(record)) this.removedKeys.delete(record);
  }

  /** A workspace left the library for good: its overlay links and hotkeys go too. */
  forgetWorkspace(workspaceId: string): void {
    this.overlays.forget((link) => link.workspaceId === workspaceId);
    this.hotkeys.remove((record) => record.workspaceId === workspaceId);
    this.dropRemovedKeys((record) => record.workspaceId === workspaceId);
  }

  /** A module's data was deleted: its overlay links and hotkeys go too. */
  forgetModule(owner: string, moduleId: string): void {
    this.overlays.forget((link) => link.owner === owner && link.moduleId === moduleId);
    this.hotkeys.remove((record) => record.owner === owner && record.moduleId === moduleId);
    this.dropRemovedKeys((record) => record.owner === owner && record.moduleId === moduleId);
  }

  private actionName(record: Pick<HotkeyRecord, "moduleId" | "action">): string {
    if (isOverlayAction(record.action)) {
      const key = record.action === OVERLAY_LAYER_ACTION ? "overlays.layerAction" : record.action === OVERLAY_START_ACTION ? "overlays.startKeyAction" : "overlays.toggleAction";
      return translate(this.options.language(), key);
    }
    return this.options.installed.shown(record.moduleId)?.manifest.actions?.find((action) => action.id === record.action)?.name ?? record.action;
  }

  view(): StreamingView {
    const settings = this.options.settings();
    return {
      overlays: { enabled: settings.streamOverlays, port: settings.overlayPort, status: this.server.status },
      // The links OBS can use: of modules that may serve one, with the page they show.
      links: this.overlays
        .all()
        .filter((link) => this.pageOf(link) !== null)
        .map((link) => ({
          owner: link.owner,
          moduleId: link.moduleId,
          moduleName: this.options.installed.shown(link.moduleId)?.manifest.name ?? link.moduleId,
          workspaceId: link.workspaceId,
          workspaceName: this.options.workspaces.name(link.workspaceId) ?? link.workspaceId,
          key: link.key,
        })),
      hotkeys: this.hotkeyViews(),
    };
  }

  /** Every hotkey set for a module action, in every workspace, as Settings lists them. */
  hotkeyViews(): StreamingView["hotkeys"] {
    return this.hotkeys.all().filter((record) => !isOverlayAction(record.action)).map((record) => ({
      owner: record.owner,
      workspaceId: record.workspaceId,
      workspaceName: this.options.workspaces.name(record.workspaceId) ?? record.workspaceId,
      moduleId: record.moduleId,
      moduleName: this.options.installed.shown(record.moduleId)?.manifest.name ?? record.moduleId,
      action: record.action,
      actionName: this.actionName(record),
      target: record.target,
      label: record.label,
      accelerator: record.accelerator,
      taken: this.registrar.taken.has(record.accelerator),
      }));
  }

  request(): HotkeyRequestView | null {
    const pending = this.pending;
    if (!pending) return null;
    const current = this.hotkeys.find(pending.binding)?.accelerator ?? null;
    return {
      id: pending.id,
      moduleName: pending.overlay?.module ?? this.options.installed.shown(pending.binding.moduleId)?.manifest.name ?? pending.binding.moduleId,
      actionName: pending.overlay?.action ?? this.actionName(pending.binding),
      label: pending.label,
      current,
      error: pending.error,
    };
  }

  /** What the hotkey dialog sets now, for a Stream Deck key pressed while it is open; null while it is closed. */
  asked(): { binding: PendingHotkey["binding"]; label: string } | null {
    const pending = this.pending;
    return pending ? { binding: { ...pending.binding }, label: pending.label } : null;
  }

  /** A Stream Deck key took the dialog's action: the dialog closes. The module hears "cancelled": its own keys didn't change. */
  answeredOnDeck(): void {
    if (this.pending) this.close("cancelled");
  }

  /** Writes the last overlay states and leaves keys and the overlay server running (the cloud copy saves before it copies). */
  save(): Promise<void> {
    return this.overlays.save();
  }

  /** Quitting: keys go back to the system, and the last overlay states are written. */
  async shutdown(): Promise<void> {
    this.pending?.resolve("cancelled");
    this.pending = null;
    this.registrar.clear();
    await this.server.stop();
    await this.overlays.save();
  }
}
