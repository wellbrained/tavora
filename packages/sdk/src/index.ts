// @tavora/sdk: thin typed client for modules running inside Tavora Desktop.
// The host enforces every check; this package only marshals typed calls.
import { liveApi, type LiveApi } from "./live.js";
import { networkFetchQueue, type NetworkFetchInit } from "./fetch-queue.js";
export type { NetworkFetchInit } from "./fetch-queue.js";
export type { LiveApi, LiveConnection, LiveInfo } from "./live.js";
import { menuParams, pickReadOnlyParams, skinParams, tooltipParams, tooltipShowParams, type MenuOptions, type TooltipMoveOptions, type TooltipShowOptions } from "./anchor.js";
import { takeTestSdk } from "./test-slot.js";
import type { TooltipSkin } from "./tooltip-types.js";
export type { TooltipAnchor, TooltipRequest, TooltipContent, TooltipSkin, TooltipEffectRun, TooltipTextRun, TooltipBlock, TooltipIcon, TooltipArtTag, TooltipSheetCell } from "./tooltip-types.js";
export { tooltipSheetCell, cellFits, TOOLTIP_SHEET_LIMITS } from "./protocol.js";
export type { AnchorTarget, MenuOptions, TooltipMoveOptions, TooltipShowOptions } from "./anchor.js";
// Protocol reference: apps/docs/reference/protocol.md.

import {
  MIN_TAVORA,
  supportsCall,
  type SupportedCall,
  APP_BLOB_PATH,
  BLOB_PATH,
  CLIPBOARD_PATH,
  PICTURES_PATH,
  JSON_EXPORT_PATH,
  JSON_SAVE_PATH,
  JSON_OPEN_PATH,
  FILE_SAVE_PATH,
  FILE_OPEN_PATH,
  FILE_NAME_HEADER,
  FILE_KIND_HEADER,
  FILE_KINDS,
  MAX_FILE_BYTES,
  type FileKind,
  type OpenedFile,
  READ_ONLY_FILE_PATH,
  MAX_READ_ONLY_FILE_BYTES,
  checkFileReference,
  FOLDER_READ_PATH,
  FOLDER_SAVE_PATH,
  MAX_SAVE_BYTES,
  MAX_SAVE_FILE_BYTES,
  MAX_SAVE_FILES,
  type FolderSaved,
  type FolderSaveFile,
  type FolderSaveInput,
  type GameChange,
  type Account,
  type AccountForgetRequest,
  type FolderChange,
  type FolderListing,
  type FolderState,
  type OrganizeFile,
  type OrganizeResult,
  type OrganizeState,
  type PickNear,
  type ReadOnlyFile,
  type ReadOnlyFileState,
  HELLO_MESSAGE,
  LIMITS,
  MAX_OVERLAY_CSS,
  OVERLAY_COLOR_SCHEME_MESSAGE,
  OVERLAY_CSS_MESSAGE,
  OVERLAY_FRAME_PARAM,
  OVERLAY_FONT_PATH,
  OVERLAY_STATE_PATH,
  OVERLAY_PICTURE_ID,
  OVERLAY_PICTURE_PATH,
  OVERLAY_PICTURES_PATH,
  type OverlayPictureInfo,
  PORT_MESSAGE,
  PROTOCOL_VERSION,
  type AiUsageAccountInfo,
  type AiUsageReading,
  type SystemApps,
  type SystemTraffic,
  type SystemInfo,
  type SystemSnapshot,
  type SystemWatchBlocks,
  type SystemInterval,
  type SystemConnection,
  type SystemConnectionLog,
  type SystemConnectionSettings,
  type MediaAction,
  type MediaState,
  type BlobInfo,
  type BlobUsage,
  type Capability,
  type DiscordCommand,
  type DiscordCommands,
  type DiscordEvent,
  type DiscordEventName,
  type DiscordResult,
  type DiscordState,
  type DocumentChange,
  type DocumentSummary,
  type ErrorCode,
  type ErrorPayload,
  type EventName,
  type Events,
  type HandshakeResult,
  type HostMessage,
  type HotkeyBinding,
  type HotkeySetResult,
  type JsonValue,
  type LeaderboardMine,
  type LeaderboardPeriod,
  type LeaderboardResult,
  type LeaderboardStatus,
  type LeaderboardSubmitResult,
  type LeaderboardTop,
  type MethodName,
  type Methods,
  type NetworkRequest,
  type NetworkResponse,
  type OverlayLinkResult,
  type GameOverlayResult,
  type PanelOverGameToggle,
  type OverlaySource,
  type PageResponse,
  type PanelContent,
  type FolderRange,
  type PanelLaunch,
  type PanelOpenManyResult,
  type PanelOpenResult,
  type PutDocumentParams,
  type TavoraDocument,
  type TavoraTheme,
  type TavoraWorkspace,
  type TavoraViewport,
} from "./protocol.js";

export type {
  GameChange,
  Account,
  AccountForgetRequest,
  AccountStatus,
  LiveCloseReason,
  LiveMessage,
  FolderChange,
  FolderEntry,
  FolderSaved,
  FolderSaveFile,
  FolderSaveInput,
  FolderListing,
  FolderRange,
  FolderState,
  OrganizeFile,
  OrganizeResult,
  OrganizeSkip,
  OrganizeState,
  PickNear,
  PickNearFile,
  PickNearFolder,
  ReadOnlyFile,
  ReadOnlyFileState,
  LeaderboardMine,
  LeaderboardMineBoard,
  LeaderboardOutcomeResult,
  LeaderboardPeriod,
  LeaderboardRejection,
  LeaderboardResult,
  LeaderboardRow,
  LeaderboardStanding,
  LeaderboardStatus,
  LeaderboardSubmitResult,
  LeaderboardTop,
  LeaderboardValueResult,
  HotkeyBinding,
  HotkeySetResult,
  OverlayLinkResult,
  GameOverlayResult,
  PanelOverGameToggle,
  OverlaySource,
  OverlayPictureInfo,
  OverlayPictureType,
  AiUsageAccountInfo,
  AiUsageReading,
  SystemApp,
  SystemApps,
  SystemTraffic,
  SystemTrafficPeriod,
  SystemInfo,
  SystemSnapshot,
  SystemWatchBlocks,
  SystemInterval,
  SystemDriveKind,
  SystemConnection,
  SystemConnectionLog,
  SystemConnectionSettings,
  SystemOutage,
  SystemOutageKind,
  MediaAction,
  MediaSession,
  MediaState,
  MediaStatus,
  BlobInfo,
  BlobType,
  PictureType,
  AudioType,
  BlobUsage,
  Capability,
  DiscordCommand,
  DiscordCommands,
  DiscordEvent,
  DiscordEventName,
  DiscordResult,
  DiscordState,
  DocumentChange,
  DocumentSummary,
  ErrorCode,
  HandshakeResult,
  JsonValue,
  MenuEntry,
  MenuRequest,
  NetworkRequest,
  NetworkResponse,
  PageResponse,
  PanelContent,
  PanelLaunch,
  PanelOpenManyResult,
  PanelOpenResult,
  PutDocumentParams,
  TavoraDocument,
  TavoraTheme,
  TavoraViewport,
  TavoraWorkspace,
  StyleLooks,
  StylePart,
  StyleValues,
  TavoraStyle,
  TabOverflow,
  ThemeFont,
  ThemeToken,
  ToastPosition,
} from "./protocol.js";
import { localDay } from "./local-day.js";
export { CLASSIC_STYLE, STYLE_LOOKS, STYLE_PARTS, STYLE_RANGES, STYLE_TAVORA, STYLE_VARIABLES, styleMarks } from "./protocol.js";
export { TAB_OVERFLOW_TAVORA, TAB_OVERFLOWS, tabOverflowOf } from "./protocol.js";
export { AUDIO_TYPES, BLOB_ID, BLOB_TYPES, DEFAULT_THEME_FONT, OVERLAY_FONT_PATH, DISCORD_COMMANDS, DISCORD_EVENTS, LIMITS, OVERLAY_KEY, PICTURE_TYPES, PROTOCOL_VERSION, MEDIA_ACTIONS, SYSTEM_INTERVALS_MS, SYSTEM_MAX_DRIVES, SYSTEM_PING_TARGET, OPTIONAL_THEME_TOKENS, THEME_TOKENS, TOAST_POSITIONS } from "./protocol.js";

/** How long a menu may stay open; the host closes it itself when its panel goes. */
const MENU_TIMEOUT_MS = 60 * 60_000;

/** Version of this SDK package, sent to the host during the handshake. */
export const SDK_VERSION = "0.5.8";

/**
 * The oldest Tavora that has everything this SDK version offers, worked out from the table of calls
 * (`METHOD_INFO` in `@tavora/sdk/protocol`). Put it in your manifest as `minTavora`, so an older Tavora says it
 * needs an update instead of loading a module it cannot run (the starter, `npm create @tavora/module`, does). The
 * changelog names it for every version.
 */
export { MIN_TAVORA };
export type { SupportedCall, FileKind, OpenedFile } from "./protocol.js";

