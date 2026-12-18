/**
 * Every action the host UI can ask the main process to do, each with its fields
 * and how they are checked, in one place. The HostAction type comes from this
 * table, so the type and the check cannot drift apart; main/actions.ts parses
 * with it and main/host.ts must handle every kind it lists.
 *
 * Checks that need the main process (ids from @tavora/module-schema, limits of
 * main-only modules) come in as HostChecks, so the host UI can import the type.
 */
import type {
  AiProvider,
  BrowserCommand,
  DeveloperLink,
  LegalPage,
  GameStart,
  ModuleConnector,
  OnlineGame,
  SavedLayout,
  SteamImportGame,
} from "./host-api";
import { CONTACT_KINDS, CONVERSATION_REPORT_REASONS, MODULE_REPORT_REASONS, OUTCOMES, REQUEST_TYPES } from "./conversations";
import { isLanguageSetting, type LanguageSetting } from "./i18n-core";
import { isProfileBanner, type ProfileBanner } from "./profile-banner";
import { GRID_LIMITS, layoutTemplate, type LayoutTemplateId } from "./layout-templates";
import { isFontId } from "./ui-fonts";
import type { CommunityLink } from "./legal-links";
import { isStyleRadius } from "./styles";

const BAD: unique symbol = Symbol("bad");
type Bad = typeof BAD;

/** Checks one field of an action: the value the action carries, or BAD. Undefined leaves the field out. */
export type Field<T> = (value: unknown) => T | Bad;

/** The checks only the main process can make. */
export interface HostChecks {
  /** A workspace's id (a game workspace's is its game's). */
  workspaceId: Field<string>;
  /** A game's id, as the built-in list or the Tavora service gives it. */
  gameId: Field<string>;
  moduleId: Field<string>;
  ownerId: Field<string>;
  panelType: Field<string>;
  /** A panel, folder, snapshot or AI usage account id. */
  uuid: Field<string>;
  /** An account's id in a module's manifest (`accounts[].id`). */
  accountId: Field<string>;
  site: Field<string>;
  address: Field<string>;
  steamAppId: Field<number>;
  steamGame: Field<SteamImportGame>;
  variationId: Field<string>;
  gameStart: Field<GameStart>;
  layout: Field<SavedLayout>;
  networkHosts: Field<string[]>;
  /** Grant keys of permissions.folders (module-schema folderKey). */
  folderKeys: Field<string[]>;
  /** One grant key of permissions.folders. */
  folderKey: Field<string>;
  /** Grant keys of permissions.organize (module-schema organizeKey). */
  organizeKeys: Field<string[]>;
  organizeKey: Field<string>;
  /** A permissions.folders path, such as Documents/My Game. */
  folderPath: Field<string>;
  connector: Field<ModuleConnector>;
  snapshotName: Field<string>;
  profileName: Field<string>;
  initials: Field<string>;
  /** A cropped 256 px PNG, base64-encoded. */
  picture: Field<string>;
  maxImportGames: number;
}

// ── Fields ───────────────────────────────────────────────────────────

/** A field that passes as it is when the test says yes. */
export const check =
  <T>(test: (value: unknown) => boolean): Field<T> =>
  (value) =>
    test(value) ? (value as T) : BAD;

/** A field read by a parser that answers null for anything malformed. */
export const parsed =
  <T>(parse: (value: unknown) => T | null): Field<T> =>
  (value) =>
    parse(value) ?? BAD;

const text = (max = 200) => check<string>((value) => typeof value === "string" && value.length <= max);
const filled = (max: number) => check<string>((value) => typeof value === "string" && value.length > 0 && value.length <= max);
const named = (max: number) => check<string>((value) => typeof value === "string" && value.trim() !== "" && value.length <= max);
const matching = (pattern: RegExp) => check<string>((value) => typeof value === "string" && pattern.test(value));
const bool = check<boolean>((value) => typeof value === "boolean");
const oneOf = <const V extends readonly string[]>(...values: V) => check<V[number]>((value) => values.includes(value as string));
const optional =
  <T>(field: Field<T>): Field<T | undefined> =>
  (value) =>
    value === undefined ? undefined : field(value);
const nullable =
  <T>(field: Field<T>): Field<T | null> =>
  (value) =>
    value === null ? null : field(value);
const list =
  <T>(item: Field<T>, { min = 0, max, unique = false }: { min?: number; max: number; unique?: boolean }): Field<T[]> =>
  (value) => {
    if (!Array.isArray(value) || value.length < min || value.length > max) return BAD;
    if (unique && new Set(value).size !== value.length) return BAD;
    const items: T[] = [];
    for (const raw of value) {
      const checked = item(raw);
      if (checked === BAD) return BAD;
      items.push(checked);
    }
    return items;
  };

/** A whole number from 1 to max. */
const count = (max: number) => check<number>((value) => Number.isInteger(value) && (value as number) >= 1 && (value as number) <= max);
const layoutTemplateId: Field<LayoutTemplateId> = (value) => (typeof value === "string" ? (layoutTemplate(value)?.id ?? BAD) : BAD);
/** A place in a list. */
const position = check<number>((value) => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 10_000);
const label = nullable(text(16));
const serviceId = nullable(text(40));
const code = matching(/^\d{6}$/);
const fingerprint = matching(/^[0-9a-f]{32}$/);
/** A publish token's name: 1 to 40 characters once trimmed. */
const tokenName = check<string>((value) => typeof value === "string" && value.trim() !== "" && value.trim().length <= 40);
const deviceId = matching(/^[A-Za-z0-9_-]{1,40}$/);
/** A review or reply: at most 500 characters, which the service counts; here only a cap on its length. Null for none. */
const reviewText = nullable(text(2000));
const reviewId = matching(/^[A-Za-z0-9_-]{16}$/);
const conversationId = matching(/^[A-Za-z0-9_-]{16}$/);
const conversationReport: Field<{ reason: (typeof CONVERSATION_REPORT_REASONS)[number]; note: string | null }> = (value) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return BAD;
  const { reason, note, ...rest } = value as Record<string, unknown>;
  if (Object.keys(rest).length || !(CONVERSATION_REPORT_REASONS as readonly unknown[]).includes(reason)) return BAD;
  const checked = nullable(text(1000))(note ?? null);
  return checked === BAD ? BAD : { reason: reason as (typeof CONVERSATION_REPORT_REASONS)[number], note: checked };
};