/** A CSV's text: UTF-8 (a leading byte order mark dropped), or Windows-1252 when the bytes are not UTF-8, as Excel in German writes it. */
function decodeCsv(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export class TavoraError extends Error {
  readonly code: ErrorCode;
  /** Set for PERMISSION_DENIED. */
  readonly capability: Capability | undefined;
  /** Set for CONFLICT: the document's current revision. */
  readonly revision: number | undefined;
  /** Set for CONFLICT from folders.save: the files that changed since they were read, as paths inside the folder. */
  readonly paths: string[] | undefined;

  constructor(payload: ErrorPayload) {
    super(payload.message);
    this.name = "TavoraError";
    this.code = payload.code;
    this.capability = payload.capability;
    this.revision = payload.revision;
    this.paths = Array.isArray(payload.paths) ? payload.paths.filter((item) => typeof item === "string") : undefined;
  }
}

type Unsubscribe = () => void;

/** A module's stored files (blobs), for one workspace or (blobs.app) for every workspace. */
export interface BlobFiles {
  /** Stores a file and returns its id. Rejects with QUOTA_EXCEEDED, or INVALID_PARAMS for another kind of file. */
  put(file: Blob): Promise<BlobInfo>;
  /** The address to show or play a stored file from, for example as an image source, or to fetch a sound to decode. */
  url(id: string): string;
  list(): Promise<BlobInfo[]>;
  usage(): Promise<BlobUsage>;
  /** Deletes a file; nothing happens when it does not exist. */
  delete(id: string): Promise<void>;
}

/**
 * Pictures for the module's overlay pages, kept by Tavora in memory (`sdk.overlay.pictures`). OVERLAY_PICTURES_TAVORA
 * and newer: check `sdk.supports("overlay.pictures")`, and keep small pictures inside the state as a fallback on an older
 * Tavora.
 */
export interface OverlayPictures {
  /**
   * Hands a picture to Tavora for the overlay pages of this module in this workspace, which show it at
   * `overlayPicture(id)`. A PNG (APNG too), GIF, WebP (animated too), JPEG or AVIF (still), judged by its bytes, at most
   * `LIMITS.maxOverlayPictureBytes` (1 MB) and `LIMITS.maxOverlayPictureSide` (1024) pixels each way; it plays as it is.
   * The id comes from the bytes: the same picture gives the same id and is kept once. Rejects with INVALID_PARAMS for
   * another kind of file or a larger picture, QUOTA_EXCEEDED past 1 MB or past what the module may hand over (32 MB and
   * 600 pictures a minute, 4 at once: try again later), and UNKNOWN_METHOD on an older Tavora, where nothing is sent.
   *
   * Tavora keeps it until it quits, the module is removed, the workspace is deleted or `clear()`. When the module's
   * pictures in the workspace (500, 32 MB) or every module's (128 MB) are full, the one used longest ago (handed over
   * again or shown) goes without an error: the page then gets 404 for it and shows its fallback. Hand it over again when
   * it should show.
   */
  put(picture: Blob | ArrayBuffer | Uint8Array): Promise<OverlayPictureInfo>;
  /** Drops one picture; nothing happens when there is none. */
  delete(id: string): Promise<void>;
  /** Drops all of the module's pictures in this workspace. */
  clear(): Promise<void>;
}

/** Small key/value settings: at most 5 MB of keys and values together, values plain JSON. */
export interface KeyValueStore {
  /** T is not checked at runtime; the host only guarantees the value is JSON. */
  get<T = JsonValue>(key: string): Promise<T | null>;
  set(key: string, value: JsonValue): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
  /**
   * Sets `value` only while the key holds `expected` (null: the key is not set), in one step, so two panels can't
   * overwrite each other's change. True when it was set; false when the key held something else, so read it again and
   * retry. Values count as equal when they hold the same JSON, whatever the order of their keys. Tavora 0.21.92 and newer.
   */
  compareAndSet(key: string, expected: JsonValue | null, value: JsonValue): Promise<boolean>;
}

export interface TavoraSDK {
  /** What the host reported when this module connected. */
  readonly host: HandshakeResult;
  /**
   * Whether the Tavora this module runs in has a call, by the table in `@tavora/sdk/protocol`: `supports("storage.compareAndSet")`,
   * `supports("panel.openDialog")`. Use it to pick a fallback before calling; a call the Tavora does not have throws `UNKNOWN_METHOD`.
   */
  supports(call: SupportedCall): boolean;
  /** Small key/value settings, private to this module in the current workspace. */
  storage: KeyValueStore & {
    /** The same, shared by every workspace: settings that should not change from one workspace to the next. */
    app: KeyValueStore;
  };
  /**
   * Named documents (builds, plans, checklists), private to this module in
   * the current workspace and shared by all of its panels.
   */
  documents: {
    list(): Promise<DocumentSummary[]>;
    get<T = JsonValue>(id: string): Promise<(TavoraDocument & { data: T }) | null>;
    /** Creates or replaces a document. Pass ifRevision to avoid overwriting another panel's change. */
    put(document: PutDocumentParams): Promise<DocumentSummary>;
    delete(id: string, options?: { ifRevision?: number }): Promise<void>;
    /** Fires when another panel of this module changes a document. */
    onChange(fn: (change: DocumentChange) => void): Unsubscribe;
  };
  /** UI state for this one panel (selection, scroll, open tab). Cleared when the panel is closed. */
  panel: {
    /** Which of the manifest's `panels` this panel is, by id; null for a module without panel types (or an older Tavora). */
    readonly type: string | null;
    getState<T = JsonValue>(): Promise<T | null>;
    setState(value: JsonValue | null): Promise<void>;
    /**
     * Why this page is loading: `{ reason: "add" }` for a panel the user just added (pick its content
     * yourself, such as the last one used, or show a picker), or `{ reason: "restore", content }` for a panel
     * that was open before, with what it last showed. Needs Tavora 0.17.17 or newer.
     */
    getLaunch(): Promise<PanelLaunch>;
    /**
     * Tells Tavora what this panel shows now, such as the build picked in your toolbar's selector, or null for
     * nothing. Tavora keeps it with the panel, shows the title when the user hovers the tab, and gives it
     * back through getLaunch after a restart. Needs Tavora 0.17.17 or newer.
     */
    setContent(content: PanelContent | null): Promise<void>;
    /**
     * Lets another panel of this module switch this one to other content (`panels.open`). The handler saves any
     * pending edits and switches, then resolves; it throws (or rejects) when it cannot, and the panel keeps what it
     * showed. It has 5 seconds. One handler per page: a new one replaces the last. Without one, Tavora opens a new
     * panel instead of switching this one. Needs Tavora 0.17.18 or newer.
     */
    onNavigate(fn: (content: PanelContent) => void | Promise<void>): Unsubscribe;
    /** Whether this panel fills the workspace now (Maximize in its menu). Needs Tavora 0.20.20 or newer. */
    isMaximized(): Promise<boolean>;
    /**
     * Makes this panel fill the workspace (true), as Maximize in its menu does, or puts it back (false). Call true
     * from the click or key press that asked for it: the host refuses it otherwise. Nothing happens while the panel
     * is the only one, as it fills the workspace already. Needs Tavora 0.20.20 or newer.
     */
    setMaximized(maximized: boolean): Promise<void>;
    /** Fires when this panel starts or stops filling the workspace, whoever did it. Needs Tavora 0.20.20 or newer. */
    onMaximizedChange(fn: (maximized: boolean) => void): Unsubscribe;
    /**
     * Whether this panel is over the game now: Tavora lends it to the in-game layer while the user holds the layer open,
     * in its spot there and see-through, so a panel can show a lighter look of itself there. Ask it when the page starts
     * (a page that loads while over the game hears no change) and follow `onOverGameChange`. Needs Tavora 0.24.90 or
     * newer (`PANEL_OVER_GAME_TAVORA` in `@tavora/sdk/protocol`): check `sdk.supports("panel.isOverGame")`; an older one throws UNKNOWN_METHOD.
     */
    isOverGame(): Promise<boolean>;
    /** Fires when this panel goes over the game or comes back to its slot. An older Tavora (see `isOverGame`) never fires it. */
    onOverGameChange(fn: (over: boolean) => void): Unsubscribe;
    /**
     * Opens Tavora's in-game layer with just this module's panel over the game, taking the keyboard, so the user can type in
     * it at once; when the layer is open, closes it and gives the game its keyboard back. Call it from `hotkeys.onPress`:
     * only right after a press of one of the module's own hotkeys (one press, one call), never from a click.
     *
     * The panel is one of this module's from this workspace that the user put over the game (Show in game, or the Overlay
     * page) and that is in a setup on screen now: this one when it is, else the one used last. With none, Tavora tells the
     * user where to add it and answers `unavailable`. `off`: overlays are off in Settings or stopped. Needs Tavora 1.0.94
     * or newer (`PANEL_TOGGLE_OVER_GAME_TAVORA` in `@tavora/sdk/protocol`): check `sdk.supports("panel.toggleOverGame")`;
     * an older one throws UNKNOWN_METHOD.
     */
    toggleOverGame(): Promise<PanelOverGameToggle>;
    /**
     * Shows this panel big in a dialog centred over the workspace, above the other panels (the rail and header stay in
     * sight, dimmed), with the module's name and a close button: for settings or details that don't fit a small panel. It
     * is the same page, now `size` big (CSS pixels, 240 to 2000 a side, default 560 x 640; Tavora makes it fit the
     * workspace), so it keeps all it had. Call it from the click or key press that asked for it: the host refuses it
     * otherwise. One exception, for a welcome: a panel whose launch reason is `add` may call it once without a press,
     * within 10 seconds of its page starting (not over the game). The user closes it with the close button or, when a
     * press opened it, a click beside it (Esc in the page is the module's to handle); onDialogChange says so. From a panel
     * over the game, Tavora closes the in-game layer and comes to the front with the dialog open. Needs Tavora 0.21.95 or
     * newer (older ones throw UNKNOWN_METHOD); older ones than this change refuse the welcome without a press.
     */
    openDialog(size?: { width?: number; height?: number }): Promise<void>;
    /** Puts this panel back in its slot after openDialog. Needs Tavora 0.21.95 or newer. */
    closeDialog(): Promise<void>;
    /**
     * Changes the title in the frame of this panel's dialog (the module's name by default) while it is open, for example to
     * name what its settings are about; `null` goes back to the module's name. Plain text of 1 to `LIMITS.maxTitleLength`
     * characters, on one line. Nothing happens while no dialog is open, and the next one starts with the module's name, so call
     * it when `onDialogChange` says the dialog opened. Needs no click. Needs Tavora 0.23.71 or newer: check
     * `sdk.supports("panel.setDialogTitle")` and keep a title of your own in the page for an older one.
     */
    setDialogTitle(title: string | null): Promise<void>;
    /** Fires when this panel's dialog opens or closes, whoever did it. Needs Tavora 0.21.95 or newer. */
    onDialogChange(fn: (open: boolean) => void): Unsubscribe;
    /**
     * Fires when the user presses Settings on one of this module's overlays on the Overlay page. Tavora has put this panel in
     * its dialog already (as `openDialog` does, over the Overlay page), so show the settings of what `key` shows, as you would
     * after `openDialog`; the dialog closes with `closeDialog` or the user's close button, and the panel stays where it was. Without a
     * handler the dialog shows the panel as it is. Needs Tavora 0.23.43 or newer.
     */
    onOpenSettings(fn: (target: { key: string }) => void): Unsubscribe;
    /**
     * Says the page has drawn what it shows first, so Tavora shows the panel right away. Without it, Tavora waits until the
     * page's calls have been quiet for a moment, so nobody watches it fill in. Call it once, when what the panel shows
     * first is in the page (after Vue's `nextTick` for data that just came): from then on, Tavora shows it as soon as the
     * calls it made are answered. Call it too early and the panel shows half-filled. Only the first call after the page loads
     * counts. Needs no click or permission. On a Tavora older than `PANEL_READY_TAVORA` it does nothing.
     */
    ready(): Promise<void>;
    /**
     * What this panel's live view shows: while the user shows the panel in their game and the in-game layer is closed,
     * Tavora shows the module's overlay page (the manifest's `overlay`) read-only and click-through in the panel's spot,
     * with this state. Any JSON up to LIMITS.maxOverlayStateBytes; null shows nothing. Tavora keeps showing the last
     * state while the panel isn't running, e.g. while you look at another workspace in Tavora; after a restart nothing shows
     * until the panel runs again and calls setLive. Needs no click or permission. Tavora 0.21.11 and newer.
     */
    setLive(state: JsonValue | null): Promise<void>;
  };
  /** The module's other panels. */
  panels: {
    /**
     * Opens one of this module's own panel types in the current workspace, on `content` when given. Tavora brings
     * forward a panel of that type already showing the content, else switches the one used last
     * (`panel.onNavigate`), else opens a new one. Call it from the click or key press that asked for it: the host
     * refuses it otherwise (PERMISSION_DENIED). Needs Tavora 0.17.18 or newer.
     */
    open(type: string, options?: { content?: PanelContent }): Promise<PanelOpenResult>;
    /**
     * Opens several of this module's own panel types from one click, such as the ones a welcome page let the user tick.
     * Each type at most once, without content. The new panels go inside this panel's group, laid out as the manifest's
     * `panelLayout` says (else each where `open` would put it); a type already open in the workspace comes to the front
     * where it is, and this panel keeps the focus. Answers per type: `opened`, `shown` or `failed`. Call it from the
     * click or key press that asked for it: one press covers the whole call (PERMISSION_DENIED otherwise). Needs Tavora
     * 0.23.29 or newer: check `sdk.supports("panels.openMany")`.
     */
    openMany(types: string[]): Promise<Record<string, PanelOpenManyResult>>;
  };
  workspace: {
    /** The workspace this panel is in: a game workspace (`kind` "game", its id is the game's) or a personal one. */
    getCurrent(): Promise<TavoraWorkspace>;
    getViewport(): Promise<TavoraViewport>;
    onResize(fn: (viewport: TavoraViewport) => void): Unsubscribe;
  };
  ui: {
    getTheme(): Promise<TavoraTheme>;
    onThemeChange(fn: (theme: TavoraTheme) => void): Unsubscribe;
    /** The language Tavora shows its own texts in, as a code such as "en" or "de". Show yours in it, or in English when you have no translation. */
    getLanguage(): Promise<string>;
    /** Fires when the user changes the language. */
    onLanguageChange(fn: (language: string) => void): Unsubscribe;
    /**
     * Shows a menu that Tavora draws above every panel, so it is never cut off at the panel's edge. Call it from
     * the click, right-click or key press that asked for it: the host refuses it otherwise (PERMISSION_DENIED).
     * Resolves with the chosen item's id, or null when the user closed the menu without choosing.
     * Pass the element the menu is for as `anchor` (a button, or the row that was right-clicked): its box is read
     * when you call, and Tavora opens the menu next to it, never at the pointer. `at` (a bare box) stays for the
     * rare case without an element; with neither, INVALID_PARAMS.
     */
    showMenu(request: MenuOptions): Promise<string | null>;
    /** One shared tooltip above the workspace (Tavora 0.19.3+). A pin needs a real click/key press. */
    tooltip: {
      /** `anchor` (the element or its box) or `at` (a point); with an anchor the tooltip opens next to it, never on top of it. */
      show(request: TooltipShowOptions): Promise<boolean>;
      move(anchor: TooltipMoveOptions): Promise<void>;
      /** Ends hover only; a pin remains until close, Escape, or a lifecycle change. */
      hide(id: string): Promise<void>;
      close(id: string): Promise<void>;
      onClose(fn: (event: { id: string }) => void): Unsubscribe;
      /**
       * Defines one of this module's item-card skins (a frame picture, colours, a font for the title and the effect box),
       * or replaces the one of that name; a card asks for it with `content.skin` and `layout: "card"` or `"unit"`. It holds for every
       * panel of the module until Tavora restarts, so define your skins when a panel starts. Names are 1 to 32 of a-z,
       * 0-9 and `-`, at most 32 per module. Tavora checks the files (from your own `dist/`, PNG or WebP and WOFF2, up to
       * 512 KB each) and the colours' contrast, and refuses a skin that fails with INVALID_PARAMS and the reason. On a
       * Tavora older than `sdk.supports("ui.tooltip.skin")` it does nothing (the cards show plain there).
       */
      defineSkin(name: string, skin: TooltipSkin): Promise<void>;
    };
  };
  /**
   * Files (pictures, PDFs and sounds) this module keeps in the current workspace, shared by all of its panels. They
   * live in a folder Tavora manages, not in a document, so they can be large: up to 50 MB each and 500 MB together.
   * Only PNG, JPEG, GIF and WebP pictures, PDFs and (Tavora 0.23.101 and newer) MP3, Ogg and WAV sounds are
   * accepted, judged by the file itself.
   */
  blobs: BlobFiles & {
    /**
     * The same for files this module shares across every workspace, such as a library the user builds once, with
     * limits of their own. Tavora 0.23.101 and newer: set `minTavora`, or check `sdk.supports("blobs.app.put")`.
     */
    app: BlobFiles;
  };
  clipboard: {
    /**
     * Puts a picture on the system clipboard, so the user can paste it anywhere. Call it from the click or key
     * press that asked for it: the host refuses it otherwise (PERMISSION_DENIED), and one press copies one
     * picture. PNG only, a complete one, at most 20 MB and 16384 pixels on a side (INVALID_PARAMS, QUOTA_EXCEEDED).
     */
    writeImage(png: Blob): Promise<void>;
    /**
     * Puts plain text on the system clipboard, so the user can paste it anywhere. Call it from the click or key press
     * that asked for it: the host refuses it otherwise (PERMISSION_DENIED), and one press copies once. Never empty, at
     * most 1 MiB as UTF-8 (INVALID_PARAMS, QUOTA_EXCEEDED). Tavora 0.25.23 and newer: set `minTavora`, or check
     * `sdk.supports("clipboard.writeText")` (the kit's `copyText` does, and falls back by itself).
     */
    writeText(text: string): Promise<void>;
  };
  files: {
    /**
     * Opens Tavora's native picker after a real click and remembers read-only access on this PC. `near` opens it in
     * the folder of a file this module linked, `up` folders higher (0 to 3), such as the save next to one picked
     * before; it only chooses where the picker starts and grants nothing. Tavora 0.23.30+; older ones ignore it.
     * `near` can also name a folder of the manifest's `permissions.folders`, exactly as there, with an optional `path`
     * below it: `{ folder: "Steam cloud/892970", path: "characters" }`. The user needn't have allowed it. When it isn't
     * there or can't be used, the picker starts where it would without `near`, and you get the same answer. A folder
     * the manifest doesn't list is BAD_REQUEST. Set `minTavora` to `PICK_IN_FOLDER_TAVORA` or check
     * `sdk.supports("files.pickInFolder")`; the SDK leaves it out for an older Tavora.
     */
    pickReadOnly(options: { extensions: string[]; multiple?: false; near?: PickNear }): Promise<ReadOnlyFile | null>;
    /** The same, letting the user pick several files; an empty list when the dialog was closed. Tavora 0.23.6+. */
    pickReadOnly(options: { extensions: string[]; multiple: true; near?: PickNear }): Promise<ReadOnlyFile[]>;
    /** Rereads only a file previously picked by this module in this workspace. At most 50 MiB (32 MiB before Tavora 0.23.6). */
    read(id: string): Promise<Uint8Array>;
    /** Whether a picked file is still there, with its size and last change, without reading it. Tavora 0.23.6+. */
    check(id: string): Promise<ReadOnlyFileState>;
    /** Opens the folder of a picked file with the file selected. Call it from a click or key press. Tavora 0.23.6+. */
    showInFolder(id: string): Promise<void>;
    /** Revokes a remembered file reference; never deletes the user's file. */
    forget(id: string): Promise<void>;
    /**
     * Saves JSON (up to 8 MiB) after a click or key press. Tavora 0.19.17+. Newer Tavora shows the same save dialog as
     * saveJson and refuses with PERMISSION_DENIED when the user closes it; Tavora before that saved in Downloads/Tavora
     * without asking.
     * @deprecated Use {@link files.saveJson}, which answers null when the dialog is closed. Kept for modules made for older Tavora versions.
     */
    exportJson(value: JsonValue, name?: string): Promise<{ fileName: string }>;
    /**
     * Saves JSON (up to 8 MiB) as a .json file where the user says: Tavora's save dialog opens in the folder they
     * last saved a file to or opened one from for this module, at first Documents\Tavora. `name` suggests the file
     * name: Tavora makes it safe and adds " (2)" and so on when it is taken. Resolves with the name it was saved
     * under, or null when the user closed the dialog; the module never learns the folder. Replacing a file needs
     * the user's OK in the dialog.
     * Call it from the click or key press that asked for it: the host refuses it otherwise (PERMISSION_DENIED), and
     * one press saves one file.
     */
    saveJson(value: JsonValue, name?: string): Promise<{ fileName: string } | null>;
    /**
     * Opens a .json file the user picks in Tavora's open dialog, which starts in the same folder as saveJson.
     * Resolves with the file's name and its parsed content (at most 8 MiB), or null when the user closed the dialog;
     * a file that is not JSON is INVALID_PARAMS. The module never learns the folder.
     * Call it from the click or key press that asked for it (PERMISSION_DENIED otherwise); one press opens one file.
     */
    openJson(): Promise<{ fileName: string; value: JsonValue } | null>;
    /**
     * Saves a table file where the user says: a `.csv` (`data` is its text) or an `.xlsx` (`data` is its bytes), up
     * to 8 MiB. Tavora's save dialog opens in the same folder as saveJson and fills in `options.name` (made safe, " (2)"
     * and so on when taken); only that extension can be chosen. Resolves with the name it was saved under, or null
     * when the user closed the dialog; the module never learns the folder. Replacing a file needs the user's OK in
     * the dialog. An xlsx that is not a zip, or a csv that is not UTF-8 text, is INVALID_PARAMS.
     * Call it from the click or key press that asked for it (PERMISSION_DENIED otherwise); one press saves one file.
     * Needs Tavora 0.23.102 or newer: check `sdk.supports("files.save")`.
     */
    save(data: string | Uint8Array, options: { type: FileKind; name?: string }): Promise<{ fileName: string } | null>;
    /**
     * Opens a `.csv` or `.xlsx` the user picks in Tavora's open dialog (`options.types` limits it to one; both when
     * left out), which starts in the same folder as saveJson. Resolves with the file's name and kind and its content
     * (a CSV as text, read as UTF-8, or as Windows-1252 when it is not UTF-8; an xlsx as bytes), at most 8 MiB
     * (QUOTA_EXCEEDED), or null when the user closed the dialog. The module never learns the folder.
     * Call it from the click or key press that asked for it (PERMISSION_DENIED otherwise); one press opens one file.
     * Needs Tavora 0.23.102 or newer: check `sdk.supports("files.open")`.
     */
    open(options?: { types?: FileKind[] }): Promise<OpenedFile | null>;
  };
  /**
   * Folders on this PC the manifest asks to read (`permissions.folders`), such as a game's replays, once the user allowed
   * them. Each call names the folder by its manifest path (`"Documents/My Game"`) and every file by its path inside it,
   * joined by `/`; the module never learns where the folder is. Only the files the manifest lists show: extensions in
   * `read`, and names and patterns in `files`, can be read, extensions in `names` only listed. Needs capability `folders` and
   * Tavora 0.23.113 or newer: check `sdk.supports("folders.list")`, `sdk.supports("folders.files")` for
   * `files`, `sdk.supports("folders.appdata")` for folders in AppData/Local and AppData/Roaming,
   * `sdk.supports("folders.steamCloud")` for Steam's cloud saves (`"Steam cloud/892970"`) and `sdk.supports("folders.game")`
   * for a game's install folder (`"Game/StarCraft II"`, with paths inside it in `files`). Tavora only ever reads files on
   * the drive, never a running game.
   */
  folders: {
    /** Whether the folder can be read now: `missing` when it isn't where the manifest says (offer folders.choose). */
    state(folder: string): Promise<FolderState>;
    /** The files the module may see, subfolders too (8 deep), at most 20,000 (`truncated` past that). */
    list(folder: string): Promise<FolderListing>;
    /** Reads one file of a `read` extension or named in `files`, at most 50 MB. */
    read(folder: string, path: string): Promise<Uint8Array>;
    /**
     * Reads part of a file `read` may read, for files of any size (a game's 1 GB data files): `length` bytes from
     * `offset`, at most 16 MB (`MAX_FOLDER_RANGE_BYTES`), fewer at the end of the file. Pass the file's `modifiedAt` from
     * folders.list as `ifModified`: when the file changed since (the game updated), the read fails with CONFLICT, so list
     * again and start over. A module reads at most 1 GB a minute from its folders, folders.read included
     * (QUOTA_EXCEEDED past it, try again in a minute). Needs Tavora 1.0.12 or newer: check
     * `sdk.supports("folders.readRange")`.
     */
    readRange(folder: string, path: string, range: FolderRange): Promise<Uint8Array>;
    /** Tells `fn` about files added, changed or removed while the panel is open; returns a function that stops it. */
    watch(folder: string, fn: (change: FolderChange) => void): Promise<() => void>;
    /**
     * Opens the system's folder dialog so the user can show Tavora where the folder is. Call it from a click or key
     * press (PERMISSION_DENIED otherwise). True when the user chose a folder Tavora accepts; then list it again.
     */
    choose(folder: string): Promise<boolean>;
    /**
     * Shows a file of the folder in Explorer with the file selected, like `files.showInFolder` does for a file the user
     * picked; when the file is gone, the folder it was in is selected instead, and when that is gone too nothing is shown.
     * `path` is inside the folder, joined by `/`, of a file the manifest lists (`read`, `names` or `files`). Call it from the
     * click or key press that asked for it (PERMISSION_DENIED otherwise); one press opens one window. It resolves with
     * nothing either way, so the module learns nothing back, and never where the folder is. Needs Tavora 0.23.116 or newer: check `sdk.supports("folders.showInFolder")`.
     */
    showInFolder(folder: string, path: string): Promise<void>;
    /**
     * Saves whole files into the folder, where its `save` patterns allow (`"save": ["Config/*.ini"]`).
     * Tavora shows the user every file, new or replaced, with what changes in it, and saves only after their yes; it
     * keeps the files it replaces, so the user can undo the save in Tavora. Resolves with each file saved, or null when
     * the user said no. Nothing is saved unless every file can be: a file that changed since the module read it (its
     * `ifModified` isn't the `modifiedAt` folders.list gives now), or a new one (`ifModified: null`) that is there by
     * now, fails the whole save with CONFLICT (`error.paths`); list again and ask again. A folder in a pattern's `*`
     * must be there already; other folders Tavora makes. At most MAX_SAVE_FILES files, each up to 50 MB, 200 MB in all.
     * `text` is saved as UTF-8, exactly as given. `label` (up to 60 characters) and `options.title` (up to 80) are
     * shown next to the files, as the module's words. Call it from a click or key press. Needs Tavora 1.0.13 or newer:
     * check `sdk.supports("folders.save")`. Tavora saves files on the drive only, never into a running game.
     */
    save(folder: string, files: FolderSaveInput[], options?: { title?: string }): Promise<FolderSaved[] | null>;
  };
  /**
   * Files Tavora organizes for the module: it renames them and moves them into folders, and never changes what is in
   * them (manifest `permissions.organize`, such as `{ "path": "Documents/StarCraft II", "types": ["sc2replay"] }`, next
   * to the same folder in `permissions.folders`). The user allows it apart from reading the folder. Tavora never replaces
   * a file, deletes one or changes what is in it. There is no undo: offer your own way back if your module needs one. Paths are inside the folder, as `folders.list` gives them; tell a
   * file by what is in it, not by its path, since it changes. Needs Tavora 1.0.10 or newer: check `sdk.supports("organize.run")`.
   */
  organize: {
    /** Whether the user allows it and has automatic on. Works without the grant. */
    state(folder: string): Promise<OrganizeState>;
    /**
     * Organizes files, old ones too: the user sees every new name and folder in Tavora's dialog first. Null when they
     * said no. At most 2,000 files. Call it from a click or key press. Needs capability `organize`.
     */
    run(folder: string, files: OrganizeFile[]): Promise<OrganizeResult[] | null>;
    /**
     * Organizes new files without asking, while the user has automatic on (PERMISSION_DENIED otherwise). A file that
     * changed less than 10 seconds ago or is in use is left (`not-finished`, `in-use`): try again a little later. Needs no
     * click, and works in a panel that runs with its game. Needs capability `organize`.
     */
    runNew(folder: string, files: OrganizeFile[]): Promise<OrganizeResult[]>;
    /**
     * Turns automatic on, after the user's yes in Tavora's question, or off; resolves with whether it is on. `example`: one
     * of the user's files as it would be organized, shown in the question (nothing moves). Call it from a click or key
     * press. Needs capability `organize`.
     */
    setAutomatic(folder: string, on: boolean, example?: OrganizeFile): Promise<boolean>;
    /** Calls `fn` when something was organized, or automatic changed, anywhere; returns a function that stops it. */
    onChange(fn: () => void): () => void;
  };
  /**
   * Whether the games the manifest names in `games` run now, as Tavora sees them (the same as for panels that run with
   * their game), and when they start or stop. Yes or no only: never anything about the game's process, window or memory,
   * and never a game the manifest doesn't name (a module made for any game gets none). Needs no permission. Needs Tavora
   * 1.0.15 or newer: check `sdk.supports("game.running")`.
   */
  game: {
    /** Whether `game` (an id of the manifest's `games`) runs now. PERMISSION_DENIED for another game. */
    running(game: string): Promise<boolean>;
    /** Calls `fn` when one of the manifest's games starts or stops; returns a function that stops it. */
    onChange(fn: (change: GameChange) => void): Unsubscribe;
  };
  pictures: {
    /**
     * Saves a picture as a .png file where the user says: Tavora's save dialog opens in the folder they last saved a
     * picture to, at first Pictures\Tavora. `name` suggests the file name: Tavora makes it safe and adds " (2)" and so
     * on when it is taken. Resolves with the name it was saved under, or null when the user closed the dialog; the
     * module never learns the folder. Tavora 0.20.16 and older save in Pictures\Tavora without asking.
     * Call it from the click or key press that asked for it: the host refuses it otherwise (PERMISSION_DENIED), and
     * one press saves one picture. The same PNG limits as clipboard.writeImage apply.
     */
    save(png: Blob, name?: string): Promise<{ fileName: string } | null>;
  };
  links: {
    /**
     * Opens a web address (http or https) in a Browser panel of this workspace, as a new tab or in a new
     * panel. Call it from the click or key press that asked for it: the host refuses it otherwise
     * (PERMISSION_DENIED). The module learns nothing about the page.
     */
    open(url: string): Promise<void>;
  };
  /**
   * The module's accounts at outside services, such as Twitch, named in the manifest's `accounts`. The user signs in in
   * Tavora's own dialog and Tavora keeps the sign-in: the module never sees a token or a key, only who is signed in, and
   * uses the account with `network.fetch(url, { account })`. Needs Tavora `ACCOUNTS_TAVORA` (in `@tavora/sdk/protocol`)
   * or newer: set `minTavora`, or check `sdk.supports("accounts.list")`; an older one throws UNKNOWN_METHOD.
   */
  accounts: {
    /** The module's accounts, in the manifest's order. `can` is what it may do with each, in Tavora's words. */
    list(): Promise<Account[]>;
    /**
     * Opens Tavora's sign-in dialog for the account `id`, asking for `scopes` (each one the manifest lists; none asks
     * for all of them). Signed in already, it asks only for what is new. The account once signed in, or null when the
     * user cancelled or another sign-in dialog is open. Call it from the click or key press that asked for it.
     */
    signIn(id: string, options?: { scopes?: string[] }): Promise<Account | null>;
    /**
     * Signs out of the account `id`: Tavora asks first, saying what the module deletes (the manifest's `keeps`). True
     * once signed out, then a forget request comes (`onForget`); false when the user said no. Call it from a click.
     */
    signOut(id: string): Promise<boolean>;
    /** Calls `fn` with the whole list when an account changed, in any panel or in Settings; returns a function that stops it. */
    onChange(fn: (accounts: Account[]) => void): Unsubscribe;
    /**
     * Calls `fn` for each forget request: the user signed out (here, in Settings, or as someone else), or
     * (`ENDED_FORGETS_TAVORA` on) the service ended the sign-in because the user took the access back or it ran out, so
     * delete what the module kept for that `userId`, then call `forgotten(request.id)`. The requests still open when `fn` starts
     * listening come first (also those from while no panel was open), then each new one, once per listener. Returns a
     * function that stops it.
     *
     * Documents, files, settings and browser storage belong to the panel's workspace, and a request is per workspace
     * (`FORGET_PER_WORKSPACE_TAVORA` on): it comes to the panels in each workspace that held the module's data, and
     * each deletes that workspace's data. Delete what the module shares across workspaces (`storage.app`,
     * `blobs.app`) each time too: after the first there is nothing left, so that does no harm.
     */
    onForget(fn: (request: AccountForgetRequest) => void): Unsubscribe;
    /**
     * The module deleted what it kept for a forget request, in this panel's workspace: Tavora stops showing it as
     * waiting once every workspace that held the module's data has confirmed (or was deleted, or holds none any more).
     */
    forgotten(requestId: string): Promise<void>;
  };
  /**
   * Live connections Tavora holds for the module's accounts, such as Twitch EventSub
   * (`sdk.live.open("twitch", "wss://eventsub.wss.twitch.tv/ws", { key: "events" })`): text messages in and out, the
   * sign-in never on them. Panels of the module that open the same account and key share one connection. Needs Tavora
   * `LIVE_TAVORA` (in `@tavora/sdk/protocol`) or newer: set `minTavora`, or check `sdk.supports("live.open")`; an older
   * one throws UNKNOWN_METHOD.
   */
  live: LiveApi;
  network: {
    /**
     * Makes a web request through Tavora, to a host listed in `permissions.network` that the user
     * granted (PERMISSION_DENIED otherwise). HTTPS only, no cookies, at most 5 MB back and 15 seconds.
     * Error statuses such as 404 are answers, not errors; NETWORK_ERROR means no answer came.
     * A program on this PC listed as `localhost:<port>` (such as a game's local API) is read only:
     * http or https, GET or HEAD, no redirects. Needs Tavora newer than 0.23.111.
     * `account` sends it with the sign-in of one of the module's accounts (see `NetworkRequest.account`): only to an
     * API host of that service, no redirects, the sign-in `[hidden]` in the answer. On a Tavora older than
     * `ACCOUNTS_TAVORA` it throws UNKNOWN_METHOD without sending anything.
     * At most `LIMITS.maxNetworkInFlight` run at once per panel; the SDK holds later ones back, in order, until a slot is
     * free. NETWORK_BUSY when more than `LIMITS.maxNetworkWaiting` wait or one waited `LIMITS.networkWaitMs`: space out
     * bursts. `signal` cancels it: a waiting call leaves the queue unsent; a sent one rejects at once, but may still
     * reach the server.
     */
    fetch(url: string, init?: NetworkFetchInit): Promise<NetworkResponse>;
    /** Render a public HTTPS page in a temporary session, with the same granted domains.
     * No browser logins, module scripts or interactions. Up to 5 MB / 30 seconds.
     * Requires Tavora 0.19.3. Login and verification pages fail with NETWORK_ERROR. */
    readPage(url: string): Promise<PageResponse>;
  };
  /** Parts of Tavora that hold a sign-in, used without seeing it. Each needs its connector in `permissions.connectors` and the user's grant (PERMISSION_DENIED otherwise). */
  connectors: {
    /** `ai-usage`: the usage of the Claude and Codex accounts the user set up in Settings > Integrations > AI usage. */
    aiUsage: {
      accounts(): Promise<AiUsageAccountInfo[]>;
      /** Reads one account. Tavora reads each account at most once a minute; asking sooner gives the last reading. */
      read(accountId: string): Promise<AiUsageReading>;
      /** Fires when the user adds, renames or removes an account. */
      onAccountsChange(fn: () => void): Unsubscribe;
    };
    /**
     * `system-info`: this PC's hardware and how busy it is, read by Tavora while a panel shows it. Nothing is read
     * while no panel watches, and a hidden panel gets no snapshots. Names and numbers only, never paths or serial numbers.
     */
    systemInfo: {
      /** The processor, memory, graphics cards and drives. Read once and kept; ask again after onDrivesChange. */
      info(): Promise<SystemInfo>;
      /**
       * Sets what this panel watches, replacing what it watched before; empty `blocks` stop it. A first snapshot comes
       * at once, then one every `intervalMs` (1000, 2000, 5000, 15000 or 60000). The panel's watch ends with the page.
       */
      watch(options: { blocks: SystemWatchBlocks; intervalMs: SystemInterval }): Promise<void>;
      /** Fires with each snapshot of what the panel watches. */
      onSnapshot(fn: (snapshot: SystemSnapshot) => void): Unsubscribe;
      /** Fires when a drive is plugged in or removed; ask info() again. */
      onDrivesChange(fn: () => void): Unsubscribe;
      /**
       * The drops of the connection in the last 30 days, newest first (Tavora 0.21.22 and newer). Tavora watches the
       * connection while a System Monitor panel exists in any workspace, shown or not: it pings the router
       * and one internet address every 5 seconds and sends nothing else.
       */
      connectionLog(): Promise<SystemConnectionLog>;
      /** Empties the log of drops. Only for Tavora's own System Monitor, right after a click or key press (Tavora 0.21.22 and newer). */
      clearConnectionLog(): Promise<void>;
      /** Whether the connection is watched and which address is pinged (Tavora 0.21.22 and newer). */
      connectionSettings(): Promise<SystemConnectionSettings>;
      /**
       * Changes the settings given and returns all of them. Only for Tavora's own System Monitor, right after a click or key
       * press, once every 5 seconds; a `target` that is not a public IPv4 address or public name is refused (Tavora 0.21.22 and newer).
       */
      setConnectionSettings(settings: Partial<SystemConnectionSettings>): Promise<SystemConnectionSettings>;
      /** Fires when the connection goes down, changes kind or comes back, for a panel that watches `connection` (Tavora 0.21.22 and newer). */
      onConnectionChange(fn: (connection: SystemConnection) => void): Unsubscribe;
      /** The apps running now with their memory and CPU. Only for Tavora's own System Monitor; others get PERMISSION_DENIED. */
      apps(): Promise<SystemApps>;
      /**
       * What this PC received and sent this week and this month and in the 3 months before, as Windows counts it.
       * Only for Tavora's own System Monitor; others get PERMISSION_DENIED (Tavora 0.21.31 and newer).
       */
      traffic(): Promise<SystemTraffic>;
    };
    /**
     * `media`: what plays on this PC, as Windows' media controls show it (Spotify, browsers, video players), and
     * play/pause, next and previous. Windows only. A hidden panel keeps getting changes, so an overlay stays current.
     */
    media: {
      /** Starts this panel's watch and answers what plays now; onChange fires with every change from then on. */
      watch(): Promise<MediaState>;
      /** Ends this panel's watch. It also ends with the page. */
      unwatch(): Promise<void>;
      /** Fires with what plays now whenever it changes, while the panel watches. */
      onChange(fn: (state: MediaState) => void): Unsubscribe;
      /**
       * Asks a session's app to play or pause, skip or go back. Call it from a click or key press in the panel, or
       * from the module's hotkey for that control (manifest action id `play-pause`, `next` or `previous`); one press
       * allows one call. True when the app took it.
       */
      control(session: string, action: MediaAction): Promise<boolean>;
    };
    /**
     * `discord`: the Discord app on this PC, through Tavora's Discord sign-in. The connection runs while a
     * panel has asked for state(); Tavora keeps the sign-in and sends only the commands in DISCORD_COMMANDS.
     */
    discord: {
      /** The connection now. The first call starts it for this panel. */
      state(): Promise<DiscordState>;
      onStateChange(fn: (state: DiscordState) => void): Unsubscribe;
      /** Signs in, asking for approval in Discord the first time. Call it from a click or key press handler. */
      connect(): Promise<void>;
      /** Asks Discord to approve muting and deafening, for a sign-in that can't yet (canControl false). From a click or key press. */
      allowControl(): Promise<void>;
      /** Sends one command; resolves with Discord's answer as it came, or why there is none. SELECT_VOICE_CHANNEL and SET_VOICE_SETTINGS only from a click or key press. */
      command<C extends DiscordCommand>(command: C, args: DiscordCommands[C]): Promise<DiscordResult>;
      /** Starts sending an event to this panel (VOICE_CHANNEL_SELECT without a channel, the others for one voice channel). Kept across reconnects. */
      subscribe(event: DiscordEventName, channelId?: string): Promise<void>;
      unsubscribe(event: DiscordEventName, channelId?: string): Promise<void>;
      onEvent(fn: (event: DiscordEvent) => void): Unsubscribe;
      /** A picture from cdn.discordapp.com (an avatar or server icon address) as a small PNG data address, or null. */
      image(url: string): Promise<string | null>;
    };
  };
  /**
   * The module's leaderboards (the manifest's `leaderboards`), kept by Tavora's service with the user's Tavora account.
   * Needs `"leaderboards"` in `permissions.connectors` and the user's grant (PERMISSION_DENIED otherwise). Tavora asks
   * the user once in your panel before their name and results go public (show); your module never learns who they are,
   * only which line is their own (`self`). Results played while signed out still count: keep them and send them once
   * the user signed in and agreed. Tavora 0.21.92 and newer.
   */
  leaderboards: {
    /**
     * Where the user stands: whether Tavora's service answered (`online`), signed in, boards available for this module,
     * shown on them, and (once shown) the name the boards show. Never throws for being offline: `online` is false then.
     */
    status(): Promise<LeaderboardStatus>;
    /**
     * Asks the user in your panel, in Tavora's own words, whether to show their Tavora name and results on your boards;
     * signed out, it offers to sign in instead. Resolves with the status after their answer. Call it from a click or key
     * press (PERMISSION_DENIED otherwise).
     */
    show(): Promise<LeaderboardStatus>;
    /** Takes the user off your boards and deletes their results there. Call it from a click or key press. */
    hide(): Promise<LeaderboardStatus>;
    /**
     * Sends finished games to a board of the manifest, up to LIMITS.maxLeaderboardResults at once. Each result is taken or
     * refused on its own; a refused one never counts, so drop it. A result without a `day` gets the local calendar day of
     * its `at`. Throws PERMISSION_DENIED while the user is signed out or not shown, NETWORK_ERROR while Tavora's service
     * can't be reached: keep the results and send them later.
     */
    submit(board: string, results: LeaderboardResult[]): Promise<LeaderboardSubmitResult>;
    /**
     * The best lines of a board (`limit`: default 20, at most LIMITS.maxLeaderboardRows); the user's own line comes last
     * when they are further down. `period` picks a day, week, month, year or all time (the default); `day` (the user's
     * local day, YYYY-MM-DD, default today) picks which one, and on a daily board shows streaks that ended as 0.
     */
    top(board: string, options?: { period?: LeaderboardPeriod; day?: string; limit?: number }): Promise<LeaderboardTop>;
    /**
     * The user's own standing on every board of the manifest, in every period, in one call: rank, how many users the
     * board has, and their numbers; null where they aren't on it. Every standing is null while signed out or not shown. Tavora 0.21.97 and newer.
     */
    mine(options?: { day?: string }): Promise<LeaderboardMine>;
  };
  /**
   * Pages for streaming software such as OBS (the manifest's `overlay`), one per key: an item, a scoreboard, whatever
   * the module shows on stream. Needs `"stream-overlay"` in `permissions.connectors` and the user's grant
   * (PERMISSION_DENIED otherwise). Tavora 0.19.26 and newer.
   */
  overlay: {
    /** What the overlay for `key` shows now. Tavora keeps it, so the overlay goes on showing it while no panel runs. */
    publish(key: string, state: JsonValue): Promise<void>;
    /** The overlay for `key` shows nothing until it is published again. Its link stays the same. */
    remove(key: string): Promise<void>;
    /**
     * Puts the overlay's link on the clipboard, for the user to paste into OBS as a Browser Source. Call it from
     * the click or key press that asked for it. Resolves with `"off"` when Stream overlays are off in Tavora: Tavora
     * then opens that setting.
     */
    copyLink(key: string): Promise<OverlayLinkResult>;
    /** Gives the overlay a new link; the old one stops working. */
    resetLink(key: string): Promise<void>;
    /**
     * Shows the overlay for `key` over the user's game, in a Tavora window above it, only while that game is in
     * front. Call it from the click or key press that asked for it; it needs no permission. Resolves with `"off"` when
     * Game overlays are off in Tavora (Tavora then opens that setting) and `"full"` when the overlay setup it lands in
     * (its game's, or All games) has no room for another. Tavora 0.20.51 and newer.
     */
    showOverGame(key: string): Promise<GameOverlayResult>;
    /** Takes this module's game overlay for `key` away in the panel's workspace scope. No click or permission needed; nothing happens when there is none. Tavora 0.21.3 and newer. */
    hideOverGame(key: string): Promise<void>;
    /** The keys of this module's game overlays in the panel's workspace scope. Tavora 0.21.3 and newer. */
    overGame(): Promise<string[]>;
    /**
     * Tells Tavora what this panel can show over the game on its own, one entry per item with the overlay key it shows from
     * (`OverlaySource`). The Overlay page lists them under the panel, and a click on one adds the overlay for its key to the
     * setup, as `showOverGame` does. Once a panel has sent a list, it is not offered as a whole any more. Call it again when
     * the items or their names change: the last call wins, and an empty list says there is nothing right now (the panel is still not offered as a whole). At most
     * `LIMITS.maxOverlaySources` entries; needs no click and no permission. Needs Tavora 0.23.43 or newer.
     *
     * An entry's `sample` is what its overlay page shows on the Overlay page while nothing is published for its key, in the
     * shape `publish` takes, so the user sees the frame's size and look while arranging it. The page gets it through
     * `watchOverlay` like any state; Tavora marks the frame as a sample, and it never shows over the game or in OBS. Check
     * `sdk.supports("overlay.setSources.sample")`; an older Tavora ignores it.
     */
    setSources(sources: OverlaySource[]): Promise<void>;
    /**
     * Fires when the game overlays of this module in the panel's workspace scope changed without this panel asking: the user
     * added or removed one on the Overlay page. `keys` is what `overGame()` gives now; publish the state of the new ones.
     * Needs Tavora 0.23.43 or newer.
     */
    onOverGameChange(fn: (keys: string[]) => void): Unsubscribe;
    /**
     * Opens a small Tavora window with the overlay for `key` at its real size, on a dark, light or checkered background,
     * so the user can see what it looks like. Call it from the click or key press that asked for it; it needs no
     * permission, but the module needs an `overlay` in its manifest. It works whether or not Game overlays and Stream
     * overlays are on. Tavora 0.21.3 and newer.
     */
    preview(key: string): Promise<void>;
    /**
     * Shows Tavora's Overlay page, where the user adds this module's overlays to their game and arranges them (a settings
     * page's "Arrange in Overlays" link); an open dialog of this panel closes. Only right after a click or key press in the
     * panel. Needs Tavora 0.23.77 or newer: check `sdk.supports("overlay.openPage")`.
     */
    openPage(): Promise<void>;
    /**
     * Pictures for the module's overlay pages, such as emotes in a chat overlay: full size and animated, where a picture
     * inside the state can only be small. See `OverlayPictures`.
     */
    pictures: OverlayPictures;
  };
  /**
   * Hotkeys for the manifest's `actions`. The user picks the keys in a Tavora dialog, for this workspace; the module
   * only hears which action fired, for which target, in its panel used last in the workspace shown now. Tavora 0.19.26 and newer.
   */
  hotkeys: {
    list(): Promise<HotkeyBinding[]>;
    /** Opens Tavora's dialog to set a key for `action` on `target`, named `label` there. Call it from a click or key press. */
    set(action: string, target: string, label: string): Promise<HotkeySetResult>;
    /** Removes the hotkeys for `target`: all of them, or the one for `action`. */
    remove(target: string, action?: string): Promise<void>;
    onPress(fn: (binding: HotkeyBinding) => void): Unsubscribe;
  };
  lifecycle: {
    /** The panel is hidden; pause timers and animations. Called immediately if already suspended. */
    onSuspend(fn: () => void): Unsubscribe;
    onResume(fn: () => void): Unsubscribe;
    /**
     * Tavora's window went behind another program, usually the game (`true`), or came back in front (`false`). The panel is
     * not hidden and keeps running; only what the user must be there to see, such as a toast with Undo, should wait.
     * Called with `true` at once if the window is behind already. Tavora 0.23.82 and newer; an older Tavora never calls it.
     */
    onBehindChange(fn: (behind: boolean) => void): Unsubscribe;
    /** Best effort only: autosave must not depend on this firing. */
    onDispose(fn: () => void): Unsubscribe;
  };
}

export interface ConnectOptions {
  /** How long to wait for the host to hand over a port. Default 5000 ms. */
  connectTimeoutMs?: number;
  /** How long to wait for each request. Default 10000 ms. */
  requestTimeoutMs?: number;
}

let connection: Promise<TavoraSDK> | undefined;

/**
 * Connects to the Tavora host. Safe to call more than once: every call
 * returns the same connection for this window. Rejects with a TavoraError
 * (HOST_UNAVAILABLE, INCOMPATIBLE) if the module cannot run here.
 *
 * In a test, `mountPanel` from `@tavora/sdk/testing` hands the panel it starts a memory host here instead.
 */
export function connect(options: ConnectOptions = {}): Promise<TavoraSDK> {
  const testSdk = takeTestSdk();
  if (testSdk) return Promise.resolve(testSdk);
  connection ??= openPort(options.connectTimeoutMs ?? 5000)
    .then((port) => createClient(port, options.requestTimeoutMs ?? 10_000))
    .catch((error: unknown) => {
      connection = undefined;
      throw error;
    });
  return connection;
}

/**
 * For the manifest's `overlay` page: whether it is drawn in one of Tavora's own frames (over the game, on the Overlay
 * page), which keep the size a `grows` source lists times the scale the user gave it, so a text takes its scale from the
 * frame's height. False in OBS, in the preview window and in Tavoras before 0.23.94: the page then fits itself into
 * whatever window it gets.
 */
export function inTavoraFrame(): boolean {
  return typeof location !== "undefined" && new URLSearchParams(location.search).get(OVERLAY_FRAME_PARAM) === "1";
}

/**
 * For the manifest's `overlay` page, which runs in streaming software rather than in Tavora: calls `fn` with what the
 * module published for this overlay (overlay.publish), straight away and on every change, and with null while there is
 * nothing to show. It reconnects by itself when Tavora restarts. Returns a function that stops it.
 *
 * It also gives the page Tavora's interface font, the one the user picked, as `var(--tavora-font-sans)` (with its
 * files), and swaps it when the user picks another. On a Tavora before the font setting there is none: give the
 * variable a fallback, such as `var(--tavora-font-sans, "Inter Variable", sans-serif)`.
 *
 * In OBS the page sits in a frame of Tavora's own page; watchOverlay tells that frame the page's `color-scheme`, so a
 * page with a dark one stays see-through there, and puts the Browser Source's Custom CSS from OBS into the page.
 */
export function watchOverlay(fn: (state: JsonValue | null) => void): Unsubscribe {
  const unlinkFrame = linkToFrame();
  const source = new EventSource(new URL(OVERLAY_STATE_PATH, window.location.href));
  source.onmessage = (event: MessageEvent<string>) => {
    let message: { state?: JsonValue | null; font?: unknown };
    try {
      message = JSON.parse(event.data) as { state?: JsonValue | null; font?: unknown };
    } catch {
      return;
    }
    try {
      if (typeof message.font === "string") useOverlayFont(message.font);
    } catch {
      // The page keeps the font it has; its state still comes.
    }
    try {
      fn(message.state ?? null);
    } catch (error) {
      console.error("[tavora] watchOverlay listener failed", error);
    }
  };
  return () => {
    source.close();
    unlinkFrame();
  };
}

/**
 * For the manifest's `overlay` page: the address of an overlay picture the module's panel handed to Tavora
 * (`overlay.pictures.put`), to use as an image source. It is relative to the page, `_pictures/<id>`, and works wherever
 * the page shows: over the game, on the Overlay page, in the preview window and in OBS. A picture Tavora dropped (or
 * doesn't have yet, after a restart) fails to load: show a fallback then, such as the emote's name. Throws a TypeError
 * for anything that isn't an id. Tavora OVERLAY_PICTURES_TAVORA and newer.
 */
export function overlayPicture(id: string): string {
  if (typeof id !== "string" || !OVERLAY_PICTURE_ID.test(id)) throw new TypeError("overlayPicture needs the id overlay.pictures.put gave");
  return `${OVERLAY_PICTURE_PATH}${id}`;
}

/**
 * In OBS the page runs in a frame of Tavora's own page. This tells that frame the page's colour scheme, at once, once the
 * page has loaded and whenever it changes, so the frame stays see-through (OVERLAY_COLOR_SCHEME_MESSAGE), and puts the
 * Custom CSS the frame passes on from OBS into the page (OVERLAY_CSS_MESSAGE). Nothing happens in a window of its own.
 * Returns a function that stops it.
 */
function linkToFrame(): () => void {
  if (typeof window === "undefined" || typeof document === "undefined" || window.parent === window) return () => {};
  let told: string | null = null;
  const tell = () => {
    try {
      const colorScheme = getComputedStyle(document.documentElement).colorScheme;
      if (colorScheme === told) return;
      told = colorScheme;
      window.parent.postMessage({ type: OVERLAY_COLOR_SCHEME_MESSAGE, colorScheme }, "*");
    } catch {
      // The frame keeps its scheme; the state still comes.
    }
  };
  const onMessage = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; css?: unknown } | null;
    if (event.source !== window.parent || data?.type !== OVERLAY_CSS_MESSAGE || typeof data.css !== "string") return;
    let style = document.head.querySelector<HTMLStyleElement>("style[data-tavora-obs-css]");
    if (!style) {
      style = document.createElement("style");
      style.dataset.tavoraObsCss = "";
      document.head.append(style);
    }
    style.textContent = data.css.slice(0, MAX_OVERLAY_CSS);
  };
  window.addEventListener("message", onMessage);
  tell();
  // The scheme can change with the page's own styles and classes, or with the system's light or dark mode.
  if (document.readyState !== "complete") window.addEventListener("load", tell, { once: true });
  const observer = typeof MutationObserver === "undefined" ? null : new MutationObserver(tell);
  observer?.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style"] });
  const dark = typeof matchMedia === "undefined" ? null : matchMedia("(prefers-color-scheme: dark)");
  dark?.addEventListener("change", tell);
  return () => {
    window.removeEventListener("message", onMessage);
    window.removeEventListener("load", tell);
    observer?.disconnect();
    dark?.removeEventListener("change", tell);
  };
}

/** Puts `_font.css` for the font `id` in the page (watchOverlay), unless the page has it. */
function useOverlayFont(id: string): void {
  if (typeof document === "undefined") return;
  const links = document.querySelectorAll<HTMLLinkElement>("link[data-tavora-font]");
  const newest = links[links.length - 1];
  if (newest?.dataset.tavoraFont === id) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = new URL(`${OVERLAY_FONT_PATH}?font=${encodeURIComponent(id)}`, window.location.href).href;
  link.dataset.tavoraFont = id;
  // The older ones go once this one is in, so the text never falls back to another font in between.
  link.onload = () => links.forEach((old) => old.remove());
  // One that didn't load goes, so the next message with this font tries again.
  link.onerror = () => link.remove();
  document.head.append(link);
}

function openPort(timeoutMs: number): Promise<MessagePort> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      window.removeEventListener("message", onMessage);
      reject(
        new TavoraError({
          code: "HOST_UNAVAILABLE",
          message: "Tavora host did not respond. Is this module running inside Tavora?",
        }),
      );
    }, timeoutMs);

    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.data?.type !== PORT_MESSAGE || !event.ports[0]) return;
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      resolve(event.ports[0]);
    }

    window.addEventListener("message", onMessage);
    window.postMessage({ type: HELLO_MESSAGE, v: PROTOCOL_VERSION }, window.location.origin);
  });
}