/** Most icons offered in one action; the dialog sends more in turns. */
export const MAX_SHARE_BATCH = 50;

const BROWSER_COMMANDS = ["back", "forward", "reload", "stop", "open-external", "mute", "unmute", "exit-fullscreen", "open-asked", "stay"] as const satisfies readonly BrowserCommand[];
const DEVELOPER_LINKS = ["docs", "discussions", "issue"] as const satisfies readonly DeveloperLink[];
const LEGAL_PAGES = ["privacy", "terms", "imprint"] as const satisfies readonly LegalPage[];
const COMMUNITY_VIA = ["discord", "email"] as const satisfies readonly CommunityLink[];
const AI_PROVIDERS = ["claude", "codex"] as const satisfies readonly AiProvider[];

// ── Actions ──────────────────────────────────────────────────────────

/** The fields of one action; a list holds the ways an action can come (the first that fits wins). */
type Shape = Record<string, Field<unknown>>;
type Spec = Shape | readonly Shape[];
const variants = <const S extends readonly Shape[]>(...shapes: S): S => shapes;

export function hostActionTable(c: HostChecks) {
  const workspaces = (max: number) => list(c.workspaceId, { min: 1, max, unique: true });
  /** Most workspaces one action may move to Trash, restore or delete; as many as a Steam import adds. */
  const bulkWorkspaces = workspaces(c.maxImportGames);
  /** An overlay setup: Everywhere, Outside games, All games, or a game's (by its workspace id). */
  const setup: Field<string> = (value) => (value === "$everywhere" || value === "$outside" || value === "$all" ? value : c.workspaceId(value));
  const onlineGame: Field<OnlineGame> = (value) => {
    if (typeof value !== "object" || value === null) return BAD;
    const game = value as Record<string, unknown>;
    if (!Object.keys(game).every((key) => key === "id" || key === "name" || key === "steamAppId")) return BAD;
    const id = c.gameId(game.id);
    const name = text()(game.name);
    const steamAppId = game.steamAppId === undefined || game.steamAppId === null ? null : c.steamAppId(game.steamAppId);
    return id === BAD || name === BAD || steamAppId === BAD ? BAD : { id, name, steamAppId };
  };

  return {
    // Answers to questions on screen
    "show-welcome": {},
    /** The answer to pendingLink: a new Browser panel, the system browser, or nothing. */
    "link-choice": { choice: oneOf("panel", "system", "cancel") },
    /** The answer to pendingNavigation: open the content in a new panel, or leave it. */
    "navigation-choice": { choice: oneOf("new-panel", "cancel") },
    /** The answer to pendingGameSwitch: switch to the game, or stay. */
    "game-switch": { choice: oneOf("switch", "cancel") },

    // App
    /** Opens the system dialog to pick the place for the pictures of modules, then moves them there. */
    "module-files-change": {},
    /** Moves the pictures of modules back to the default folder. */
    "module-files-reset": {},
    "module-files-open": {},
    restart: {},
    /** Starts the download of a version that was found while automatic download is off. */
    "download-update": {},
    /** Asks the update server now, without waiting for the next scheduled check. */
    "check-for-updates": {},
    /** Quits, installs the downloaded version and starts Tavora again. */
    "restart-to-update": {},
    /** How long the screen took to show something the user asked for, measured where it is drawn. */
    "record-timing": {
      name: oneOf("workspace-switch"),
      ms: check<number>((value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 600_000),
    },
    /** Puts the version, system, timings, update log and last errors on the clipboard, to paste to whoever is helping. */
    "copy-diagnostics": {},
    /** Opens the folder with the daily copies of the user's data. */
    "open-backups": {},
    /** Saves that failed are tried again now, not after their wait (the notice's Try again). */
    "retry-saves": {},
    /** Opens Windows' storage settings, where the user can free up space (the disk-full notice). */
    "open-storage-settings": {},

    // Library
    "open-workspace": { workspaceId: c.workspaceId },
    /**
     * A game workspace (a built-in game, a game added by name, or one found online), or a personal workspace. For a
     * game the user has, nothing is added: answers with that workspace's id and `existing`; a game whose only copy is in
     * Trash comes back from there instead, answered with `restored`.
     */
    "add-workspace": variants(
      { catalogId: c.gameId },
      /**
       * A game added by name; with its Steam app id when this PC knows it (a game found here that no list has, or one
       * found running).
       */
      { name: text(), steamAppId: optional(c.steamAppId) },
      { personal: text() },
      /** A game found by the online search. */
      { online: onlineGame },
    ),
    "rename-workspace": { workspaceId: c.workspaceId, name: text() },
    "set-workspace-label": { workspaceId: c.workspaceId, label },
    "choose-workspace-image": { workspaceId: c.workspaceId },
    "use-original-icon": { workspaceId: c.workspaceId },
    /** Puts a service logo on a personal workspace (null: back to its letters). */
    "set-workspace-service": { workspaceId: c.workspaceId, service: serviceId },
    /** How service logos are drawn everywhere: plain, in brand colours, or in the theme colour. */
    "set-logo-look": { look: oneOf("plain", "brand", "theme") },
    /** Asks for the program of a game workspace's game on this PC (Game on this PC), so Tavora sees when it runs. */
    "pick-game-program": { workspaceId: c.workspaceId },
    "clear-game-program": { workspaceId: c.workspaceId },
    /** Start game: asks Windows to open the game's launcher link or its file, as found at the click. */
    "start-game": { workspaceId: c.workspaceId },
    /** Offers the icons of these game workspaces' games. */
    "share-icons": { workspaceIds: workspaces(MAX_SHARE_BATCH) },
    /** Offers the icons of games from the last Steam import look-up that are not in the library (prepared by steamShareIcons). */
    "share-steam-icons": { appids: list(c.steamAppId, { min: 1, max: MAX_SHARE_BATCH, unique: true }) },
    /** Adds the chosen games of a Steam library that the user does not have yet. */
    "import-steam-games": { games: list(c.steamGame, { min: 1, max: c.maxImportGames }) },
    "trash-workspace": { workspaceId: c.workspaceId },
    "restore-workspace": { workspaceId: c.workspaceId },
    "delete-workspace": { workspaceId: c.workspaceId },
    /** The same for many workspaces at once, from Settings > Workspaces and Trash. */
    "trash-workspaces": { workspaceIds: bulkWorkspaces },
    "restore-workspaces": { workspaceIds: bulkWorkspaces },
    "delete-workspaces": { workspaceIds: bulkWorkspaces },
    favorite: { workspaceId: c.workspaceId, index: optional(position) },
    unfavorite: { workspaceId: c.workspaceId },
    "move-workspace": { workspaceId: c.workspaceId, folderId: nullable(c.uuid), index: optional(position) },
    "create-folder": { name: text(), workspaceIds: list(c.workspaceId, { max: 1000 }) },
    "rename-folder": { folderId: c.uuid, name: text() },
    "set-folder-label": { folderId: c.uuid, label },
    "delete-folder": { folderId: c.uuid },
    /** Puts back what a delete (trash-workspace, trash-workspaces, delete-folder, delete-snapshot) answered with as its token; forget: the delete stays. */
    "undo-delete": { token: c.uuid },
    "undo-forget": { token: c.uuid },
    "move-folder": { folderId: c.uuid, index: position },

    // Settings
    "set-sort": { sort: oneOf("recent", "manual") },
    "set-startup": { startup: oneOf("welcome", "last-workspace") },
    "set-close-action": { closeAction: oneOf("tray", "quit") },
    "set-start-with-windows": { mode: oneOf("off", "tray", "window") },
    "set-game-start": { gameStart: c.gameStart },
    /** A personal workspace's id, or null to stay where the user is. */
    "set-game-end": { workspaceId: nullable(c.workspaceId) },
    "set-grayscale-text": { enabled: bool },
    "set-online-search": { enabled: bool },
    "set-auto-update": { enabled: bool },
    "set-auto-update-modules": { enabled: bool },
    /** Tell me about new modules for my games (main/new-modules.ts). */
    "set-new-modules": { enabled: bool },
    "set-steam-icons": { enabled: bool },
    "set-module-icons": { enabled: bool },
    "set-panel-style": { style: oneOf("classic", "framed", "folders") },
    "set-tab-overflow": { mode: oneOf("list", "arrows") },
    "set-toasts": { position: oneOf("bottom-center", "bottom-right", "top-center") },

    // Streaming
    "set-stream-overlays": { enabled: bool },
    /** The port Stream overlays listen on, on this PC only. */
    "set-overlay-port": { port: check<number>((value) => Number.isInteger(value) && (value as number) >= 1024 && (value as number) <= 65535) },
    /** Every overlay link gets a new address; the ones in OBS stop working. */
    "reset-overlay-links": {},
    /** The answer in Tavora's hotkey dialog (HostViewState.hotkeyRequest): a key, removing the one set, or closing it. */
    "hotkey-answer": {
      id: check<number>((value) => Number.isSafeInteger(value)),
      choice: oneOf("set", "remove", "cancel"),
      accelerator: optional(text(40)),
    },
    // Stream Deck (main/stream-deck.ts)
    /** Settings > Connections > Stream Deck: the switch that lets the plugin connect. */
    "set-stream-deck": { enabled: bool },
    /** The Tavora profile while a game runs. */
    "set-stream-deck-profiles": { enabled: bool },
    /** What a key does everywhere (`game` null) or in one game; `action` null takes it away (checked again in main). */
    "stream-deck-assign": { keyId: text(64), game: nullable(text(200)), action: nullable(text(2000)) },
    /** Forgets a key that isn't on a device now. */
    "stream-deck-forget": { keyId: text(64) },
    "stream-deck-use-profile": { device: text(128) },
    /** Settings > Overlays: the Game overlays switch. */
    "set-game-overlays": { enabled: bool },
    /** Settings > Overlays: overlays stay when the user leaves the game window. */
    "set-overlays-stay": { enabled: bool },
    /** Settings > Overlays: which side of the Overlay page the sidebar sits on. */
    "set-overlay-sidebar": { side: oneOf("left", "right") },
    /** Changes what the user set for one game overlay (mode, opacity), in one setup or in every setup that has it. */
    "set-game-overlay": {
      setup: optional(setup),
      owner: c.ownerId,
      moduleId: c.moduleId,
      workspaceId: c.workspaceId,
      key: matching(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
      mode: optional(oneOf("always", "toggle")),
      opacity: optional(check<100 | 75 | 50 | 25>((value) => value === 100 || value === 75 || value === 50 || value === 25)),
    },
    /** Changes the live view of a panel in game (mode, opacity). */
    "set-panel-view": {
      setup: optional(setup),
      instanceId: c.uuid,
      mode: optional(oneOf("always", "toggle")),
      opacity: optional(check<100 | 75 | 50 | 25>((value) => value === 100 || value === 75 || value === 50 || value === 25)),
    },
    /** Removes one game overlay from one setup, or from every setup (and then its key). */
    "remove-game-overlay": { setup: optional(setup), owner: c.ownerId, moduleId: c.moduleId, workspaceId: c.workspaceId, key: matching(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/) },
    /** Opens the hotkey dialog for the layer key (without workspaceId, owner, moduleId and key) or for one overlay's toggle key. */
    "set-overlay-key": { workspaceId: optional(c.workspaceId), owner: optional(c.ownerId), moduleId: optional(c.moduleId), key: optional(matching(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/)) },
    /** Opens the Overlay page (the header button, a panel's menu), on a setup when it is given, else on the running game's. */
    "open-overlay-page": { setup: optional(setup) },
    /** The Overlay button, lit on the Overlay page: back to the workspace the user came from. */
    "leave-overlay-page": {},
    /** Add overlay on a game workspace (its menu on the rail, the header button): the game gets an overlay setup of its own. */
    "add-game-overlay": { workspaceId: c.workspaceId },
    /** Delete overlay on the Overlay page: the game's setup goes, with what it holds. */
    "remove-game-setup": { workspaceId: c.workspaceId },
    /** "Hide all for now" in Settings > Overlays, and "Show again": until Tavora starts again. */
    "set-game-overlays-hidden": { hidden: bool },
    "set-overlays-start-key": {},
    /** Opens the preview window of an overlay (Settings > Overlays, Settings > Streaming). */
    "preview-overlay": { owner: c.ownerId, moduleId: c.moduleId, workspaceId: c.workspaceId, key: matching(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/) },
    /** The answer in the consent dialog for a connector a module asks for on request (HostViewState.pendingConnector). */
    "connector-answer": { id: check<number>((value) => Number.isSafeInteger(value)), allow: bool },
    /** The answer to a module's leaderboards question in its panel (HostViewState.pendingLeaderboard). */
    "leaderboard-answer": { id: check<number>((value) => Number.isSafeInteger(value)), allow: bool },
    /** Removes one hotkey from Settings > Streaming. */
    "remove-hotkey": { owner: c.ownerId, moduleId: c.moduleId, workspaceId: c.workspaceId, action: matching(/^[a-z][a-z0-9-]{0,31}$/), target: matching(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/) },
    "set-language": { language: check<LanguageSetting>(isLanguageSetting) },
    /** The ranks in the profile card: hide or show them, and the period they show. */
    "set-profile-ranks": { hidden: optional(bool), period: optional(oneOf("day", "week", "month", "year", "all")) },
    /** The banner behind the picture in the profile dialog; null goes back to the default. */
    "set-profile-banner": { banner: nullable(check<ProfileBanner>(isProfileBanner)) },
    /** Remembers the Steam profile for the import on this PC; null forgets it. */
    "set-steam-profile": { profile: nullable((value) => (typeof value === "string" && value.length <= 200 && value.trim() !== "" ? value.trim() : BAD)) },
    /** Done ends the first-run welcome; false shows it again. */
    "set-onboarded": { done: bool },
    /** Let's go in Settings > Development: the user wants to make modules, so its tools show; false hides them again. */
    "set-makes-modules": { on: bool },
    "see-version": {},
    "set-rail": { expanded: optional(bool), width: optional(check<number>((value) => typeof value === "number" && Number.isFinite(value))) },

    // Appearance
    /** `fixed` turns Follow System off; without it the pick keeps following the system. */
    "set-theme": { themeId: c.moduleId, variationId: c.variationId, fixed: optional(bool) },
    /** Follow the system's light or dark setting, or stay in one mode. */
    "set-appearance-mode": { mode: oneOf("system", "dark", "light") },
    /** Back to the Tavora default theme, whatever is active. */
    /** The user's own corner radius in px over the style's (0 to 16), or null for the style's ("Style default"). */
    "set-radius": { radius: nullable(check<number>(isStyleRadius)) },
    /** The interface font's id (shared/ui-fonts.ts) over the style's, or null for the style's ("Style default"). */
    "set-font": { font: nullable(check<string>(isFontId)) },
    /** The design style's id (main/styles.ts). */
    "set-style": { styleId: c.moduleId },
    "reset-theme": {},
    /** Looks for themes again, after the user changed their themes folder. */
    "reload-themes": {},
    /** Opens the user's themes folder in the file manager, creating it first. */
    "open-themes-folder": {},
    /** Copies the Tavora theme into the themes folder as a new theme to change; answers with its id. */
    "create-starter-theme": {},
    /** Looks for styles again (and themes: they load together), after the user changed their styles folder. */
    "reload-styles": {},
    /** Opens the user's styles folder in the file manager, creating it first. */
    "open-styles-folder": {},
    /** Writes a copy of the style in use into the styles folder, loads it and shows the folder. */
    "create-starter-style": {},

    // Profile
    // Code units, so emoji still fit; both are clipped by character when stored.
    "save-profile": { name: c.profileName, initials: c.initials },
    "set-profile-picture": { png: c.picture },
    "remove-profile-picture": {},
    /** The picture of the setup the Overlay page shows. */
    "remove-overlay-picture": {},

    // Modules
    /** Opens the user's modules folder in the file manager, creating it first. */
    "open-modules-folder": {},
    /** Opens a folder Settings lists as not loading (a `moduleProblems` path) in the file manager. */
    "open-module-problem-folder": { path: filled(500) },
    /** Picks a module project folder to load from (answers with the folder), or forgets one. */
    "add-development-folder": {},
    "remove-development-folder": { folder: filled(500) },
    /** Puts a development folder at another place in the list, or closes or opens it in Settings. */
    "move-development-folder": { folder: filled(500), index: position },
    "collapse-development-folder": { folder: filled(500), collapsed: bool },
    /** Copies an example into a new project in a development folder, or in a folder the user picks (null); answers with the new project. */
    "copy-example": { moduleId: c.moduleId, name: named(80), folder: nullable(filled(500)) },
    /** Dev builds only: works out which built-in modules have a newer version on main to publish (state.officialPublish.overview). */
    "official-publish-check": {},
    /** Dev builds only: builds a built-in module from origin/main and packs it, unsigned, for the preview (state.officialPublish.run). */
    "publish-official-module": { moduleId: c.moduleId },
    /** Dev builds only: signs the previewed build with the saved Tavora key or a key file the user picks, and uploads it; `remember` saves a picked key on this PC. Answers with "id version". */
    "official-publish-confirm": { remember: bool },
    /** Dev builds only: stops the publish in progress or throws its preview away. */
    "official-publish-cancel": {},
    /** Dev builds only: deletes the Tavora key saved on this PC. */
    "official-publish-forget-key": {},
    /** Opens a module project of a development folder (a `developmentFolders` project) in the file manager. */
    "open-development-project": { project: filled(500) },
    /** Opens an example's folder in the file manager, to look at its sources. */
    "open-example-folder": { moduleId: c.moduleId },
    "open-developer-link": { link: oneOf(...DEVELOPER_LINKS) },
    /** Opens Tavora's privacy, terms or imprint page on its website, in the app's language. */
    "open-legal-page": { page: oneOf(...LEGAL_PAGES) },
    /** Opens Tavora's Ko-fi page, where people can support it. */
    "open-support-page": {},
    /** Where the Tavora plugin for Stream Deck is, in the user's browser. */
    "open-stream-deck-plugin": {},
    /** Opens Tavora's Discord in the browser, or a new email to Tavora in the mail app: to ask for a module or share an idea. */
    "open-community": { via: oneOf(...COMMUNITY_VIA) },
    /** Looks for modules again, after the user changed their modules folder. */
    "reload-modules": {},
    /** Moves a module from the user's modules folder to the recycle bin, after removing its panels in every workspace; its data stays. */
    "remove-module": { moduleId: c.moduleId },
    /**
     * The user's yes in the consent dialog: exactly what it showed, for the owner it showed (only what the module still
     * asks for is granted, and nothing while another owner's copy holds the id).
     */
    "grant-module": { owner: c.ownerId, moduleId: c.moduleId, network: c.networkHosts, connectors: list(c.connector, { max: Infinity, unique: true }), folders: optional(c.folderKeys), organize: optional(c.organizeKeys), withGame: optional(bool) },
    /**
     * The consent dialog's folder step: where each of these folders of the owner's copy (or, with `update`, of that
     * pending version) stands (ActionResult.folderChoices).
     */
    "grant-folder-choices": { owner: c.ownerId, moduleId: c.moduleId, folders: c.folderKeys, update: optional(filled(64)) },
    /** The folder step's Choose: the system's folder dialog for one folder the user confirms; cancelled when none was chosen. */
    "choose-grant-folder": { owner: c.ownerId, moduleId: c.moduleId, folder: c.folderKey, update: optional(filled(64)) },
    /** The consent dialog was cancelled or closed: the folders chosen in its folder step are forgotten. */
    "forget-grant-folders": { owner: c.ownerId, moduleId: c.moduleId },
    /** Settings > Connections: whether a module's panel runs while its game runs (only for one that asks for it). */
    "set-module-with-game": { owner: c.ownerId, moduleId: c.moduleId, on: bool },
    /** The answer in Tavora's question before it organizes files (HostViewState.pendingOrganize). */
    "organize-answer": { id: check<number>((value) => Number.isSafeInteger(value)), yes: bool },
    /** The answer in Tavora's question before it saves files for a module (HostViewState.pendingFolderSave). */
    "folder-save-answer": { id: check<number>((value) => Number.isSafeInteger(value)), yes: bool },
    /** The answer in Tavora's question about a module's storage over the limit (HostViewState.pendingStorageOver): clear it, or leave the panels stopped. */
    "storage-over-answer": { id: check<number>((value) => Number.isSafeInteger(value)), clear: bool },
    /** Undoes a save Tavora did for a module (its message, or Settings > Connections > Saved files). */
    "undo-folder-save": { owner: c.ownerId, moduleId: c.moduleId, id: matching(/^[0-9a-f]{16}$/) },
    /** Settings > Connections, Organize files: automatically or not, for the owner it showed. Turning it on asks first. */
    "set-organize-automatic": { owner: c.ownerId, moduleId: c.moduleId, key: c.organizeKey, on: bool },
    /** Takes back organizing only: the module goes on reading. */
    "revoke-organize": { owner: c.ownerId, moduleId: c.moduleId, key: c.organizeKey },
    /** Allows organizing again after it was taken back, for the owner Settings showed. */
    "allow-organize": { owner: c.ownerId, moduleId: c.moduleId, key: c.organizeKey },
    /** Settings: shows the system's folder dialog so the user can say where one of a module's granted folders is (for the owner Settings showed). */
    "choose-module-folder": { owner: c.ownerId, moduleId: c.moduleId, folder: c.folderPath },
    /** Takes back everything granted to a module's owner Settings showed, after removing its panels in every workspace; its data stays. */
    "revoke-module": { owner: c.ownerId, moduleId: c.moduleId },
    /** Settings > Integrations > Leaderboards: takes the user off a module's boards; the service deletes their results there. */
    "leaderboards-hide": { moduleId: c.moduleId },
    /** Asks for a module zip and installs it into the user's modules folder; answers with the module's id. */
    "install-module": {},
    /** Downloads a module from the catalog, checks it and installs it like a zip. */
    "install-catalog-module": { moduleId: c.moduleId },
    /**
     * Looks for updates of the modules installed from the catalog now; answers with `updated` and `waiting`. `quiet`
     * (Check for updates, whose button says it) leaves out the toast for what was updated.
     */
    "check-module-updates": { quiet: optional(bool) },
    /**
     * Reports a catalog module to Tavora after the user pressed Report: the installed zip when it came
     * from the catalog, otherwise the listed one. Sends only the module id, its key and the zip's hash.
     */
    "report-catalog-module": { moduleId: c.moduleId, reason: oneOf(...MODULE_REPORT_REASONS), note: nullable(text(1000)) },
    /**
     * Asks for a module for a game that has none: one anonymous vote, sent only because the user pressed the button.
     * It carries the game's name and ids and a code made from a random number on this PC and the game (module-request.ts).
     */
    "ask-module": { name: named(80), steamAppId: nullable(c.steamAppId), gameId: nullable(c.gameId) },
    /** Opens a catalog module's homepage like a module link: the address is the one the main process reads from the listing again. */
    "open-catalog-homepage": { moduleId: c.moduleId },
    /**
     * Opens a link from a catalog module's readme like the homepage. The main process reads the readme
     * again and opens the address only when it is one of the readme's http or https links.
     */
    /**
     * Opens a module's support link after a click: a web address like the homepage, an email address in the mail app.
     * The main process reads the link again, from the installed module's manifest (`installed`) or the catalog listing.
     */
    "open-module-support": { moduleId: c.moduleId, source: oneOf("catalog", "installed") },
    "open-readme-link": { moduleId: c.moduleId, url: filled(2000) },
    /** Rates an installed catalog module with the account, on the installed version; `text` is the review, null for stars only. */
    "rate-catalog-module": { moduleId: c.moduleId, stars: count(5), text: reviewText },
    /** Deletes the account's rating of a catalog module. */
    "unrate-catalog-module": { moduleId: c.moduleId },
    /** The publisher's one reply under a review of their module; null takes it back. */
    "reply-catalog-review": { moduleId: c.moduleId, reviewId, text: reviewText },
    /** Reports a review to Tavora after the user pressed Report. Sends only the review's id. */
    "report-catalog-review": { reviewId },
    /** The user said yes to a catalog update that asks for more: installs exactly that version and grants what it asked for. */
    "apply-module-update": { moduleId: c.moduleId, version: filled(64), goingBack: optional(bool) },
    /**
     * Install this version on a catalog module's page: goes back to that older version of a module installed from the catalog.
     * The main process reads the version's zip from the catalog again; answers `asks` when it waits for the user's yes first.
     */
    "install-catalog-version": { moduleId: c.moduleId, version: filled(64) },
    /** Keep this version (Settings > Modules): a catalog module's updates never install by themselves while it is on. */
    "keep-module-version": { moduleId: c.moduleId, on: bool },
    /** The user saw these new modules for their games (Mark as seen, or opening one). */
    "see-new-modules": { moduleIds: list(c.moduleId, { max: 500 }) },
    /** Settings > Developer: takes back the version of the developer's module the catalog lists now, with an optional reason for players. */
    /** The reason is counted in characters, after spaces are joined, by the main process (the catalog's rule); this is only a cap. */
    "take-back-catalog-version": { moduleId: c.moduleId, version: filled(64), reason: nullable(text(2000)) },
    /** The user cancelled the consent dialog for an older version they picked (Install this version): it no longer waits. */
    "forget-going-back": { moduleId: c.moduleId },
    /** Deletes the data a module that is not installed left behind (owner as in leftoverModuleData). */
    "delete-module-data": { owner: c.ownerId, moduleId: c.moduleId },
    /** Moves a signed module's data from its unsigned local copy to it; Tavora restarts to do it. */
    "move-local-data": { moduleId: c.moduleId },
    /** The user opened a module's patch notes: none of them are new any more. */
    "seen-module-notes": { moduleId: c.moduleId },

    // Messages (conversations with developers and Tavora)
    /**
     * Sends a developer a request about a module; answers with the conversation's id (a new one, or the open one a
     * "stops working" report joined). The versions, and with `stopsWorking` the panel error count, are added by the main process.
     */
    "inbox-send-request": { moduleId: c.moduleId, requestType: oneOf(...REQUEST_TYPES), text: text(4000), previousId: optional(conversationId), stopsWorking: optional(bool) },
    "inbox-reply": { id: conversationId, text: text(4000) },
    /** The user closes their own; the developer closes with an outcome. */
    "inbox-close": { id: conversationId, outcome: optional(oneOf(...OUTCOMES)) },
    /** Blocks (closes for both), with a report when `report` is given. */
    "inbox-block": { id: conversationId, report: nullable(conversationReport) },
    "inbox-report": { id: conversationId, report: conversationReport },
    /** Deletes a conversation for this account only. */
    "inbox-delete": { id: conversationId },
    /** The developer says the module can still be used despite a "stops working" report (or takes that back). */
    "inbox-still-usable": { id: conversationId, stillUsable: bool },
    /** The email copy switch (Settings > Account > Messages). */
    "inbox-email-copies": { on: bool },
    /** How users reach the developer about a module: in Tavora, an address the developer chose (the service checks it), or not at all. */
    "inbox-contact": { moduleId: c.moduleId, kind: oneOf(...CONTACT_KINDS), value: nullable(text(200)) },
    /** The same for the developer's modules without a setting of their own. */
    "inbox-contact-default": { kind: oneOf(...CONTACT_KINDS), value: nullable(text(200)) },
    /** Opens a developer's public contact link, or copies their email address or Discord name (read from the service again). A link leaves Tavora. */
    "open-contact-link": { moduleId: c.moduleId },
    /** The user read the note about the inbox icon, or the developer note. */
    "inbox-note-seen": {},
    "inbox-developer-note-seen": {},
    /** Reads the conversations from the service again. */
    "inbox-refresh": {},

    // Panels and workspace
    /**
     * Opens a new panel; `panelType` picks one of the module's panel types (its continuing type when left out).
     * With `reuse`, a panel of that type already open comes to the front instead.
     */
    // `moreFollow`: more panels follow from the same click (Add all); only the last, the one in front, gets a welcome.
    "open-module": { moduleId: c.moduleId, panelType: optional(c.panelType), reuse: optional(bool), moreFollow: optional(bool) },
    /** Gives a panel whose type an update removed another type of the same module. */
    "choose-panel-type": { instanceId: c.uuid, panelType: c.panelType },
    /** `undo`: the user closed it; answers with the token that puts it back (undo-delete), and what it saved stays until then. */
    "close-panel": { instanceId: c.uuid, undo: optional(bool) },
    /** Closes all of a module's panels in the current workspace, leaving empty slots; it stays installed. */
    "remove-module-from-workspace": { moduleId: c.moduleId },
    "reload-panel": { instanceId: c.uuid },
    "stop-panel": { instanceId: c.uuid },
    /** Panel menu > Show in game: the panel appears over the game while the in-game layer is open (Settings > Overlays). */
    "show-panel-in-game": { instanceId: c.uuid },
    /** Panel menu or Settings > Overlays > Stop showing in game: out of one setup, or out of every setup. */
    "stop-panel-in-game": { setup: optional(setup), instanceId: c.uuid },
    /** Null when nothing is docked any more. `workspaceId`: the workspace the layout belongs to (else the one open now). */
    "save-layout": { layout: nullable(c.layout), workspaceId: optional(c.workspaceId) },
    /** Rearranges the workspace into empty slots of a layout template; open panels fill the first ones. */
    "apply-layout-template": { templateId: layoutTemplateId },
    /** The same, for an even grid (at most GRID_LIMITS). */
    "apply-layout-grid": { columns: count(GRID_LIMITS.columns), rows: count(GRID_LIMITS.rows) },
    "save-snapshot": { name: c.snapshotName },
    "update-snapshot": { snapshotId: c.uuid },
    "apply-snapshot": { snapshotId: c.uuid },
    "rename-snapshot": { snapshotId: c.uuid, name: c.snapshotName },
    "delete-snapshot": { snapshotId: c.uuid },

    // Browser panels
    /** An empty Browser tab beside this one. */
    "browser-new-tab": { instanceId: c.uuid },
    /** What the user typed in a Browser panel's address bar. */
    "browser-navigate": { instanceId: c.uuid, address: c.address },
    "browser-command": { instanceId: c.uuid, command: oneOf(...BROWSER_COMMANDS) },
    /** Signs the page's site in for all workspaces (true) or for each workspace on its own. */
    "browser-set-shared": { instanceId: c.uuid, shared: bool },
    "browser-set-adblock": { instanceId: c.uuid, enabled: bool },
    /** Removes a site from one of the lists in Settings > Browser. */
    "browser-forget-site": { list: oneOf("shared", "adblock-off"), site: c.site },
    /** Settings > Browser: where links from modules open. */
    "set-module-links": { open: oneOf("tavora", "browser") },
    /** Deletes cookies, logins and caches: the current workspace's, or the ones shared by all workspaces. */
    "clear-browser-data": { scope: oneOf("workspace", "shared") },

    // Discord and AI usage
    /** Connects to the Discord app, asking for approval in Discord if Tavora was never approved. */
    "discord-connect": {},
    /** Forgets Tavora's Discord sign-in on this PC. */
    "discord-sign-out": {},
    /** Adds an account for a CLI profile folder. */
    "ai-usage-add": { provider: oneOf(...AI_PROVIDERS), label: text(60), directory: text(500) },
    /** Renames an account or points it at another profile folder. */
    "ai-usage-update": { accountId: c.uuid, label: text(60), directory: text(500) },
    "ai-usage-remove": { accountId: c.uuid },

    // Modules' connected accounts (docs/features/connected-accounts.md). `signInId` names Tavora's sign-in dialog.
    /** Opens Tavora's sign-in dialog for an account the service ended (Sign in again in Settings). */
    "connected-account-sign-in": { owner: c.ownerId, moduleId: c.moduleId, account: c.accountId },
    /** Signs out after Tavora's question; the module gets a forget request. */
    "connected-account-sign-out": { owner: c.ownerId, moduleId: c.moduleId, account: c.accountId },
    /** The answer to the sign-out question a module asked for (accounts.signOut). */
    "connected-account-sign-out-answer": { signOutId: c.uuid, yes: bool },
    /** The dialog's Continue: asks the service for a code (again, after one ran out). */
    "connected-account-continue": { signInId: c.uuid },
    "connected-account-cancel": { signInId: c.uuid },
    /** Copies the code shown, and opens the service's page for it; the address comes from the service, checked in main. */
    "connected-account-copy-code": { signInId: c.uuid },
    "connected-account-open-service": { signInId: c.uuid },
    /** Keeps the API key typed in the dialog. */
    "connected-account-save-key": { signInId: c.uuid, key: filled(4096) },
    /** Opens the manifest's page where the user gets a key. */
    "connected-account-open-get-key": { signInId: c.uuid },

    // Account
    /** Mails a sign-in code to an address. */
    "account-send-code": { email: text(254) },
    /** The code typed in; for an address without an account the view then asks to create one. */
    "account-verify": { code },
    /** Yes to "Create a Tavora account", with the age tick box (an account is only made when it is ticked). */
    "account-create": { ageConfirmed: bool },
    /** Leaves a waiting code (sign-in, email change or delete). */
    "account-cancel": {},
    /** Reads the account and its devices from the service again. */
    "account-refresh": {},
    "account-sign-out": {},
    "account-sign-out-device": { deviceId },
    "account-rename-device": { deviceId, name: named(40) },
    "account-email-code": { email: text(254) },
    /** The code sent to the new address, and the one sent to the current address when the step asks for it. */
    "account-change-email": { code, currentCode: optional(code) },
    "account-delete-code": {},
    "account-delete": { code },
    /** Discord login in the browser: sign in (or create), connect to the signed-in account, disconnect. */
    "account-discord-sign-in": {},
    "account-discord-connect-code": {},
    "account-discord-connect": { code },
    "account-discord-disconnect-code": {},
    "account-discord-disconnect": { code },
    "account-email-remove-code": {},
    "account-email-remove": { code },
    /** Deletes the account by a fresh Discord sign-in (an account without an email address). */
    "account-delete-discord": {},
    /** The answer to "Which profile?" on a first sign-in. */
    "account-profile-choice": { keep: oneOf("account", "pc") },

    // Developer side of the account
    /** The public name, a code to link a publisher key, and unlinking one. */
    "account-developer-name": { name: named(32) },
    "account-link-code": {},
    /** Copies `tavora-pack link <code>` for the code shown now. */
    "account-copy-link-command": {},
    "account-unlink-key": { fingerprint },
    /** "I lost this key" or "It was leaked": its modules move to another key of the account once Tavora signs it. */
    "account-replace-key": { fingerprint, leaked: bool },
    /** Publish tokens, for publishing from CI: make one (its secret shown once), copy it, close it, remove one. */
    "account-publish-token-create": { name: tokenName },
    /** A token's name changes; the token stays as it is. */
    "account-publish-token-rename": { id: text(40), name: tokenName },
    /** The note on a publisher key (what it is for); an empty one clears it. */
    "account-key-note": { fingerprint, note: text(60) },
    "account-publish-token-copy": {},
    "account-publish-token-saved": {},
    "account-publish-token-delete": { id: text(40) },
    "developer-key-create": {},
    "developer-key-add": {},
    "developer-key-export": { fingerprint },
    "developer-key-link": { fingerprint },
    "developer-recovery-key": { key: text() },
    "developer-recovery-key-saved": {},
    "developer-show-recovery-key": {},
    "developer-copy-recovery-key": {},
    /** The account's key vault is gone and this PC has nothing to put back: the user's OK to start it again empty. */
    "developer-vault-rebuild": {},
    /** Asks the catalog about an id prefix, or claims it for the account (the account view's prefixCheck says what it said). */
    "account-prefix-check": { prefix: filled(126) },
    "account-prefix-claim": { prefix: filled(126) },
    /** Opens the review screen for a module from a project folder, or packs it again. */
    "publish-review": { moduleId: c.moduleId },
    "publish-refresh": {},
    /** Writes a version and its patch notes into the reviewed project's files, then packs again. */
    "publish-write": { version: matching(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/), notes: list(text(500), { max: 20 }) },
    /** Gives the reviewed module a new id in its project files (before its first publish), then packs again. */
    "publish-set-id": { id: c.moduleId },
    /** Uploads the zip the review screen shows to the catalog. */
    "publish-upload": {},
    "publish-close": {},
    /** Copies `npm create @tavora/module`, the command that starts a module project. */
    "developer-copy-create-command": {},
    /** Packs a module from a project folder, signed with a kept key, and saves the zip where the developer picks. */
    "save-module-zip": { moduleId: c.moduleId },
    /** Asks another PC of the account for its key, instead of typing the recovery key. */
    "pairing-start": {},
    "pairing-cancel": {},
    /** This PC's user says the other PC shows the same code: only then is a key from it used. */
    "pairing-confirm": {},
    /** The user's answer to "Add <PC>?". */
    "pairing-decide": { id: matching(/^[A-Za-z0-9_-]{16}$/), allow: bool },

    // Cloud copy (Settings > Account). Turning on makes a key, or asks for the one of a copy that exists.
    "cloud-copy-on": {},
    /** Turns the copy on in a folder the user picks in the system's dialog. */
    "cloud-copy-on-folder": {},
    /** Moves the copy, keeping its key: to the service, or to a folder the user picks in the system's dialog. */
    "cloud-copy-move": { to: oneOf("server", "folder") },
    "cloud-copy-key": { key: text() },
    "cloud-copy-cancel": {},
    /** Lost the recovery key: the copy is deleted and the account gets a new key. */
    "cloud-copy-new-key": {},
    "cloud-copy-show-key": {},
    /** Puts the recovery key on screen on the clipboard. */
    "cloud-copy-copy-key": {},
    /** The user saved the recovery key: it leaves the screen. */
    "cloud-copy-key-saved": {},
    "cloud-copy-upload": {},
    /** Takes the copy in place of this PC's data (kept as a local backup); Tavora restarts. */
    "cloud-copy-restore": {},
    /** Both sides changed: keep this PC's (the copy is kept as a local backup) or the copy's. */
    "cloud-copy-keep": { side: oneOf("pc", "cloud"), replace: optional(bool) },
    /** Signed out, the newest copy in the folder doesn't open with this PC's key: the key of the PC that started over. */
    "cloud-copy-other-key": { key: text() },
    "cloud-copy-restart": {},
    /** Off on this PC; the copy stays for the other PCs. */
    "cloud-copy-off": {},
    "cloud-copy-delete": {},
    "cloud-copy-close-anyway": {},
  } satisfies Record<string, Spec>;
}

type HostActionTable = ReturnType<typeof hostActionTable>;
type FieldValue<F> = F extends Field<infer T> ? T : never;
type Optional<S> = { [K in keyof S]: undefined extends FieldValue<S[K]> ? K : never }[keyof S];
type ShapeValue<S> = { [K in Exclude<keyof S, Optional<S>>]: FieldValue<S[K]> } & { [K in Optional<S>]?: Exclude<FieldValue<S[K]>, undefined> };
type SpecValue<S> = S extends readonly (infer V)[] ? (V extends unknown ? ShapeValue<V> : never) : ShapeValue<S>;
type Flat<T> = { [K in keyof T]: T[K] } & {};
type ActionOf<K extends keyof HostActionTable> = SpecValue<HostActionTable[K]> extends infer V ? (V extends unknown ? Flat<{ type: K } & V> : never) : never;

/** Everything the host UI can ask the main process to do. Parsed strictly in main. */
export type HostAction = { [K in keyof HostActionTable]: ActionOf<K> }[keyof HostActionTable];
export type HostActionType = HostAction["type"];

function parseShape(shape: Shape, fields: Record<string, unknown>): Record<string, unknown> | null {
  if (!Object.keys(fields).every((key) => key === "type" || Object.hasOwn(shape, key))) return null;
  const parsed: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(shape)) {
    const value = field(fields[key]);
    if (value === BAD) return null;
    if (value !== undefined) parsed[key] = value;
  }
  return parsed;
}

/** Checks a message against the table: exactly the fields of its kind, each one valid. Null for anything else. */
export function parseHostAction(table: HostActionTable, raw: unknown): HostAction | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const fields = raw as Record<string, unknown>;
  const type = fields.type;
  if (typeof type !== "string" || !Object.hasOwn(table, type)) return null;
  const spec: Spec = table[type as HostActionType];
  for (const shape of Array.isArray(spec) ? spec : [spec]) {
    const parsed = parseShape(shape as Shape, fields);
    if (parsed) return { type, ...parsed } as HostAction;
  }
  return null;
}