async function createClient(port: MessagePort, requestTimeoutMs: number): Promise<TavoraSDK> {
  let nextId = 1;
  const pending = new Map<
    number,
    { resolve(value: unknown): void; reject(error: TavoraError): void; timer: ReturnType<typeof setTimeout> }
  >();
  const listeners = new Map<EventName, Set<(data: unknown) => void>>();
  let suspended = false;
  let behind = false;
  /** A Settings press that arrived before the page registered `panel.onOpenSettings` (the page was still starting): given to the first handler. */
  let earlySettings: Events["panel.openSettings"] | null = null;

  port.onmessage = (event: MessageEvent<HostMessage>) => {
    const message = event.data;
    if (typeof message !== "object" || message === null || message.v !== PROTOCOL_VERSION) return;

    if ("event" in message) {
      if (message.event === "lifecycle.suspend") suspended = true;
      if (message.event === "lifecycle.resume") suspended = false;
      if (message.event === "lifecycle.behind") behind = (message.data as Events["lifecycle.behind"] | null)?.behind === true;
      if (message.event === "panel.openSettings" && !listeners.get(message.event)?.size) earlySettings = message.data as Events["panel.openSettings"];
      for (const fn of listeners.get(message.event) ?? []) {
        try {
          fn(message.data);
        } catch (error) {
          console.error(`[tavora] ${message.event} listener failed`, error);
        }
      }
      return;
    }

    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    clearTimeout(entry.timer);
    if (message.ok) entry.resolve(message.result);
    else entry.reject(new TavoraError(message.error));
  };
  port.start();

  const queueFetch = networkFetchQueue((payload) => new TavoraError(payload));

  function call<M extends MethodName>(method: M, params?: Methods[M]["params"], timeoutMs = requestTimeoutMs): Promise<Methods[M]["result"]> {
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new TavoraError({ code: "TIMEOUT", message: `${method} timed out` }));
      }, Math.max(timeoutMs, requestTimeoutMs));
      pending.set(id, { resolve: resolve as (value: unknown) => void, reject, timer });
      try {
        port.postMessage({ v: PROTOCOL_VERSION, id, method, params });
      } catch (error) {
        // Parameters that can't be copied (a function, a DOM node) or a closed port: fail now, not after the timeout.
        pending.delete(id);
        clearTimeout(timer);
        reject(new TavoraError({ code: "INTERNAL", message: `${method} could not be sent: ${error instanceof Error ? error.message : String(error)}` }));
      }
    });
  }

  /** folders.save: the list through the bridge (which takes the click), then the bytes to FOLDER_SAVE_PATH, which answers once the user did. */
  async function saveFolderFiles(folder: string, files: FolderSaveInput[], title: string | undefined): Promise<FolderSaved[] | null> {
    if (!supportsCall(host.host.version, "folders.saveStart")) throw new TavoraError({ code: "UNKNOWN_METHOD", message: "Update Tavora to save files." });
    if (!Array.isArray(files) || files.length === 0 || files.length > MAX_SAVE_FILES) throw new TavoraError({ code: "INVALID_PARAMS", message: `save 1 to ${MAX_SAVE_FILES} files` });
    const encoder = new TextEncoder();
    const parts: Uint8Array[] = [];
    const list: FolderSaveFile[] = [];
    let total = 0;
    for (const file of files) {
      const text = typeof file?.text === "string";
      if (!file || typeof file.path !== "string" || (!text && !(file.bytes instanceof Uint8Array))) throw new TavoraError({ code: "INVALID_PARAMS", message: "each file needs a path and text or bytes" });
      const bytes = text ? encoder.encode(file.text) : file.bytes!;
      if (bytes.byteLength > MAX_SAVE_FILE_BYTES) throw new TavoraError({ code: "QUOTA_EXCEEDED", message: "a file may be at most 50 MB" });
      total += bytes.byteLength;
      if (total > MAX_SAVE_BYTES) throw new TavoraError({ code: "QUOTA_EXCEEDED", message: "the files may be at most 200 MB together" });
      parts.push(bytes);
      list.push({ path: file.path, size: bytes.byteLength, text, ifModified: file.ifModified ?? null, ...(file.label !== undefined ? { label: file.label } : {}) });
    }
    const { upload } = await call("folders.saveStart", { folder, files: list, ...(title !== undefined ? { title } : {}) }, MENU_TIMEOUT_MS);
    let response: Response;
    try {
      response = await fetch(new URL(FOLDER_SAVE_PATH + encodeURIComponent(upload), window.location.href), { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: new Blob(parts as BlobPart[]) });
    } catch {
      throw new TavoraError({ code: "INTERNAL", message: "could not save the files" });
    }
    const answer = (await response.json().catch(() => null)) as { saved?: FolderSaved[] | null; error?: ErrorPayload } | null;
    if (response.ok && answer && (answer.saved === null || Array.isArray(answer.saved))) return answer.saved ?? null;
    throw new TavoraError(answer?.error ?? { code: "INTERNAL", message: `could not save the files (${response.status})` });
  }

  /** overlay.pictures.put: the bytes to the page's own OVERLAY_PICTURES_PATH, which answers with the picture's id and size. */
  async function putOverlayPicture(picture: Blob | ArrayBuffer | Uint8Array): Promise<OverlayPictureInfo> {
    // An older Tavora would answer the address with "Method not allowed": say what it is, and send nothing.
    if (!supportsCall(host.host.version, "overlay.pictures.put")) throw new TavoraError({ code: "UNKNOWN_METHOD", message: "Update Tavora to show pictures on overlays." });
    const body = picture instanceof Blob ? picture : picture instanceof ArrayBuffer || picture instanceof Uint8Array ? new Blob([picture as BlobPart]) : null;
    if (!body) throw new TavoraError({ code: "INVALID_PARAMS", message: "a picture is a Blob, an ArrayBuffer or a Uint8Array" });
    if (body.size > LIMITS.maxOverlayPictureBytes) throw new TavoraError({ code: "QUOTA_EXCEEDED", message: `an overlay picture can be at most ${LIMITS.maxOverlayPictureBytes} bytes` });
    let response: Response;
    try {
      response = await fetch(new URL(OVERLAY_PICTURES_PATH, window.location.href), { method: "POST", body, headers: { "Content-Type": "application/octet-stream" } });
    } catch {
      throw new TavoraError({ code: "INTERNAL", message: "could not hand over the picture" });
    }
    const answer = (await response.json().catch(() => null)) as (OverlayPictureInfo & { error?: ErrorPayload }) | null;
    if (!response.ok || !answer || answer.error || typeof answer.id !== "string") {
      throw new TavoraError(answer?.error ?? { code: "INTERNAL", message: `could not hand over the picture (${response.status})` });
    }
    return { id: answer.id, width: answer.width, height: answer.height };
  }

  /** folders.read and folders.readRange: a POST to the page's own FOLDER_READ_PATH, the bytes back. */
  async function readFolderFile(body: { folder: string; path: string } | ({ folder: string; path: string } & FolderRange)): Promise<Uint8Array> {
    let response: Response;
    try {
      response = await fetch(new URL(FOLDER_READ_PATH, window.location.href), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch {
      throw new TavoraError({ code: "INTERNAL", message: "could not read the file" });
    }
    if (!response.ok) {
      const answer = (await response.json().catch(() => null)) as { error?: ErrorPayload } | null;
      throw new TavoraError(answer?.error ?? { code: "INTERNAL", message: `could not read the file (${response.status})` });
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  function on<E extends EventName>(event: E, fn: (data: Events[E]) => void): Unsubscribe {
    let set = listeners.get(event);
    if (!set) listeners.set(event, (set = new Set()));
    const listener = fn as (data: unknown) => void;
    set.add(listener);
    // Initial suspension can arrive before connect() callers register listeners.
    if (event === "lifecycle.suspend" && suspended) {
      try {
        listener(null);
      } catch (error) {
        console.error(`[tavora] ${event} listener failed`, error);
      }
    }
    // The same for a window that was behind before the page asked.
    if (event === "lifecycle.behind" && behind) {
      try {
        listener({ behind: true });
      } catch (error) {
        console.error(`[tavora] ${event} listener failed`, error);
      }
    }
    if (event === "panel.openSettings" && earlySettings) {
      const early = earlySettings;
      earlySettings = null;
      try {
        listener(early);
      } catch (error) {
        console.error(`[tavora] ${event} listener failed`, error);
      }
    }
    return () => set.delete(listener);
  }

  let host: Methods["bridge.handshake"]["result"];
  try {
    host = await call("bridge.handshake", { protocol: PROTOCOL_VERSION, sdkVersion: SDK_VERSION });
  } catch (error) {
    // A host this SDK can't talk to (or none): let go of the port so a later connect() starts clean.
    port.onmessage = null;
    port.close();
    for (const entry of pending.values()) clearTimeout(entry.timer);
    pending.clear();
    throw error;
  }

  /** Files at `path` (BLOB_PATH or APP_BLOB_PATH), listed and deleted through the calls under `prefix`. */
  const blobFiles = (path: string, prefix: "blobs" | "blobs.app"): BlobFiles => ({
    put: async (file) => {
      let response: Response;
      try {
        response = await fetch(new URL(path, window.location.href), {
          method: "POST",
          body: file,
          headers: { "Content-Type": file.type || "application/octet-stream" },
        });
      } catch {
        throw new TavoraError({ code: "INTERNAL", message: "could not store the file" });
      }
      const body = (await response.json().catch(() => null)) as (BlobInfo & { error?: ErrorPayload }) | null;
      if (!response.ok || !body || body.error) {
        throw new TavoraError(body?.error ?? { code: "INTERNAL", message: `could not store the file (${response.status})` });
      }
      return body;
    },
    url: (id) => new URL(`${path}${encodeURIComponent(id)}`, window.location.href).href,
    list: () => call(`${prefix}.list`),
    usage: () => call(`${prefix}.usage`),
    delete: async (id) => {
      await call(`${prefix}.delete`, { id });
    },
  });

  // panel.onNavigate: Tavora asks, the handler saves and switches, and the answer says how it went.
  let navigate: ((content: PanelContent) => void | Promise<void>) | null = null;
  on("panel.navigate", ({ requestId, content }) => {
    const handler = navigate;
    void (async () => {
      let ok = false;
      if (handler) {
        try {
          await handler(content);
          ok = true;
        } catch (error) {
          console.error("[tavora] panel.onNavigate handler failed", error);
        }
      }
      await call("panel.navigated", { requestId, handled: handler !== null, ok }).catch(() => {});
    })();
  });

  return {
    host,
    supports: (call) => supportsCall(host.host.version, call),
    storage: {
      get: <T = JsonValue>(key: string) => call("storage.get", { key }) as Promise<T | null>,
      set: async (key, value) => {
        await call("storage.set", { key, value });
      },
      delete: async (key) => {
        await call("storage.delete", { key });
      },
      keys: () => call("storage.keys"),
      compareAndSet: (key, expected, value) => call("storage.compareAndSet", { key, expected, value }),
      app: {
        get: <T = JsonValue>(key: string) => call("storage.app.get", { key }) as Promise<T | null>,
        set: async (key, value) => {
          await call("storage.app.set", { key, value });
        },
        delete: async (key) => {
          await call("storage.app.delete", { key });
        },
        keys: () => call("storage.app.keys"),
        compareAndSet: (key, expected, value) => call("storage.app.compareAndSet", { key, expected, value }),
      },
    },
    documents: {
      list: () => call("documents.list"),
      get: <T = JsonValue>(id: string) =>
        call("documents.get", { id }) as Promise<(TavoraDocument & { data: T }) | null>,
      put: (document) => call("documents.put", document),
      delete: async (id, options = {}) => {
        await call("documents.delete", { id, ...options });
      },
      onChange: (fn) => on("documents.changed", fn),
    },
    panel: {
      type: host.panel?.type ?? null,
      getState: <T = JsonValue>() => call("panel.getState") as Promise<T | null>,
      setState: async (value) => {
        await call("panel.setState", { value });
      },
      getLaunch: () => call("panel.getLaunch"),
      setLive: async (state) => {
        await call("panel.setLive", { state });
      },
      ready: async () => {
        if (supportsCall(host.host.version, "panel.ready")) await call("panel.ready");
      },
      setContent: async (content) => {
        await call("panel.setContent", { content });
      },
      isMaximized: () => call("panel.isMaximized"),
      setMaximized: async (maximized) => {
        await call("panel.setMaximized", { maximized });
      },
      onMaximizedChange: (fn) => on("panel.maximized", ({ maximized }) => fn(maximized)),
      isOverGame: () => call("panel.isOverGame"),
      toggleOverGame: () => call("panel.toggleOverGame"),
      onOverGameChange: (fn) => on("panel.overGame", ({ over }) => fn(over)),
      openDialog: async (size) => {
        await call("panel.setDialog", { open: true, ...size });
      },
      closeDialog: async () => {
        await call("panel.setDialog", { open: false });
      },
      setDialogTitle: async (title) => {
        await call("panel.setDialogTitle", { title });
      },
      onDialogChange: (fn) => on("panel.dialog", ({ open }) => fn(open)),
      onOpenSettings: (fn) => on("panel.openSettings", ({ key }) => fn({ key })),
      onNavigate: (fn) => {
        navigate = fn;
        return () => {
          if (navigate === fn) navigate = null;
        };
      },
    },
    panels: {
      // Tavora may wait for another panel to save first.
      open: (type, options = {}) =>
        call("panels.open", { type, ...(options.content ? { content: options.content } : {}) }, LIMITS.navigateTimeoutMs + 5_000),
      openMany: (types) => call("panels.openMany", { types: [...types] }),
    },
    workspace: {
      getCurrent: () => call("workspace.getCurrent"),
      getViewport: () => call("workspace.getViewport"),
      onResize: (fn) => on("workspace.resize", fn),
    },
    ui: {
      getTheme: () => call("ui.getTheme"),
      onThemeChange: (fn) => on("ui.theme", fn),
      getLanguage: () => call("ui.getLanguage"),
      onLanguageChange: (fn) => on("ui.language", fn),
      // The user may take their time choosing.
      showMenu: async (request) => call("ui.showMenu", menuParams(request, host.host.version), MENU_TIMEOUT_MS),
      tooltip: {
        show: async request => call("ui.tooltip.show",tooltipShowParams(request,host.host.version)),
        move: async anchor => { await call("ui.tooltip.move",tooltipParams(anchor,host.host.version)); },
        hide: async id => { await call("ui.tooltip.hide",{id}); },
        close: async id => { await call("ui.tooltip.close",{id}); },
        onClose: fn => on("ui.tooltipClosed",fn),
        defineSkin: async (name, skin) => { if (supportsCall(host.host.version, "ui.tooltip.skin")) await call("ui.tooltip.defineSkin",skinParams(name,skin,host.host.version)); },
      },
    },
    blobs: {
      ...blobFiles(BLOB_PATH, "blobs"),
      app: blobFiles(APP_BLOB_PATH, "blobs.app"),
    },
    clipboard: {
      writeImage: async (png) => {
        if (png.type !== "image/png") throw new TavoraError({ code: "INVALID_PARAMS", message: "only a PNG picture can be copied" });
        let response: Response;
        try {
          response = await fetch(new URL(CLIPBOARD_PATH, window.location.href), { method: "POST", body: png, headers: { "Content-Type": "image/png" } });
        } catch {
          throw new TavoraError({ code: "INTERNAL", message: "could not copy the picture" });
        }
        if (response.ok) return;
        const body = (await response.json().catch(() => null)) as { error?: ErrorPayload } | null;
        throw new TavoraError(body?.error ?? { code: "INTERNAL", message: `could not copy the picture (${response.status})` });
      },
      writeText: async (text) => void (await call("clipboard.writeText", { text })),
    },
    folders: {
      state: (folder) => call("folders.state", { folder }),
      list: (folder) => call("folders.list", { folder }),
      read: (folder, path) => readFolderFile({ folder, path }),
      readRange: (folder, path, range) => {
        if (!supportsCall(host.host.version, "folders.readRange")) return Promise.reject(new TavoraError({ code: "UNKNOWN_METHOD", message: "Update Tavora to read part of a file." }));
        const { offset, length, ifModified } = range ?? ({} as FolderRange);
        // Sent even when left out (as null), so Tavora refuses the call instead of reading the whole file.
        return readFolderFile({ folder, path, offset: offset ?? null, length: length ?? null, ...(ifModified !== undefined ? { ifModified } : {}) } as { folder: string; path: string } & FolderRange);
      },
      watch: async (folder, fn) => {
        const off = on("folders.changed", (change) => {
          if (change.folder === folder) fn(change);
        });
        try {
          await call("folders.watch", { folder, on: true });
        } catch (error) {
          off();
          throw error;
        }
        return () => {
          off();
          void call("folders.watch", { folder, on: false }).catch(() => undefined);
        };
      },
      choose: (folder) => call("folders.choose", { folder }, MENU_TIMEOUT_MS),
      showInFolder: async (folder, path) => void (await call("folders.showInFolder", { folder, path })),
      save: (folder, files, options) => saveFolderFiles(folder, files, options?.title),
    },
    game: {
      running: (game) => call("game.running", { game }),
      onChange: (fn) => on("game.changed", fn),
    },
    organize: {
      state: (folder) => call("organize.state", { folder }),
      // Many files, or the user's answer, can take a while.
      run: (folder, files) => call("organize.run", { folder, files }, MENU_TIMEOUT_MS),
      runNew: (folder, files) => call("organize.runNew", { folder, files }, MENU_TIMEOUT_MS),
      setAutomatic: (folder, automatic, example) => call("organize.setAutomatic", { folder, on: automatic, ...(example ? { example } : {}) }, MENU_TIMEOUT_MS),
      onChange: (fn) => on("organize.changed", () => fn()),
    },
    files: {
      pickReadOnly: ((options: { extensions: string[]; multiple?: boolean; near?: PickNear }) => call('files.pickReadOnly',pickReadOnlyParams(options,host.host.version),MENU_TIMEOUT_MS)) as TavoraSDK['files']['pickReadOnly'],
      forget: async id => { await call('files.forget',{id}); },
      check: id => call('files.check',{id}),
      showInFolder: async id => { await call('files.showInFolder',{id}); },
      read: async id => {
        const reference = checkFileReference(id);
        if (!reference.ok) throw new TavoraError({code:reference.code,message:reference.message});
        let response: Response;
        try { response = await fetch(new URL(READ_ONLY_FILE_PATH+id,window.location.href),{method:'POST'}); }
        catch { throw new TavoraError({code:'INTERNAL',message:'could not read the file'}); }
        if (!response.ok) {
          const body = await response.json().catch(() => null) as {error?:ErrorPayload}|null;
          throw new TavoraError(body?.error ?? {code:'INTERNAL',message:`could not read the file (${response.status})`});
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        // Tavora sends at most this much (32 MiB before Tavora 0.23.6).
        if(bytes.byteLength>MAX_READ_ONLY_FILE_BYTES) throw new TavoraError({code:'QUOTA_EXCEEDED',message:'File is too large.'});
        return bytes;
      },
      exportJson: async (value, name = 'Build') => {
        const address = new URL(JSON_EXPORT_PATH, window.location.href);
        address.searchParams.set('name', name);
        const body = JSON.stringify(value);
        if (new TextEncoder().encode(body).byteLength > 8 * 1024 * 1024) throw new TavoraError({code:'QUOTA_EXCEEDED',message:'JSON exports may be at most 8 MiB'});
        let response: Response;
        try { response = await fetch(address, {method:'POST',headers:{'Content-Type':'application/json'},body}); }
        catch { throw new TavoraError({code:'INTERNAL',message:'could not export the JSON file'}); }
        const result = await response.json().catch(() => null) as {fileName?:string;error?:ErrorPayload}|null;
        if(response.ok && typeof result?.fileName === 'string') return {fileName:result.fileName};
        throw new TavoraError(result?.error ?? {code:'INTERNAL',message:'could not export the JSON file'});
      },
      saveJson: async (value, name = '') => {
        const address = new URL(JSON_SAVE_PATH, window.location.href);
        if (name) address.searchParams.set('name', name);
        const body = JSON.stringify(value);
        if (body === undefined) throw new TavoraError({code:'INVALID_PARAMS',message:'only JSON can be saved'});
        if (new TextEncoder().encode(body).byteLength > 8 * 1024 * 1024) throw new TavoraError({code:'QUOTA_EXCEEDED',message:'JSON files may be at most 8 MiB'});
        let response: Response;
        try { response = await fetch(address, {method:'POST',headers:{'Content-Type':'application/json'},body}); }
        catch { throw new TavoraError({code:'INTERNAL',message:'could not save the file'}); }
        const result = await response.json().catch(() => null) as {fileName?:string|null;error?:ErrorPayload}|null;
        if(response.ok && result?.fileName === null) return null;
        if(response.ok && typeof result?.fileName === 'string') return {fileName:result.fileName};
        throw new TavoraError(result?.error ?? {code:'INTERNAL',message:`could not save the file (${response.status})`});
      },
      openJson: async () => {
        let response: Response;
        try { response = await fetch(new URL(JSON_OPEN_PATH, window.location.href), {method:'POST'}); }
        catch { throw new TavoraError({code:'INTERNAL',message:'could not open the file'}); }
        const result = await response.json().catch(() => null) as {fileName?:string;value?:JsonValue;error?:ErrorPayload}|null;
        if(response.ok && result === null) return null;
        if(response.ok && typeof result?.fileName === 'string' && result.value !== undefined) return {fileName:result.fileName,value:result.value};
        throw new TavoraError(result?.error ?? {code:'INTERNAL',message:`could not open the file (${response.status})`});
      },
      save: async (data, options) => {
        const type = options?.type;
        if (!FILE_KINDS.includes(type as FileKind)) throw new TavoraError({code:'INVALID_PARAMS',message:'only a csv or xlsx file can be saved'});
        if (type === 'csv' ? typeof data !== 'string' : !(data instanceof Uint8Array)) throw new TavoraError({code:'INVALID_PARAMS',message:type === 'csv' ? 'a csv file is saved from text' : 'an xlsx file is saved from bytes'});
        const body = typeof data === 'string' ? new TextEncoder().encode(data) : data;
        if (body.byteLength > MAX_FILE_BYTES) throw new TavoraError({code:'QUOTA_EXCEEDED',message:'files may be at most 8 MiB'});
        const address = new URL(FILE_SAVE_PATH, window.location.href);
        address.searchParams.set('type', type);
        if (options.name) address.searchParams.set('name', options.name);
        let response: Response;
        try { response = await fetch(address, {method:'POST',headers:{'Content-Type':'application/octet-stream'},body:body as BodyInit}); }
        catch { throw new TavoraError({code:'INTERNAL',message:'could not save the file'}); }
        const result = await response.json().catch(() => null) as {fileName?:string|null;error?:ErrorPayload}|null;
        if(response.ok && result?.fileName === null) return null;
        if(response.ok && typeof result?.fileName === 'string') return {fileName:result.fileName};
        throw new TavoraError(result?.error ?? {code: response.status === 404 || response.status === 405 ? 'UNKNOWN_METHOD' : 'INTERNAL',message:`could not save the file (${response.status})`});
      },
      open: async (options) => {
        const types = options?.types ?? [...FILE_KINDS];
        if (!Array.isArray(types) || !types.length || !types.every(kind => FILE_KINDS.includes(kind))) throw new TavoraError({code:'INVALID_PARAMS',message:'only csv and xlsx files can be opened'});
        const address = new URL(FILE_OPEN_PATH, window.location.href);
        address.searchParams.set('types', [...new Set(types)].join(','));
        let response: Response;
        try { response = await fetch(address, {method:'POST'}); }
        catch { throw new TavoraError({code:'INTERNAL',message:'could not open the file'}); }
        const kind = response.headers.get(FILE_KIND_HEADER);
        if (response.ok && (kind === 'csv' || kind === 'xlsx')) {
          let fileName: string;
          try { fileName = decodeURIComponent(response.headers.get(FILE_NAME_HEADER) ?? ''); }
          catch { throw new TavoraError({code:'INTERNAL',message:'could not open the file'}); }
          const bytes = new Uint8Array(await response.arrayBuffer());
          return kind === 'xlsx' ? {fileName,type:'xlsx',bytes} : {fileName,type:'csv',text:decodeCsv(bytes)};
        }
        const result = await response.json().catch(() => null) as {error?:ErrorPayload}|null;
        if(response.ok && result === null) return null;
        throw new TavoraError(result?.error ?? {code: response.status === 404 || response.status === 405 ? 'UNKNOWN_METHOD' : 'INTERNAL',message:`could not open the file (${response.status})`});
      },
    },
    pictures: {
      save: async (png, name = "") => {
        if (png.type !== "image/png") throw new TavoraError({ code: "INVALID_PARAMS", message: "only a PNG picture can be saved" });
        const address = new URL(PICTURES_PATH, window.location.href);
        if (name) address.searchParams.set("name", name);
        let response: Response;
        try {
          response = await fetch(address, { method: "POST", body: png, headers: { "Content-Type": "image/png" } });
        } catch {
          throw new TavoraError({ code: "INTERNAL", message: "could not save the picture" });
        }
        const body = (await response.json().catch(() => null)) as { fileName?: string; error?: ErrorPayload } | null;
        if (response.ok && body?.fileName === null) return null;
        if (response.ok && typeof body?.fileName === "string") return { fileName: body.fileName };
        throw new TavoraError(body?.error ?? { code: "INTERNAL", message: `could not save the picture (${response.status})` });
      },
    },
    links: {
      open: async (url) => {
        await call("links.open", { url });
      },
    },
    accounts: {
      list: () => call("accounts.list"),
      // The user may take their time in Tavora's dialog: typing a code at the service can take minutes.
      signIn: (id, options = {}) => call("accounts.signIn", { account: id, ...(options.scopes ? { scopes: options.scopes } : {}) }, MENU_TIMEOUT_MS),
      signOut: (id) => call("accounts.signOut", { account: id }, MENU_TIMEOUT_MS),
      onChange: (fn) => on("accounts.changed", ({ accounts }) => fn(accounts)),
      onForget: (fn) => {
        // Each request once per listener: the replay below and the event can both bring one that came meanwhile.
        const seen = new Set<string>();
        let active = true;
        const deliver = (request: AccountForgetRequest) => {
          if (!active || seen.has(request.id)) return;
          seen.add(request.id);
          fn(request);
        };
        const off = on("accounts.forget", deliver);
        // The requests still open, also from while no panel was open: the module deletes what it kept now.
        if (supportsCall(host.host.version, "accounts.forgets")) {
          void call("accounts.forgets").then(
            (requests) => {
              for (const request of requests) {
                try {
                  deliver(request);
                } catch (error) {
                  console.error("[tavora] accounts.forget listener failed", error);
                }
              }
            },
            (error: unknown) => console.error("[tavora] accounts.forgets failed", error),
          );
        }
        return () => {
          active = false;
          off();
        };
      },
      forgotten: async (requestId) => {
        await call("accounts.forgotten", { id: requestId });
      },
    },
    live: liveApi({
      call: (method, params, timeoutMs) => call(method, params, timeoutMs),
      on: (event, fn) => on(event, fn),
      supported: () => supportsCall(host.host.version, "live.open"),
      unsupported: () => new TavoraError({ code: "UNKNOWN_METHOD", message: "Update Tavora to use live connections." }),
      // Tavora checks the address and connects first, with the network's time limit.
      timeoutMs: LIMITS.networkTimeoutMs + 5000,
    }),
    network: {
      // The host gives up after its own limit; this waits a little longer so its answer arrives first. With an account,
      // Tavora may refresh and check the sign-in first and send it twice (after a 401), each step with that limit.
      fetch: (url, { signal, ...init } = {}) => {
        if (init.account !== undefined && !supportsCall(host.host.version, "network.fetch.account")) {
          return Promise.reject(new TavoraError({ code: "UNKNOWN_METHOD", message: "Update Tavora to use accounts." }));
        }
        return queueFetch(() => call("network.fetch", { ...init, url }, (init.account !== undefined ? LIMITS.networkTimeoutMs * 5 : LIMITS.networkTimeoutMs) + 5000), signal);
      },
      readPage: (url) => call("network.readPage", { url }, LIMITS.pageTimeoutMs + 5000),
    },
    connectors: {
      aiUsage: {
        accounts: () => call("aiUsage.accounts"),
        read: (accountId) => call("aiUsage.read", { accountId }, LIMITS.aiUsageTimeoutMs + 5000),
        onAccountsChange: (fn) => on("aiUsage.accountsChanged", () => fn()),
      },
      systemInfo: {
        info: () => call("systemInfo.info"),
        watch: async (options) => {
          await call("systemInfo.watch", options);
        },
        onSnapshot: (fn) => on("systemInfo.snapshot", fn),
        onDrivesChange: (fn) => on("systemInfo.drivesChanged", () => fn()),
        connectionLog: () => call("systemInfo.connectionLog"),
        clearConnectionLog: async () => {
          await call("systemInfo.clearConnectionLog");
        },
        connectionSettings: () => call("systemInfo.connectionSettings"),
        setConnectionSettings: (settings) => call("systemInfo.setConnectionSettings", settings),
        onConnectionChange: (fn) => on("systemInfo.connectionChanged", fn),
        apps: () => call("systemInfo.apps"),
        traffic: () => call("systemInfo.traffic"),
      },
      media: {
        watch: async () => (await call("media.watch", { on: true })) as MediaState,
        unwatch: async () => {
          await call("media.watch", { on: false });
        },
        onChange: (fn) => on("media.changed", fn),
        control: (session, action) => call("media.control", { session, action }),
      },
      discord: {
        state: () => call("discord.state"),
        onStateChange: (fn) => on("discord.state", fn),
        connect: async () => {
          await call("discord.connect");
        },
        allowControl: async () => {
          await call("discord.allowControl");
        },
        command: (command, args) => call("discord.command", { command, args }, LIMITS.discordTimeoutMs + 5000),
        subscribe: async (event, channelId) => {
          await call("discord.subscribe", channelId === undefined ? { event } : { event, channelId });
        },
        unsubscribe: async (event, channelId) => {
          await call("discord.unsubscribe", channelId === undefined ? { event } : { event, channelId });
        },
        onEvent: (fn) => on("discord.event", fn),
        image: (url) => call("discord.image", { url }),
      },
    },
    leaderboards: {
      status: () => call("leaderboards.status"),
      // Waits for the user's answer in the panel.
      show: () => call("leaderboards.show", undefined, MENU_TIMEOUT_MS),
      hide: () => call("leaderboards.hide"),
      submit: (board, results) => call("leaderboards.submit", { board, results: results.map((result) => (result.day === undefined ? { ...result, day: localDay(result.at) } : result)) }),
      top: (board, options = {}) => call("leaderboards.top", { board, ...options }),
      mine: (options = {}) => call("leaderboards.mine", { ...options }),
    },
    overlay: {
      publish: async (key, state) => {
        await call("overlay.publish", { key, state });
      },
      remove: async (key) => {
        await call("overlay.remove", { key });
      },
      copyLink: (key) => call("overlay.copyLink", { key }),
      showOverGame: (key) => call("overlay.showOverGame", { key }),
      hideOverGame: async (key) => {
        await call("overlay.hideOverGame", { key });
      },
      overGame: () => call("overlay.overGame", undefined),
      setSources: async (sources) => {
        await call("overlay.setSources", { sources });
      },
      onOverGameChange: (fn) => on("overlay.overGameChanged", ({ keys }) => fn(keys)),
      preview: async (key) => {
        await call("overlay.preview", { key });
      },
      openPage: async () => {
        await call("overlay.openPage", undefined);
      },
      resetLink: async (key) => {
        await call("overlay.resetLink", { key });
      },
      pictures: {
        put: (picture) => putOverlayPicture(picture),
        delete: async (id) => {
          await call("overlay.deletePicture", { id });
        },
        clear: async () => {
          await call("overlay.clearPictures", undefined);
        },
      },
    },
    hotkeys: {
      list: () => call("hotkeys.list"),
      // The user may take their time pressing a key.
      set: (action, target, label) => call("hotkeys.set", { action, target, label }, MENU_TIMEOUT_MS),
      remove: async (target, action) => {
        await call("hotkeys.remove", action === undefined ? { target } : { target, action });
      },
      onPress: (fn) => on("hotkeys.pressed", fn),
    },
    lifecycle: {
      onSuspend: (fn) => on("lifecycle.suspend", fn),
      onResume: (fn) => on("lifecycle.resume", fn),
      onBehindChange: (fn) => on("lifecycle.behind", ({ behind }) => fn(behind)),
      onDispose: (fn) => on("lifecycle.dispose", fn),
    },
  };
}
