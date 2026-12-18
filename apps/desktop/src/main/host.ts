import { ChosenFolders, chooseFolder, confirmFolders, findFolder, folderChoice, folderHost, guessInstall, isOrganizableFolder, type FolderHost, type FolderPicker, type FolderPlaces } from './folder-access';
import { showInBackground, windowLook, type WindowStart } from "./background-window";
import { AppTray, type TrayLabels } from "./app-tray";
import { memoryStartEntry, type StartEntry } from "./start-with-windows";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync } from "node:fs";
import os from "node:os";
import { mkdir, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { allowsPersonalWorkspaces, continuingPanelType, folderKey, isApiKeyAccount, isGameInstall, isModuleId, OFFICIAL_PINS, officialOn, organizeKey, panelTypes, splitFolderPath, translateManifest, withGamePanelType, type ModuleManifest } from "@tavora/module-schema";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Notification,
  nativeImage,
  nativeTheme,
  powerMonitor,
  protocol,
  screen,
  session,
  shell,
  webContents,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type Referrer,
  type WebContents,
  type WebContentsView,
} from "electron";
import { LIMITS, type TavoraWorkspace } from "@tavora/sdk/protocol";
import type { AccountView, ActionResult, AiUsageView, BrowserCommand, CatalogListResult, CatalogPageResult, CatalogReviewsResult, DeveloperLink, GameProgramView, InstalledGameView, StartGameLabel, LegalPage, LicenceList, ModulePageResult, NewModuleView, WorkspaceView, HostViewState, OnlineSearchResult, PanelPlacement, Releases, SaveFailing, Screen, SteamLibraryResult, SteamShareResult, UnlistedGame } from "../shared/host-api";
import { MAX_PICKER_COVERS, type StartWithWindows } from "../shared/host-api";
import type { MessageKey } from "../shared/i18n-core";
import { GameNames } from "./game-names";
import { moduleGames } from "./module-games";
import { isForWorkspaceGame, isMadeForGame, workspaceGameIds } from "./workspace-game";
import { resolveLanguage, translate, type Language } from "../shared/i18n";
import { ownKeys } from "./own-keys";
import { isVoicePaused } from "../shared/discord-voice";
import { UserError } from "./messages";
import { UndoGoneError, UndoShelf } from "./undo-shelf";
import { lookAtGames } from "./game-start";
import { WorkspaceLibrary } from "./workspace-library";
import { PanelDialogs } from "./panel-dialogs";
import { ConnectorQuestions } from "./panel-gate";
import { FolderSaveService } from "./folder-save-host";
import { GameRunning } from "./game-running";
import { OrganizeService } from "./organize-service";
import { PanelQuestions } from "./panel-questions";
import type { PanelConnectors } from "./panel-session";
import { UserProfile } from "./user-profile";
import { ModuleBoards } from "./module-boards";
import { buildReport, errorLog, timings } from "./diagnostics";
import { popularGames } from "./catalog";
import { readLicences } from "./licences";
import { COMMUNITY_LINKS, legalPageUrl, SUPPORT_URL, type CommunityLink } from "../shared/legal-links";
import { gridTemplate, layoutTemplate } from "../shared/layout-templates";
import { parseAction, runAction, type ActionHandlers } from "./actions";
import { contentTypeFor, HOST_CSP, HOST_SCHEME, resolveAsset } from "./assets";
import { migrateModuleData, holdLeftovers, orphanedPartitions, partitionWorkspace, workspacesWithModuleData, type HoldNews } from "./module-data";
import { AI_USAGE_MODULE_ID, DISCORD_MODULE_ID, movedModule, MOVED_MODULES_OWNER, moveOfficialModules } from "./moved-modules";
import { checkZipData, recoverInstalls } from "./installer";
import { Installed, loadInstalledModules, type InstalledModules } from "./installed-modules";
import { sameOwner, settlePanelOwner } from "./module-owner";
import { PendingQuestions } from "./pending-questions";
import { OverlayReloads } from "./overlay-reloads";
import { createOverlayServices } from "./overlay-wiring";
import { StreamDeck, liveFace, setStreamDeckOn, setStreamDeckProfilesOn, streamDeckOn, streamDeckProfilesOn } from "./stream-deck";
import { readAction } from "./stream-deck-store";
import { actionValue } from "../shared/stream-deck-view";
import type { DeckActionOption } from "../shared/stream-deck-view";
import { MODULE_LINE_ICONS, paintKey } from "./stream-deck-picture";
import { loadGlyphs } from "./stream-deck-text";
import { OverlayPictures } from "./overlay-pictures";
import { installedNotes } from "./module-notes";
import { ModuleNotesSeen } from "./module-notes-seen";
import { GrantStore, missingUnderRules } from "./grants";
import { ModuleLeftovers } from "./module-leftovers";
import { ModuleLifecycle } from "./module-lifecycle";
import { ModulePanels, panelTypesOf } from "./module-panels";
import { ModulesFolder } from "./modules-folder";
import { DevelopmentFolders } from "./development-folders";
import { ModuleCatalog } from "./module-catalog";
import type { TestHosts } from "./network";
import { holdOwnPort } from "./own-ports";
import { shortcutFor } from "./shortcuts";
import { INSTANCE_ID } from "./ids";
import { panelOverflow, type PanelOverflow } from "./panel-overflow";
import { recordCrash } from "./crash-log";
import { LAYOUT_LIMITS } from "./layout";
import type { Profile } from "./profile";
import {
  createFolder,
  deleteFolder,
  undeleteFolder,
  gameProgramOf,
  gameProgramsOf,
  isLive,
  closeActionOf,
  setCloseAction,
  setTrayNoticeShown,
  trayNoticeShown,
  LibraryError,
  liveWorkspaces,
  markOpened,
  openedTimes,
  moveFolder,
  logoLookOf,
  moduleLinksOf,
  moveWorkspace,
  placeFavorite,
  purgeDate,
  purgeExpired,
  recentWorkspaces,
  removeFavorite,
  setLogoLook,
  setModuleLinks,
  setSiteListed,
  isVersionKept,
  setVersionKept,
  renameFolder,
  renameWorkspace,
  searchCatalog,
  setFolderLabel,
  setGameProgram,
  setRail,
  sortedRoot,
  trashedWorkspaces,
  type WorkspaceEntry,
  type Library,
} from "./library";
import { fontStylesheet } from "./module-fonts";
import type { PendingUpdate } from "./catalog-updates";
import { setOverlayFont } from "./overlay-font";
import { moduleBaseCss } from "./module-style";
import { BACKUP_CHECK_MS, backupData, backupDueOnQuit, backupsDir, holdBackups } from "./backup";
import { hasLibrary, loadLibrary, SavedData, WORKSPACE_FILE } from "./saved-data";
import { CatalogClient, MAX_TAKE_BACK_REASON, shownTexts } from "./catalog-client";
import { newModulesOn } from "./new-modules";
import { OnlineSearch } from "./online";
import { countAppUpdate } from "./usage-counts";
import { askedName, sendModuleRequest } from "./module-request";
import { PublisherNames, publisherOf } from "./publisher-names";
import { PreviewUpdater, previewCheck, UpdateManager, type UpdateInfoLike, type UpdaterLike } from "./updates";
import { PINNED_UPDATE_KEYS } from "./update-keys";
import { checkDownloadedUpdate, sha512OfFileSync } from "./update-signature";
import { ENFORCE_FEED_FRESHNESS, FeedFreshnessCheck } from "./update-freshness";
import { OfficialPublisher } from "./official-publish";
import { OfficialPublishing } from "./official-publishing";
import { OfficialKeyStore } from "./official-key-store";
import { isHostSender } from "./host-sender";
import { removeRefusedInstaller } from "./refused-update";
import { OfficialUpdates, resolveOfficialPins } from "./official-updates";
import { CATALOGUE_PUBLIC_KEY, SAFETY_REFRESH_MS, SafetyLists } from "./safety-lists";
import { fetchSteamLibrary, MAX_IMPORT_GAMES, steamLibraryView } from "./steam-import";
import { readSteamKinds } from "./steam-appinfo";
import { GameOverlays, layerBinding, startStopBinding, toggleBinding, type PanelInfo } from "./game-overlay-service";
import { scopeForKind, type GameOverlaySubject } from "./game-overlays";
import { panelMinimum } from "../shared/overlay-minimum";
import { OverlayLayout, type SourcePanel } from "./overlay-layout";
import { OverlayFeeders, applyOverlayPlan, overlayPanelPlan, type FedKey } from "./overlay-feeders";
import { OverlayCanvas } from "./overlay-canvas";
import { PICTURES_FOLDER } from "./layout-pictures";
import { parseLayoutMessage } from "../shared/layout-view";
import { OverlayPreviews } from "./overlay-previews";
import { GameWatcher, unlistedToOffer } from "./game-watch";
import { checkGameProgram } from "./game-program-check";
import { startPlanOf } from "./start-plan";
import { moveToWorkspaces } from "./workspace-move";
import { Streaming } from "./streaming";
import { unpackedPath } from "./unpacked";
import { findInstalledGames, matchInstalled, type InstalledGame } from "./launcher-games";
import { GamesSeen } from "./games-seen";
import { PanelErrors } from "./panel-errors";
import { catalogIdFor, gameKey } from "./installed-list";
import { steamFolderFinder } from "./steam-cloud";
import { findSteamDir, isSteamAppId, loadAppInfo, lookUpSteamDir } from "./steam-icons";
import { CLOSE_CAP_MS, documentsFolder, exportsFolder, ModuleView, picturesFolder, REVEAL_CAP_MS } from "./module-view";
import { HostError } from "./errors";
import { Appearance } from "./appearance";
import { FileDialogs } from "./file-dialogs";
import { GameIcons } from "./game-icons";
import { loadAdBlocker, type AdBlocker } from "./browser-filter";
import { isPrivateUrl, isWebUrl, siteOfUrl } from "./browser-url";
import { openModuleLink } from "./module-links";
import { defaultFilesRoot } from "./module-files";
import { ModuleFilesFolder } from "./module-files-folder";
import { BrowserPanel, browserPartition, browserSession, browserUserAgent, type BrowserKind, type BrowserSessionHooks } from "./browser-view";
import { BROWSER_MODULE_ID, isExampleModule, panelsWait, waitingModules, type InstalledModule, type ModuleInfo, type ModuleProblem } from "./registry";
import { DataRegistry, PanelStateStore } from "./storage";
import {TooltipWindow} from "./tooltip-window";
import { ToastView } from "./toast-view";
import { AiUsageConnector } from "./ai-usage";
import { Accounts } from "./accounts";
import { AccountsFile } from "./accounts-store";
import { accountName, ConnectedAccounts } from "./connected-accounts";
import { ModuleAccounts } from "./module-accounts";
import { LiveConnections } from "./live";
import { openLiveSocket } from "./live-socket";
import { guardedLookup } from "./network";
import { onUnreadableFileKept, unreadableFilesKept } from "./json";
import { onSealedFileHeld, sealedFilesHeld } from "./sealed-file";
import { ConnectionFile, ConnectionWatcher, SYSTEM_MONITOR_ID } from "./connection";
import { connectionProbe } from "./connection-windows";
import { SystemMonitorThread } from "./system-info-thread";
import { TrafficFile } from "./traffic";
import { MediaConnector } from "./media";
import { helperPath, mediaDeps } from "./media-windows";
import { readClaudeEmail } from "./ai-usage-claude";
import { readCodexUsage } from "./ai-usage-codex";
import { DiscordConnector, DISCORD_CLIENT_ID } from "./discord";
import { RpcClient } from "./discord-rpc";

import { DeveloperKeys } from "./developer-keys";
import { ModulePublisher } from "./module-publish";
import { Pairing } from "./pairing";
import { osEncryptor } from "./os-encryptor";
import { SignIn } from "./sign-in";
import { accountServiceUrl, serviceUrl } from "./service-url";
import { LibraryWorkspaces } from "./workspace-lookup";


import { CopySync, type CopySyncOptions } from "./cloud-copy-sync";
import { Inbox } from "./inbox";
import { AccountFlows } from "./account-flows";
import { thisDeviceName } from "./device-name";
import { AccountClient, AccountFile, deviceOs, linkCommand, type AccountClientOptions } from "./account";
import { discordLogin } from "./discord-login";
import { DiscordSecretsFile, type Encryptor } from "./discord-store";
import { StorageOverFlow, viewsInSession } from "./storage-purge";
import {
  discoverThemes,
  type InstalledTheme,
  type ThemeHint,
  type ThemeProblem,
} from "./themes";
import { discoverStyles } from "./styles";
import { settleSerial, sweepWriteLeftovers } from "./fsutil";
import {
  emptyWorkspace,
  listedPanelIds,
  Workspaces,
  noteOwners,
  settlePanelTypes,
  WorkspaceError,
  type ClosedPanel,
  type InstanceRecord,
  type WorkspaceState,
} from "./workspace";
import type { PanelContent, PanelLaunch } from "./panel-content";
import type { PanelOpenManyResult, PanelOpenResult } from "@tavora/sdk/protocol";
import { openManySlots } from "../shared/panel-layout";
import { initialBounds, MIN_SIZE, type WindowState } from "./window-state";
import { TITLE_BAR_HEIGHT, WindowFrame } from "./window-frame";
import { openingPlan, OpenTimes, PanelCover } from "./panel-cover";
import { clampRect, PanelViews, type PanelViewAdapter } from "./panel-views";
import { LeftWorkspace, lowOnMemory } from "./left-workspace";
import { withGameInstanceId, WithGamePanels, type WithGameModule } from "./with-game";

/**
 * How long a workspace's panels may keep each other waiting when it opens; past it, every panel shows. Each page gives up on
 * its own REVEAL_CAP_MS after it starts loading, which ends the wait; this only catches a page that never starts. When
 * Tavora starts, pages start late, so a cap close to REVEAL_CAP_MS took the cover away while they still waited.
 */
const OPENING_CAP_MS = REVEAL_CAP_MS * 4;
/** A development run with TAVORA_TIMINGS set logs how long workspaces and panels take to draw. */
/** What test runs (hidden) set or read on the main process's globalThis. */
interface TestHooks {
  /** The pages kept only for the workspace just left (left-workspace.ts), by webContents id. */
  tavoraTestLeftContents?: () => number[];
  /** False: the workspace left is never kept, so its pages close as they did before. */
  tavoraTestKeepLeft?: boolean;
}

const timingLog = !app.isPackaged && process.env.TAVORA_TIMINGS ? (line: string) => console.log(`[tavora] ${line}`) : null;
/** How long to wait for the host UI to show the panels' still images before hiding the panels anyway. */
const FROZEN_SHOWN_CAP_MS = 300;
/** How long closing or quitting waits for the host page to send what it has not saved yet (Host.pageSaved). */
const PAGE_SAVE_CAP_MS = 1000;
/** How long after the last move of the window's edge the panels come back, when the system never says the resize ended. */
const WINDOW_RESIZE_END_MS = 1000;
/** The pages Settings > Development links to. */
const DEVELOPER_LINKS: Record<DeveloperLink, string> = {
  docs: "https://docs.mytavora.app/guide/getting-started",
  discussions: "https://github.com/wellbrained/tavora/discussions",
  issue: "https://github.com/wellbrained/tavora/issues/new?template=module-developer.yml",
};

/** The command that starts a module project, which the developer onboarding copies. */
const CREATE_MODULE_COMMAND = "npm create @tavora/module";

/** The user's own modules, next to the themes folder in their data folder. */
function userModulesDir(options: HostOptions): string {
  return path.join(options.userData, "modules");
}

/** The modules folder as module roots name it (they are real paths). */
async function realUserModulesDir(options: HostOptions): Promise<string> {
  return realpath(userModulesDir(options)).catch(() => path.resolve(userModulesDir(options)));
}


export interface HostOptions {
  userData: string;
  /** Where modules keep pictures unless the user chose another folder; left out, inside userData (module-files.ts). */
  picturesFolder?: string | undefined;
  moduleDirs: string[];
  /** Modules that ship with Tavora, shown as Official. */
  officialModuleDirs: string[];
  /** Themes that ship with Tavora, shown as Official. */
  officialThemeDirs: string[];
  /** Development only: more folders of local themes besides the user's own themes folder. */
  themeDirs?: string[];
  /** Styles that ship with Tavora (styles/ in the repo). Left out, only Classic, as written in code. */
  officialStyleDirs?: string[];
  rendererDir: string;
  modulePreload: string;
  hostPreload: string;
  icon: string;
  devTools: boolean;
  /** Whether this run started with grayscale text (see Library.grayscaleText). */
  grayscaleText: boolean;
  /** Quits and starts Tavora again, so settings that apply on start take effect. */
  restart: () => void;
  /** Started by Windows at sign-in to sit in the tray: no window until you open it (start-with-windows.ts). */
  startInTray?: boolean;
  /** Tavora's entry in Windows' startup list; a run from source keeps it in memory. */
  startEntry?: StartEntry | undefined;
  /** Development and tests only: another Tavora service than api.mytavora.app. */
  apiUrl?: string | undefined;
  /**
   * Development and tests only: another place to ask for Steam icons than
   * Steam's own address, or "off" to look for none (tests never read the
   * launchers or the Steam client on the machine they run on). A packaged app only uses Steam.
   */
  steamIcons?: string | undefined;
  /**
   * Tests only: a pretend Discord app to connect to and a token address to
   * use instead of discord.com. Also accepts Linux's plain-text secret
   * storage, which test machines have. A packaged app never sets this.
   */
  discord?: { ipcPath: string; tokenUrl: string } | undefined;
  /** Settings > Account and the account service (on since 0.16.4; off only in tests that leave it out). */
  accounts?: boolean;
  /** A development run in its own desktop-dev folder: turning the cloud copy on asks first. */
  devData?: boolean;
  /** Development only: where accounts are, when not the same service as the rest. */
  accountUrl?: string | undefined;
  /**
   * Tests only: a pretend Discord sign-in page. The main process then follows it itself instead of
   * opening the user's browser (it redirects straight back to the Discord login's return address).
   */
  discordAuthorizeUrl?: string | undefined;
  /** Tests only: keep the window invisible, so e2e runs don't flash on screen. */
  hidden?: boolean;
  /**
   * Started by the installer right after an update (`--updated`): Tavora comes back to the workspace the user was in, so
   * a game running already doesn't switch it or ask (gamesRunning).
   */
  afterUpdate?: boolean;
  /** Development only: how the window comes back after `pnpm dev` restarts Tavora (background-window.ts). */
  windowStart?: WindowStart | undefined;
  /** Tests only: pretend the system is in this mode, so a test does not depend on the PC it runs on. */
  systemTheme?: "dark" | "light" | undefined;
  /** Development and tests only: what the system's language is taken to be, instead of the real one. */
  systemLocale?: string | undefined;
  /** Tests only: Steam is taken to run this game (game-watch.ts), so a test can see a game running. */
  testSteamAppId?: number | undefined;
  /** Tests only: the games installed on this PC for the Add a game list, instead of looking at the launchers. */
  testInstalled?: InstalledGame[] | undefined;
  /** Tests only: a window the test opens counts as this library workspace's game in front (game-stand-in.ts). */
  testGameWindow?: string | undefined;
  /** Tests only: what a module may keep in its browser storage, in bytes, instead of the usual limit. */
  moduleStorageLimit?: number | undefined;
  /** Tests only: host names network.fetch reaches on a local server, over plain http (network.ts). */
  testNetworkHosts?: TestHosts | undefined;
  /** Tests only: a local server that answers in place of Anthropic's usage address (ai-usage.ts). */
  aiUsageUrl?: string | undefined;
  /**
   * Development only: the Vite dev server that serves the host UI with hot
   * reload, instead of the built files in `rendererDir`.
   */
  devServer?: string | undefined;
}

/** The same for every module page; the font and the colours come in stylesheets of their own. */
const MODULE_CSS = moduleBaseCss();

/** A saved icon as a 32 px bitmap (blue, green, red, alpha), or null when it cannot be read. */
function loadSmallBitmap(file: string): Uint8Array | null {
  const image = nativeImage.createFromPath(file);
  return image.isEmpty() ? null : image.resize({ width: 32, height: 32, quality: "good" }).toBitmap();
}

const PROFILE_URL = `${HOST_SCHEME}://app/profile/`;

/**
 * What Host.create makes before the Host, each from the things before it: the Host is handed them, and nothing in
 * here asks the Host for anything. The order they are made in (host.ts, Host.create) is the order their data needs.
 */
interface Prepared {
  /** The system's key store, built once. */
  encryptor: Encryptor;
  /** The account's saved sign-in, read at start. */
  signIn: SignIn;
  /** The cloud copy; it has run its first step (a newer copy taken) before the library was read. */
  copySync: CopySync;
  installed: Installed;
  safetyLists: SafetyLists;
  official: OfficialUpdates;
  grants: GrantStore;
  connection: ConnectionWatcher;
  systemInfo: SystemMonitorThread;
  openTimes: OpenTimes;
  /** Tavora's emblem for the cover's fire, read once. */
  emblem: string | null;
  /** The design styles found at start (styles.ts). */
  styles: Awaited<ReturnType<typeof discoverStyles>>;
}


/**
 * Whether Settings offers Stream Deck: in a development Tavora only, until the whole feature is done (plugin, page,
 * pictures; released as 1.1.0 on Nik's word). The pieces run as they would; only the way there is hidden.
 */
const STREAM_DECK_OFFERED = !app.isPackaged;
/** Where the plugin is: the guide until the Marketplace listing is up (then its address goes here). */
const STREAM_DECK_PLUGIN_URL = "https://docs.mytavora.app/guide/stream-deck";

export class Host {
  private readonly data: DataRegistry;
  /** Every open panel's native view, place, visibility and clean-up (panel-views.ts). */
  private readonly panels = new PanelViews({
    mount: (adapter) => this.window.contentView.addChildView(adapter.view as WebContentsView),
    unmount: (adapter) => this.window.contentView.removeChildView(adapter.view as WebContentsView),
    windowSize: () => this.window.getContentBounds(),
    windowHidden: () => this.windowHidden,
    asking: (instanceId) => this.panelQuestions.asking(instanceId),
    releasing: (instanceId, forget) => {
      this.tooltips.close(instanceId);
      this.panelDialogs.closeMenu(instanceId);
      // The panel is closing for good: its questions (a leaderboard question, a waiting dialog) end with it, and its live state goes, whether or not it was running.
      if (forget) {
        this.questions.cancel({ panel: instanceId });
        this.gameOverlays?.forgetLive(instanceId);
      }
    },
    // A connector question outlives the panel that asked only while the module still has one.
    moduleGone: (moduleId) => {
      if (this.questions.cancel({ module: moduleId }) === 0) return;
      queueMicrotask(() => {
        if (this.window.isDestroyed()) return;
        this.pushState();
        this.panels.applyBounds();
      });
    },
    shownHere: (instanceId) => !!this.workspaceId && this.records(this.workspaceId).some((record) => record.instanceId === instanceId),
    // The in-game layer shows a panel of a workspace that isn't shown in a view made for it (no Browser panel goes there).
    openForGame: (instanceId, workspaceId) => {
      const record = this.recordOf(instanceId, workspaceId);
      const entry = this.library.workspaces[workspaceId];
      if (record && entry && record.moduleId !== BROWSER_MODULE_ID) this.createView(record, { id: entry.id, displayName: entry.name, kind: entry.kind });
    },
    lending: (instanceId) => {
      this.tooltips.close(instanceId);
      this.panelDialogs.closeMenu(instanceId);
    },
    returned: () => {
      this.pushStateSoon();
      this.panelDialogs.openPending();
    },
    dialogClosed: (instanceId) => this.panelDialogs.closed(instanceId),
    dialogDrawn: (instanceId) => this.panelDialogs.drawn(instanceId),
    openingEnded: (ended) => this.openingEnded(ended),
    placing: () => this.tooltips?.ensureVisible(),
    overlayOpening: () => {
      this.tooltips.close();
      // The dialog has to be seen; the panels' pictures stand in for them, so the cover goes.
      this.cover.cancel();
    },
    frozen: (changes, awaited) => this.window.webContents.send("host:frozen", changes, awaited),
    frozenOnScreen: () => this.frozenOnScreen(),
    overlayReady: (seq) => this.window.webContents.send("host:overlay-ready", seq),
    windowGone: () => this.window.isDestroyed(),
    shownAgain: (views) => this.logDraws(views, "dialog closed"),
    ...(timingLog ? { log: timingLog } : {}),
  });
  /** The workspace just left, kept hidden and paused so going back to it is instant (left-workspace.ts). */
  private readonly left = new LeftWorkspace({
    panels: this.panels,
    memoryOf: (instanceIds) => this.memoryOf(instanceIds),
    lowOnMemory: () => lowOnMemory(os.freemem(), os.totalmem()),
    // A test of what a page does as it closes turns keeping off.
    off: () => this.options.hidden === true && (globalThis as TestHooks).tavoraTestKeepLeft === false,
    ...(timingLog ? { log: timingLog } : {}),
  });
  /** Every open question to the user: link, navigation, game switch, connector, leaderboard, organize, folder save, storage over the limit, waiting panel dialog and module menu (pending-questions.ts). */
  // A save, and a question about a module's storage, waits for the one shown: a second module's never takes its place under the user's cursor.
  private readonly questions = new PendingQuestions({ installedOwner: (moduleId) => this.modules.get(moduleId)?.owner, queued: ["folderSave", "storageOver"] });
  /** A module's menus and a panel shown big in its dialog, drawn by the host page over the panels (panel-dialogs.ts). */
  private readonly panelDialogs = new PanelDialogs({
    questions: this.questions,
    panels: this.panels,
    page: {
      send: (channel, payload) => this.window.webContents.send(channel, payload),
      focus: () => this.window.webContents.focus(),
      focused: () => this.window.isFocused(),
      gone: () => this.window.isDestroyed(),
    },
    describe: (module) => ({ title: this.shown(module.manifest).name, icon: this.moduleInfo.get(module.manifest.id)?.icon ?? null }),
    closeTooltips: (instanceId) => this.tooltips?.close(instanceId),
    focusPanel: (instanceId) => {
      const view = this.moduleView(instanceId);
      if (view && !view.view.webContents.isDestroyed()) view.view.webContents.focus();
    },
    inShownWorkspace: (instanceId) => !!this.workspaceId && this.records(this.workspaceId).some((record) => record.instanceId === instanceId),
    fromGame: {
      workspaceOf: (instanceId) => ((workspaceId) => (workspaceId && isLive(this.library, workspaceId) ? workspaceId : null))(this.gameOverlays.panelWorkspace(instanceId)),
      bringBack: (workspaceId) => {
        // From Home or the Overlay page too: no workspace counts as shown there.
        if (this.workspaceId !== workspaceId) this.openWorkspace(workspaceId);
        this.gameOverlays.endLayer();
        this.showWindow();
      },
    },
  });
  /** How to put back what the user deleted a moment ago (a layout, a folder, a workspace), while its toast offers Undo. */
  private readonly undos = new UndoShelf();
  /** The panel that published each overlay key last: the one kept running for that overlay (syncOverlayPanels). */
  private readonly overlayFeeders = new OverlayFeeders();
  /** What every browser session is made safe with; built when the first Browser panel opens. */
  private browserHooks: BrowserSessionHooks | undefined;
  /** The third-party licences, read the first time Settings asks (licences()). */
  private licenceList: LicenceList | null | undefined;
  /** The Discord connector: Tavora's Discord sign-in and the connection to the Discord app, for modules granted it. */
  private readonly discord: DiscordConnector;
  /** The AI Usage connector: the AI accounts, read for modules granted it. */
  private readonly aiUsage: AiUsageConnector;
  /** Modules' connected accounts (docs/features/connected-accounts.md): Settings > Connections and the sign-in dialog. */
  private readonly connectedAccounts: ConnectedAccounts;
  /** The same accounts as modules reach them (sdk.accounts, network.fetch with `account`), and what their panels hear. */
  private readonly moduleAccounts: ModuleAccounts;
  /** Live connections modules hold for their accounts (sdk.live, live.ts). */
  private readonly liveConnections: LiveConnections;
  /** Pictures modules hand over for their overlay pages, in memory only (overlay-pictures.ts). */
  private readonly overlayPictures = new OverlayPictures();
  /** Tells the open overlay pages (over a game, previews, the Overlay page's frames) when their module's build changed (overlay-reloads.ts). */
  private readonly overlayReloads = new OverlayReloads();
  /** The System info connector: this PC's hardware and usage, read in a worker thread only while a shown panel of a granted module watches. */
  private readonly systemInfo: SystemMonitorThread;
  /** The connection watcher (connection.ts): pings the router and one internet address while System Monitor is in a workspace, and keeps the log of drops. */
  private readonly connection: ConnectionWatcher;
  /** The Media connector: what plays on this PC, read by Tavora's media helper only while a panel of a granted module watches. */
  private readonly media = new MediaConnector(
    mediaDeps(helperPath(app.isPackaged, process.resourcesPath, path.resolve(__dirname, "../../../..")), (message, error) =>
      error === undefined ? console.warn(`[tavora] ${message}`) : console.warn(`[tavora] ${message}`, error),
    ),
  );
  /** The user's Tavora account; the sign-in never leaves the main process. */
  private readonly account: AccountClient;
  /** The user's messages with developers and Tavora (inbox.ts). */
  private readonly inbox: Inbox;
  /** What follows the account: the messages, publisher keys and cloud copy, sign-out, the first developer steps (account-flows.ts). */
  private readonly accountFlows: AccountFlows;
  /** The cloud copy: made before the data is read, since a newer copy is taken before anything reads it. */
  private readonly copySync: CopySync;
  /** The publisher keys the account's vault keeps (developer-keys.ts). */
  private readonly developerKeys: DeveloperKeys;
  /** The review screen and Publish for dev modules from project folders (module-publish.ts). */
  private readonly publisher: ModulePublisher;
  private readonly pairing: Pairing;
  /** The developer names users see for publisher keys (publisher-names.ts). */
  private readonly publisherNames: PublisherNames;
  private readonly gameNames: GameNames;
  private screen: Screen = "welcome";
  private notice: string | null = null;
  /** What this start's sweep hold has to tell the user (module-data.ts holdLeftovers): shown once, as a toast. */
  private sweepHold: HoldNews = null;
  /** The library, the workspaces or the window can't be saved right now and is tried again (saved-data.ts); null when all landed. */
  private saveFailing: SaveFailing = null;
  /** The data modules keep, by owner: what uninstalled ones left, an unsigned copy's for its signed version (module-leftovers.ts). */
  private readonly moduleLeftovers: ModuleLeftovers;
  /** Which installed modules' patch notes the user has read (module-notes-seen.ts). */
  private readonly notesSeen: ModuleNotesSeen;
  /** Settings > Modules' folder: installing a zip, opening the folder or one that doesn't load (modules-folder.ts). */
  private readonly modulesFolder: ModulesFolder;
  /** What the user granted each module (grants.ts); loaded before any module panel opens. */
  private readonly grants: GrantStore;
  /** The catalog's signed safety lists (revoked keys, blocked zips, successions). */
  private readonly safetyLists: SafetyLists;
  /** Tavora's own modules downloaded from the catalogue (official-updates.ts); off while the pins are empty. */
  private readonly official: OfficialUpdates;
  /** Publishing built-in modules from a dev build (official-publishing.ts). */
  private readonly officialPublishing: OfficialPublishing;
  /** Stream overlays and hotkeys for module actions (streaming.ts); made by Host.create once the Host is there, before any module panel opens. */
  private streaming!: Streaming;
  /** Stream Deck's keys (stream-deck.ts); made after the overlays, whose keys it runs. */
  private streamDeck?: StreamDeck;
  /** Module overlay pages shown over the game in front (game-overlay-service.ts). */
  private gameOverlays!: GameOverlays;
  /** The preview windows of overlays (overlay-previews.ts). */
  private previews!: OverlayPreviews;
  /** The Overlay page and what it shows (overlay-layout.ts). */
  private layout!: OverlayLayout<OverlayCanvas>;
  /** The views over the Overlay page's canvas, while the page is shown: the layout holds the window (overlay-layout.ts). */
  private get canvas(): OverlayCanvas | null {
    return this.layout?.canvas ?? null;
  }
  /** The modules installed now; a reload replaces what is inside (installed-modules.ts). */
  private readonly installed: Installed;
  private get modules(): Map<string, InstalledModule> {
    return this.installed.modules;
  }
  private get moduleInfo(): Map<string, ModuleInfo> {
    return this.installed.info;
  }
  private get moduleProblems(): ModuleProblem[] {
    return this.installed.problems;
  }
  /** Modules in the user's folder whose zip Tavora blocked: not loaded, data kept. */
  private get blockedModules(): Map<string, InstalledModule> {
    return this.installed.blocked;
  }
  /** The modules installed from the catalog, by id, as the installer recorded them. */
  private get catalogModules(): Set<string> {
    return this.installed.catalog;
  }
  private running: string[] = [];
  /** The panels running with their game (with-game.ts): they follow the games running, whatever "When a game starts" says. */
  private readonly withGame = new WithGamePanels({
    ready: () => this.panelPages.step === "running" && !this.windowClosed,
    isGameWorkspace: (id) => isLive(this.library, id) && this.library.workspaces[id]!.kind === "game",
    modules: () => this.withGameModules(),
    fits: (module, workspaceId) => {
      const installed = this.modules.get(module.moduleId);
      return installed !== undefined && this.supportsWorkspace(installed, workspaceId);
    },
    records: (workspaceId) => this.records(workspaceId),
    shownWorkspaceId: () => this.workspace?.id ?? null,
    panels: () => this.panels,
    createView: (record, workspaceId) => {
      const entry = this.library.workspaces[workspaceId];
      if (entry && !entry.trashedAt) this.createView(record, { id: entry.id, displayName: entry.name, kind: entry.kind });
    },
    held: (moduleId, workspaceId) => this.storageOver.step(moduleId, workspaceId) !== undefined,
  });
  /** The running games not in the library, the one started last at the end (game-watch.ts). */
  private unlistedRunning: readonly UnlistedGame[] = [];
  /** When each workspace was last opened as of startup: the rail keeps this order until the next start. */
  private openedAtStart: Record<string, string> = {};
  private readonly gameWatcher = new GameWatcher({
    entries: () => liveWorkspaces(this.library),
    picked: () => gameProgramsOf(this.library),
    findInstalled: async () => findInstalledGames({ steamDir: await findSteamDir() }),
    steamKinds: async (appIds) => {
      const steamDir = await findSteamDir();
      const appInfo = steamDir ? await loadAppInfo(steamDir) : null;
      return appInfo ? readSteamKinds(appInfo, appIds) : new Map();
    },
    keyOf: gameKey,
    onSeen: (keys) => void this.gamesSeen.running(keys),
    onChange: (running, initial) => this.gamesRunning(running, initial),
    onUnlisted: (games) => {
      this.unlistedRunning = games;
      if (!this.windowClosed) this.pushStateSoon();
    },
    testSteamAppId: () => this.options.testSteamAppId,
    log: (line) => console.warn(`[tavora] ${line}`),
  });
  /** Where modules keep their pictures. */
  private readonly files: ModuleFilesFolder;
  /** The system's file dialogs, opening where the user last picked from (file-dialogs.ts). */
  private readonly fileDialogs: FileDialogs;
  /** The library's game icons, the Add a game list's icons and covers, and offering icons (game-icons.ts). */
  private readonly gameIcons: GameIcons;
  /** The user's name, initials and picture, and what goes to the account (user-profile.ts). */
  private readonly userProfile: UserProfile;
  /** The leaderboards of installed modules, and the profile card's ranks (module-boards.ts). */
  private readonly moduleBoards: ModuleBoards;
  /** The questions shown in a panel's place: access, a connector on request, leaderboards (panel-questions.ts). */
  private readonly panelQuestions: PanelQuestions;
  /** A connector a module asks for on request: asked, matched by owner and id, and answered (panel-gate.ts). */
  private readonly connectorQuestions: ConnectorQuestions;
  /** Adding, trashing, restoring and deleting workspaces with what they keep, and snapshots that change open panels (workspace-library.ts). */
  private readonly workspaceLibrary: WorkspaceLibrary;
  /** The window buttons in the theme's colours, dimmed with the page, and the window's place saved (window-frame.ts). */
  private readonly frame = new WindowFrame({
    window: () => this.window,
    colors: () => this.appearance.host.colors,
    save: (state) => this.savedData.saveWindow(state),
  });
  /** True once the window has closed. */
  private windowClosed = false;
  /**
   * Whether the game watcher's first look still counts as Tavora's start: used up by that first look, and dropped when
   * the watcher didn't begin with Tavora. A look when the watcher begins later (a setting or a module changed) starts nothing.
   */
  private firstLookAtStart = true;
  /** Set once Tavora quits (or Windows signs out): closing the window then closes it, never hides it in the tray. */
  private quitting = false;
  /** The icon in the tray, on Windows outside tests. */
  private tray: AppTray | null = null;
  /** The notice shown on the first close to the tray, kept while it is up. */
  private trayNotice: Notification | null = null;
  /** Settings > General, "Start with Windows". */
  private readonly startEntry: StartEntry;
  /** What the startup entry said when last read or set; reading it means reading the registry. */
  private startMode: StartWithWindows = "off";
  /** Saves the host page was asked for and has not answered yet, by number (pageSaved). */
  private readonly pageSaves = new Map<number, () => void>();
  private pageSaveSeq = 0;
  /**
   * The panels' pages as the window closes or Tavora quits: `running`; `closing` while they save what was typed just
   * before (at most CLOSE_CAP_MS); `closed`. No page starts after `running`.
   */
  private panelPages: { step: "running" } | { step: "closing" | "closed"; done: Promise<void> } = { step: "running" };
  /** True while the window is minimized or hidden. */
  private windowHidden = false;
  /** Tavora's window is behind another program (the game): it lost the focus. */
  private windowBehind = false;
  /** Covers the workspace while it opens, until every panel has drawn (panel-cover.ts). */
  private readonly cover: PanelCover;
  /** How long each workspace took to open here, so the cover knows whether to show the fire from the start. */
  private readonly openTimes: OpenTimes;
  /** Tavora's emblem for the cover's fire, read once. */
  private readonly emblem: string | null;
  /** Counts workspace openings, so the end of one that was left does not end the next. */
  private openings = 0;
  /** When the host UI first placed the panels of the workspace opening now (performance.now), for the timing log. */
  private openingPlacedAt: number | null = null;
  /** When the workspace opening now began to make its panels' views (performance.now), for the timing log. */
  private openingAskedAt = 0;
  /** A workspace was covered while it opened since Tavora started: the next one is not the first. */
  private coveredSinceStart = false;
  /** The workspace opening now shows panels kept from when it was left (left-workspace.ts). */
  private openingFromKept = false;
  private readonly onlineSearch: OnlineSearch;
  /** Looks up the game being added (add-workspace), apart from the search box, so neither cancels the other. */
  private readonly gameLookup: OnlineSearch;
  /** When each installed game was last seen running; local only, it orders the Add a game list. */
  private readonly gamesSeen: GamesSeen;
  /** How often each module's panels stopped with an error since its installed version (a "stops working" report sends it). */
  private readonly panelErrors: PanelErrors;
  /** Tavora's module catalog (catalog-client.ts). */
  private readonly catalog: CatalogClient;
  /** Every workspace's panels, layout and snapshots (workspace.ts). */
  private readonly workspaces: Workspaces;
  /** Installs, updates and removes modules, and grants or takes back what they ask for (module-lifecycle.ts). */
  private readonly lifecycle: ModuleLifecycle;
  /** The panel types panels show, the panels that must ask first, and what a new look at the modules does to open panels (module-panels.ts). */
  private readonly modulePanels: ModulePanels;
  /** Settings > Development's folders, watched for new builds, and the examples copied into projects (development-folders.ts). */
  private readonly developmentFolders: DevelopmentFolders;
  /** The catalog's pages, reviews, reports and the update checks of modules installed from it (module-catalog.ts). */
  private readonly moduleCatalog: ModuleCatalog;
  /** Looks for new versions; only in an installed (packaged) app. */
  private updates: UpdateManager | null = null;
  /** The themes and styles, the user's pick and the themes the host and the panels get from it (appearance.ts). */
  private readonly appearance: Appearance;
  readonly window: BrowserWindow;
  private tooltips:TooltipWindow;
  /** Tavora's own toasts, drawn above the panels (toast-view.ts). */
  private readonly toastView: ToastView;
  /** The toast page is down for good: the host page draws the toasts itself. */
  private toastsFallback = false;

  private constructor(
    private readonly options: HostOptions,
    /** What Host.create made before the Host: they need nothing of it (see `Prepared`). */
    prepared: Prepared,
    private readonly library: Library,
    workspaces: WorkspaceState,
    private readonly profile: Profile,
    windowState: WindowState,
    themes: Map<string, InstalledTheme>,
    themeProblems: ThemeProblem[],
    themeHints: ThemeHint[],
    /** Reads and writes library.json and the other data files (saved-data.ts). */
    private readonly savedData: SavedData,
  ) {
    this.installed = prepared.installed;
    // Test runs find a panel's page among all pages: while a workspace is shown, the hidden pages kept only for the one
    // just left are not the ones they mean (the Overlay page uses them).
    if (options.hidden) {
      (globalThis as TestHooks).tavoraTestLeftContents = () =>
        this.screen !== "workspace" ? [] : this.panels.keptIds("left").flatMap((id) => (["overlay", "game", "resting"] as const).some((why) => this.panels.isKept(id, why)) ? [] : (this.panels.get(id)?.webContentsId ?? []));
    }
    // A data file that can't be saved is tried again by itself (saved-data.ts); the host UI says so while it fails.
    savedData.onTrouble = (failing, error) => {
      this.saveFailing = failing ? ((error as NodeJS.ErrnoException | undefined)?.code === "ENOSPC" ? "disk-full" : "failing") : null;
      this.pushStateSoon();
    };
    // A file of the user's set aside from now on (unreadable) reaches the host UI, which says so (keptAside).
    onUnreadableFileKept(() => this.pushStateSoon());
    // A sealed file (a sign-in or a key) that can't be read and so isn't written: the host UI says so too (sealedHeld).
    onSealedFileHeld(() => this.pushStateSoon());
    this.copySync = prepared.copySync;
    this.safetyLists = prepared.safetyLists;
    this.official = prepared.official;
    this.grants = prepared.grants;
    // A version that dropped running with its game (installed while Tavora was closed, say) forgets the answer.
    void this.forgetDroppedWithGame();
    this.connection = prepared.connection;
    this.systemInfo = prepared.systemInfo;
    this.openTimes = prepared.openTimes;
    this.emblem = prepared.emblem;
    this.appearance = new Appearance({
      library,
      userData: options.userData,
      sources: { themes: Host.themeSources(options), styles: Host.styleSources(options) },
      language: () => this.language,
      appVersion: app.getVersion(),
      installed: { themes, themeProblems, themeHints, styles: prepared.styles.styles, styleProblems: prepared.styles.problems, styleHints: prepared.styles.hints },
      systemMode: () => Host.systemMode(options),
      openPath: (folder) => shell.openPath(folder),
      // Test runs keep the window hidden and open no file manager.
      hidden: options.hidden === true,
      applied: (changed) => this.showTheme(changed),
    });
    setOverlayFont(this.appearance.host.font);
    this.fileDialogs = new FileDialogs({
      dialogs: {
        open: (dialogOptions) => dialog.showOpenDialog(this.window, dialogOptions),
        save: (dialogOptions) => dialog.showSaveDialog(this.window, dialogOptions),
      },
      library,
      saveLibrary: () => this.saveLibrary(),
      language: () => this.language,
      documents: documentsFolder,
      pictures: picturesFolder,
    });
    this.files = new ModuleFilesFolder({
      userData: options.userData,
      defaultFolder: options.picturesFolder ?? defaultFilesRoot(options.userData),
      language: () => this.language,
      chosenFolder: () => this.library.moduleFilesFolder ?? null,
      setChosenFolder: (folder) => {
        this.library.moduleFilesFolder = folder;
        this.saveLibrary();
      },
      pick: (options) => this.fileDialogs.pick("module-files", options),
      remember: (picked) => this.fileDialogs.remember("module-files", picked),
      notify: (message) => (this.notice = message),
      changed: () => this.pushState(),
      writesDone: (timeoutMs) => this.data.blobWrites.finish(timeoutMs),
    });
    this.data = new DataRegistry(options.userData, () => this.files.root(), () => this.files.moving);
    this.onlineSearch = new OnlineSearch(options.apiUrl === undefined ? {} : { baseUrl: options.apiUrl });
    this.gameLookup = new OnlineSearch(options.apiUrl === undefined ? {} : { baseUrl: options.apiUrl });
    this.gamesSeen = new GamesSeen(path.join(options.userData, "games-seen.json"));
    this.panelErrors = new PanelErrors(path.join(options.userData, "panel-errors.json"));
    this.catalog = new CatalogClient({ ...(options.apiUrl === undefined ? {} : { baseUrl: options.apiUrl }), tavoraVersion: app.getVersion(), onGames: (games) => this.moduleCatalog.learn(games) });
    this.workspaces = new Workspaces(workspaces, {
      save: (state) => this.savedData.saveWorkspace(state),
      // A workspace added back gets the panels it had, as a start would read them.
      isInstalled: (moduleId) => this.modulePanels.keepsPanels(moduleId),
    });
    this.modulePanels = new ModulePanels({
      installed: this.installed,
      load: async () => {
        const found = await Host.loadModules(this.options, this.library.developmentFolders, this.safetyLists, this.official);
        if (this.copySync.dataHeld) found.problems.push(Host.heldProblem(this.options));
        await this.moduleLeftovers.refresh();
        return found;
      },
      grants: this.grants,
      fileRules: () => this.safetyLists.fileRules(),
      workspaces: this.workspaces,
      panels: this.panels,
      views: () => this.moduleViews(),
      panelState: this.data.panelState,
      shownWorkspace: () => this.workspace,
      start: (record, workspace, openedAt) => this.createView(record, workspace, openedAt),
      close: (instanceId) => this.closeView(instanceId),
      forgetTooltips: (moduleId) => this.tooltips?.forgetModule(moduleId),
      pagesReloaded: (moduleId) => this.overlayReloads.reload(moduleId),
      ownerChanged: (moduleId) => {
        this.connectorQuestions.ownerChanged(moduleId);
        this.organize.ownerChanged(moduleId);
        this.folderSaves.ownerChanged(moduleId);
        // A question about the storage of the copy before is no question about this one: it ends, and nothing is cleared.
        if (this.questions.cancelWhere("storageOver", (payload) => payload.moduleId === moduleId) > 0) this.pushStateSoon();
      },
      modulesChanged: async (restarted) => {
        // A module removed, blocked, replaced by another publisher's or updated without the connector ends its open OBS pages now.
        this.streaming?.recheckStreams();
        // A module removed or replaced by another publisher's loses its overlay pictures (a development folder's going too).
        this.overlayPictures.keepInstalled((moduleId) => this.modules.get(moduleId)?.owner);
        this.notesSeen.noteNew();
        // Panels restarted as another owner's that run behind an overlay start again now.
        if (restarted) this.syncOverlayPanels();
        // A module that came, went or changed may run with its game (or no longer): the watcher and those panels follow. A
        // version that dropped it forgets the answer first, so bringing it back asks again however it was installed.
        await this.forgetDroppedWithGame();
        this.syncGameWatcher();
        this.syncWithGame();
      },
      looked: async () => {
        await this.developmentFolders.watch();
        void this.refreshPublisherNames();
      },
      pushState: () => this.pushState(),
    });
    this.developmentFolders = new DevelopmentFolders({
      library,
      saveLibrary: () => this.saveLibrary(),
      installed: this.installed,
      dialogs: this.fileDialogs,
      language: () => this.language,
      ownPrefix: () => this.publisher.ownPrefix(),
      reload: () => this.modulePanels.reload(),
      reloadViews: (moduleId) => this.modulePanels.reloadViews(moduleId),
      changed: () => this.pushState(),
      gone: (module) => this.gameOverlays.forgetModule(module.manifest.id, module.owner),
      // Test runs keep the window hidden and open no file manager.
      openPath: options.hidden ? null : (folder) => shell.openPath(folder),
    });
    this.moduleLeftovers = new ModuleLeftovers({
      userData: options.userData,
      filesRoot: () => this.files.root(),
      trash: options.hidden ? undefined : (dir: string) => shell.trashItem(dir),
      installed: this.installed,
      forget: (owner, moduleId) => {
        this.data.forgetModule(owner, moduleId);
        this.streaming.forgetModule(owner, moduleId);
        this.streamDeck?.forgetModule(owner, moduleId);
        this.gameOverlays.forgetModule(moduleId, owner);
        this.overlayPictures.forgetModule(owner, moduleId);
        this.organize.forget(owner, moduleId);
      },
      clearSession: (partition) => clearSession(session.fromPartition(partition)),
      restart: () => this.options.restart(),
    });
    this.notesSeen = new ModuleNotesSeen({ library, saveLibrary: () => this.saveLibrary(), installed: this.installed });
    this.modulesFolder = new ModulesFolder({
      dir: userModulesDir(options),
      dialogs: this.fileDialogs,
      language: () => this.language,
      installFile: (file) => this.lifecycle.installFile(file),
      openPath: (dir) => shell.openPath(dir),
      problems: () => this.moduleProblems,
    });
    this.lifecycle = new ModuleLifecycle({
      userData: options.userData,
      tavoraVersion: app.getVersion(),
      modules: () => this.modules,
      blocked: () => this.blockedModules,
      catalogIds: () => this.catalogModules,
      removable: (moduleId) => this.moduleInfo.get(moduleId)?.removable === true,
      installRules: async () => {
        await this.refreshSafetyLists();
        return { userModules: await realUserModulesDir(this.options), safety: this.safetyLists };
      },
      grants: () => this.grants,
      catalog: this.catalog,
      online: () => this.library.onlineSearch,
      autoUpdateModules: () => this.library.autoUpdateModules,
      firstKey: (key) => this.safetyLists.firstKey(key),
      official: this.official,
      panels: { reload: (moduleId) => this.modulePanels.reloadViews(moduleId), close: (moduleId) => this.removeModulePanels(moduleId) },
      grantsChanged: () => {
        this.syncConnection();
        // A panel allowed to run with its game starts (or stops) now, and the game watcher runs while one may.
        this.syncGameWatcher();
        this.syncWithGame();
        // An OBS page of a module that just lost the stream-overlay connector stops now, not at its next ping.
        this.streaming?.recheckStreams();
      },
      installProgress: (moduleId, percent) => {
        if (!this.window.isDestroyed()) this.window.webContents.send("host:install-progress", { moduleId, percent });
      },
      removed: (owner, moduleId) => {
        // Its live connections close at once and its accounts sign out (Q18); the revokes don't hold up the rest of the removal.
        this.liveConnections.removeModule({ owner, moduleId });
        void this.connectedAccounts.removeModule({ owner, moduleId }).catch((error: unknown) => console.error("[tavora] signing out a removed module's accounts failed", error));
        this.gameOverlays.forgetModule(moduleId, owner);
        this.overlayPictures.forgetModule(owner, moduleId);
        this.previews.closeModule(moduleId, owner);
        this.tooltips?.forgetModule(moduleId);
      },
      confirmFolders: (module, folders, picked) => confirmFolders(folders, this.folderPicker(module, true), picked),
      folderChoice: async (module, folder) => folderChoice(folder, this.chosenFolders(module), await this.folderPicker(module).places()),
      chooseFolder: (module, folder, start) => chooseFolder(folder, this.folderPicker(module, true), start),
      guessInstall: (module, folder) => guessInstall(folder, this.chosenFolders(module), this.folderPicker(module)),
      keepFolders: async (module, folders) => {
        const chosen = this.chosenFolders(module);
        for (const [folder, place] of folders) await chosen.set(folder, place);
      },
      // Test runs keep the window hidden and have no recycle bin to rely on.
      trash: (dir) => (options.hidden ? rm(dir, { recursive: true, force: true }) : shell.trashItem(dir)),
      reload: () => this.modulePanels.reload(),
      introduce: (owner) => this.publisherNames.refresh([owner]),
      versionKept: (owner, moduleId) => isVersionKept(this.library, owner, moduleId),
      keepVersion: (owner, moduleId, on) => {
        if (!setVersionKept(this.library, owner, moduleId, on)) return;
        this.saveLibrary();
        this.pushStateSoon();
      },
      wantsIndex: () => this.moduleCatalog.wantsIndex(),
      readIndex: (index) => this.moduleCatalog.readIndex(index),
      log: (line) => console.warn(`[tavora] ${line}`),
    });
    this.gameNames = new GameNames(path.join(options.userData, "game-names.json"));
    this.moduleCatalog = new ModuleCatalog({
      library,
      saveLibrary: () => this.saveLibrary(),
      installed: this.installed,
      catalog: this.catalog,
      gameNames: this.gameNames,
      userData: options.userData,
      token: () => this.account.token(),
      waitingVersions: () => this.account.waitingVersions(),
      updates: this.lifecycle.updates,
      language: () => this.language,
      tavoraVersion: app.getVersion(),
      shownWorkspace: () => this.workspaceId,
      openLink: (url) => this.openLinkInTavora(url),
      // Test runs keep the window hidden and open no mail app.
      openExternal: options.hidden ? null : (url) => void shell.openExternal(url).catch((error: unknown) => console.error("[tavora]", error)),
      sendRequest: (game, installId) => sendModuleRequest({ baseUrl: serviceUrl(options.apiUrl) }, game, installId),
      notify: (message) => (this.notice = message),
      changed: () => this.pushState(),
      changedSoon: () => this.pushStateSoon(),
      checks: !options.hidden,
      firstKey: (key) => this.safetyLists.firstKey(key),
      keysKnown: () => this.safetyLists.successionsKnown(),
    });
    this.officialPublishing = new OfficialPublishing({
      packaged: app.isPackaged,
      pinsOn: officialOn(OFFICIAL_PINS),
      trust: () => new OfficialUpdates({ userData: this.options.userData, pins: { ...OFFICIAL_PINS }, safety: this.safetyLists }),
      publisher: (trust) =>
        new OfficialPublisher({
          repo: path.resolve(__dirname, "../../../.."),
          userData: this.options.userData,
          listed: async (id) => {
            try {
              return { version: (await this.catalog.details(id)).entry.version };
            } catch (error) {
              if (error instanceof UserError && error.key === "error.catalogNotListed") return null;
              throw error;
            }
          },
          trusted: (fingerprint, sha256) => trust.signerTrusted(fingerprint, sha256),
          upload: (key, zip) => this.account.uploadModule(key, zip),
          // A run that ends while the app quits (its cancel there) has no window left to tell.
          onChange: () => {
            if (!this.window.isDestroyed()) this.pushState();
          },
        }),
      keys: new OfficialKeyStore(options.userData, prepared.encryptor),
      pickKeyFile: async () => {
        const picked = await dialog.showOpenDialog(this.window, { title: translate(this.language, "dialog.tavoraKey"), properties: ["openFile"] });
        const keyFile = picked.filePaths[0];
        return picked.canceled || !keyFile ? undefined : keyFile;
      },
      language: () => this.language,
      changed: () => this.pushState(),
    });
    this.connectorQuestions = new ConnectorQuestions({
      questions: this.questions,
      installed: this.installed,
      grants: this.grants,
      changed: () => {
        this.pushState();
        this.panels.applyBounds();
      },
    });
    this.panelQuestions = new PanelQuestions({
      questions: this.questions,
      connectors: this.connectorQuestions,
      panels: this.panels,
      shownPanels: () => (this.workspaceId ? this.records(this.workspaceId) : []),
      pushState: () => this.pushState(),
    });
    this.userProfile = new UserProfile({
      profile,
      dir: path.join(options.userData, "profile"),
      pictureUrl: PROFILE_URL,
      library,
      save: () => this.saveProfile(),
      changed: () => void this.account.profileChanged(),
      accountId: () => this.account.accountId(),
      pushState: () => this.pushState(),
    });
    this.discord = Host.discordConnector(options, prepared.encryptor, (view) => {
      if (!this.window.isDestroyed()) this.window.webContents.send("host:discord", view);
    });
    this.aiUsage = Host.aiUsageService(options, (view) => {
      if (!this.window.isDestroyed()) this.window.webContents.send("host:ai-usage", view);
      for (const panel of this.moduleViews()) panel.notifyAiUsageAccounts();
    });
    const accounts = this.connectedAccountsService(options, prepared.encryptor);
    this.connectedAccounts = accounts.connected;
    this.moduleAccounts = accounts.modules;
    this.liveConnections = accounts.live;
    this.account = Host.accountClient(options, prepared.signIn, prepared.encryptor, () => this.language, { get: () => this.userProfile.data(), apply: (remote) => this.userProfile.apply(remote) }, (view) => {
      if (!this.window.isDestroyed()) this.window.webContents.send("host:account", view);
      // Made once the messages and publisher keys are: the account says nothing before init().
      if (this.accountFlows) this.accountFlows.changed(view);
      else console.warn("The account changed before its flows were made; the change was not passed on.");
    });
    this.moduleBoards = new ModuleBoards({ installed: this.installed, account: this.account, language: () => this.language });
    this.gameIcons = new GameIcons({
      userData: options.userData,
      library,
      saveLibrary: () => this.saveLibrary(),
      pushState: () => this.pushState(),
      language: () => this.language,
      steamIcons: options.steamIcons,
      apiUrl: options.apiUrl,
      testInstalled: options.testInstalled,
      token: () => this.account.token(),
      signedOut: () => void this.account.refresh().catch(() => undefined),
      seen: () => this.gamesSeen.all(),
      shouldRun: () => !this.window.isDestroyed(),
      desktop: () => {
        try {
          return app.getPath("desktop");
        } catch {
          // Windows can't say: the usual places are still looked at.
          return undefined;
        }
      },
      smallBitmap: loadSmallBitmap,
    });
    this.workspaceLibrary = new WorkspaceLibrary({
      library,
      saveLibrary: () => this.saveLibrary(),
      workspaces: this.workspaces,
      installed: this.installed,
      fits: (module, workspaceId) => this.supportsWorkspace(module, workspaceId),
      undos: this.undos,
      userData: options.userData,
      language: () => this.language,
      lookUp: (query) => this.gameLookup.search(query),
      icons: this.gameIcons,
      dialogs: this.fileDialogs,
      gameListed: (workspaceId) => {
        if (this.gameWatcher.active) void this.gameWatcher.libraryChanged(workspaceId);
      },
      overlaysChanged: () => {
        this.syncOverlayPanels();
        // The workspace kept from before went to Trash.
        this.left.forgetGone((workspaceId) => isLive(this.library, workspaceId));
      },
      screen: {
        shown: () => this.workspaceId,
        onHome: () => this.screen === "welcome" && this.workspaceId === null,
        goHome: () => this.showScreen("welcome"),
        open: (workspaceId) => this.openWorkspace(workspaceId),
      },
      views: {
        start: (record, welcome) => {
          this.panels.setLaunch(record.instanceId, { reason: "add" });
          if (!welcome) this.panels.withholdWelcome(record.instanceId);
          this.createView(record, this.workspace!);
        },
        close: (instanceId) => this.closeView(instanceId),
        // Its data goes, so its pages don't get the moment to save that a closed panel gets.
        drop: (instanceId) => this.panels.close(instanceId, true),
      },
      panelState: this.data.panelState,
      files: this.files,
      trash: options.hidden ? undefined : (dir: string) => shell.trashItem(dir),
      forgotten: (workspaceId) => {
        this.data.forgetWorkspace(workspaceId);
        this.streaming.forgetWorkspace(workspaceId);
        this.streamDeck?.forgetWorkspace(workspaceId);
        this.gameOverlays.forgetWorkspace(workspaceId);
        this.overlayPictures.forgetWorkspace(workspaceId);
        this.layout.forgetWorkspace(workspaceId);
        // A forget request waiting for it counts it as done: Settings > Connections looks again (Q16).
        this.connectedAccounts.changed();
      },
      clearSession: (partition) => clearSession(session.fromPartition(partition)),
    });
    this.inbox = new Inbox({
      baseUrl: serviceUrl(options.apiUrl),
      fetch: (input, init) => fetch(input, init),
      token: () => (this.library.onlineSearch ? this.account.token() : null),
      language: () => this.language,
      tavoraVersion: app.getVersion(),
      file: path.join(options.userData, "inbox.json"),
      installedVersion: (moduleId) => this.modules.get(moduleId)?.manifest.version,
      panelErrors: (moduleId, version) => this.panelErrors.count(moduleId, version),
      isDeveloper: () => this.account.view().developer !== null,
      ownModules: async () => {
        // A paused key is still the account's: its modules stay its own.
        const linked = new Set(ownKeys(this.account.view()));
        return ((await this.catalog.index()) ?? []).filter((entry) => linked.has(entry.owner)).map((entry) => ({ id: entry.id, name: entry.name }));
      },
      onChange: (view) => {
        if (!this.window.isDestroyed()) this.window.webContents.send("host:inbox", view);
      },
      openLink: (url) => this.openLinkInTavora(url),
      copy: (text) => clipboard.writeText(text),
    });
    this.publisherNames = new PublisherNames({
      file: path.join(options.userData, "publisher-names.json"),
      baseUrl: serviceUrl(options.apiUrl),
      fetch: (input, init) => fetch(input, init),
      online: () => this.library.onlineSearch,
      onChange: () => this.pushState(),
    });
    this.window = new BrowserWindow({
      ...windowState.bounds,
      minWidth: MIN_SIZE.width,
      minHeight: MIN_SIZE.height,
      title: "Tavora",
      icon: options.icon,
      backgroundColor: this.appearance.host.colors.background,
      titleBarStyle: "hidden",
      titleBarOverlay: this.frame.titleBar(),
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        preload: options.hostPreload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        spellcheck: false,
        devTools: options.devTools,
      },
    });
    this.window.removeMenu();
    // A run from source is electron.exe: once it showed a Windows notification, Electron's Start menu shortcut for it
    // (Electron.lnk) gives the taskbar button the atom icon. The window's own app ID keeps Tavora's icon there.
    if (!app.isPackaged && process.platform === "win32") this.window.setAppDetails({ appId: "gg.tavora.desktop.dev", appIconPath: options.icon });
    this.startEntry = options.startEntry ?? memoryStartEntry();
    this.startMode = this.startEntry.get();
    app.on("before-quit", () => (this.quitting = true));
    // Windows signs out or shuts down: the window closes for good.
    this.window.on("session-end", () => (this.quitting = true));
    if (!options.hidden && process.platform === "win32") this.tray = this.createTray();
    const start = options.windowStart ?? "front";
    // Only with a tray to open it from: without one, a window never shown could never be reached.
    const startsInTray = options.startInTray === true && this.tray !== null;
    // maximize() shows the window, so one started in the tray is maximized when it is first opened.
    if (windowState.maximized && (options.hidden || start === "front")) {
      if (startsInTray) this.window.once("show", () => this.window.maximize());
      else this.window.maximize();
    }
    if (options.hidden) {
      // A truly hidden window never resizes its panels, so tests get one that
      // is shown but transparent, click-through, unfocused and off the taskbar.
      this.window.setOpacity(0);
      this.window.setIgnoreMouseEvents(true);
      this.window.setSkipTaskbar(true);
      this.window.once("ready-to-show", () => this.window.showInactive());
    } else if (start !== "front") {
      this.window.once("ready-to-show", () =>
        showInBackground(this.window, start, windowState.maximized, () => screen.dipToScreenRect(this.window, screen.getDisplayMatching(windowState.bounds).workArea)),
      );
    } else if (!startsInTray) {
      this.window.once("ready-to-show", () => this.window.show());
    }
    this.tooltips=new TooltipWindow({parent:this.window,preload:path.join(path.dirname(options.modulePreload),"tooltip.cjs"),hidden:!!options.hidden,theme:()=>this.appearance.host,language:()=>this.language,
      closed:(owner,id)=>{this.moduleView(owner)?.tooltipClosed(id);},
      source:owner=>{
        const view=this.moduleView(owner),bounds=this.panels.placeOf(owner);
        if(!view||!bounds||!this.panels.isShowing(owner))return undefined;
        const module=this.modules.get(view.moduleId);if(!module)return undefined;
        return{root:module.root,module:view.moduleId,name:this.shown(module.manifest).name,bounds};
      }});
    this.watchShortcuts(this.window.webContents);
    this.cover = new PanelCover({ parent: this.window.contentView, emblem: () => this.emblem, fontCss: (theme) => fontStylesheet(theme.font), radius: () => this.appearance.corners().cover });
    // Whatever is added to the window later (panels, the opening cover, the Overlay page) goes below the toasts.
    this.toastView = new ToastView({
      window: this.window,
      preload: path.join(path.dirname(options.hostPreload), "toasts.cjs"),
      address: options.devServer ? new URL("toasts.html", options.devServer).href : `${HOST_SCHEME}://app/toasts.html`,
      devTools: options.devTools,
      theme: () => this.appearance.host,
      language: () => this.language,
      event: (event) => {
        if (!this.window.isDestroyed()) this.window.webContents.send("host:toast-event", event);
      },
      fallback: (on) => {
        this.toastsFallback = on;
        if (!this.window.isDestroyed()) this.window.webContents.send("host:toasts-fallback", on);
      },
    });
    this.developerKeys = new DeveloperKeys({
      accountKey: this.copySync.accountKey,
      account: {
        signedIn: () => this.account.view().account !== null,
        link: (key) => this.account.linkPublisherKey(key),
        publish: (key, zip) => this.account.publishModule(key, zip),
      },
      onChange: (view) => {
        if (!this.window.isDestroyed()) this.window.webContents.send("host:developer-keys", view);
      },
    });
    this.accountFlows = new AccountFlows({
      account: this.account,
      signInId: () => prepared.signIn.id(),
      inbox: this.inbox,
      developerKeys: this.developerKeys,
      copy: this.copySync,
      dialogs: this.fileDialogs,
      online: () => this.library.onlineSearch,
    });
    this.publisher = this.modulePublisher();
    this.pairing = new Pairing({
      copySync: this.copySync,
      account: this.account,
      serviceUrl: accountServiceUrl(options),
      deviceName: thisDeviceName().name,
      keyKept: () => this.developerKeys.refresh(),
      onChange: (view) => {
        if (!this.window.isDestroyed()) this.window.webContents.send("host:pairing", view);
      },
      focus: () => this.showWindow(),
      answersFile: path.join(this.options.userData, "pairing-answers.json"),
      log: (line) => console.log(`[tavora] ${line}`),
    });
    // The cloud copy started before there was a window: from here it flushes the saved data and tells the page.
    this.copySync.attach({
      // Only writes what is pending: flush() is for quitting and would close game overlays, hotkeys and the OBS server.
      flush: () => this.saveAll(),
      onChange: (view) => {
        if (!this.window.isDestroyed()) this.window.webContents.send("host:cloud-copy", view);
        this.developerKeys.keyMaybeChanged();
      },
    });
  }

  /** The system's key store answered after the wait ran out: Settings, the Account page and the cloud copy read their state again. */
  private keyStoreChanged(): void {
    void (async () => {
      // Signed in first: the keys and the cloud copy go by the account.
      await this.account.keyStoreChanged().catch(() => undefined);
      await this.discord.keyStoreChanged().catch(() => undefined);
      // Key files that couldn't be opened without the key store are read again.
      await this.copySync.accountKey.openAgainNow().catch(() => undefined);
      this.copySync.keyStoreChanged();
    })();
  }

  static async create(options: HostOptions): Promise<Host> {
    const { userData } = options;
    // A key store that answers only after the wait ran out (a keyring unlocked later) is told to the views, once the host is there.
    let started: Host | undefined;
    // A late answer before the host exists is kept for it: the account reads its sign-in in init, but Discord doesn't.
    let answeredEarly = false;
    const encryptor = osEncryptor(options.discord !== undefined, undefined, () => (started ? started.keyStoreChanged() : (answeredEarly = true)));
    // Asked in the background so the answer is there for the views; whatever seals or opens a file asks (and waits) itself.
    void encryptor.ready();
    // The cloud copy comes first, as a newer copy is taken before anything reads the files. It needs only the saved
    // sign-in and the module files folder as saved; once the library is read, the folder is the library's.
    const signIn = Host.signIn(options, encryptor);
    await signIn.load();
    const savedFolder = (await loadLibrary(userData)).moduleFilesFolder ?? null;
    const defaultFolder = options.picturesFolder ?? defaultFilesRoot(userData);
    let loaded: Library | undefined;
    const copySync = Host.cloudCopy(options, encryptor, signIn, { root: () => (loaded ? (loaded.moduleFilesFolder ?? null) : savedFolder) ?? defaultFolder, defaultRoot: () => defaultFolder });
    await copySync.beforeLoad();
    // Temps of writes a crash or a forced quit cut off; in the background, as nothing reads them.
    void sweepWriteLeftovers(userData)
      .then((removed) => removed.length && console.warn(`[tavora] removed ${removed.length} temp file(s) left by an interrupted save`))
      .catch((error: unknown) => console.error("[tavora] removing leftover temp files failed", error));
    const savedData = new SavedData(userData);
    // A file saved by a newer Tavora (a cloud copy taken just now included) is copied aside before this one, or a move
    // below, can overwrite it.
    await savedData.keepNewerFiles();
    // Before anything reads the files (a cloud copy taken just now included): what was saved under the old names of the
    // Game → Workspace rename gets the new ones. When that fails, Tavora does not start on files it can't read.
    await moveToWorkspaces(userData, (line) => console.warn(`[tavora] ${line}`));
    const library = await savedData.loadLibrary();
    loaded = library;
    // Missing or set aside (unreadable): workspaces it doesn't list may well be the user's, so the sweep below waits.
    const libraryRead = await hasLibrary(userData);
    const safetyLists = new SafetyLists({
      file: path.join(userData, "catalog-lists.json"),
      baseUrl: serviceUrl(options.apiUrl),
      publicKey: CATALOGUE_PUBLIC_KEY,
      online: () => library.onlineSearch,
    });
    await safetyLists.load();
    const official = new OfficialUpdates({ userData, pins: resolveOfficialPins(app.isPackaged), safety: safetyLists });
    // A module update cut off between its steps is put right before any module is looked for.
    await recoverInstalls({ userData, userModules: userModulesDir(options), officialDir: official.dir, log: (line) => console.warn(`[tavora] ${line}`) }).catch((error: unknown) =>
      console.error("[tavora] recovering a module update failed", error),
    );
    const installed = new Installed(await Host.loadModules(options, library.developmentFolders, safetyLists, official), (manifest) => translateManifest(manifest, Host.languageOf(library, options)));
    const { modules, problems: moduleProblems } = installed;
    if (copySync.dataHeld) moduleProblems.push(Host.heldProblem(options));
    const { themes, problems: themeProblems, hints: themeHints } = await discoverThemes(Host.themeSources(options), app.getVersion());
    const styles = await discoverStyles(Host.styleSources(options));
    // Before any module session or store is opened (S5: data is keyed by owner and id).
    await migrateModuleData(userData, (line) => console.warn(`[tavora] ${line}`), library.moduleFilesFolder ?? defaultFilesRoot(userData), (owner, moduleId) => modules.get(moduleId)?.owner === owner).catch((error: unknown) =>
      console.error("[tavora] moving module data under its owner failed", error),
    );
    // Discord and AI Usage left Tavora for the catalog: what they saved goes with them.
    await moveOfficialModules(userData, (line) => console.warn(`[tavora] ${line}`), library.moduleFilesFolder ?? defaultFilesRoot(userData)).catch((error: unknown) =>
      console.error("[tavora] moving the data of Discord and AI Usage failed", error),
    );
    // Half of a cloud copy may be in place: the Trash is emptied once the data can be trusted again.
    const expired = copySync.dataHeld ? [] : purgeExpired(library, new Date());
    const waits = panelsWait(moduleProblems);
    // A module that left Tavora for the catalog keeps its panels while it is not installed: they offer to install it.
    const workspaces = await savedData.loadWorkspace(Object.keys(library.workspaces), (id) => modules.has(id) || waits(id) || movedModule(id) !== undefined);
    // Missing or set aside (unreadable): panels it doesn't list may well be the user's, so the sweep below waits.
    const workspaceRead = existsSync(path.join(userData, WORKSPACE_FILE));
    settlePanelTypes(workspaces, panelTypesOf(modules));
    // Panels from before their owner was noted: the owner their panel state names, else their module's now (settleOwner).
    const stamps = new Map<string, string>();
    const panelStates = new PanelStateStore(path.join(userData, "panel-state"));
    for (const workspace of Object.values(workspaces.workspaces)) {
      for (const record of workspace.instances) {
        if (record.owner !== undefined) continue;
        const stamp = await panelStates.ownerOf(record.instanceId).catch(() => null);
        if (stamp) stamps.set(record.instanceId, stamp);
      }
    }
    const ownersNoted = noteOwners(workspaces, (moduleId) => modules.get(moduleId)?.owner, (instanceId) => stamps.get(instanceId));
    const { profile, saved: profileSaved } = await savedData.loadProfile();
    // Every data file is read, nothing has written one yet: one that was lost must not go up as empty.
    await copySync.checkDataFiles();
    const windowState = initialBounds(
      await savedData.loadWindow(),
      screen.getAllDisplays().map((display) => display.workArea),
      screen.getPrimaryDisplay().workArea,
    );
    await registerHostProtocol(
      options.rendererDir,
      {
        "game-icons": path.join(userData, "game-icons"),
        "steam-icons": path.join(userData, "steam-icons"),
        profile: path.join(userData, "profile"),
        [PICTURES_FOLDER]: path.join(userData, PICTURES_FOLDER),
      },
      options.devServer,
    );

    const grants = await GrantStore.load(userData);
    const connectionFile = new ConnectionFile(path.join(userData, "connection.json"));
    const connection = new ConnectionWatcher({ probe: connectionProbe(), store: connectionFile, initial: await connectionFile.load(), log: (message, error) => console.warn(`[tavora] ${message}`, error) });
    const systemInfo = new SystemMonitorThread({
      // Unpacked next to app.asar in the packaged app, like koffi which it loads (package.json's asarUnpack).
      start: () => new Worker(unpackedPath(path.join(__dirname, "system-info-worker.cjs"))),
      connection,
      trafficStore: new TrafficFile(path.join(userData, "traffic.json")),
      // Electron's CPU figure is already a share of the whole PC; its memory is in kilobytes.
      tavora: () => {
        const metrics = app.getAppMetrics();
        return { cpu: metrics.reduce((sum, item) => sum + item.cpu.percentCPUUsage, 0), memoryBytes: metrics.reduce((sum, item) => sum + item.memory.workingSetSize, 0) * 1024 };
      },
      log: (message, error) => console.warn(`[tavora] ${message}`, error),
    });
    const openTimes = new OpenTimes(path.join(userData, "open-times.json"));
    await openTimes.load();
    const emblem = await Host.readEmblem(options);

    const host = new Host(options, { encryptor, signIn, copySync, installed, safetyLists, official, grants, connection, systemInfo, openTimes, emblem, styles }, library, workspaces, profile, windowState, themes, themeProblems, themeHints, savedData);
    started = host;
    if (answeredEarly) host.keyStoreChanged();
    if (ownersNoted) host.workspaces.saveSoon();
    // What the user did while a cloud copy waited is safe in a backup, and this PC's data from before an older Tavora took
    // the copy up again: they hear where, in one message when it is both.
    const copyNotice = copySync.notice;
    if (copyNotice) host.notice = translate(host.language, copyNotice.key, copyNotice.params);
    host.openedAtStart = openedTimes(library);
    // Before any module opens, so none sees the pictures half moved.
    await host.files.moveFromOldDefault((line) => console.warn(`[tavora] ${line}`));
    await host.moduleLeftovers.refresh();
    host.syncConnection();
    await host.startOverlays();
    await host.moveAiUsagePanelData();
    await host.moveDiscordPanelData();
    // Native menus, dialogs and scrollbars follow the theme's mode.
    host.syncNativeTheme();
    await host.account.init();
    await host.publisherNames.load();
    await host.gameNames.load();
    void host.refreshPublisherNames();
    // Saves a crash left half done are put back, and old ones past what is kept go.
    void host.folderSaves.recover().then(() => host.pushStateSoon());
    void host.refreshSafetyLists();
    setInterval(() => void host.refreshSafetyLists(), SAFETY_REFRESH_MS).unref();
    // Which games Start game can start: looked up now, then once a minute while the window has the focus (and when it
    // gets it back), never from a state being built.
    void host.refreshStartable();
    setInterval(() => void host.refreshStartable(true), 60_000).unref();
    host.notesSeen.noteNew();
    // The system's light or dark setting changed (or Tavora's own native theme did, which applyTheme ignores).
    nativeTheme.on("updated", () => {
      if (host.library.followSystem) host.applyTheme();
    });
    // The id is made once and kept, so a new profile is written straight away.
    if (!profileSaved) host.saveProfile().catch(() => undefined); // logged by saveProfile
    // One whose files can't be deleted now (another program holds one) stays in Trash for the next start. First, so such
    // a workspace is counted below and keeps its browser storage and its panels' saved state (hunt 2026-11-25 A3).
    // No session is opened for them: their folders are removed just below, and an open one would hold them.
    await host.workspaceLibrary.deleteExpired(expired, { sessions: false });
    // Browser storage of workspaces that are gone, removed before any session opens it, and the saved state of panels
    // that are gone. What a lost library or workspace file may have listed is kept (holdLeftovers).
    const orphaned = await orphanedPartitions(userData, new Set(Object.keys(library.workspaces)));
    const livePanels = new Set(listedPanelIds(workspaces, (id) => library.workspaces[id] !== undefined));
    // The hidden panels that run with their game keep what they saved, for every game workspace and module that has one.
    for (const module of host.modules.values()) {
      if (!withGamePanelType(module.manifest)) continue;
      // Trashed game workspaces too: restoring one brings its panels back with what they saved.
      for (const entry of Object.values(library.workspaces)) if (entry.kind === "game") livePanels.add(withGameInstanceId(entry.id, module.manifest.id, module.owner));
    }
    const stalePanels = (await readdir(path.join(userData, "panel-state")).catch(() => [] as string[])).filter((name) => name.endsWith(".json") && !livePanels.has(name.slice(0, -".json".length))).map((name) => name.slice(0, -".json".length));
    const leftovers = { workspaces: new Set(orphaned.map((dir) => partitionWorkspace(dir)!)), panels: new Set(stalePanels) };
    const hold = await holdLeftovers(userData, libraryRead && workspaceRead, leftovers, { dataHeld: copySync.dataHeld, backups: holdBackups(userData), log: (line) => console.warn(`[tavora] ${line}`) }).catch((error: unknown) => {
      console.warn("[tavora] the sweep's hold failed; everything is kept this start", error);
      return { keep: leftovers, news: null };
    });
    const held = hold.keep;
    host.sweepHold = hold.news;
    for (const dir of orphaned) {
      if (held.workspaces.has(partitionWorkspace(dir)!)) continue;
      // One folder another program holds is left for the next start; it never stops this one.
      await rm(dir, { recursive: true, force: true }).catch((error: unknown) => console.warn(`[tavora] removing the browser storage ${path.basename(dir)} failed; tried again at the next start`, error));
    }
    await host.data.panelState.prune(new Set([...livePanels, ...held.panels]));
    // Version 0.2.0 saved Steam covers here; they were replaced by Steam's own icons.
    await rm(path.join(userData, "steam-art"), { recursive: true, force: true });
    if (expired.length) host.saveLibrary();

    host.screen = library.startup === "last-workspace" && library.lastWorkspaceId ? "workspace" : "welcome";
    host.registerIpc();
    await host.developmentFolders.watch();
    host.registerWindowEvents();
    host.window.once("ready-to-show", () => timings.record("startup", process.uptime() * 1000));
    // The last workspace's pages start loading with the window, and its first look already has the one loading cover.
    if (host.screen === "workspace") host.openCurrentWorkspace();
    await host.window.loadURL(options.devServer ?? `${HOST_SCHEME}://app/index.html`);
    // A first start (or the first with this setting) counts the running version as seen: no news card for it.
    if (library.seenVersion === null) {
      library.seenVersion = app.getVersion();
      host.saveLibrary();
    }
    host.syncGameWatcher();
    if (!host.gameWatcher.active) host.firstLookAtStart = false;
    host.gameOverlays.start();
    // The start or stop key works from the first moment, before anything changes.
    host.streaming.sync();
    void host.files.check();
    // Icons of games of game workspaces that have none yet are looked for quietly in the background.
    host.gameIcons.lookSoon();
    host.backupSoon();
    host.moduleCatalog.startChecks();
    if (options.accounts === true) void host.inbox.init();
    host.copySync.start();
    if (options.accounts === true) {
      void host.developerKeys.refresh();
      host.pairing.watch();
    }
    await host.startUpdates();
    return host;
  }

  /**
   * The built-in AI usage panel (before 0.16.10) kept its interval, style and last readings in
   * ai-usage.json. They go to the AI Usage module's settings shared by every workspace, once, without
   * replacing anything the module saved itself; then the file keeps only the accounts.
   */
  private async moveAiUsagePanelData(): Promise<void> {
    try {
      const legacy = await this.aiUsage.legacyPanelData();
      if (!legacy) return;
      const settings = this.data.appSettings(MOVED_MODULES_OWNER, AI_USAGE_MODULE_ID);
      if ((await settings.get("settings")) === null) await settings.set("settings", { refreshMinutes: legacy.refreshMinutes, style: legacy.style });
      if ((await settings.get("readings")) === null) await settings.set("readings", legacy.readings);
      await this.aiUsage.forgetLegacyPanelData();
    } catch (error) {
      console.error("[tavora] moving the AI usage panel's settings failed", error);
    }
  }

  /**
   * The built-in Discord panel (before 0.16.11) kept the channel to rejoin and the server each workspace
   * remembers next to the sign-in in discord.json (under `games`, as it was then). They go to the Discord module once,
   * without replacing anything the module saved itself: the channel to its settings shared by every workspace
   * (`last`), each workspace's server to its settings in that workspace (`server`). The sign-in stays.
   */
  private async moveDiscordPanelData(): Promise<void> {
    try {
      const legacy = await this.discord.legacyPanelData();
      if (!legacy) return;
      const settings = this.data.appSettings(MOVED_MODULES_OWNER, DISCORD_MODULE_ID);
      if (legacy.last && (await settings.get("last")) === null) await settings.set("last", { ...legacy.last });
      for (const [workspaceId, server] of Object.entries(legacy.games)) {
        if (!this.library.workspaces[workspaceId]) continue;
        const store = this.data.get(MOVED_MODULES_OWNER, DISCORD_MODULE_ID, workspaceId).settings;
        if ((await store.get("server")) === null) await store.set("server", { ...server });
      }
      await this.discord.forgetLegacyPanelData();
    } catch (error) {
      console.error("[tavora] moving the Discord panel's settings failed", error);
    }
  }

  /**
   * The daily copy of the user's data: a little after start so it never slows it, then whenever a new day began
   * (checked every BACKUP_CHECK_MS, as Tavora often runs for days) and a little after the PC wakes.
   */
  private backupSoon(): void {
    const backup = () => void this.backupNow().catch((error: unknown) => console.error("[tavora] backup failed", error));
    setTimeout(backup, 30_000).unref();
    setInterval(backup, BACKUP_CHECK_MS).unref();
    powerMonitor.on("resume", () => setTimeout(backup, 30_000).unref());
  }

  /** Today's snapshot, unless there is one already. */
  private async backupNow(): Promise<void> {
    // A daily copy of data that can't be trusted yet would push a good one out.
    if (this.copySync.dataHeld) return;
    await backupData({ userData: this.options.userData, moduleFiles: this.files.root(), log: (line) => console.log(`[tavora] ${line}`) });
  }

  /**
   * Quitting, once saved: today's snapshot when the newest is older than BACKUP_ON_QUIT_AFTER_MS, so a short run or one
   * over midnight still leaves one. Not while Restart now's installer waits.
   */
  async backupOnQuit(): Promise<void> {
    if (this.updates?.installing || !(await backupDueOnQuit(this.options.userData))) return;
    await this.backupNow();
  }

  /**
   * Starts looking for new versions of Tavora: right at start, every 5 minutes, and when the computer
   * wakes up. Only an installed app does this; updates come from the feed address built into the
   * installer. pnpm dev and other unpackaged runs never look on their own: there "Check now" in
   * Settings runs a made-up update (PreviewUpdater), so the marker and its steps can be tried.
   *
   * A downloaded version installs only when Tavora's signature checks out against the keys pinned in
   * update-keys.ts (update-signature.ts); a refused installer is deleted, and Tavora goes on with its version.
   * Every answer from the feed also has its second signature checked (update-freshness.ts), and enforced.
   */
  private async startUpdates(): Promise<void> {
    try {
      const updater: UpdaterLike = app.isPackaged
        ? ((await import("electron-updater")).autoUpdater as unknown as UpdaterLike)
        : new PreviewUpdater(app.getVersion(), { fail: process.env.TAVORA_FAKE_UPDATE_FAIL === "1" });
      const feed = app.isPackaged ? new FeedFreshnessCheck({ userData: this.options.userData, pinned: PINNED_UPDATE_KEYS }) : null;
      await feed?.load();
      this.updates = new UpdateManager({
        updater,
        verify: app.isPackaged
          ? (info) => checkDownloadedUpdate(info, PINNED_UPDATE_KEYS, app.getVersion(), feed ? (installer) => feed.check(info, installer) : undefined)
          : previewCheck(process.env.TAVORA_FAKE_UPDATE_UNSIGNED === "1"),
        ...(feed ? { checkFeed: (info: UpdateInfoLike) => feed.check(info) } : {}),
        enforceFeed: ENFORCE_FEED_FRESHNESS,
        // The checked installer is hashed again right before it runs, on Restart now and on quit.
        ...(app.isPackaged ? { rehash: sha512OfFileSync } : {}),
        // The refused installer goes, with its blockmaps (refused-update.ts).
        onRefused: (info) => removeRefusedInstaller(info, app.isPackaged),
        autoDownload: this.library.autoUpdate,
        onChange: () => this.pushState(),
        onDownloaded: (version) => {
          if (app.isPackaged && this.library.onlineSearch) void countAppUpdate({ baseUrl: serviceUrl(this.options.apiUrl) }, version);
        },
        log: (line) => this.logUpdate(line),
      });
      if (!app.isPackaged) return;
      // What electron-updater's own quit handler did (it is off): a checked version installs when Tavora quits.
      app.once("quit", (_event, exitCode) => this.updates?.installOnQuit(exitCode));
      this.updates.start();
      powerMonitor.on("resume", () => void this.updates?.check());
    } catch (error) {
      this.logUpdate(`updates are not available: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Modules that ship with Tavora, the development folders the user added, any test folders, and the user's own modules folder. */
  private static moduleSources(options: HostOptions, developmentFolders: string[]) {
    return { official: options.officialModuleDirs, development: developmentFolders, local: [...options.moduleDirs, userModulesDir(options)] };
  }

  /** The one step that finds the installed modules, at startup and on every reload. */
  private static loadModules(options: HostOptions, developmentFolders: string[], safety: SafetyLists, official: OfficialUpdates): Promise<InstalledModules> {
    return loadInstalledModules({ userData: options.userData, userModules: userModulesDir(options), sources: Host.moduleSources(options, developmentFolders), tavoraVersion: app.getVersion(), safety, official });
  }

  /** While the data can't be trusted (cloud-copy-sync.ts dataHeld), a module may only look gone: every panel waits. */
  private static heldProblem(options: HostOptions): ModuleProblem {
    return { folder: path.basename(userModulesDir(options)), path: userModulesDir(options), message: "a cloud copy is still being put in place", kind: "missing", official: true };
  }

  /** The panel may be shown in the game: its type says `inGame`, or the module without types does. */
  private canShowInGame(record: InstanceRecord): boolean {
    const type = this.modulePanels.typeOf(record);
    if (type) return type.inGame === true;
    const module = this.modules.get(record.moduleId);
    return type === null && module !== undefined && this.shown(module.manifest).inGame === true;
  }

  /** Opens one of Tavora's pages for module developers in the user's browser. The renderer names the page, never an address. */
  private openDeveloperLink(link: DeveloperLink): void {
    const url = Object.hasOwn(DEVELOPER_LINKS, link) ? DEVELOPER_LINKS[link] : undefined;
    if (url && !this.options.hidden) void shell.openExternal(url).catch((error: unknown) => console.error("[tavora]", error));
  }

  /** Opens one of Tavora's legal pages in the user's browser. The renderer names the page, never an address. */
  private openLegalPage(page: LegalPage): void {
    if (!this.options.hidden) void shell.openExternal(legalPageUrl(page, this.language)).catch((error: unknown) => console.error("[tavora]", error));
  }

  private openSupportPage(): void {
    if (!this.options.hidden) void shell.openExternal(SUPPORT_URL).catch((error: unknown) => console.error("[tavora]", error));
  }

  /** Opens Tavora's Discord in the browser or a new email to Tavora in the mail app. The renderer names which, never an address. */
  private openCommunity(via: CommunityLink): void {
    const url = Object.hasOwn(COMMUNITY_LINKS, via) ? COMMUNITY_LINKS[via] : undefined;
    if (url && !this.options.hidden) void shell.openExternal(url).catch((error: unknown) => console.error("[tavora]", error));
  }

  /** The third-party licences that ship with the app (scripts/licences.mjs writes them next to the main bundle at build time); null when missing. */
  private licences(): LicenceList | null {
    return (this.licenceList ??= readLicences(path.join(__dirname, "../licences/licences.json")));
  }

  /**
   * Asks the service for the newest signed safety lists (only while online features are on). A list
   * that blocks an installed module's zip stops it at once.
   */
  private async refreshSafetyLists(): Promise<void> {
    try {
      const rules = this.safetyLists.fileRules();
      if (await this.safetyLists.refresh()) {
        await this.modulePanels.reload();
        // New file rules: a panel that waited only on organizing they no longer allow starts now.
        if (this.safetyLists.fileRules() !== rules) this.modulePanels.startWaitingAll();
      }
    } catch (error) {
      console.warn("[tavora] safety lists", error);
    }
  }

  /** Asks for the developer names of the installed modules' keys (each at most once a day). Quietly: offline is fine. */
  private refreshPublisherNames(): Promise<void> {
    const keys = [...this.modules.values()].map((module) => publisherOf(module)).filter((key): key is string => key !== null);
    return this.publisherNames.refresh(keys).catch((error: unknown) => console.warn("[tavora] publisher names", error));
  }

  /** The workspaces, by id in the library, with a panel of this module. */
  private workspacesUsing(moduleId: string): string[] {
    return this.workspaces.workspacesUsing(moduleId).filter((workspaceId) => workspaceId in this.library.workspaces);
  }

  /** Removes a module's panels in every workspace; a slot left with nothing stays as an empty slot. */
  private removeModulePanels(moduleId: string): void {
    this.tooltips?.forgetModule(moduleId);
    for (const instanceId of this.workspaces.vacate(moduleId)) this.closeView(instanceId);
  }

  /** Takes a module out of the current workspace only: its panels close the same way, so the layout stays. Module data stays. */
  private removeModuleFromWorkspace(moduleId: string): void {
    const workspace = this.workspace;
    if (!workspace) return;
    for (const instanceId of this.workspaces.vacate(moduleId, workspace.id)) this.closeView(instanceId);
  }

  private static themeSources(options: HostOptions) {
    return { official: options.officialThemeDirs, local: [path.join(options.userData, "themes"), ...(options.themeDirs ?? [])] };
  }

  /** Tavora's own styles, then the user's own from the styles folder of their data folder, like themes. */
  private static styleSources(options: HostOptions) {
    return { official: options.officialStyleDirs ?? [], local: [path.join(options.userData, "styles")] };
  }

  /** The system's light or dark setting. */
  private static systemMode(options: HostOptions): "dark" | "light" {
    if (options.systemTheme) return options.systemTheme;
    // Only while the native theme follows the system does it say what the system says.
    nativeTheme.themeSource = "system";
    return nativeTheme.shouldUseDarkColors ? "dark" : "light";
  }

  /** Native menus, dialogs and scrollbars: left to the system while following it, else in the theme's mode. */
  private syncNativeTheme(): void {
    nativeTheme.themeSource = this.library.followSystem && !this.options.systemTheme ? "system" : this.appearance.host.mode;
  }

  /** Shows the theme the library names, in the host window, native controls and every open module. */
  private applyTheme(): void {
    this.appearance.refresh();
  }

  /** The appearance was worked out again (Appearance `applied`): a new theme goes to the window, its native views and every open panel. */
  private showTheme(changed: boolean): void {
    this.syncNativeTheme();
    if (!changed) return;
    const { host: next, panel } = this.appearance;
    this.window.setBackgroundColor(next.colors.background);
    this.frame.recolour();
    this.toastView.refresh();
    for (const view of this.nativePanels()) view.applyTheme(view instanceof ModuleView ? panel : next);
    this.applyCorners();
    this.panels.forgetStandIns();
    // Each keeps its font when it is the same (InsertedCss), so only a new font costs a swap; overlay pages hear a new one.
    setOverlayFont(next.font);
    this.gameOverlays?.refreshFonts();
    this.previews?.refreshFonts();
  }

  /** Rounds every open panel's view, and the cover, to the corners of the style now. */
  private applyCorners(): void {
    const corners = this.appearance.corners();
    for (const view of this.nativePanels()) view.setCorners(corners);
  }

  /** The text of Settings > Copy diagnostic info. */
  private async diagnosticReport(): Promise<string> {
    const log = await readFile(path.join(this.options.userData, "updates.log"), "utf8").catch(() => "");
    return buildReport({
      version: app.getVersion(),
      packaged: app.isPackaged,
      electron: process.versions.electron ?? "?",
      chrome: process.versions.chrome ?? "?",
      locale: app.getLocale(),
      workspaces: Object.keys(this.library.workspaces).length,
      panels: this.panels.size,
      updateLog: log.split("\n").filter(Boolean).slice(-30),
      errors: errorLog.recent(),
      timings: timings.summary(),
      uptimeSeconds: process.uptime(),
      folders: { home: os.homedir(), userData: this.options.userData },
    });
  }

  /** One line per update event in the app's data folder, to see what the updater did. */
  private logUpdate(line: string): void {
    console.log(`[tavora] ${line}`);
    try {
      // At once, so a line written while Tavora quits isn't lost.
      appendFileSync(path.join(this.options.userData, "updates.log"), `${new Date().toISOString()} ${line}\n`);
    } catch {
      // No log line; nothing depends on it.
    }
  }

  /** The workspace shown now, by id; null on Home. */
  private get workspaceId(): string | null {
    return this.screen === "workspace" ? this.library.lastWorkspaceId : null;
  }

  /** The workspace shown now, as its panels see it; null on Home. */
  private get workspace(): TavoraWorkspace | null {
    const id = this.workspaceId;
    const entry = id ? this.library.workspaces[id]! : null;
    return entry ? { id: entry.id, displayName: entry.name, kind: entry.kind } : null;
  }

  private records(workspaceId: string): InstanceRecord[] {
    return this.workspaces.panels(workspaceId);
  }


  // ── IPC ──────────────────────────────────────────────────────────────

  private registerIpc(): void {
    // Module side: the only messages a module renderer can send. Identity is
    // looked up from the sending webContents, never taken from the message.
    ipcMain.on("tavora:hello", (event: IpcMainEvent) => {
      const view = this.moduleByContents(event.sender.id);
      if (!view || !event.senderFrame || event.senderFrame.parent !== null) return;
      view.connect();
    });
    ipcMain.on("tavora:gesture", (event: IpcMainEvent, otherWay: unknown) => {
      if (event.senderFrame?.parent !== null) return;
      this.moduleByContents(event.sender.id)?.noteGesture(otherWay === true);
    });
    ipcMain.on("tavora:pointer",(event:IpcMainEvent,point:unknown)=>{
      if(event.senderFrame?.parent!==null)return;
      this.moduleByContents(event.sender.id)?.notePointer(point);
    });
    ipcMain.on("tavora:framed", (event: IpcMainEvent, requestId: unknown) => {
      if (event.senderFrame?.parent !== null) return;
      this.moduleByContents(event.sender.id)?.framed(requestId);
    });
    ipcMain.on("tavora:frame-seen", (event: IpcMainEvent, visibility: unknown) => {
      if (event.senderFrame?.parent !== null) return;
      this.moduleByContents(event.sender.id)?.frameSeen(visibility);
    });
    ipcMain.on("tavora:pong", (event: IpcMainEvent) => {
      if (event.senderFrame?.parent !== null) return;
      this.moduleByContents(event.sender.id)?.pong();
    });

    // Host UI side: only the host window's main frame may call these.
    const fromHost = (event: IpcMainInvokeEvent | IpcMainEvent) =>
      isHostSender(event, this.window.webContents.id);

    // The layer on the Overlay page's canvas reads the host's state (the theme and language), and nothing else.
    const layerPage = (event: IpcMainInvokeEvent | IpcMainEvent) => this.canvas?.kindOf(event.sender.id, event.senderFrame?.parent === null) === "layer";
    ipcMain.handle("host:get-state", (event) => (fromHost(event) || layerPage(event) ? this.viewState() : null));
    const handlers = this.actionHandlers();
    ipcMain.handle("host:action", async (event, raw: unknown): Promise<ActionResult> => {
      if (!fromHost(event)) return { ok: false, error: translate(this.language, "error.notAllowed") };
      const action = parseAction(raw);
      if (!action) return { ok: false, error: translate(this.language, "error.notUnderstood") };
      try {
        return await runAction(handlers, action);
      } catch (error) {
        if (error instanceof UserError) {
          return { ok: false, error: translate(this.language, error.key, error.params) };
        }
        console.error(`[tavora] ${action.type} failed`, error);
        return { ok: false, error: translate(this.language, "error.generic") };
      } finally {
        this.pushState();
      }
    });
    // The host page has saved what it still held (pageSaved).
    ipcMain.on("host:saved", (event, seq: unknown) => {
      if (!fromHost(event) || typeof seq !== "number") return;
      this.pageSaves.get(seq)?.();
    });
    // The Overlay page's two pieces: the page in the main window and the layer on the canvas.
    const layoutSender = (event: IpcMainInvokeEvent | IpcMainEvent) => (this.screen === "overlay" ? this.canvas?.kindOf(event.sender.id, event.senderFrame?.parent === null) : null) ?? null;
    ipcMain.handle("layout:get-state", (event) => (layoutSender(event) ? this.layout.view() : null));
    ipcMain.on("layout:message", (event, raw: unknown) => {
      const kind = layoutSender(event);
      const message = kind ? parseLayoutMessage(raw) : null;
      if (kind && message) this.layout.handle(message, kind === "shell");
    });
    ipcMain.on("layout:stills-shown", (event) => {
      if (layoutSender(event) === "shell") this.canvas?.stillsShown();
    });
    ipcMain.handle("host:get-discord", (event) => (fromHost(event) ? this.discord.view() : null));
    ipcMain.handle("host:get-ai-usage", (event) => (fromHost(event) ? this.aiUsage.view() : null));
    ipcMain.handle("host:get-connected-accounts", (event) => (fromHost(event) ? this.connectedAccounts.view() : null));
    ipcMain.handle("host:get-account", (event) => (fromHost(event) ? this.account.view() : null));
    ipcMain.handle("host:profile-ranks", (event) => (fromHost(event) ? this.moduleBoards.ranks() : null));
    ipcMain.handle("host:get-cloud-copy", (event) => (fromHost(event) ? this.copySync.view() : null));
    ipcMain.handle("host:get-developer-keys", (event) => (fromHost(event) ? this.developerKeys.view() : null));
    ipcMain.handle("host:get-publish", (event) => (fromHost(event) ? this.publisher.view() : null));
    ipcMain.handle("host:get-inbox", (event) => (fromHost(event) ? this.inbox.view() : null));
    ipcMain.handle("host:conversation", (event, id: unknown) => (fromHost(event) && typeof id === "string" ? this.inbox.conversation(id) : { status: "error", error: translate(this.language, "error.notUnderstood") }));
    ipcMain.handle("host:contact-draft", (event, moduleId: unknown) =>
      fromHost(event) && isModuleId(moduleId) ? this.inbox.contactDraft(moduleId) : { status: "error", error: translate(this.language, "error.notUnderstood") },
    );
    ipcMain.handle("host:get-pairing", (event) => (fromHost(event) ? this.pairing.view() : null));
    ipcMain.handle("host:module-notes", (event, moduleId: unknown) => {
      const module = fromHost(event) && typeof moduleId === "string" ? this.modules.get(moduleId) : undefined;
      return module ? installedNotes(this.moduleInfo.get(module.manifest.id)?.changelog ?? [], module.manifest.version) : [];
    });
    ipcMain.handle("host:search-catalog", (event, query: unknown) =>
      fromHost(event) && typeof query === "string" && query.length <= 100
        ? searchCatalog(this.library, query).map(({ id, name }) => ({ id, name }))
        : [],
    );
    ipcMain.handle("host:installed-games", async (event): Promise<InstalledGameView[]> => (fromHost(event) ? this.gameIcons.installedGames().catch(() => []) : []));
    ipcMain.handle("host:game-program", async (event, workspaceId: unknown): Promise<GameProgramView> => {
      const none: GameProgramView = { picked: null, found: null };
      return fromHost(event) && typeof workspaceId === "string" ? this.gameProgramView(workspaceId).catch(() => none) : none;
    });
    ipcMain.handle("host:game-covers", async (event, appids: unknown): Promise<Record<number, string | null>> =>
      fromHost(event) && Array.isArray(appids) && appids.length <= MAX_PICKER_COVERS && appids.every(isSteamAppId) ? this.gameIcons.covers(appids).catch(() => ({})) : {},
    );
    ipcMain.handle("host:licences", (event): LicenceList | null => (fromHost(event) ? this.licences() : null));
    // The first-run welcome's tiles: popular games the user does not have yet (one in Trash comes back when added).
    ipcMain.handle("host:popular-games", (event) =>
      fromHost(event)
        ? popularGames()
            .filter((game) => !isLive(this.library, game.id))
            .map(({ id, name }) => ({ id, name }))
        : [],
    );
    ipcMain.handle("host:search-online", async (event, query: unknown): Promise<OnlineSearchResult> => {
      if (!fromHost(event) || typeof query !== "string" || query.length > 100) return { status: "ok", games: [] };
      if (!this.library.onlineSearch) return { status: "off", games: [] };
      const result = await this.onlineSearch.search(query);
      // Games the user already has are not offered again; one in Trash is, and adding it brings that copy back.
      return { ...result, games: result.games.filter((game) => !isLive(this.library, game.id)) };
    });
    ipcMain.handle("host:browse-catalog", async (event, target?: unknown): Promise<CatalogListResult> => (fromHost(event) ? this.moduleCatalog.browse(target) : { status: "unreachable" }));
    ipcMain.handle("host:catalog-for-games", async (event): Promise<CatalogListResult> => (fromHost(event) ? this.moduleCatalog.forGames() : { status: "unreachable" }));
    ipcMain.handle("host:catalog-page", async (event, moduleId: unknown): Promise<CatalogPageResult> =>
      fromHost(event) && isModuleId(moduleId) ? this.moduleCatalog.page(moduleId) : { status: "gone" },
    );
    ipcMain.handle("host:module-page", async (event, moduleId: unknown): Promise<ModulePageResult> =>
      fromHost(event) && isModuleId(moduleId) ? this.moduleCatalog.installedPage(moduleId) : { status: "gone" },
    );
    ipcMain.handle("host:catalog-reviews", async (event, moduleId: unknown): Promise<CatalogReviewsResult> =>
      fromHost(event) && isModuleId(moduleId) ? this.moduleCatalog.reviews(moduleId) : { status: "gone" },
    );
    ipcMain.handle("host:releases", async (event, copies: unknown): Promise<Releases | null> => (fromHost(event) ? this.moduleCatalog.releases(copies) : null));
    ipcMain.handle("host:catalog-icon", async (event, moduleId: unknown): Promise<string | null> => (fromHost(event) && isModuleId(moduleId) ? this.moduleCatalog.icon(moduleId) : null));
    ipcMain.handle("host:stream-deck-pictures", (event, device: unknown): Record<string, string> =>
      fromHost(event) && STREAM_DECK_OFFERED && typeof device === "string" && device.length <= 128 ? (this.streamDeck?.pictures(device) ?? {}) : {},
    );
    ipcMain.handle("host:steam-library", async (event, profile: unknown): Promise<SteamLibraryResult> => {
      if (!fromHost(event) || typeof profile !== "string") return { status: "error", error: translate(this.language, "error.notUnderstood") };
      if (!this.library.onlineSearch) return { status: "error", error: translate(this.language, "error.onlineOff") };
      const result = await fetchSteamLibrary({ baseUrl: serviceUrl(this.options.apiUrl), language: this.language }, profile);
      if (result.status !== "ok") return result;
      // Kept for sharing icons without adding the games: only games the service listed can be offered.
      this.gameIcons.steamLookedUp(result.games);
      return steamLibraryView(this.library, result.games);
    });
    ipcMain.handle("host:steam-share-icons", async (event, appids: unknown): Promise<SteamShareResult> => {
      if (!fromHost(event) || !Array.isArray(appids) || appids.length > MAX_IMPORT_GAMES || !appids.every(isSteamAppId)) {
        return { status: "error", error: translate(this.language, "error.notUnderstood") };
      }
      return this.gameIcons.steamShareIcons(appids);
    });
    ipcMain.on("host:panel-bounds", (event, bounds: unknown) => {
      if (fromHost(event)) {
        if (timingLog && this.panels.opening) this.openingPlacedAt ??= performance.now();
        this.panels.place(bounds);
        this.panelDialogs.openPending();
      }
    });
    ipcMain.on("host:workspace-bounds", (event, bounds: unknown) => {
      if (fromHost(event)) this.cover.setBounds(this.windowRect(bounds));
    });
    ipcMain.handle("host:panel-overflow", async (event, ids: unknown, since: unknown): Promise<Record<string, PanelOverflow>> => {
      if (!fromHost(event) || !Array.isArray(ids) || ids.length > LAYOUT_LIMITS.panels || !ids.every((id) => typeof id === "string" && INSTANCE_ID.test(id))) return {};
      // A panel that is not on screen has nothing to fit; a page that did not answer is left out.
      const entries = await Promise.all(
        (ids as string[]).map(async (id) => {
          const adapter = this.panels.get(id);
          return [id, adapter && this.panels.isPlaced(id) ? await panelOverflow(adapter.webContentsId, since === true ? "since" : "now") : { x: 0, y: 0 }] as const;
        }),
      );
      return Object.fromEntries(entries.filter((entry): entry is readonly [string, PanelOverflow] => entry[1] !== null));
    });
    ipcMain.on("host:toasts", (event, items: unknown) => {
      if (!fromHost(event)) return;
      this.toastView.sync(items);
      // A host page that was loaded again learns here that it still has to show the toasts itself.
      if (this.toastsFallback) event.sender.send("host:toasts-fallback", true);
    });
    ipcMain.on("host:overlay", (event, open: unknown, only: unknown, seq: unknown) => {
      if (!fromHost(event) || typeof open !== "boolean") return;
      // Only these panels step aside (a menu or hint lies over them); none named: every panel.
      const ids = Array.isArray(only) && only.length <= LAYOUT_LIMITS.panels && only.every((id) => typeof id === "string" && INSTANCE_ID.test(id)) ? (only as string[]) : undefined;
      this.panelDialogs.popups(open, ids, typeof seq === "number" && Number.isSafeInteger(seq) ? seq : 0);
    });
    ipcMain.on("host:overlay-prepare", (event, near: unknown) => {
      if (!fromHost(event)) return;
      // Where the menu or hint will open, to picture only the panels it could reach; none given (or not a place): every panel.
      this.panelDialogs.preparePopups(this.windowRect(near) ?? undefined);
    });
    ipcMain.on("host:frozen-shown", (event) => {
      if (fromHost(event)) this.frozenShown?.();
    });
    ipcMain.on("host:dialog-covered", (event, covered: unknown) => {
      if (fromHost(event) && typeof covered === "boolean") this.panels.coverDialog(covered);
    });
    ipcMain.on("host:dimmed", (event, dimmed: unknown) => {
      if (fromHost(event) && typeof dimmed === "boolean") this.frame.dim(dimmed);
    });
    ipcMain.on("host:buttons-background", (event, color: unknown) => {
      if (fromHost(event)) this.frame.setButtonsBackground(color);
    });
    ipcMain.on("host:module-menu-answer", (event, answer: unknown) => {
      if (fromHost(event)) this.panelDialogs.answerMenu(answer);
    });
    ipcMain.on("host:panel-dialog-bounds", (event, raw: unknown) => {
      if (fromHost(event)) this.panels.placeDialog(raw);
    });
    ipcMain.on("host:panel-dialog-shown", (event, instanceId: unknown) => {
      if (fromHost(event) && typeof instanceId === "string") this.panels.showDialog(instanceId);
    });
    ipcMain.on("host:panel-dialog-close", (event) => {
      if (fromHost(event)) this.panels.closeDialog();
    });
  }

  /** Tells the host page and every module panel (those not over the game) whether the window is behind another program now. */
  private setWindowBehind(behind: boolean): void {
    if (this.window.isDestroyed() || behind === this.windowBehind) return;
    this.windowBehind = behind;
    this.window.webContents.send("host:window-behind", behind);
    this.toastView.setBehind(behind);
    for (const view of this.moduleViews()) view.setWindowBehind(behind);
  }

  private registerWindowEvents(): void {
    this.window.on("resize", () => this.frame.saveSoon());
    this.window.on("move", () => this.frame.saveSoon());
    this.window.on("close", (event) => {
      this.frame.save();
      // Closing keeps Tavora running in the tray, so it still sees games, shows overlays and hears hotkeys. Quitting
      // (the tray's Quit, an update, Windows signing out) closes it for real.
      if (!this.quitting && this.tray && closeActionOf(this.library) === "tray") {
        event.preventDefault();
        this.hideToTray();
        return;
      }
      // The panels write what was typed just before first (Alt+F4 right after typing); the window closes once their pages have.
      if (this.panelPages.step !== "closed") {
        event.preventDefault();
        if (this.panelPages.step === "running") void Promise.all([this.pageSaved(), this.closePanelPages()]).then(() => !this.window.isDestroyed() && this.window.close());
        return;
      }
      // The last changes go to the cloud copy first; the window closes once they are up.
      if (this.copySync.holdClose(() => this.window.close())) event.preventDefault();
    });
    const hidden = (value: boolean) => () => {
      this.windowHidden = value;
      this.toastView.setHidden(value);
      this.panels.applyBounds();
    };
    // The host page crashed or ran out of memory: it loads again once. A second crash within a minute loads
    // the error screen instead (?crashed=, see renderer/main.ts), so a page that keeps crashing isn't a loop.
    let lastCrash = 0;
    this.window.webContents.on("render-process-gone", (_event, details) => {
      if (details.reason === "clean-exit" || this.window.isDestroyed()) return;
      recordCrash({ type: "host page", reason: details.reason, exitCode: details.exitCode });
      const page = new URL(this.options.devServer ?? `${HOST_SCHEME}://app/index.html`);
      if (Date.now() - lastCrash < 60_000) page.searchParams.set("crashed", `${details.reason} (exit code ${details.exitCode})`);
      lastCrash = Date.now();
      void this.window.loadURL(page.href);
    });
    // Behind the game, the window is not hidden and its panels keep running; but nobody sees a toast counting down.
    this.window.on("blur", () => this.setWindowBehind(true));
    this.window.on("focus", () => {
      this.setWindowBehind(false);
      // Start game's buttons catch up with what was installed or removed meanwhile.
      if (Date.now() - (this.installedForFolders?.at ?? 0) > 60_000) void this.refreshStartable();
      // Back from freeing up space, say: saves that failed are tried again at once.
      if (this.saveFailing) void this.savedData.flush().catch((error: unknown) => console.error("[tavora]", error));
      // Startup apps may have been switched in Task Manager or Windows Settings meanwhile.
      const mode = this.startEntry.get();
      if (mode !== this.startMode) {
        this.startMode = mode;
        this.pushState();
      }
    });
    this.window.webContents.on("did-finish-load", () => {
      if (this.windowBehind) this.window.webContents.send("host:window-behind", true);
    });
    // Dragging the window's edge: the views can't keep up with the page's layout, so the host UI has them step aside
    // meanwhile, as for a split being dragged. Windows and macOS say when it ends; the timer is for a drag they never end.
    let resizing = false;
    let resizeEnd: ReturnType<typeof setTimeout> | undefined;
    const setResizing = (on: boolean) => {
      clearTimeout(resizeEnd);
      resizeEnd = on ? setTimeout(() => setResizing(false), WINDOW_RESIZE_END_MS) : undefined;
      // The host UI hears only a change, not every move.
      if (on === resizing) return;
      resizing = on;
      if (!this.window.isDestroyed()) this.window.webContents.send("host:window-resizing", on);
    };
    this.window.on("will-resize", () => setResizing(true));
    this.window.on("resized", () => setResizing(false));
    this.window.on("minimize", hidden(true));
    this.window.on("hide", hidden(true));
    this.window.on("restore", hidden(false));
    this.window.on("show", hidden(false));
    this.window.on("closed", () => {
      this.windowClosed = true;
      this.tray?.dispose();
      this.tray = null;
      // The overlay windows (and the keys for arranging) go with the main window; they would keep Tavora running.
      this.closeOverlayWindows();
      void this.gameOverlays.shutdown().catch((error: unknown) => console.error("[tavora]", error));
      void this.closePanelPages();
      // Their pages are closing with the rest (closePanelPages waits for them); nothing runs with a game any more.
      this.withGame.clear();
      onUnreadableFileKept(null);
      onSealedFileHeld(null);
      this.cover.dispose();
      this.toastView.dispose();
      this.discord.dispose();
      this.systemInfo.dispose();
      this.connection.dispose();
      this.media.dispose();
      this.gameWatcher.stop();
      // The development folders' watchers (a later watch() starts them again; nothing does once the window is gone).
      this.developmentFolders.close();
      this.copySync.dispose();
      this.pairing.dispose();
      this.moduleCatalog.stopChecks();
      this.inbox.dispose();
      this.officialPublishing.quit();
    });
  }

  private modulePublisher(): ModulePublisher {
    const linked = () => (this.account.view().publisherKeys ?? []).map((key) => key.fingerprint);
    return new ModulePublisher({
      key: (prefer) => this.developerKeys.keyFor(linked(), prefer),
      account: {
        prefixes: () => this.account.view().prefixes,
        developerName: () => this.account.view().developer?.name ?? null,
        checkPrefix: (prefix) => this.account.checkPrefix(prefix),
        upload: (key, zip) => this.account.uploadModule(key, zip),
      },
      listed: async (id) => {
        try {
          const { entry } = await this.catalog.details(id);
          return { version: entry.version, owner: entry.owner };
        } catch (error) {
          if (error instanceof UserError && error.key === "error.catalogNotListed") return null;
          throw error;
        }
      },
      // The installer's checks as if nothing were installed: the module itself is loaded from its project.
      check: async (zip) => {
        await checkZipData(zip, { userData: this.options.userData, userModules: path.join(this.options.userData, "publish-check"), modules: new Map(), tavoraVersion: app.getVersion(), safety: this.safetyLists });
      },
      icon: (id) => this.moduleInfo.get(id)?.icon ?? null,
      translate: (error) => translate(this.language, error.key, error.params),
      onChange: (view) => {
        if (!this.window.isDestroyed()) this.window.webContents.send("host:publish", view);
      },
    });
  }

  /**
   * Take back this version (Settings > Developer): the catalog's listing is read again here, and only while it still is
   * the version the developer saw is it taken back, by its hash, with the account's sign-in. The catalog checks the
   * account holds the module's key, and serves the version before it from then on.
   */
  private async takeBackVersion(moduleId: string, version: string, reason: string | null): Promise<void> {
    if (!this.library.onlineSearch) throw new UserError("error.catalogOff");
    const { entry } = await this.catalog.details(moduleId);
    if (entry.version !== version) throw new UserError("takeBack.error.changed");
    // Counted as the catalog counts it: characters (code points) of one line, trimmed.
    const text = reason?.replace(/\s+/g, " ").trim() || null;
    if (text && [...text].length > MAX_TAKE_BACK_REASON) throw new UserError("takeBack.error.reason");
    await this.account.pullVersion(entry.zip.sha256, text);
  }

  /** The project folder a dev module was loaded from, for Publish and Save as zip. */
  private projectOf(moduleId: string): string {
    const project = this.modules.get(moduleId)?.developmentProject;
    if (!project) throw new UserError("publish.error.noProject");
    return project;
  }

  /** Packs a dev module signed with a kept key and saves the zip where the developer picks, its name suggested. */
  private async saveModuleZip(moduleId: string): Promise<string | undefined> {
    const { manifest, zip } = await this.publisher.pack(this.projectOf(moduleId));
    return this.fileDialogs.saveOwn("module-zip", { kind: "zip", name: `${manifest.id}-${manifest.version}`, data: zip });
  }

  /** How the window is now, so a restart under `pnpm dev` brings it back the same way. */
  windowLook(): WindowStart {
    return windowLook(this.window);
  }

  /**
   * `pnpm dev` rebuilt a module in the repo (modules/, examples/): its open panels load the new build, the way a
   * development folder's do, instead of Tavora restarting. A module that had not loaded is looked for again.
   */
  async moduleBuilt(dir: string): Promise<void> {
    await this.developmentFolders.built(dir);
  }

  /** The tray's icon and menu (app-tray.ts). */
  private createTray(): AppTray {
    const say = (key: MessageKey, params?: Record<string, string>) => translate(this.language, key, params);
    const labels = (): TrayLabels => ({
      tooltip: "Tavora",
      open: say("tray.open"),
      switchTo: (game) => say("tray.switchTo", { game }),
      checkUpdates: say("tray.checkUpdates"),
      quit: say("tray.quit"),
    });
    return new AppTray(this.options.icon, labels, {
      open: () => this.showWindow(),
      runningGame: () => {
        const id = this.running.filter((running) => isLive(this.library, running)).at(-1);
        return id ? { id, name: this.library.workspaces[id]!.name } : null;
      },
      switchTo: (workspaceId) => {
        this.showWindow();
        this.openWorkspaceQuietly(workspaceId);
      },
      checkUpdates: app.isPackaged
        ? () => {
            this.openSetting("check-updates");
            void this.updates?.check().catch((error: unknown) => console.error("[tavora] checking for updates failed", error));
          }
        : null,
      quit: () => app.quit(),
    });
  }

  /** Closing the window with "Keep in tray" on: it hides, and the first time Windows says where Tavora went. */
  private hideToTray(): void {
    this.window.hide();
    if (trayNoticeShown(this.library) || !Notification.isSupported()) return;
    setTrayNoticeShown(this.library);
    this.saveLibrary();
    // Kept until clicked or closed: a notice nothing refers to may be collected, and its click would do nothing.
    const notice = new Notification({ title: translate(this.language, "tray.notice.title"), body: translate(this.language, "tray.notice.body"), silent: true });
    this.trayNotice = notice;
    notice.on("click", () => this.openSetting("close-action"));
    notice.on("close", () => (this.trayNotice = null));
    notice.show();
  }

  /** Brings the window up on a setting of Settings (the search's way there). */
  private openSetting(setting: string): void {
    this.showWindow();
    if (!this.window.isDestroyed()) this.window.webContents.send("host:shortcut", `setting:${setting}`);
  }

  /** Shows the window in front: from the tray, a second start of Tavora, or a question that came from outside it (the pack command's sign request). */
  showWindow(): void {
    if (this.window.isDestroyed()) return;
    if (this.window.isMinimized()) this.window.restore();
    if (!this.window.isVisible()) this.window.show();
    this.window.focus();
  }

  // ── Actions ──────────────────────────────────────────────────────────

  /** What each action does; actions that change the library save it after. */
  private actionHandlers(): ActionHandlers {
    const saved =
      <A>(change: (action: A) => unknown) =>
      async (action: A): Promise<void> => {
        await change(action);
        this.saveLibrary();
      };
    const pageSite = (instanceId: string) => {
      const panel = this.browser(instanceId);
      // While the panel asks, the address it shows is the one asked about, not a page of the panel's.
      if (panel.asking) throw new LibraryError("error.browserAsking");
      const site = siteOfUrl(panel.state.url);
      if (!site) throw new LibraryError("error.openPageFirst");
      return site;
    };
    return {
      // Answers to questions on screen
      "show-welcome": () => this.showScreen("welcome"),
      "link-choice": (action) => this.chooseLink(action.choice),
      "navigation-choice": (action) => this.chooseNavigation(action.choice),
      "game-switch": (action) => this.chooseGameSwitch(action.choice),

      // App
      "module-files-change": () => this.files.change(),
      "module-files-reset": () => this.files.reset(),
      "module-files-open": () => this.files.open(),
      restart: () => this.options.restart(),
      "download-update": () => this.updates?.download(),
      "check-for-updates": () => {
        if (!this.updates) throw new LibraryError("error.updatesDev");
        return this.updates.check();
      },
      "restart-to-update": () => this.updates?.restartNow(),
      "record-timing": (action) => {
        timings.record(action.name, action.ms);
      },
      "copy-diagnostics": async () => {
        clipboard.writeText(await this.diagnosticReport());
      },
      "retry-saves": () => void this.savedData.flush().catch((error: unknown) => console.error("[tavora]", error)),
      "open-storage-settings": async () => {
        if (!this.options.hidden) await shell.openExternal("ms-settings:storagesense");
      },
      "open-backups": async () => {
        const dir = backupsDir(this.options.userData);
        await mkdir(dir, { recursive: true });
        const problem = await shell.openPath(dir);
        if (problem) throw new LibraryError("error.openFolder", { problem });
      },

      // Library
      "open-workspace": (action) => this.openWorkspace(action.workspaceId),
      // Answers with the new workspace's id, or says it was there already or came back from Trash.
      "add-workspace": (action) => this.workspaceLibrary.add(action),
      "rename-workspace": saved((action) => renameWorkspace(this.library, action.workspaceId, action.name)),
      "set-workspace-label": saved((action) => this.gameIcons.choose(action.workspaceId, { kind: "label", label: action.label })),
      "choose-workspace-image": saved((action) => this.workspaceLibrary.chooseImage(action.workspaceId)),
      "use-original-icon": saved((action) => this.gameIcons.choose(action.workspaceId, { kind: "original" })),
      "set-workspace-service": saved((action) => this.gameIcons.choose(action.workspaceId, { kind: "service", service: action.service })),
      "set-logo-look": saved((action) => setLogoLook(this.library, action.look)),
      "pick-game-program": saved((action) => this.pickGameProgram(action.workspaceId)),
      "start-game": (action) => this.startGame(action.workspaceId),
      "clear-game-program": saved((action) => {
        this.gameWorkspace(action.workspaceId);
        setGameProgram(this.library, action.workspaceId, null);
        this.gameWatcher.programChanged(action.workspaceId);
      }),
      "share-icons": (action) => this.gameIcons.share(action.workspaceIds),
      "share-steam-icons": (action) => this.gameIcons.shareSteam(action.appids),
      "import-steam-games": (action) => this.workspaceLibrary.importSteam(action.games),
      // Answers with the token that puts it back (undo-delete).
      "trash-workspace": (action) => this.workspaceLibrary.trash([action.workspaceId], true),
      "restore-workspace": saved((action) => this.workspaceLibrary.restore([action.workspaceId], true)),
      "delete-workspace": saved((action) => this.workspaceLibrary.delete([action.workspaceId], true)),
      // Many at once: workspaces already gone are skipped, so a list the screen showed a moment ago still works.
      "trash-workspaces": (action) => this.workspaceLibrary.trash(action.workspaceIds, false),
      "restore-workspaces": saved((action) => this.workspaceLibrary.restore(action.workspaceIds, false)),
      "delete-workspaces": saved((action) => this.workspaceLibrary.delete(action.workspaceIds, false)),
      favorite: saved((action) => placeFavorite(this.library, action.workspaceId, action.index)),
      unfavorite: saved((action) => removeFavorite(this.library, action.workspaceId)),
      "move-workspace": saved((action) => moveWorkspace(this.library, action.workspaceId, action)),
      "create-folder": (action) => {
        const id = createFolder(this.library, action.name, action.workspaceIds.filter((id) => isLive(this.library, id)));
        this.saveLibrary();
        return id;
      },
      "rename-folder": saved((action) => renameFolder(this.library, action.folderId, action.name)),
      "set-folder-label": saved((action) => setFolderLabel(this.library, action.folderId, action.label)),
      "delete-folder": (action) => {
        const removed = deleteFolder(this.library, action.folderId);
        this.saveLibrary();
        return this.undos.keep(() => {
          if (!undeleteFolder(this.library, removed)) throw new UndoGoneError();
          this.saveLibrary();
        });
      },
      // Undo of a delete above (or of a layout's): the token it answered with. Forget: the toast went, the delete stays.
      "undo-delete": (action) => this.undos.undo(action.token),
      "undo-forget": (action) => this.undos.forget(action.token),
      "move-folder": saved((action) => moveFolder(this.library, action.folderId, action.index)),

      // Settings
      "set-sort": saved((action) => {
        this.library.sort = action.sort;
      }),
      "set-close-action": saved((action) => {
        setCloseAction(this.library, action.closeAction);
      }),
      "set-start-with-windows": (action) => {
        this.startEntry.set(action.mode);
        this.startMode = this.startEntry.get();
        // Windows refused to write it: the switch shows what is really there.
        if (this.startMode !== action.mode) throw new LibraryError("error.startWithWindows");
      },
      "set-startup": saved((action) => {
        this.library.startup = action.startup;
      }),
      "set-game-start": saved((action) => {
        this.library.gameStart = action.gameStart;
        if (action.gameStart !== "ask") this.questions.cancelKind("gameSwitch");
        this.syncGameWatcher();
        // Game overlays may have kept the watcher looking while this was off: take the games running now as already running.
        if (this.gameWatcher.active) this.gamesRunning(this.gameWatcher.runningNow, true);
      }),
      "set-game-end": saved((action) => {
        if (action.workspaceId !== null && !(isLive(this.library, action.workspaceId) && this.library.workspaces[action.workspaceId]!.kind === "personal")) {
          throw new LibraryError("error.workspaceGone");
        }
        this.library.gameEndWorkspaceId = action.workspaceId;
      }),
      "set-grayscale-text": saved((action) => {
        this.library.grayscaleText = action.enabled;
      }),
      "set-online-search": saved((action) => {
        this.library.onlineSearch = action.enabled;
        // Turned on: games without an icon may find one on the service, and the share list can be built.
        if (action.enabled) this.gameIcons.lookSoon();
        if (action.enabled) void this.refreshSafetyLists();
      }),
      "set-auto-update": saved((action) => {
        this.library.autoUpdate = action.enabled;
        this.updates?.setAutoDownload(action.enabled);
      }),
      "set-auto-update-modules": saved((action) => {
        this.library.autoUpdateModules = action.enabled;
        // Turned on: updates that were only found so far install now.
        if (action.enabled) void this.moduleCatalog.checkUpdates();
      }),
      "set-new-modules": (action) => this.moduleCatalog.setNewModules(action.enabled),
      "set-steam-icons": saved((action) => {
        this.library.steamIcons = action.enabled;
        if (action.enabled) this.gameIcons.lookSoon();
      }),
      "set-module-icons": saved((action) => {
        this.library.moduleIcons = action.enabled;
      }),
      // The kit's TabStrip in every open panel follows it: the setting goes out with the theme.
      "set-tab-overflow": saved((action) => {
        this.library.tabOverflow = action.mode;
        this.applyTheme();
      }),
      "set-panel-style": saved((action) => {
        this.library.panelStyle = action.style;
        this.applyCorners();
      }),
      // Every open panel moves its toasts at once: the position goes out with the theme.
      "set-toasts": saved((action) => {
        this.library.toasts = action.position;
        this.applyTheme();
      }),
      "set-stream-overlays": (action) => this.streaming.setOverlays(action.enabled),
      "set-stream-deck": (action) => this.streamDeck?.setEnabled(action.enabled),
      "set-stream-deck-profiles": (action) => this.streamDeck?.setProfileSwitch(action.enabled),
      "stream-deck-assign": (action) => {
        let parsed: unknown = null;
        try {
          parsed = action.action === null ? null : JSON.parse(action.action);
        } catch {
          return;
        }
        const deckAction = parsed === null ? null : readAction(parsed);
        if (parsed !== null && !deckAction) return;
        // A game is one of the library's workspaces.
        if (action.game !== null && !Object.hasOwn(this.library.workspaces, action.game)) return;
        this.streamDeck?.assign(action.keyId, action.game, deckAction);
      },
      "stream-deck-forget": (action) => this.streamDeck?.forget((key) => key.id === action.keyId),
      // A click always gets an answer: asked, or why nothing happened.
      "stream-deck-use-profile": (action) => {
        const asked = this.streamDeck?.useProfile(action.device) ?? false;
        this.notice = translate(this.language, asked ? "streamDeck.useProfileAsked" : "streamDeck.useProfileFailed");
        this.pushStateSoon();
      },
      "set-game-overlays": saved((action) => {
        this.library.gameOverlays = action.enabled;
        // Off closes every overlay, the veil and the panels in the layer at once.
        this.gameOverlays.tick();
        this.syncGameWatcher();
      }),
      "set-overlays-stay": saved((action) => {
        this.library.overlaysStay = action.enabled;
        this.gameOverlays.tick();
      }),
      "set-overlay-sidebar": saved((action) => {
        this.library.overlaySidebar = action.side;
      }),
      "leave-overlay-page": () => this.leaveOverlayPage(),
      "open-overlay-page": (action) => this.showOverlayPage(action.setup ?? null),
      "add-game-overlay": (action) => this.addGameSetup(action.workspaceId),
      "remove-game-setup": (action) => this.removeGameSetup(action.workspaceId),
      "set-game-overlays-hidden": (action) => this.setOverlaysHidden(action.hidden),
      "preview-overlay": (action) => {
        const { owner, moduleId, workspaceId, key } = action;
        // Only an overlay the user has: a game overlay, or an OBS link.
        const subject = { owner, moduleId, workspaceId, key };
        if (!this.gameOverlays.has(subject) && !this.streaming.overlayStore.peek(subject)) return;
        this.previews.show(subject);
      },
      "set-game-overlay": (action) => {
        const { setup, owner, moduleId, workspaceId, key, mode, opacity } = action;
        this.gameOverlays.update({ owner, moduleId, workspaceId, key }, { ...(mode ? { mode } : {}), ...(opacity ? { opacity } : {}) }, setup);
      },
      "set-panel-view": (action) => {
        const { setup, instanceId, mode, opacity } = action;
        this.gameOverlays.updatePanelView(instanceId, { ...(mode ? { mode } : {}), ...(opacity ? { opacity } : {}) }, setup);
      },
      "remove-game-overlay": ({ setup, owner, moduleId, workspaceId, key }) => this.gameOverlays.remove({ owner, moduleId, workspaceId, key }, setup),
      "set-overlay-key": (action) => {
        const { workspaceId, owner, moduleId, key } = action;
        this.askOverlayKey(owner !== undefined && moduleId !== undefined && workspaceId !== undefined && key !== undefined ? { owner, moduleId, workspaceId, key } : null);
      },
      "set-overlays-start-key": () => {
        const binding = startStopBinding();
        const names = this.gameOverlays.dialogNames(binding);
        void this.streaming.askOverlayKey(binding, names.label, { module: names.module, action: names.action });
      },
      "set-overlay-port": (action) => this.streaming.setPort(action.port),
      "reset-overlay-links": () => this.streaming.resetLinks(),
      "hotkey-answer": (action) => this.streaming.answer(action.id, action.choice, action.accelerator),
      // This, remove-overlay-picture and remove-profile-picture answer with the token that puts it back (undo-delete).
      "remove-hotkey": (action) => this.keepUndo(this.streaming.removeHotkey(action)),
      "remove-overlay-picture": async () => this.keepUndo(await this.layout.removePicture()),
      "connector-answer": (action) => this.connectorQuestions.answer(action.id, action.allow),
      "leaderboard-answer": (action) => this.panelQuestions.answerLeaderboard(action.id, action.allow),
      "set-language": saved((action) => {
        this.library.language = action.language;
        this.toastView.refresh();
        for (const view of this.nativePanels()) view.applyLanguage(this.language);
      }),
      "set-profile-ranks": saved((action) => {
        this.library.profileRanks = { hidden: action.hidden ?? this.library.profileRanks.hidden, period: action.period ?? this.library.profileRanks.period };
      }),
      "set-profile-banner": saved((action) => {
        this.library.profileBanner = action.banner;
      }),
      "set-steam-profile": saved((action) => {
        this.library.steamProfile = action.profile;
      }),
      "set-onboarded": saved((action) => {
        this.library.onboarded = action.done;
      }),
      "set-makes-modules": saved((action) => {
        this.library.makesModules = action.on;
      }),
      // The user saw what's new in this version (Home's card); always the running version, never one the page names.
      "see-version": saved(() => {
        this.library.seenVersion = app.getVersion();
      }),
      "set-rail": saved((action) => setRail(this.library, action)),

      // Appearance
      "set-theme": saved((action) => this.appearance.choose(action)),
      "set-appearance-mode": saved((action) => this.appearance.choose(action)),
      "set-radius": saved((action) => this.appearance.choose(action)),
      "set-font": saved((action) => this.appearance.choose(action)),
      "set-style": saved((action) => this.appearance.choose(action)),
      "reset-theme": saved((action) => this.appearance.choose(action)),
      "reload-themes": () => this.appearance.reload(),
      "open-themes-folder": () => this.appearance.openFolder("theme"),
      "create-starter-theme": () => this.appearance.createStarter("theme"),
      // Themes and styles load together, so one Reload finds both.
      "reload-styles": () => this.appearance.reload(),
      "open-styles-folder": () => this.appearance.openFolder("style"),
      "create-starter-style": () => this.appearance.createStarter("style"),

      // Profile
      // Resolves once it is on disk, so the host UI can say "Saved"; the account gets it after.
      "save-profile": (action) => this.userProfile.rename(action.name, action.initials),
      "set-profile-picture": (action) => this.userProfile.setPicture(action.png),
      "remove-profile-picture": async () => this.keepUndo(await this.userProfile.takePicture()),

      // Modules
      "open-modules-folder": () => this.modulesFolder.open(),
      "open-module-problem-folder": (action) => this.modulesFolder.openProblem(action.path),
      "add-development-folder": () => this.developmentFolders.add(),
      "remove-development-folder": (action) => this.developmentFolders.remove(action.folder),
      "move-development-folder": (action) => this.developmentFolders.move(action.folder, action.index),
      "collapse-development-folder": (action) => this.developmentFolders.collapse(action.folder, action.collapsed),
      "copy-example": (action) => this.developmentFolders.copyExample(action.moduleId, action.name, action.folder),
      "open-example-folder": (action) => this.developmentFolders.openExample(action.moduleId),
      "official-publish-check": () => this.officialPublishing.check(),
      "publish-official-module": (action) => this.officialPublishing.prepare(action.moduleId),
      "official-publish-confirm": (action) => this.officialPublishing.confirm(action.remember),
      "official-publish-cancel": () => this.officialPublishing.cancel(),
      "official-publish-forget-key": () => this.officialPublishing.forgetKey(),
      "open-development-project": (action) => this.developmentFolders.openProject(action.project),
      "open-developer-link": (action) => this.openDeveloperLink(action.link),
      "open-legal-page": (action) => this.openLegalPage(action.page),
      "open-support-page": () => this.openSupportPage(),
      "open-stream-deck-plugin": () => {
        if (STREAM_DECK_OFFERED && !this.options.hidden) void shell.openExternal(STREAM_DECK_PLUGIN_URL).catch((error: unknown) => console.error("[tavora]", error));
      },
      "open-community": (action) => this.openCommunity(action.via),
      "reload-modules": async () => void (await this.modulePanels.reload()),
      "remove-module": (action) => this.lifecycle.remove(action.moduleId),
      "grant-module": async (action) =>
        (await this.lifecycle.grant({ owner: action.owner, id: action.moduleId }, action.network, action.connectors, action.folders ?? [], action.withGame === true, action.organize ?? []))
          ? { ok: true }
          : { ok: true, cancelled: true },
      "grant-folder-choices": async (action) => ({
        ok: true,
        folderChoices: await this.lifecycle.folderChoices({ owner: action.owner, id: action.moduleId }, action.folders, action.update),
      }),
      "forget-grant-folders": (action) => this.lifecycle.forgetGrantFolders({ owner: action.owner, id: action.moduleId }),
      "choose-grant-folder": async (action) =>
        (await this.lifecycle.chooseGrantFolder({ owner: action.owner, id: action.moduleId }, action.folder, action.update)) ? { ok: true } : { ok: true, cancelled: true },
      "set-module-with-game": (action) => this.lifecycle.setWithGame({ owner: action.owner, id: action.moduleId }, action.on),
      "choose-module-folder": async (action) => {
        // Only for the owner Settings showed; another owner's copy under the id answers as a module that went.
        const module = sameOwner({ owner: action.owner, manifest: { id: action.moduleId } }, this.modules);
        if (!module) throw new LibraryError("error.moduleMissing");
        // The module's pages start again, so they find the folder where the user said.
        if (await this.folderHostOf(module).choose(action.folder)) this.modulePanels.reloadViews(action.moduleId);
      },
      "organize-answer": (action) => this.organize.answer(action.id, action.yes),
      "folder-save-answer": (action) => this.folderSaves.answer(action.id, action.yes),
      "storage-over-answer": (action) => {
        if (this.questions.shown("storageOver")?.id === action.id) this.questions.answer<"storageOver">(action.id, action.clear);
      },
      "undo-folder-save": async (action) => ({ ok: true, kept: await this.folderSaves.undo({ owner: action.owner, id: action.moduleId }, action.id) }),
      "set-organize-automatic": (action) => this.organize.setAutomatic({ owner: action.owner, id: action.moduleId }, action.key, action.on),
      "revoke-organize": (action) => this.organize.takeBack({ owner: action.owner, id: action.moduleId }, action.key),
      "allow-organize": async (action) => void (await this.lifecycle.grant({ owner: action.owner, id: action.moduleId }, [], [], [], false, [action.key])),
      "revoke-module": async (action) => {
        await this.lifecycle.revoke({ owner: action.owner, id: action.moduleId });
        await this.organize.revoked(action.owner, action.moduleId);
      },
      "leaderboards-hide": (action) => this.moduleBoards.leave(action.moduleId),
      "install-module": () => this.modulesFolder.installZip(),
      "install-catalog-module": (action) => this.lifecycle.installFromCatalog(action.moduleId),
      "check-module-updates": (action) => this.moduleCatalog.checkUpdatesNow({ quiet: action.quiet === true }),
      "ask-module": (action) => this.moduleCatalog.ask({ name: askedName(action.name), steamAppId: action.steamAppId, gameId: action.gameId }),
      "report-catalog-module": (action) => this.moduleCatalog.report(action.moduleId, { reason: action.reason, note: action.note }),
      "inbox-send-request": (action) => this.accountFlows.messages(() => this.inbox.sendRequest(action.moduleId, action.requestType, action.text, action.previousId, action.stopsWorking === true)),
      "inbox-still-usable": (action) => this.accountFlows.messages(() => this.inbox.setStillUsable(action.id, action.stillUsable)),
      "inbox-reply": (action) => this.accountFlows.messages(() => this.inbox.reply(action.id, action.text)),
      "inbox-close": (action) => this.accountFlows.messages(() => this.inbox.close(action.id, action.outcome)),
      "inbox-block": (action) => this.accountFlows.messages(() => this.inbox.block(action.id, action.report)),
      "inbox-report": (action) => this.accountFlows.messages(() => this.inbox.report(action.id, action.report)),
      "inbox-delete": (action) => this.accountFlows.messages(() => this.inbox.delete(action.id)),
      "inbox-email-copies": (action) => this.accountFlows.messages(() => this.inbox.setEmailCopies(action.on)),
      "inbox-contact": (action) => this.accountFlows.messages(() => this.inbox.setContact(action.moduleId, { kind: action.kind, value: action.value })),
      "inbox-contact-default": (action) => this.accountFlows.messages(() => this.inbox.setContactDefault({ kind: action.kind, value: action.value })),
      "open-contact-link": (action) => this.accountFlows.messages(() => this.inbox.openContactLink(action.moduleId)),
      "inbox-note-seen": () => this.inbox.noteSeen(),
      "inbox-developer-note-seen": () => this.inbox.developerNoteSeen(),
      "inbox-refresh": async () => {
        await this.inbox.refresh();
        await this.inbox.loadContacts();
      },
      "open-catalog-homepage": (action) => this.moduleCatalog.openHomepage(action.moduleId),
      "open-module-support": (action) => this.moduleCatalog.openSupport(action.moduleId, action.source),
      "open-readme-link": (action) => this.moduleCatalog.openReadmeLink(action.moduleId, action.url),
      "rate-catalog-module": (action) => this.moduleCatalog.rate(action.moduleId, action.stars, action.text),
      "unrate-catalog-module": (action) => this.moduleCatalog.unrate(action.moduleId),
      "reply-catalog-review": (action) => this.moduleCatalog.reply(action.reviewId, action.text),
      "report-catalog-review": (action) => this.moduleCatalog.reportReview(action.reviewId),
      "apply-module-update": async (action) => (await this.lifecycle.applyUpdate(action.moduleId, action.version, action.goingBack === true)) ?? { ok: true, cancelled: true },
      "forget-going-back": (action) => this.lifecycle.forgetGoingBack(action.moduleId),
      "install-catalog-version": async (action) => ({ ok: true, ...(await this.lifecycle.installCatalogVersion(action.moduleId, action.version)) }),
      "keep-module-version": (action) => {
        const module = this.modules.get(action.moduleId) ?? this.blockedModules.get(action.moduleId);
        if (!module || !this.catalogModules.has(action.moduleId)) throw new LibraryError("error.moduleMissing");
        if (setVersionKept(this.library, module.owner, action.moduleId, action.on)) this.saveLibrary();
      },
      "see-new-modules": (action) => this.moduleCatalog.seeNewModules(action.moduleIds),
      "take-back-catalog-version": (action) => this.takeBackVersion(action.moduleId, action.version, action.reason),
      "delete-module-data": (action) => this.moduleLeftovers.delete(action.owner, action.moduleId),
      "move-local-data": (action) => this.moduleLeftovers.moveLocal(action.moduleId),
      "seen-module-notes": (action) => this.notesSeen.seen(action.moduleId),

      // Panels and workspace
      "open-module": (action) =>
        this.openModule(action.moduleId, { ...(action.panelType ? { panelType: action.panelType } : {}), ...(action.reuse ? { reuse: true } : {}), ...(action.moreFollow ? { moreFollow: true } : {}) }),
      "choose-panel-type": (action) => this.choosePanelType(action.instanceId, action.panelType),
      "close-panel": (action) => this.closePanel(action.instanceId, action.undo === true),
      "remove-module-from-workspace": (action) => this.removeModuleFromWorkspace(action.moduleId),
      "reload-panel": (action) => this.nativePanel(action.instanceId)?.reload(),
      "stop-panel": (action) => this.nativePanel(action.instanceId)?.stop(),
      "show-panel-in-game": (action) => this.showPanelInGame(action.instanceId),
      "stop-panel-in-game": (action) => this.gameOverlays.stopPanel(action.instanceId, action.setup),
      "save-layout": (action) => this.workspaces.saveLayout(action.workspaceId ?? this.currentWorkspaceId(), action.layout),
      "apply-layout-template": (action) => this.workspaces.applyTemplate(this.currentWorkspaceId(), layoutTemplate(action.templateId)),
      "apply-layout-grid": (action) => this.workspaces.applyTemplate(this.currentWorkspaceId(), gridTemplate(action.columns, action.rows)),
      "save-snapshot": (action) => this.workspaces.saveSnapshot(this.currentWorkspaceId(), action.name),
      "update-snapshot": (action) => this.workspaces.updateSnapshot(this.currentWorkspaceId(), action.snapshotId),
      "apply-snapshot": (action) => this.workspaceLibrary.applySnapshot(this.currentWorkspaceId(), action.snapshotId),
      "rename-snapshot": (action) => this.workspaces.renameSnapshot(this.currentWorkspaceId(), action.snapshotId, action.name),
      // Undo puts it back into the workspace it came from, whichever one is open by then.
      "delete-snapshot": (action) => this.workspaceLibrary.deleteSnapshot(this.currentWorkspaceId(), action.snapshotId),

      // Browser panels
      "browser-new-tab": (action) => this.openBrowserTab(action.instanceId, null, false),
      "browser-navigate": (action) => this.browser(action.instanceId).navigate(action.address),
      "browser-command": (action) => this.browserCommand(this.browser(action.instanceId), action.command),
      "browser-set-shared": saved((action) => {
        setSiteListed(this.library, "sharedSites", pageSite(action.instanceId), action.shared);
        this.browserSitesChanged();
      }),
      "browser-set-adblock": saved((action) => {
        setSiteListed(this.library, "adblockOff", pageSite(action.instanceId), !action.enabled);
        this.browserSitesChanged();
      }),
      "browser-forget-site": saved((action) => {
        setSiteListed(this.library, action.list === "shared" ? "sharedSites" : "adblockOff", action.site, false);
        this.browserSitesChanged();
      }),
      "set-module-links": saved((action) => {
        setModuleLinks(this.library, action.open);
      }),
      "clear-browser-data": (action) => this.clearBrowserData(action.scope),

      // Discord and AI usage
      "discord-connect": () => this.discord.connectNow(),
      "discord-sign-out": () => this.discord.signOut(),
      "ai-usage-add": (action) => this.aiUsage.add(action.provider, action.label, action.directory),
      "ai-usage-update": (action) => this.aiUsage.update(action.accountId, action.label, action.directory),
      "ai-usage-remove": (action) => this.aiUsage.remove(action.accountId),

      // Modules' connected accounts
      "connected-account-sign-in": (action) => this.connectedAccounts.signInAgain({ owner: action.owner, moduleId: action.moduleId }, action.account),
      "connected-account-sign-out": (action) => this.connectedAccounts.signOut({ owner: action.owner, moduleId: action.moduleId }, action.account),
      "connected-account-sign-out-answer": (action) => this.connectedAccounts.answerSignOut(action.signOutId, action.yes),
      "connected-account-continue": (action) => this.connectedAccounts.continue(action.signInId),
      "connected-account-cancel": (action) => this.connectedAccounts.cancel(action.signInId),
      "connected-account-copy-code": (action) => this.connectedAccounts.copyCode(action.signInId),
      "connected-account-open-service": (action) => this.connectedAccounts.openService(action.signInId),
      "connected-account-save-key": (action) => this.connectedAccounts.saveKey(action.signInId, action.key),
      "connected-account-open-get-key": (action) => this.connectedAccounts.openGetKey(action.signInId),

      // Account
      "account-send-code": (action) => this.account.sendCode(action.email),
      "account-verify": (action) => this.account.verify(action.code),
      "account-create": (action) => this.account.create(action.ageConfirmed),
      "account-cancel": () => this.account.cancel(),
      "account-refresh": () => this.account.refresh(),
      "account-sign-out": () => this.accountFlows.signOut(),
      "account-sign-out-device": (action) => this.account.signOutDevice(action.deviceId),
      "account-rename-device": (action) => this.account.renameDevice(action.deviceId, action.name),
      "account-email-code": (action) => this.account.sendEmailCode(action.email),
      "account-change-email": (action) => this.account.changeEmail(action.code, action.currentCode),
      "account-delete-code": () => this.account.sendDeleteCode(),
      "account-delete": (action) => this.accountFlows.delete(action.code),
      "account-discord-sign-in": () => this.account.discordSignIn(),
      "account-discord-connect-code": () => this.account.sendConnectDiscordCode(),
      "account-discord-connect": (action) => this.account.connectDiscord(action.code),
      "account-discord-disconnect-code": () => this.account.sendDisconnectDiscordCode(),
      "account-discord-disconnect": (action) => this.account.disconnectDiscord(action.code),
      "account-email-remove-code": () => this.account.sendRemoveEmailCode(),
      "account-email-remove": (action) => this.account.removeEmail(action.code),
      "account-delete-discord": () => this.accountFlows.deleteWithDiscord(),
      "account-profile-choice": (action) => this.account.chooseProfile(action.keep),

      // Developer side of the account
      "account-developer-name": (action) => this.accountFlows.setDeveloperName(action.name),
      "account-link-code": () => this.account.newLinkCode(),
      "account-copy-link-command": () => {
        const code = this.account.view().linkCode?.code;
        if (!code) throw new UserError("account.error.noCode");
        clipboard.writeText(linkCommand(code));
      },
      "account-unlink-key": (action) => this.account.unlinkKey(action.fingerprint),
      "account-replace-key": (action) => this.accountFlows.replaceKey(action.fingerprint, action.leaked),
      "account-publish-token-create": (action) => this.account.createPublishToken(action.name),
      "account-publish-token-copy": () => {
        const token = this.account.newPublishTokenText();
        if (!token) throw new UserError("error.generic");
        clipboard.writeText(token);
      },
      "account-publish-token-saved": () => this.account.publishTokenSaved(),
      "account-publish-token-delete": (action) => this.account.deletePublishToken(action.id),
      "account-publish-token-rename": (action) => this.account.renamePublishToken(action.id, action.name),
      "account-key-note": (action) => this.account.setKeyNote(action.fingerprint, action.note),
      "developer-key-create": async () => {
        await this.developerKeys.create();
      },
      "developer-key-add": () =>
        this.fileDialogs.openKeyFile(async (file) => {
          const text = await readFile(file, "utf8").catch(() => null);
          if (text === null || text.length > 10_000) throw new UserError("developerKeys.error.notKey");
          await this.developerKeys.add(text);
        }),
      "developer-key-export": async (action) => {
        const pem = this.developerKeys.exportKey(action.fingerprint);
        await this.fileDialogs.saveOwn("publisher-key", { kind: "pem", name: `publisher-key-${action.fingerprint.slice(0, 8)}`, data: pem });
      },
      "developer-key-link": (action) => this.developerKeys.link(action.fingerprint),
      "developer-recovery-key": (action) => this.developerKeys.enterKey(action.key),
      "developer-recovery-key-saved": () => this.developerKeys.keySaved(),
      "developer-show-recovery-key": () => this.developerKeys.showKey(),
      "developer-vault-rebuild": () => this.developerKeys.rebuildVault(),
      "developer-copy-recovery-key": () => {
        const key = this.developerKeys.view().recoveryKey;
        if (key) clipboard.writeText(key);
      },
      "account-prefix-check": async (action) => void (await this.account.checkPrefix(action.prefix)),
      "account-prefix-claim": (action) => this.account.claimPrefix(action.prefix),
      "publish-review": (action) => this.publisher.open(this.projectOf(action.moduleId)),
      "publish-refresh": () => this.publisher.refresh(),
      "publish-write": (action) => this.publisher.writeVersion(action.version, action.notes),
      "publish-set-id": (action) => this.publisher.setId(action.id),
      "publish-upload": () => this.publisher.publish(),
      "publish-close": () => this.publisher.close(),
      "save-module-zip": (action) => this.saveModuleZip(action.moduleId),
      "developer-copy-create-command": () => clipboard.writeText(CREATE_MODULE_COMMAND),
      "pairing-start": () => this.pairing.start(),
      "pairing-cancel": () => this.pairing.cancel(),
      "pairing-confirm": () => this.pairing.confirm(),
      "pairing-decide": (action) => this.pairing.decide(action.id, action.allow),

      // Cloud copy
      "cloud-copy-on": () => this.copySync.turnOn(),
      "cloud-copy-on-folder": () => this.accountFlows.turnOnInFolder(),
      "cloud-copy-move": (action) => this.accountFlows.moveCopy(action.to),
      "cloud-copy-key": (action) => this.copySync.enterKey(action.key),
      "cloud-copy-cancel": () => this.copySync.cancelKey(),
      "cloud-copy-new-key": () => this.copySync.startOver(),
      "cloud-copy-show-key": () => this.copySync.showKey(),
      "cloud-copy-copy-key": () => {
        const key = this.copySync.view().recoveryKey;
        if (key) clipboard.writeText(key);
      },
      "cloud-copy-key-saved": () => this.copySync.keySaved(),
      "cloud-copy-upload": () => this.copySync.sync(true),
      "cloud-copy-restore": () => this.copySync.restore(),
      "cloud-copy-keep": (action) => this.copySync.keep(action.side, action.replace === true),
      "cloud-copy-other-key": (action) => this.copySync.enterOtherKey(action.key),
      "cloud-copy-restart": () => this.copySync.restart(),
      "cloud-copy-off": () => this.copySync.turnOff(),
      "cloud-copy-delete": () => this.copySync.remove(),
      "cloud-copy-close-anyway": () => this.copySync.closeAnyway(() => this.window.close()),
    };
  }

  /** `to`: the workspace opened next, when it is one. */
  private showScreen(next: Screen, to: string | null = null): void {
    if (this.screen === next && next !== "workspace") return;
    this.notice = null;
    const from = this.workspaceId;
    // The workspace being left takes its questions (a link, a navigation) with it.
    if (from !== null) this.questions.cancel({ workspace: from });
    this.left.leave(from === null ? null : { workspaceId: from, instanceIds: this.records(from).map((record) => record.instanceId) }, to);
    this.closeAllViews();
    // The Overlay page's views leave the window with the page.
    if (this.screen === "overlay") this.closeOverlayPage();
    this.screen = next;
  }

  /** Opens the Overlay page (on a setup, else on the running game's) in place of the workspace. */
  private showOverlayPage(setupId: string | null): void {
    this.showScreen("overlay");
    this.layout.open(setupId);
  }

  /**
   * overlay.* of Streaming for one panel; a publish notes the panel as the one feeding that key (for a key with a game
   * overlay or an OBS link), so that is the panel kept running for it.
   */
  private overlayOf(record: InstanceRecord, module: InstalledModule, workspaceId: string): ReturnType<Streaming["overlayFor"]> {
    const overlay = this.streaming.overlayFor(module, workspaceId);
    return {
      ...overlay,
      publish: (key, state) => {
        overlay.publish(key, state);
        const subject = { owner: module.owner, moduleId: module.manifest.id, workspaceId, key };
        if (!this.gameOverlays?.has(subject) && !this.streaming.overlayStore.peek(subject)) return;
        // After the module's call, not inside it: syncing starts and lets go of panels.
        if (this.overlayFeeders.published(subject, record.instanceId)) queueMicrotask(() => this.syncOverlayPanels());
      },
    };
  }

  /** The panels of a workspace that feed an item: a panel item's own, or for a module's overlay the one that published its key (overlay-feeders.ts). */
  private feedersOf(workspaceId: string, item: { instanceId: string } | FedKey): InstanceRecord[] {
    const entry = this.library.workspaces[workspaceId];
    if (!entry || entry.trashedAt) return [];
    const records = this.records(entry.id);
    return "instanceId" in item ? records.filter((record) => record.instanceId === item.instanceId) : this.overlayFeeders.of(records, item);
  }

  /** The Overlay page shows what panels publish, so the panels of its items run, hidden, even from a workspace not opened this run; they stop when the page is left. */
  private runForOverlayPage(panels: { workspaceId: string; moduleId: string; instanceId: string | null; key?: string | null }[]): boolean[] {
    return panels.map((panel) => {
      const entry = this.library.workspaces[panel.workspaceId];
      if (!entry || entry.trashedAt) return false;
      const records = panel.instanceId
        ? this.feedersOf(entry.id, { instanceId: panel.instanceId })
        : this.feedersOf(entry.id, { moduleId: panel.moduleId, workspaceId: entry.id, key: panel.key ?? "" });
      for (const record of records) {
        if (this.screen === "overlay" && !this.panels.has(record.instanceId) && this.modulePanels.typeOf(record) !== undefined) {
          this.createView(record, { id: entry.id, displayName: entry.name, kind: entry.kind });
        }
      }
      return records.some((record) => this.panels.has(record.instanceId));
    });
  }

  /**
   * Started: the panels behind the overlay and panel items of the setups that can show now run (Everywhere, and the setup
   * each running game uses: its own, else All games), and those of the other setups rest, their view kept but paused,
   * until their game starts (overlay-feeders.ts overlayPanelPlan). The panels behind an overlay OBS has open run, whether
   * game overlays are on or not. Stopped: the others are let go of, except those of the workspace shown.
   */
  private syncOverlayPanels(): void {
    const layout = this.gameOverlays.layout;
    const found = new Map<string, { record: InstanceRecord; workspaceId: string }>();
    const panelsOf = (workspaceId: string, records: readonly InstanceRecord[]): string[] => {
      if (!this.library.workspaces[workspaceId]) return [];
      const ids: string[] = [];
      for (const record of records) {
        if (this.modulePanels.typeOf(record) === undefined || record.moduleId === BROWSER_MODULE_ID) continue;
        found.set(record.instanceId, { record, workspaceId });
        ids.push(record.instanceId);
      }
      return ids;
    };
    const started = this.library.gameOverlays && !this.gameOverlays.hidden;
    const setups = started
      ? layout.setups().map((id) => ({
          id,
          panels: layout.items(id).flatMap((info) => {
            const { workspaceId } = info.keyTarget;
            return panelsOf(workspaceId, this.feedersOf(workspaceId, info.ref.kind === "panel" ? { instanceId: info.ref.instanceId } : info.keyTarget));
          }),
        }))
      : [];
    // An OBS source keeps its panel going as a game overlay does, also while Tavora shows another workspace or is minimized.
    const streamed = this.streaming.streamedSubjects().flatMap((subject) => panelsOf(subject.workspaceId, this.feedersOf(subject.workspaceId, subject)));
    const plan = overlayPanelPlan({ started, live: started ? this.gameOverlays.liveSetups() : new Set(), setups, streamed });
    applyOverlayPlan(this.panels, plan, (instanceId) => {
      const panel = found.get(instanceId);
      const entry = panel && this.library.workspaces[panel.workspaceId];
      if (panel && entry) this.createView(panel.record, { id: entry.id, displayName: entry.name, kind: entry.kind });
    });
  }

  /** Starts or stops everything over the game: the header's button and its key. */
  private setOverlaysHidden(hidden: boolean): void {
    this.gameOverlays.setHidden(hidden);
    this.syncGameWatcher();
    this.syncOverlayPanels();
  }

  /** Back from the Overlay page to the workspace it was opened from, else Home. */
  private leaveOverlayPage(): void {
    const last = this.library.lastWorkspaceId;
    if (last && isLive(this.library, last)) this.openWorkspace(last);
    else this.showScreen("welcome");
  }

  private closeOverlayPage(): void {
    this.layout.close();
  }

  /** Add overlay on a game workspace (the rail menu, the header button): the game gets a setup of its own. */
  private addGameSetup(workspaceId: string): void {
    const entry = this.library.workspaces[workspaceId];
    if (!entry || entry.kind !== "game" || entry.trashedAt) throw new LibraryError("error.workspaceGone");
    this.gameOverlays.addSetup(workspaceId);
  }

  /** Delete overlay (the Overlay page): answers with the token that puts the setup back (undo-delete); none when the game has no setup. */
  private removeGameSetup(workspaceId: string): string | undefined {
    const restore = this.gameOverlays.takeSetup(workspaceId);
    if (!restore) return undefined;
    return this.undos.keep(() => {
      if (!restore()) throw new UndoGoneError();
    });
  }

  /** Keeps how to put a removal back (`restore` says false when it can't any more) and answers with its token. */
  private keepUndo(restore: (() => boolean | Promise<boolean>) | null): string | undefined {
    if (!restore) return undefined;
    return this.undos.keep(async () => {
      if (!(await restore())) throw new UndoGoneError();
    });
  }

  /** Every panel of every workspace, for the Overlay page's Sources. */
  private overlaySources(): SourcePanel[] {
    const sources: SourcePanel[] = [];
    for (const entry of Object.values(this.library.workspaces)) {
      if (entry.trashedAt) continue;
      for (const record of this.records(entry.id)) {
        const module = this.modules.get(record.moduleId);
        const name = this.panelName(record.instanceId);
        // A paused Discord panel doesn't run (shared/discord-voice.ts), so it has nothing to show over a game.
        if (!module || !name || isVoicePaused(record.moduleId)) continue;
        sources.push({
          instanceId: record.instanceId,
          name,
          owner: module.owner,
          moduleId: module.manifest.id,
          workspaceId: entry.id,
          workspaceName: entry.name,
          scope: scopeForKind(entry.kind),
          inGame: this.modulePanels.typeOf(record) !== undefined && this.canShowInGame(record),
          sources: this.gameOverlays.sourcesOf(record.instanceId, module.owner),
        });
      }
    }
    return sources;
  }

  /** The module's panels in the workspace hear which of its game overlays are shown now (the user added or removed one on the Overlay page). */
  private tellOverGameChanged(changed: { owner: string; moduleId: string; workspaceId: string }): void {
    const module = this.modules.get(changed.moduleId);
    if (!module || module.owner !== changed.owner) return;
    const keys = this.gameOverlays.keysOf(module, changed.workspaceId);
    for (const record of this.records(changed.workspaceId)) if (record.moduleId === changed.moduleId) this.moduleView(record.instanceId)?.overGameChanged(keys);
  }

  private openWorkspace(workspaceId: string): void {
    if (!isLive(this.library, workspaceId)) throw new LibraryError("error.workspaceGone");
    this.questions.cancel({ workspace: workspaceId }, "gameSwitch");
    if (this.workspaceId === workspaceId) return;
    this.showScreen("workspace", workspaceId);
    markOpened(this.library, workspaceId, new Date());
    this.saveLibrary();
    this.openCurrentWorkspace();
  }

  /**
   * Opens a new panel; the host UI docks it. Returns its instance id. A module with panel types opens
   * the type asked for, or its continuing type. With `reuse`, a panel of that type already open (the one
   * used last) comes to the front instead.
   */
  private openModule(
    moduleId: string,
    options: { openedFrom?: { instanceId: string; background: boolean }; panelType?: string; launch?: PanelLaunch; reuse?: boolean; instanceId?: string; placement?: PanelPlacement; moreFollow?: boolean } = {},
  ): string | void {
    const { openedFrom } = options;
    const workspace = this.workspace;
    const module = this.modules.get(moduleId);
    if (!workspace || !module || !this.supportsWorkspace(module, workspace.id)) return;
    const types = panelTypes(module.manifest);
    const panelType = options.panelType ?? continuingPanelType(module.manifest) ?? undefined;
    if (panelType !== undefined && !types.some((type) => type.id === panelType)) throw new WorkspaceError("error.panelTypeGone");
    const open = options.reuse ? this.panelsOfType(workspace.id, moduleId, panelType)[0] : undefined;
    if (open) {
      this.showPanel(open.record.instanceId);
      return open.record.instanceId;
    }
    const record: InstanceRecord = { instanceId: options.instanceId ?? randomUUID(), moduleId, ...(panelType ? { panelType } : {}) };
    this.workspaces.openPanel(workspace.id, record);
    if (this.modulePanels.needsAnswer(moduleId)) this.panels.setAwaiting(record.instanceId);
    if (openedFrom) this.panels.setOpenedFrom(record.instanceId, openedFrom);
    if (options.placement) this.panels.setPlacement(record.instanceId, options.placement);
    this.panels.setLaunch(record.instanceId, options.launch ?? { reason: "add" });
    if (options.moreFollow) this.panels.withholdWelcome(record.instanceId);
    this.createView(record, workspace, performance.now());
    return record.instanceId;
  }

  /** A new Browser tab in the same dock group as the one it was opened from; an empty one gets the address bar's focus. */
  private openBrowserTab(fromInstanceId: string, url: string | null, background: boolean, referrer?: Referrer): void {
    this.browser(fromInstanceId);
    const id = this.openModule(BROWSER_MODULE_ID, { openedFrom: { instanceId: fromInstanceId, background } });
    if (!id) return;
    if (url) this.browser(id).restore(url, referrer);
    else {
      // The window may close in those 100 ms; sending to it then would throw from the timer.
      setTimeout(() => {
        if (!this.window.isDestroyed() && !this.window.webContents.isDestroyed()) this.window.webContents.send("host:shortcut", `address:${id}`);
      }, 100);
    }
  }

  /** links.open, after its press was taken: in Tavora or the user's own browser (module-links.ts). */
  private openPanelLink(url: string, workspaceId: string, otherWay: boolean): void {
    openModuleLink(
      { url, workspaceId, otherWay },
      {
        setting: moduleLinksOf(this.library),
        shownWorkspace: this.workspace?.id ?? null,
        openInTavora: (address) => this.openLinkInTavora(address),
        openInBrowser: (address) => void this.openInUserBrowser(address),
      },
    );
  }

  /** The system's opener; a test puts its own here. Test runs keep the window hidden and open no browser. */
  private readonly openExternal = async (url: string): Promise<void> => {
    if (!this.options.hidden) await shell.openExternal(url);
  };

  /** Opens a checked web address in the user's own browser. When that fails the user is told, never the module. */
  private async openInUserBrowser(url: string): Promise<void> {
    try {
      await this.openExternal(url);
    } catch (error) {
      console.error("[tavora]", error);
      this.notice = translate(this.language, "error.linkBrowser");
      this.pushState();
    }
  }

  /**
   * Opens a web address from a listing, a developer's contact link, or a module's panel when its link opens in Tavora
   * (module-links.ts): a new tab in the workspace's newest Browser panel, or in that panel itself while it is still
   * empty, or, with no Browser panel, where the user picks.
   */
  private openLinkInTavora(url: string): void {
    // Like a page in the Browser panel, a link from a module or a listing can't reach this PC or the local network.
    if (isPrivateUrl(url)) throw new UserError("error.privateLink");
    const workspace = this.workspace;
    if (!workspace) return;
    try {
      const browserId = this.records(workspace.id)
        .map((record) => record.instanceId)
        .reverse()
        .find((id) => this.panels.get(id) instanceof BrowserPanel);
      if (browserId) {
        const panel = this.browser(browserId);
        if (panel.blank) panel.restore(url);
        else this.openBrowserTab(browserId, url, false);
      } else {
        // Nothing to open it in yet: the user picks a new Browser panel or the system browser.
        this.questions.ask("link", { workspace: workspace.id }, { url });
      }
    } catch (error) {
      // The workspace is full; the user is told, as for Add module.
      if (error instanceof WorkspaceError) this.notice = error.message;
      else throw error;
    } finally {
      this.pushState();
    }
  }

  /** The user's answer to pendingLink. The address is the one the host kept, never one sent with the answer. */
  private chooseLink(choice: "panel" | "system" | "cancel"): void {
    const pending = this.questions.peek("link");
    if (!pending) return;
    this.questions.answer(pending.id, choice);
    const { url } = pending.payload;
    if (choice === "cancel" || !isWebUrl(url) || isPrivateUrl(url)) return;
    if (choice === "system") {
      void this.openInUserBrowser(url);
      return;
    }
    const id = this.openModule(BROWSER_MODULE_ID);
    if (id) this.browser(id).restore(url);
  }

  // ── Games starting and closing ───────────────────────────────────────

  /** The running games changed (game-watch.ts); what that starts or closes is game-start.ts's call. */
  private gamesRunning(running: ReadonlySet<string>, initial: boolean): void {
    // The watcher stops when the window closes and reports every game as closed: there is nothing left to switch.
    if (this.windowClosed) return;
    // A game starting lets go of the workspace kept from before, so the game has the memory.
    this.left.gamesRunning(running);
    const atStart = initial && this.firstLookAtStart;
    if (initial) this.firstLookAtStart = false;
    // Modules hear which of their games started or stopped (game.running), whatever the switch below says.
    this.gameIdsRunning(running);
    // Game overlays forget the window of a game that stopped, whatever the switch below says.
    this.gameOverlays?.gamesRunning(running);
    // Panels that run with their game start and stop with it, whatever the switch below says.
    this.withGame.gamesRunning(running);
    // With "When a game starts" off the watcher only serves game overlays, which look at the window in front themselves.
    if (this.library.gameStart === "off") {
      this.running = [];
      this.pushState();
      return;
    }
    const look = lookAtGames(this.running, running, { initial, atStart, afterUpdate: this.options.afterUpdate === true });
    this.running = look.running;
    for (const id of look.closed) this.gameClosed(id);
    if (look.started) this.gameStarted(look.started);
    this.pushState();
  }

  /** Switches or asks, as the user chose. "show" only offers it on the rail (runningGameId). */
  private gameStarted(gameId: string): void {
    if (this.workspaceId === gameId) return;
    if (this.library.gameStart === "switch") this.openWorkspaceQuietly(gameId);
    else if (this.library.gameStart === "ask") this.questions.ask("gameSwitch", { workspace: gameId }, { gameId });
  }

  /** Goes back to the chosen personal workspace, but only from the game that closed. */
  private gameClosed(gameId: string): void {
    this.questions.cancel({ workspace: gameId }, "gameSwitch");
    const back = this.library.gameEndWorkspaceId;
    if (back && this.workspaceId === gameId && isLive(this.library, back) && this.library.workspaces[back]!.kind === "personal") this.openWorkspaceQuietly(back);
  }

  // ── Panels running with their game ───────────────────────────────────

  /** The modules allowed to run their `withGame` panel type while their game runs; none that still misses access it needs. */
  private withGameModules(): WithGameModule[] {
    const modules: WithGameModule[] = [];
    for (const module of this.modules.values()) {
      const panelType = withGamePanelType(module.manifest);
      if (!panelType || isVoicePaused(module.manifest.id) || !this.grants.allowed(module).withGame || this.modulePanels.needsAnswer(module.manifest.id)) continue;
      modules.push({ moduleId: module.manifest.id, owner: module.owner, panelType });
    }
    return modules;
  }

  /** Whether some module may run with its game, so the game watcher has to look even with game start and overlays off. */
  private withGameWanted(): boolean {
    return this.withGame.wanted();
  }

  /**
   * Starts and stops the panels that run with their game (with-game.ts): in the workspace of each library game running
   * now, the `withGame` panel of each module allowed to, for that game. Called when the running games, the grants or
   * the modules change, and with every state push (a layout changed: a panel of that type added or closed there).
   */
  private syncWithGame(): void {
    this.withGame.sync();
  }

  /**
   * Installed modules whose version no longer asks to run with their game forget the answer (grants.ts forgetWithGame),
   * at every start and module reload. Nothing shown changes: a module that doesn't ask has nothing to answer.
   */
  private async forgetDroppedWithGame(): Promise<void> {
    for (const module of this.modules.values()) {
      if (module.builtIn) continue;
      await this.grants.forgetWithGame(module).catch((error: unknown) => console.error("[tavora] forgetting a grant failed", error));
    }
  }

  /** For a module running with its game, made for one game: that game's name in the library (the one opened last), for the consent dialog. */
  private withGameName(module: InstalledModule): string | null {
    const { games } = module.manifest;
    if (games.length !== 1 || !withGamePanelType(module.manifest)) return null;
    const entries = liveWorkspaces(this.library).filter((entry) => entry.kind === "game" && isForWorkspaceGame(games, entry));
    return entries.sort((a, b) => (b.lastOpenedAt ?? "").localeCompare(a.lastOpenedAt ?? ""))[0]?.name ?? null;
  }

  /** What the user's copy of a game is called, else the catalog's name for it. */
  private gameName(id: string): string | undefined {
    return liveWorkspaces(this.library).find((entry) => workspaceGameIds(entry).includes(id))?.name ?? this.gameNames.name(id);
  }

  /** Opens a workspace without bringing the window to the front, so the game keeps the focus. */
  private openWorkspaceQuietly(workspaceId: string): void {
    try {
      this.openWorkspace(workspaceId);
    } catch (error) {
      console.error("[tavora] switching to a running workspace failed", error);
    }
  }

  /** The user's answer to pendingGameSwitch. */
  private chooseGameSwitch(choice: "switch" | "cancel"): void {
    const pending = this.questions.peek("gameSwitch");
    if (!pending) return;
    this.questions.answer(pending.id, choice);
    const { gameId } = pending.payload;
    if (choice === "switch" && isLive(this.library, gameId)) this.openWorkspace(gameId);
  }

  /** A panel whose type is gone becomes another type of the same module, and starts. */
  private choosePanelType(instanceId: string, panelType: string): void {
    const workspace = this.workspace;
    const record = workspace && this.records(workspace.id).find((item) => item.instanceId === instanceId);
    if (!workspace || !record) throw new WorkspaceError("error.panelClosed");
    if (this.modulePanels.typeOf(record) !== undefined || isVoicePaused(record.moduleId)) return;
    const module = this.modules.get(record.moduleId);
    if (!module || !panelTypes(module.manifest).some((type) => type.id === panelType)) throw new WorkspaceError("error.panelTypeGone");
    record.panelType = panelType;
    this.workspaces.save();
    this.createView(record, workspace, performance.now());
  }

  /**
   * Closes a panel of the workspace shown. `undo` (the user closed it): answers with the token that puts it back
   * (undo-delete), and what the panel saved stays until that offer ends; without it, that goes once its page has closed.
   */
  private closePanel(instanceId: string, undo = false): string | undefined {
    const workspace = this.workspace;
    const closed = workspace && this.workspaces.closePanel(workspace.id, instanceId);
    if (!closed) return undefined;
    if (!undo) {
      this.closeView(instanceId);
      return undefined;
    }
    this.overlayFeeders.forget(instanceId);
    this.panels.close(instanceId);
    return this.undos.keep(
      () => this.reopenPanel(closed),
      () => void this.forgetPanelState(instanceId).catch((error: unknown) => console.error("[tavora]", error)),
    );
  }

  /**
   * Undo of a close: the panel comes back into its own workspace, whichever is shown now, where it was in the layout,
   * with what it saved. Its view starts when that workspace is shown. Gone when its workspace or module is.
   */
  private async reopenPanel(closed: ClosedPanel): Promise<void> {
    const { record, workspaceId } = closed;
    const module = this.modules.get(record.moduleId);
    if (!isLive(this.library, workspaceId) || !module || !this.supportsWorkspace(module, workspaceId)) throw new UndoGoneError();
    // Its page may still be saving what was typed just before the close; the view made next reads that.
    await this.panels.closed(record.instanceId);
    if (!this.workspaces.reopenPanel(closed)) throw new UndoGoneError();
    const workspace = this.workspace;
    if (workspace?.id === workspaceId) {
      if (this.modulePanels.needsAnswer(record.moduleId)) this.panels.setAwaiting(record.instanceId);
      this.createView(record, workspace);
    }
    this.syncOverlayPanels();
  }

  /** What a closed panel saved goes, once its page has closed; not when it is open again by then. */
  private async forgetPanelState(instanceId: string): Promise<void> {
    await this.panels.closed(instanceId);
    if (this.workspaces.isOpen(instanceId)) return;
    await this.data.panelState.remove(instanceId);
  }

  /**
   * Removes a panel's view and its UI state; module settings and documents stay. The state goes once the page has closed:
   * until then it may still save its last state, which would bring the file back.
   */
  private closeView(instanceId: string): void {
    this.overlayFeeders.forget(instanceId);
    void this.panels
      .closeForGood(instanceId, () => this.data.panelState.remove(instanceId))
      .catch((error: unknown) => console.error("[tavora]", error));
  }

  // ── Browser ──────────────────────────────────────────────────────────

  private browser(instanceId: string): BrowserPanel {
    const view = this.browserPanel(instanceId);
    if (!view) throw new WorkspaceError("error.panelClosed");
    return view;
  }

  private browserCommand(panel: BrowserPanel, command: BrowserCommand): void {
    switch (command) {
      case "back":
        return panel.back();
      case "forward":
        return panel.forward();
      case "reload":
        return panel.reload();
      case "stop":
        return panel.stopLoading();
      case "mute":
      case "unmute":
        return panel.setMuted(command === "mute");
      case "exit-fullscreen":
        return panel.exitFullscreen();
      case "open-asked":
        return panel.openAsked();
      case "stay":
        return panel.stay();
      case "open-external": {
        // Only the page's own http or https address, and only on the user's click.
        const url = panel.externalUrl;
        if (url && !this.options.hidden) void shell.openExternal(url);
        return;
      }
    }
  }

  private isSiteListed(list: "sharedSites" | "adblockOff", url: string): boolean {
    const site = siteOfUrl(url);
    return site !== null && this.library.browser[list].includes(site);
  }

  /** A site moved between lists: open pages of it switch sessions and ad blocking applies from the next request. */
  private browserSitesChanged(): void {
    for (const view of this.browserPanels()) view.siteSettingsChanged();
  }

  /** Built once: every browser session shares the ad blocker and the lookups. */
  private sessionHooks(): BrowserSessionHooks {
    return (this.browserHooks ??= {
      userAgent: browserUserAgent(process.platform, process.versions.chrome ?? "0", process.versions.electron ?? "0"),
      ads: Host.adBlocker(),
      topUrlOf: (id) => (id === undefined ? null : (this.browserByContents(id)?.topUrl ?? null)),
      adblockOn: (topUrl) => !this.isSiteListed("adblockOff", topUrl),
      onAdBlocked: (id) => id !== undefined && this.browserByContents(id)?.adBlocked(),
      onDownloadRefused: (contents) => contents && this.browserByContents(contents.id)?.downloadRefused(),
    });
  }

  // ── AI usage ─────────────────────────────────────────────────────────

  private static aiUsageService(options: HostOptions, onChange: (view: AiUsageView) => void): AiUsageConnector {
    const home = os.homedir();
    return new AiUsageConnector({
      file: path.join(options.userData, "ai-usage.json"),
      version: app.getVersion(),
      ...(options.aiUsageUrl ? { usageUrl: options.aiUsageUrl } : {}),
      readClaudeEmail: (directory) => readClaudeEmail(directory),
      fetch: (input, init) => fetch(input, init),
      readText: (file) => readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => (error.code === "ENOENT" ? null : Promise.reject(error))),
      isDirectory: (directory) => stat(directory).then((info) => info.isDirectory(), () => false),
      readCodex: (directory, signal) => readCodexUsage(directory, app.getVersion(), signal),
      // Profile folders next to the defaults, such as ~/.claude and ~/.claude-work; only their names are looked at.
      detect: async () => {
        const found: { provider: "claude" | "codex"; directory: string }[] = [];
        for (const entry of await readdir(home, { withFileTypes: true }).catch(() => [])) {
          if (!entry.isDirectory()) continue;
          const directory = path.join(home, entry.name);
          if (/^\.claude(-[\w.-]+)?$/.test(entry.name) && existsSync(path.join(directory, ".credentials.json"))) found.push({ provider: "claude", directory });
          if (/^\.codex(-[\w.-]+)?$/.test(entry.name) && existsSync(path.join(directory, "auth.json"))) found.push({ provider: "codex", directory });
        }
        return found;
      },
      now: () => Date.now(),
      onChange,
    });
  }

  // ── Account ──────────────────────────────────────────────────────────

  private static accountClient(options: HostOptions, signIn: SignIn, encryptor: Encryptor, language: () => Language, profile: AccountClientOptions["profile"], onChange: (view: AccountView) => void): AccountClient {
    return new AccountClient({
      enabled: options.accounts === true,
      baseUrl: serviceUrl(options.accountUrl ?? options.apiUrl),
      fetch: (input, init) => fetch(input, init),
      os: deviceOs(process.platform),
      deviceName: thisDeviceName().name,
      rawDeviceName: thisDeviceName().raw,
      language,
      canKeepSignIn: () => encryptor.isAvailable(),
      askCanKeepSignIn: () => encryptor.ready(true),
      signIn,
      profile,
      onChange,
      discordLogin: () =>
        discordLogin({
          language,
          ...(options.discordAuthorizeUrl ? { authorizeUrl: options.discordAuthorizeUrl } : {}),
          // The user's own browser; a test follows the pretend page itself.
          open: options.discordAuthorizeUrl ? async (url) => void (await fetch(url)) : (url) => shell.openExternal(url),
        }),
    });
  }

  /** The saved sign-in, read at start for whoever needs the token before the account client exists. */
  private static signIn(options: HostOptions, encryptor: Encryptor): SignIn {
    const file = new AccountFile(path.join(options.userData, "account.json"), encryptor);
    return new SignIn({ enabled: options.accounts === true, load: () => file.load(), save: (account) => file.save(account) });
  }

  /**
   * The cloud copy, run before the data is read: a copy waiting from the last run, or a newer one from another PC, is
   * taken first. It holds the account's sign-in and the module files folder, which are the saved ones until the
   * library is read (`moduleFilesFolder`) and the live ones after.
   */
  private static cloudCopy(options: HostOptions, encryptor: Encryptor, signIn: SignIn, files: CopySyncOptions["files"]): CopySync {
    return new CopySync({
      userData: options.userData,
      enabled: options.accounts === true,
      devData: options.devData === true,
      files,
      account: signIn,
      serviceUrl: accountServiceUrl(options),
      encryptor,
      restart: () => options.restart(),
      log: (line) => console.log(`[tavora] ${line}`),
    });
  }

  // ── Discord ──────────────────────────────────────────────────────────

  /**
   * Modules' connected accounts: sealed in accounts.json, read now so the revokes still waiting are tried at the start
   * (Q17). Settings and Tavora's dialogs see them through ConnectedAccounts, modules through ModuleAccounts; a change
   * reaches both, and a forget request the module's open panels.
   */
  private connectedAccountsService(options: HostOptions, encryptor: Encryptor): { connected: ConnectedAccounts; modules: ModuleAccounts; live: LiveConnections } {
    const file = new AccountsFile(path.join(options.userData, "accounts.json"), encryptor);
    const accounts = new Accounts({
      load: () => file.load(),
      save: (data) => file.save(data),
      fetch: (input, init) => fetch(input, init),
      onChange: (subject) => {
        this.connectedAccounts.changed();
        this.moduleAccounts.changed(subject);
        // Signed out, ended by the service or signed in as someone else: its live connections close at once (CA8).
        void this.liveConnections.changed(subject).catch((error: unknown) => console.error("[tavora] closing live connections", error));
      },
      onForget: (request) => this.moduleAccounts.forget(request),
      // A forget request waits for each workspace that holds the module's data (Q16): its folders and browser storage
      // on disk, and its panels in the layout, in workspaces the library has (in the Trash too: they can come back).
      workspacesWithData: async (subject) => {
        const panels = this.modules.get(subject.moduleId)?.owner === subject.owner ? this.workspaces.workspacesUsing(subject.moduleId) : [];
        const stored = await workspacesWithModuleData(options.userData, subject.owner, subject.moduleId, this.files.root());
        return [...new Set([...stored, ...panels])].filter((workspaceId) => Object.hasOwn(this.library.workspaces, workspaceId));
      },
    });
    void accounts.ready();
    const connected = new ConnectedAccounts({
      accounts,
      modules: () => [...this.modules.values()].map((module) => ({ owner: module.owner, manifest: this.shown(module.manifest) })),
      language: () => this.language,
      running: (subject) => this.moduleViews().some((view) => view.owner === subject.owner && view.moduleId === subject.moduleId),
      openExternal: (url) => {
        if (!options.hidden) void shell.openExternal(url).catch((error: unknown) => console.error("[tavora]", error));
      },
      copy: (text) => clipboard.writeText(text),
      send: (view) => {
        if (!this.window.isDestroyed()) this.window.webContents.send("host:connected-accounts", view);
      },
    });
    const modules = new ModuleAccounts({
      accounts,
      // The manifest of the copy installed now, only while it is still the same owner's (CA10).
      manifest: (subject) => connected.manifestOf(subject),
      language: () => this.language,
      signIn: (subject, accountId, scopes) => connected.signIn(subject, accountId, scopes),
      askSignOut: (subject, accountId) => connected.askSignOut(subject, accountId),
    });
    const testHosts = options.testNetworkHosts;
    const live = new LiveConnections({
      manifest: (subject) => connected.manifestOf(subject),
      accounts,
      // The name is resolved once, by the network fetch's guarded lookup, and the socket goes to the address it checked (CA8).
      connect: (url, events) =>
        openLiveSocket(url, { lookup: guardedLookup(testHosts), userAgent: `Tavora/${app.getVersion()}`, maxMessageBytes: LIMITS.maxLiveMessageBytes, timeoutMs: LIMITS.networkTimeoutMs }, events),
      ...(testHosts ? { testHosts: new Set(testHosts.keys()) } : {}),
    });
    return { connected, modules, live };
  }

  private static discordConnector(options: HostOptions, encryptor: Encryptor, onChange: (view: ReturnType<DiscordConnector["view"]>) => void): DiscordConnector {
    const file = new DiscordSecretsFile(path.join(options.userData, "discord.json"), encryptor);
    const test = options.discord;
    return new DiscordConnector({
      clientId: DISCORD_CLIENT_ID,
      connect: (events) => RpcClient.connect(DISCORD_CLIENT_ID, events, test ? [test.ipcPath] : undefined),
      ...(test ? { tokenUrl: test.tokenUrl } : {}),
      fetch: (input, init) => fetch(input, init),
      load: () => file.load(),
      save: (secrets) => file.save(secrets),
      get canSaveSignIn() {
        return encryptor.isAvailable();
      },
      onChange,
    });
  }

  /** The filter engine compiled at build time (scripts/filters.mjs). */
  private static adBlocker(): AdBlocker | null {
    return loadAdBlocker(path.join(__dirname, "../filters/engine.bin"));
  }

  private browserSessionFor(kind: BrowserKind, workspaceId: string) {
    return browserSession(browserPartition(kind, workspaceId), this.sessionHooks());
  }

  /** Deletes the Browser's cookies, logins, storage and caches: the current workspace's, or the ones shared by all workspaces. */
  private async clearBrowserData(scope: "workspace" | "shared"): Promise<void> {
    const workspace = this.workspace;
    if (scope === "workspace" && !workspace) throw new LibraryError("error.openWorkspaceFirst");
    const ses = this.browserSessionFor(scope, workspace?.id ?? "");
    await ses.clearStorageData();
    await ses.clearCache();
    await ses.clearAuthCache();
    for (const view of this.browserPanels()) view.reload();
  }

  // ── Layouts and snapshots ────────────────────────────────────────────

  /** The workspace shown now, whose layout the user is changing. */
  private currentWorkspaceId(): string {
    const workspace = this.workspace;
    if (!workspace) throw new WorkspaceError("error.openWorkspaceFirst");
    return workspace.id;
  }

  // ── Views ────────────────────────────────────────────────────────────

  private openCurrentWorkspace(): void {
    const workspace = this.workspace;
    if (!workspace) return;
    this.openingPlacedAt = null;
    this.openingAskedAt = performance.now();
    // Its panels kept from when it was left show as they were: that opening's time says nothing of the next one's.
    this.openingFromKept = this.left.entered(workspace.id);
    for (const record of this.records(workspace.id)) this.createView(record, workspace);
    this.workspaces.relayout();
    // Only this workspace's own module pages are waited for: a panel in the in-game layer runs on from another workspace.
    if (this.records(workspace.id).some((record) => this.moduleView(record.instanceId) && !this.panels.isLent(record.instanceId))) {
      // The first workspace after the start opens with every panel starting from nothing: its times are kept apart.
      const plan = openingPlan(workspace.id, this.records(workspace.id), !this.coveredSinceStart);
      this.coveredSinceStart = true;
      this.panels.startOpening(OPENING_CAP_MS, plan.key);
      this.cover.start(this.appearance.host, translate(this.language, "panel.loading", { name: workspace.displayName }), this.openTimes.estimate(plan.key), plan.fireAfterMs);
      // The host UI covers the panels from now on, not each panel with its own loader.
      this.pushStateSoon();
    }
  }

  /** The wait for a workspace's panels ended; `show`: they are placed now, and the host UI takes its loading cover away. */
  private openingEnded({ show, startedAt, tag: layout }: { show: boolean; startedAt: number; tag: string }): void {
    const took = performance.now() - startedAt;
    const opening = ++this.openings;
    const fromKept = this.openingFromKept;
    if (!show) return this.cover.cancel();
    timings.record("workspace-open", took);
    this.pushState();
    // The panels are shown now, under the cover; it goes once every one has drawn.
    const shown = this.panels.inSlots();
    this.logDraws(shown, "workspace open");
    void Promise.all(shown.map((view) => view.drawn)).then(() => {
      if (opening !== this.openings || !this.cover.covering) return;
      const total = performance.now() - startedAt;
      timings.record("workspace-drawn", total);
      const fire = this.cover.fireShown;
      if (!fromKept) void this.openTimes.record(layout, total);
      const hold = this.cover.finish();
      timingLog?.(`workspace open: data ${Math.round(took)} ms, every panel drawn ${Math.round(total)} ms, cover fire ${fire ? "shown" : "not shown"}, cover held ${Math.round(hold)} ms more, views made ${Math.round(startedAt - this.openingAskedAt)} ms before`);
      this.logStartSteps(shown, startedAt);
    });
  }

  /** openedAt is when the user asked for the panel; its time to a loaded page is measured from there. */
  private createView(record: InstanceRecord, workspace: TavoraWorkspace, openedAt?: number): void {
    // The window is closing or Tavora quits: no page starts any more.
    if (this.panelPages.step !== "running") return;
    // Its panel is in the in-game layer and kept running there while another workspace was shown: it comes back when the layer closes.
    if (this.panels.has(record.instanceId)) return;
    if (record.moduleId === BROWSER_MODULE_ID) return this.createBrowser(record, workspace);
    // It was added while its module still asks (PanelQuestions.of); the page starts once the user allows (reloadModuleViews).
    if (this.panels.isAwaiting(record.instanceId)) return;
    const panelType = this.modulePanels.typeOf(record);
    // Its type is gone: the slot says so and offers another type; nothing runs.
    if (panelType === undefined) return;
    let measured = openedAt === undefined;
    const module = this.modules.get(record.moduleId)!;
    this.settleOwner(record, module.owner);
    const view = new ModuleView({
      instanceId: record.instanceId,
      module,
      panelType,
      workspace,
      data: this.data.get(module.owner, module.manifest.id, workspace.id),
      panelState: this.data.panelState,
      hostVersion: app.getVersion(),
      preload: this.options.modulePreload,
      devTools: this.options.devTools,
      getTheme: () => this.appearance.panel,
      cornerRadius: () => this.appearance.corners().module,
      getLanguage: () => this.language,
      baseCss: MODULE_CSS,
      fontCss: (theme) => fontStylesheet(theme.font),
      ...(this.options.moduleStorageLimit === undefined ? {} : { storageLimit: this.options.moduleStorageLimit }),
      onStorageOver: () => {
        // A page closed while it was measured needs no clearing. A page Tavora stopped (Leave it stopped, the user's Stop)
        // writes nothing more and its storage stays over: it is asked about again only once it is reloaded.
        const contents = view.view.webContents as WebContents | undefined;
        if (contents && !contents.isDestroyed() && !view.stoppedByTavora) void this.storageOver.over(module.manifest.id, workspace.id, contents.session);
      },
      onReveal: () => {
        this.panels.applyBounds();
        this.pushStateSoon();
      },
      onDrawn: () => this.pushStateSoon(),
      onFocus: () => {
        // A panel panels.openMany opened takes the keyboard while its page loads; the panel that asked keeps it.
        const placement = this.panels.placement(record.instanceId);
        const anchor = placement && !this.moduleView(record.instanceId)?.revealed ? this.moduleView(placement.anchor) : undefined;
        if (anchor && !anchor.view.webContents.isDestroyed()) return anchor.view.webContents.focus();
        // Only a panel in sight can be clicked into. A page behind another tab (or still loading as its workspace
        // opens) that focuses a field or a map by itself stays where it is, or it would push the tab the user picked
        // back and the layout would save that.
        if (!this.panels.isPlaced(record.instanceId) || this.panels.opening) return;
        this.window.webContents.send("host:shortcut", `panel:${record.instanceId}`);
      },
      onOpenLink: (url, otherWay) => this.openPanelLink(url, workspace.id, otherWay),
      onNeedsTavora: () => {
        this.notice = translate(this.language, "overlays.bringBackFirst");
        this.pushState();
      },
      showMenu: (menu) => this.panelDialogs.showMenu(record.instanceId, menu),
      files: {
        // Remembered by who publishes the module and its id, as its patch notes are.
        ...this.fileDialogs.forModule(`${module.owner}:${module.manifest.id}`),
        pickReadOnly: (request) => this.fileDialogs.pickReadOnly(this.shown(module.manifest).name, request),
      },
      // A pick of files to link with nothing to start next to opens where the workspace's game keeps its files.
      pickGame: () => this.library.workspaces[workspace.id]?.catalogId ?? workspace.id,
      tooltip:{show:request=>this.tooltips.show(record.instanceId,request),move:anchor=>this.tooltips.move(record.instanceId,anchor.id,anchor.at,anchor.box),close:(id,hoverOnly,linger)=>this.tooltips.close(record.instanceId,id,hoverOnly,linger),defineSkin:(name,skin)=>this.tooltips.defineSkin(record.moduleId,module.root,name,skin)},
      launch: () => this.launchOf(record),
      mayWelcome: () => this.panels.takeWelcome(record.instanceId),
      // The hidden panel running with its game has no tab to name.
      setContent: (content) => (this.withGame.isHidden(record.instanceId) ? undefined : this.setPanelContent(record, content)),
      openPanel: (type, content) => this.openRelatedPanel(record, type, content),
      openPanels: async (types) => this.openPanels(record, types),
      setLive: (state) => this.gameOverlays.setLive(record.instanceId, module.owner, state),
      toggleOverGame: () => this.gameOverlays.toggleOverGame({ owner: module.owner, moduleId: record.moduleId, workspaceId: workspace.id, instanceId: record.instanceId }),
      setMaximized: (maximized) => this.window.webContents.send("host:shortcut", `${maximized ? "maximize" : "restore"}:${record.instanceId}`),
      setDialog: (open, size, how) => (open ? this.panelDialogs.open(record.instanceId, module, size, how?.byClick ?? true) : this.panelDialogs.close(record.instanceId)),
      setDialogTitle: (title) => this.panelDialogs.setTitle(record.instanceId, title),
      appSettings: this.data.appSettings(module.owner, module.manifest.id),
      appBlobs: this.data.appBlobs(module.owner, module.manifest.id),
      overlayPictures: {
        store: this.overlayPictures,
        // Still installed under that publisher, in a workspace not deleted (forgetWorkspace drops its pictures then).
        current: (scope) => this.modules.get(scope.moduleId)?.owner === scope.owner && this.library.workspaces[scope.workspaceId] !== undefined,
      },
      connectors: this.panelConnectors(record, module, workspace),
      // Counted for the copy the page loaded. Development copies are left out: nobody reports them, and they reload all day.
      onError: (loaded) => {
        if (loaded.developmentFolder === undefined && !loaded.manifest.id.startsWith("local.")) void this.panelErrors.record(loaded.manifest.id, loaded.manifest.version);
      },
      onStatus: (status) => {
        if (!measured && status === "ready") {
          measured = true;
          timings.record("panel-open", performance.now() - openedAt!);
        }
        // Out of sight with its game, a page that crashed or hangs starts again once (with-game.ts); nobody is told.
        this.withGame.status(record.instanceId, workspace.id, record.moduleId, view, status);
        this.pushStateSoon();
      },
      runsOnlyWithGame: () => this.withGame.runsOnlyWithGame(record.instanceId, workspace.id),
    });
    view.setWindowBehind(this.windowBehind);
    this.panels.open(record, () => ({
      adapter: view,
      start: () => {
        const contentsId = view.webContentsId;
        this.panels.bindContents(view, contentsId);
        view.view.webContents.once("destroyed", () => this.panels.unbindContents(view, contentsId));
        this.watchShortcuts(view.view.webContents);
        this.window.contentView.addChildView(view.view);
      },
    }));
  }

  /**
   * The connectors of `module` as one of its panels in `workspace` uses them; the panel's session gates them
   * (panel-session.ts). The grants are those of the owner this page runs as: a copy of another owner installed under
   * the same id later has its own.
   */
  private panelConnectors(record: InstanceRecord, module: InstalledModule, workspace: TavoraWorkspace): PanelConnectors {
    // The owner this page runs as: another owner's copy of the module under its id reaches none of these pictures.
    const pictureScope = { owner: module.owner, moduleId: module.manifest.id, workspaceId: workspace.id };
    return {
      networkHosts: () => this.networkHostsOf(module),
      connectors: () => this.connectorsOf(module),
      folders: this.folderHostOf(module),
      organize: this.organize.of(module, { panel: record.instanceId }),
      folderSaves: this.folderSaves.of(module, { panel: record.instanceId }, workspace.id),
      games: this.gameStates.of(() => sameOwner(module, this.modules)?.manifest.games ?? []),
      // Kept for the owner this page runs as (CA10): another owner's copy under the same id reaches none of them.
      accounts: this.moduleAccounts.of({ owner: module.owner, moduleId: module.manifest.id }, workspace.id),
      live: this.liveConnections.of({ owner: module.owner, moduleId: module.manifest.id }),
      leaderboards: this.moduleBoards.of(module, (question) => this.panelQuestions.askLeaderboard(record.instanceId, record.moduleId, question)),
      aiUsage: { accounts: () => this.aiUsage.accountInfos(), read: (accountId) => this.aiUsage.read(accountId) },
      discord: this.discord,
      systemInfo: this.systemInfo,
      connection: this.connection,
      media: this.media,
      overlay: {
        ...this.overlayOf(record, module, workspace.id),
        showOverGame: (key) => this.gameOverlays.show(module, workspace.id, key),
        hideOverGame: (key) => this.gameOverlays.hide(module, workspace.id, key),
        overGame: () => this.gameOverlays.keysOf(module, workspace.id),
        setSources: (sources) => this.gameOverlays.setSources(record.instanceId, module.owner, sources, { moduleId: module.manifest.id, workspaceId: workspace.id }),
        preview: async (key) => this.previews.show({ owner: module.owner, moduleId: module.manifest.id, workspaceId: workspace.id, key }),
        openPage: () => {
          this.panelDialogs.close(record.instanceId);
          this.showOverlayPage(null);
        },
        deletePicture: (id) => this.overlayPictures.delete(pictureScope, id),
        clearPictures: () => this.overlayPictures.clear(pictureScope),
      },
      clipboard: { writeText: (text) => clipboard.writeText(text) },
      hotkeys: this.streaming.hotkeysFor(module, workspace.id),
      ...(this.options.testNetworkHosts ? { testHosts: this.options.testNetworkHosts } : {}),
    };
  }

  /**
   * A panel whose module id loads for another owner than the one its page last ran as (changed while the panel was
   * closed, in a workspace not shown, or while Tavora was closed): what that owner left stays its own, as ModulePanels.reload
   * does for open panels. The content its tab named goes, and its panel state is kept apart (a file from before owners
   * were noted counts as the old owner's).
   */
  private settleOwner(record: InstanceRecord, owner: string): void {
    const { changed, from } = settlePanelOwner(record, owner);
    if (from !== null) void this.data.panelState.handOver(record.instanceId, from, owner).catch((error: unknown) => console.error("[tavora]", error));
    if (changed) this.workspaces.saveSoon();
  }

  /**
   * Why a panel's page is loading (panel.getLaunch): added just now, opened by another panel, or open before with
   * what it last showed. A new panel keeps its reason until its page first asks.
   */
  private launchOf(record: InstanceRecord): PanelLaunch {
    const launch = this.panels.takeLaunch(record.instanceId);
    if (launch) return launch;
    return { reason: "restore", content: record.content ? { ...record.content } : null };
  }

  /**
   * panels.open from a panel, after its click was taken (the decision log, named panels rounds 2, 3, 5 and 6): one
   * of the module's own panel types, in the workspace shown now. A panel of that type already showing the content comes
   * to the front; else the one used last is asked to switch, saving first; else a new panel opens. A switch that
   * fails leaves that panel as it was, and the user is asked whether to open the content in a new panel.
   */
  private async openRelatedPanel(from: InstanceRecord, type: string, content: PanelContent | null): Promise<PanelOpenResult> {
    const workspace = this.workspace;
    const module = this.modules.get(from.moduleId);
    if (!workspace || !module || !this.records(workspace.id).includes(from)) throw new HostError("PERMISSION_DENIED", "panels.open works only in the workspace shown now");
    const target = panelTypes(this.shown(module.manifest)).find((item) => item.id === type);
    if (!target) throw new HostError("INVALID_PARAMS", `this module has no panel type "${type}"`);
    const others = this.panelsOfType(workspace.id, from.moduleId, type).filter(
      (item): item is { record: InstanceRecord; order: number; view: ModuleView } => item.record !== from && item.view instanceof ModuleView,
    );
    const showing = content ? others.find((item) => item.record.content?.id === content.id) : others[0];
    if (showing) {
      this.showPanel(showing.record.instanceId);
      return "shown";
    }
    const last = others[0];
    if (last && content) {
      const outcome = await last.view.navigate(content);
      // The user may have left the workspace while the panel saved.
      if (this.workspace?.id !== workspace.id || !this.records(workspace.id).includes(last.record)) return "failed";
      if (outcome === "switched") {
        this.showPanel(last.record.instanceId);
        return "switched";
      }
      if (outcome === "failed") {
        this.questions.ask("navigation", { workspace: workspace.id }, { workspaceId: workspace.id, moduleId: from.moduleId, panelType: type, panelName: target.name, content });
        this.pushState();
        return "failed";
      }
      // The page takes no navigation: a new panel shows the content instead.
    }
    return this.openPanelOn(from.moduleId, type, content) ? "opened" : "failed";
  }

  /**
   * panels.openMany from a panel, after its click was taken (the decision log, 2026-10-31 "Several panels from one click"):
   * several of the module's own panel types, each once, in the workspace shown now. A type open there already (the asking
   * panel's own, too) comes to the front where it is; the others open new, docked around the panel that asked as the
   * manifest's panelLayout says (the host UI fits it into that panel's group), else each where panels.open puts a panel.
   * The panel that asked keeps the focus; if it was in its dialog, the dialog closes first.
   */
  private openPanels(from: InstanceRecord, types: string[]): Record<string, PanelOpenManyResult> {
    const workspace = this.workspace;
    const module = this.modules.get(from.moduleId);
    if (!workspace || !module || !this.records(workspace.id).includes(from)) throw new HostError("PERMISSION_DENIED", "panels.openMany works only in the workspace shown now");
    const manifest = this.shown(module.manifest);
    const known = new Set(panelTypes(manifest).map((type) => type.id));
    const unknown = types.find((type) => !known.has(type));
    if (unknown !== undefined) throw new HostError("INVALID_PARAMS", `this module has no panel type "${unknown}"`);
    // Called from its dialog (a welcome's last step), the panel goes back in its slot first, so the layout is laid out around it.
    this.panelDialogs.close(from.instanceId);
    const result: Record<string, PanelOpenManyResult> = {};
    const shown: string[] = [];
    // The new panels' ids come first, so the layout can name them before they open.
    const fresh = new Map<string, string>();
    for (const type of types) {
      const open = type === from.panelType ? from : this.panelsOfType(workspace.id, from.moduleId, type)[0]?.record;
      if (!open) fresh.set(type, randomUUID());
      else {
        result[type] = "shown";
        if (open !== from) shown.push(open.instanceId);
      }
    }
    const placement: PanelPlacement = { id: randomUUID(), anchor: from.instanceId, slots: openManySlots(manifest.panelLayout, from.panelType, from.instanceId, fresh) };
    let full = false;
    for (const [type, instanceId] of fresh) {
      if (full) {
        result[type] = "failed";
        continue;
      }
      try {
        const opened = this.openModule(from.moduleId, { panelType: type, launch: { reason: "open", content: null }, instanceId, placement });
        result[type] = opened === undefined ? "failed" : "opened";
      } catch (error) {
        if (!(error instanceof WorkspaceError)) throw error;
        // The workspace is full; the user is told once, as for Add module.
        this.notice = error.message;
        full = true;
        result[type] = "failed";
      }
    }
    for (const instanceId of shown) {
      const view = this.moduleView(instanceId);
      if (view) view.usedAt = Date.now();
    }
    this.pushState();
    // After the state, so the host UI has docked the new panels when it gives the focus back.
    this.window.webContents.send("host:shortcut", `panels:${from.instanceId}:${shown.join(",")}`);
    return Object.fromEntries(types.map((type) => [type, result[type]!]));
  }

  /** A workspace's panels of one of a module's panel types (undefined: a module without types); the one used last first, of panels nobody used the newest. */
  private panelsOfType(workspaceId: string, moduleId: string, type: string | undefined) {
    const usedAt = (view: unknown) => (view instanceof ModuleView ? view.usedAt : 0);
    return this.records(workspaceId)
      .map((record, order) => ({ record, order, view: this.nativePanel(record.instanceId) }))
      .filter((item) => item.record.moduleId === moduleId && item.record.panelType === type)
      .sort((a, b) => usedAt(b.view) - usedAt(a.view) || b.order - a.order);
  }

  /** A new panel of a module's panel type, told it was opened on `content`; false when the workspace is full. */
  private openPanelOn(moduleId: string, panelType: string, content: PanelContent | null): boolean {
    try {
      return this.openModule(moduleId, { panelType, launch: { reason: "open", content } }) !== undefined;
    } catch (error) {
      // The workspace is full; the user is told, as for Add module.
      if (error instanceof WorkspaceError) this.notice = error.message;
      else throw error;
      return false;
    } finally {
      this.pushState();
    }
  }

  /** The user's answer to pendingNavigation. */
  private chooseNavigation(choice: "new-panel" | "cancel"): void {
    const pending = this.questions.peek("navigation");
    if (pending) this.questions.answer(pending.id, choice);
    const open = pending?.payload;
    if (open && choice === "new-panel" && this.workspace?.id === open.workspaceId) this.openPanelOn(open.moduleId, open.panelType, open.content);
    else this.pushState();
  }

  /** Brings a panel to the front of its dock group; it counts as used. */
  private showPanel(instanceId: string): void {
    const view = this.moduleView(instanceId);
    if (view) view.usedAt = Date.now();
    this.window.webContents.send("host:shortcut", `panel:${instanceId}`);
  }

  /** What a panel shows now (panel.setContent, checked by the bridge); its tab's hover text says it. */
  private setPanelContent(record: InstanceRecord, content: PanelContent | null): void {
    if (content?.id === record.content?.id && content?.title === record.content?.title) return;
    if (content) record.content = content;
    else delete record.content;
    // A page may call this as fast as it likes: the workspace is saved and the host UI told once per burst.
    this.workspaces.saveSoon();
    this.pushStateSoon();
  }

  /**
   * Connectors a module may use now: its grant, as far as the module installed now still asks for them. None while its
   * id is installed for another owner (a development folder over a catalog copy): that copy's grants are not its own.
   */
  private connectorsOf(module: Pick<InstalledModule, "owner" | "manifest">): ReadonlySet<string> {
    const current = sameOwner(module, this.modules);
    return new Set(current ? this.grants.allowed(current).connectors : []);
  }

  /**
   * The folders of permissions.folders a module may read now (folder-access.ts): the grant is asked again on every call,
   * for the module installed now, so a revoke or an update that changed the folder takes effect at once.
   */
  private folderHostOf(module: InstalledModule): FolderHost & { granted(): boolean } {
    const current = () => sameOwner(module, this.modules);
    const allowed = (): ReadonlySet<string> => ((found) => new Set(found ? this.grants.allowed(found).folders : []))(current());
    const host = folderHost({
      folders: () => current()?.manifest.permissions.folders,
      allowed,
      chosen: this.chosenFolders(module),
      ...this.folderPicker(module),
      scope: `${module.owner}/${module.manifest.id}`,
    });
    return { ...host, granted: () => allowed().size > 0 };
  }

  /**
   * What a module still asks the user for (grants.ts missing), without organizing that the file rules in force allow
   * none of: asking for it would do nothing. It is asked once the rules allow a type of it again.
   */
  private missingWithRules(module: InstalledModule): ReturnType<GrantStore["missing"]> {
    return missingUnderRules(this.grants.missing(module), this.safetyLists.fileRules());
  }

  /** Files Tavora organizes for modules (organize-service.ts), for every panel and Settings. */
  private readonly organize = new OrganizeService({
    userData: app.getPath("userData"),
    modules: () => this.modules,
    grants: () => this.grants,
    questions: this.questions,
    find: async (module, entry) => {
      const places = await this.folderPicker(module).places();
      const found = await findFolder(entry, this.chosenFolders(module), places);
      return found && (await isOrganizableFolder(found, places)) ? found : null;
    },
    changed: () => this.pushStateSoon(),
    grantChanged: (moduleId) => {
      this.modulePanels.reloadViews(moduleId);
      this.pushState();
    },
    rules: () => this.safetyLists.fileRules(),
  });

  /** Whether the games a module's manifest names run (game-running.ts); the game watch runs while a panel listens. */
  private readonly gameStates = new GameRunning({ listenersChanged: () => this.syncGameWatcher() });

  /** The game ids of the running game workspaces, for game.running. */
  private gameIdsRunning(running: ReadonlySet<string>): void {
    const next = new Set<string>();
    for (const workspaceId of running) {
      const entry = this.library.workspaces[workspaceId];
      if (entry) for (const id of workspaceGameIds(entry)) next.add(id);
    }
    this.gameStates.update(next);
  }

  /** Files Tavora saves for modules after the user's yes (folder-save-host.ts), for every panel and Settings. */
  private readonly folderSaves = new FolderSaveService({
    userData: app.getPath("userData"),
    modules: () => this.modules,
    grants: () => this.grants,
    questions: this.questions,
    find: async (module, entry) => {
      const places = await this.folderPicker(module).places();
      return findFolder(entry, this.chosenFolders(module), places);
    },
    changed: () => this.pushStateSoon(),
    rules: () => this.safetyLists.fileRules(),
  });

  /** The folders the user chose for this owner's module, kept on this PC. */
  private chosenFolders(module: InstalledModule): ChosenFolders {
    return new ChosenFolders(app.getPath("userData"), module.owner, module.manifest.id);
  }

  /** The system's folder dialog for a module's folders; `confirm`: to confirm one it is about to be granted. */
  private folderPicker(module: InstalledModule, confirm = false): FolderPicker {
    return {
      places: async () => {
        const steam = await this.steamFolder();
        return { ...this.folderPlaces(), steam: steam.current, steamSeen: steam.seen };
      },
      pick: (start, entry) => this.fileDialogs.pickFolder(this.shown(module.manifest).name, entry.path, start, confirm),
      refused: (entry) => {
        const game = isGameInstall(entry) ? splitFolderPath(entry.path)?.names[0] : undefined;
        this.notice = game ? translate(this.language, "folders.notTheGame", { game }) : translate(this.language, "folders.refused");
        this.pushState();
      },
      installFolder: (game) => this.installFolderOf(game),
    };
  }

  /** The games installed on this PC, as launchers name them, looked up at most once a minute for install folders. */
  private installedForFolders: { at: number; games: Promise<InstalledGame[] | null> } | null = null;

  /**
   * Where a launcher says a game is installed, by the game's name (launcher-games.ts matchInstalled): only where
   * Tavora starts looking for a game's install folder, which the user then confirms. Only a launcher's game (Battle.net,
   * Steam, Epic, GOG), or an entry of Windows' list of installed programs that is a game Tavora knows (catalogIdFor):
   * never any other program there, which a module could otherwise ask for by its name.
   */
  private async installFolderOf(game: string): Promise<string | undefined> {
    return matchInstalled(game, await this.launcherGames())?.folder;
  }

  /**
   * The launchers' games, looked up at most once a minute unless `fresh` asks for a new look (the click of Start game).
   * Only a look that worked is kept for the minute; one that failed is null and asked again next time. Windows' list only
   * holds the built-in games. Each look gives one array, so a caller can tell a new look from the old one.
   */
  private async lookForGames(fresh = false): Promise<InstalledGame[] | null> {
    if (!fresh && this.installedForFolders && Date.now() - this.installedForFolders.at <= 60_000) return this.installedForFolders.games;
    const test = this.options.testInstalled;
    const all = test ? Promise.resolve(test) : findSteamDir().then((steamDir) => findInstalledGames({ steamDir }));
    const look: { at: number; games: Promise<InstalledGame[] | null> } = { at: Date.now(), games: Promise.resolve(null) };
    look.games = all.then(
      (games) => games.filter((item) => item.source !== "windows" || catalogIdFor(item.name, item.steamAppId) !== null),
      () => {
        if (this.installedForFolders === look) this.installedForFolders = null;
        return null;
      },
    );
    this.installedForFolders = look;
    return look.games;
  }

  /** The launchers' games for `installFolderOf` and Game on this PC; none when the look failed. */
  private async launcherGames(): Promise<InstalledGame[]> {
    return (await this.lookForGames()) ?? [];
  }

  /** The launchers' games as the last look resolved them (Start game's view); empty until the first one has. */
  private resolvedGames: readonly InstalledGame[] = [];
  private resolvedVersion = 0;
  private startableCache: { key: string; map: Record<string, StartGameLabel> } | null = null;

  /**
   * Which game workspaces Start game can start, and what its button says (HostViewState.startable): from the games the
   * launchers installed as the last look resolved them (`refreshStartable`) and the programs the user picked. Games
   * running now are left out, by the watcher's own list too, so also with "When a game starts" off; while the watcher
   * doesn't run at all nothing is known about running games. Works from what is at hand and starts no look.
   */
  private startableNow(): Record<string, StartGameLabel> {
    const running = new Set([...this.running, ...(this.gameWatcher.active ? this.gameWatcher.runningNow : [])]);
    const games = liveWorkspaces(this.library).filter((entry) => entry.kind === "game" && !running.has(entry.id));
    const picks = gameProgramsOf(this.library);
    const key = JSON.stringify([games.map((entry) => [entry.id, entry.name, entry.steamAppId]), [...picks], this.resolvedVersion]);
    if (this.startableCache?.key === key) return this.startableCache.map;
    const map: Record<string, StartGameLabel> = {};
    for (const entry of games) {
      const plan = startPlanOf(entry, picks.get(entry.id) ?? null, this.resolvedGames);
      if (plan) map[entry.id] = plan.label;
    }
    this.startableCache = { key, map };
    return map;
  }

  /**
   * Looks at the launchers' games again (at start, then every minute) and pushes the state when that changes what can be
   * started. With `whenSeen`, only while the window has the focus: in the tray or behind a game nobody sees the buttons, and
   * a look runs reg.exe four times.
   */
  private async refreshStartable(whenSeen = false): Promise<void> {
    if (whenSeen && (this.window.isDestroyed() || !this.window.isFocused())) return;
    const games = await this.lookForGames(true);
    if (!games) return;
    const before = JSON.stringify(this.startableNow());
    this.resolvedGames = games;
    this.resolvedVersion++;
    if (JSON.stringify(this.startableNow()) !== before && !this.windowClosed) this.pushStateSoon();
  }

  /** Start game: opens what starts the game, found by a new look now, never from the last minute's list. Never touches the game itself. */
  private async startGame(workspaceId: string): Promise<void> {
    const workspace = this.gameWorkspace(workspaceId);
    const plan = startPlanOf(workspace, gameProgramOf(this.library, workspaceId), (await this.lookForGames(true)) ?? []);
    if (!plan) throw new LibraryError("error.startGame");
    try {
      if (this.options.hidden) (globalThis as { tavoraTestOpened?: string[] }).tavoraTestOpened?.push(plan.open === "link" ? plan.url : plan.file);
      if (plan.open === "link") await this.openExternal(plan.url);
      else if (await this.openGameFile(plan.file)) throw new Error("the file did not open");
    } catch (error) {
      console.error("[tavora]", error);
      throw new LibraryError("error.startGame");
    }
  }

  /** Opens a game's file as a double click does; answers what went wrong, or "" when it opened. Test runs keep the window hidden and open nothing. */
  private readonly openGameFile = async (file: string): Promise<string> => (this.options.hidden ? "" : shell.openPath(file));

  /** A live game workspace of the library, else the error of the action asking (Game on this PC is for games only). */
  private gameWorkspace(id: string): WorkspaceEntry {
    const workspace = this.library.workspaces[id];
    if (!workspace || workspace.trashedAt !== null) throw new LibraryError("error.workspaceGone");
    if (workspace.kind !== "game") throw new LibraryError("error.gameProgram.notGame");
    return workspace;
  }

  /** What Game on this PC shows: the program the user picked, and where a launcher says the game is. */
  private async gameProgramView(workspaceId: string): Promise<GameProgramView> {
    const workspace = this.gameWorkspace(workspaceId);
    const found = matchInstalled(workspace.name, await this.launcherGames(), workspace.steamAppId);
    const picked = gameProgramOf(this.library, workspaceId);
    return {
      picked: picked ? { file: picked, folder: path.win32.dirname(picked) } : null,
      found: found ? { file: found.file, folder: found.folder ?? path.win32.dirname(found.file), source: found.source } : null,
    };
  }

  /** Game on this PC, Pick: the system's dialog for the game's program, opening where the game is. Closing it changes nothing. */
  private async pickGameProgram(workspaceId: string): Promise<void> {
    const workspace = this.gameWorkspace(workspaceId);
    const view = await this.gameProgramView(workspaceId);
    const start = view.picked?.folder ?? view.found?.folder;
    const result = await dialog.showOpenDialog(this.window, {
      title: translate(this.language, "dialog.gameProgram", { game: workspace.name }),
      ...(start ? { defaultPath: start } : {}),
      properties: ["openFile"],
      filters: [{ name: translate(this.language, "dialog.gameProgram.filter"), extensions: ["exe"] }],
    });
    const file = result.filePaths[0];
    if (result.canceled || !file) return;
    // The game may have gone to Trash while the dialog was open.
    this.gameWorkspace(workspaceId);
    setGameProgram(this.library, workspaceId, checkGameProgram(file));
    this.gameWatcher.programChanged(workspaceId);
  }

  /** Steam's folder on this PC for folder calls (steam-cloud.ts). Only Windows has its cloud saves. */
  private readonly steamFolder = steamFolderFinder(async () => (process.platform === "win32" ? lookUpSteamDir() : null));

  /**
   * Where Documents, Saved Games and AppData's three folders are on this PC, and the folders no module may read from
   * (folder-access.ts). Looked up when a folder call needs them, so a PC whose known folders the system can't say still
   * opens every panel.
   */
  private folderPlaces(): Omit<FolderPlaces, "steam"> {
    const at = (name: Parameters<typeof app.getPath>[0]): string | null => {
      try {
        return app.getPath(name);
      } catch {
        return null;
      }
    };
    const home = at("home") ?? os.homedir();
    const documents = !app.isPackaged && process.env.TAVORA_DOCUMENTS_DIR ? path.resolve(process.env.TAVORA_DOCUMENTS_DIR) : (at("documents") ?? path.join(home, "Documents"));
    const env = (name: string) => process.env[name] || null;
    const known = [at("desktop"), at("downloads"), at("pictures"), at("music"), at("videos"), env("OneDrive"), env("OneDriveConsumer"), env("OneDriveCommercial")];
    // A test run that points Documents into the temp folder (under Local AppData) keeps Local AppData open, only there.
    const testDocuments = !app.isPackaged && Boolean(process.env.TAVORA_DOCUMENTS_DIR);
    const closed = [at("appData"), testDocuments ? null : env("LOCALAPPDATA"), env("APPDATA"), env("ProgramData"), env("SystemRoot"), env("windir")];
    // Where Tavora saves for the user and for every module (key files, zips, every module's saved files and pictures,
    // the cloud copy): never a module's to read.
    const tavora = (find: () => string): string | null => {
      try {
        return find();
      } catch {
        return null;
      }
    };
    const own = [tavora(documentsFolder), tavora(picturesFolder), tavora(exportsFolder), this.files.root(), this.copySync.view().folder];
    // A game's install folder may be inside them, never one of them (folder-access.ts isRefusedInstall).
    const programFiles = [env("ProgramFiles"), env("ProgramFiles(x86)"), env("ProgramW6432")];
    return {
      roots: {
        Documents: documents,
        "Saved Games": path.join(home, "Saved Games"),
        // LocalLow has no getPath: it is the known folder LocalAppDataLow, which Windows keeps in the user's AppData.
        "AppData/LocalLow": path.join(home, "AppData", "LocalLow"),
        // Where Windows says they are. Elsewhere these names mean nothing: never that system's own app data.
        "AppData/Local": (process.platform === "win32" && !testDocuments && env("LOCALAPPDATA")) || path.join(home, "AppData", "Local"),
        "AppData/Roaming": (process.platform === "win32" && at("appData")) || path.join(home, "AppData", "Roaming"),
      },
      home,
      userData: app.getPath("userData"),
      known: known.filter((place): place is string => place !== null),
      closed: closed.filter((place): place is string => place !== null),
      own: own.filter((place): place is string => place !== null),
      programFiles: programFiles.filter((place): place is string => place !== null),
    };
  }

  /** Hosts a module may reach now: its grant, as far as the module installed now, of the same owner, still asks for them. */
  private networkHostsOf(module: Pick<InstalledModule, "owner" | "manifest">): ReadonlySet<string> {
    const current = sameOwner(module, this.modules);
    return new Set(current ? this.grants.allowed(current).network : []);
  }

  private createBrowser(record: InstanceRecord, workspace: TavoraWorkspace): void {
    const { instanceId } = record;
    const panel: BrowserPanel = new BrowserPanel({
      instanceId,
      devTools: this.options.devTools,
      background: () => this.appearance.host.tokens.background,
      cornerRadius: () => this.appearance.corners().page,
      sessionFor: (kind) => this.browserSessionFor(kind, workspace.id),
      isSharedSite: (url) => this.isSiteListed("sharedSites", url),
      adblockOn: (url) => !this.isSiteListed("adblockOff", url),
      swap: (previous, next) => {
        if (previous) {
          this.panels.unbindContents(panel, previous.webContents.id);
          this.window.contentView.removeChildView(previous);
        }
        const id = next.webContents.id;
        this.panels.bindContents(panel, id);
        next.webContents.once("destroyed", () => this.panels.unbindContents(panel, id));
        this.watchShortcuts(next.webContents);
        this.window.contentView.addChildView(next);
        if (previous) this.panels.applyBounds();
      },
      onAddress: (url) => {
        if (this.panels.get(instanceId) !== panel) return;
        void this.data.panelState.set(instanceId, { url }).catch((error: unknown) => console.error("[tavora]", error));
      },
      onOpenTab: (url, background, referrer) => {
        try {
          this.openBrowserTab(instanceId, url, background, referrer);
        } catch (error) {
          // The workspace is full; the user is told the same as for Add module.
          if (error instanceof WorkspaceError) this.notice = error.message;
        } finally {
          this.pushState();
        }
      },
      // Ctrl+W in the page: closed by the host UI, as from its tab, so it offers Undo.
      onCloseTab: () => {
        if (!this.window.isDestroyed() && !this.window.webContents.isDestroyed()) this.window.webContents.send("host:shortcut", `close:${instanceId}`);
      },
      onFocusAddress: () => {
        this.window.webContents.focus();
        this.window.webContents.send("host:shortcut", `address:${instanceId}`);
      },
      onChange: () => this.pushState(),
    });
    this.panels.open(record, () => ({ adapter: panel, start: () => panel.attach() }));
    // The page the panel showed last time opens again.
    void this.data.panelState.get(instanceId).then(
      (saved) => this.panels.get(instanceId) === panel && panel.reopen((saved as { url?: unknown } | null)?.url),
      () => undefined,
    );
  }

  /** Sends Tavora's own shortcuts to the host UI, from the host page and from module panels. */
  private watchShortcuts(contents: WebContents): void {
    contents.on("before-input-event", (event, input) => {
      if(input.key==="Escape"&&this.tooltips?.state.current){event.preventDefault();this.tooltips.close();return;}
      // Typing in a panel over the game is the panel's: Tavora's shortcuts don't pull the keyboard away to the main window.
      if (this.panels.isLentContents(contents.id)) return;
      const shortcut = shortcutFor(input);
      if (!shortcut) return;
      event.preventDefault();
      if (contents !== this.window.webContents) this.window.webContents.focus();
      this.window.webContents.send("host:shortcut", shortcut);
    });
  }

  /**
   * A module's browser storage grew past the limit (storage-guard.ts): its panels in that workspace stop, and Tavora asks
   * whether to clear the storage (storage-purge.ts). One question per module and workspace, however many panels; questions
   * about several show one after another. A question that ends unanswered (its panels closed, the module went, Tavora
   * quit) clears nothing.
   */
  private readonly storageOver = new StorageOverFlow({
    pages: (moduleId, ses) => viewsInSession(this.moduleViews(), moduleId, ses),
    owner: (moduleId) => this.modules.get(moduleId)?.owner,
    ask: (question) => this.questions.ask("storageOver", { module: question.moduleId }, question).answer,
    stillThere: (question) => this.modules.get(question.moduleId)?.owner === question.owner && isLive(this.library, question.workspaceId),
    changed: () => {
      if (!this.window.isDestroyed()) this.pushState();
    },
  });

  private closeAllViews(): void {
    this.cover.cancel();
    // A panel in the layer goes on running there, also while another workspace or Home is shown.
    this.panels.closeAll();
  }

  /** What the pages of these panels use, in bytes (their processes' private memory); null when none has a process yet. */
  private memoryOf(instanceIds: readonly string[]): number | null {
    const pids = new Set<number>();
    for (const instanceId of instanceIds) {
      const adapter = this.panels.get(instanceId);
      const contents = adapter ? webContents.fromId(adapter.webContentsId) : undefined;
      const pid = contents && !contents.isDestroyed() ? contents.getOSProcessId() : 0;
      if (pid) pids.add(pid);
    }
    if (pids.size === 0) return null;
    let kilobytes = 0;
    for (const metric of app.getAppMetrics()) if (pids.has(metric.pid)) kilobytes += metric.memory.privateBytes ?? metric.memory.workingSetSize;
    return kilobytes * 1024;
  }

  /** A panel's module view; undefined for a Browser panel or when it has none. */
  private moduleView(instanceId: string): ModuleView | undefined {
    const view = this.panels.get(instanceId);
    return view instanceof ModuleView ? view : undefined;
  }

  private moduleViews(): ModuleView[] {
    return this.panels.adapters().flatMap((view) => (view instanceof ModuleView ? [view] : []));
  }

  /** The module view whose page has these contents (what a page's own requests are judged by). */
  private moduleByContents(contentsId: number): ModuleView | undefined {
    const view = this.panels.byWebContents(contentsId);
    return view instanceof ModuleView ? view : undefined;
  }

  private browserPanel(instanceId: string): BrowserPanel | undefined {
    const view = this.panels.get(instanceId);
    return view instanceof BrowserPanel ? view : undefined;
  }

  private browserPanels(): BrowserPanel[] {
    return this.panels.adapters().flatMap((view) => (view instanceof BrowserPanel ? [view] : []));
  }

  /** The Browser panel whose page has these contents (what the page's requests are judged by). */
  private browserByContents(contentsId: number): BrowserPanel | undefined {
    const view = this.panels.byWebContents(contentsId);
    return view instanceof BrowserPanel ? view : undefined;
  }

  private nativePanel(instanceId: string): ModuleView | BrowserPanel | undefined {
    const view = this.panels.get(instanceId);
    return view instanceof ModuleView || view instanceof BrowserPanel ? view : undefined;
  }

  /** The GPU process went and Chromium started a new one: every page is asked to draw again and the panels are placed again, so none stays blank. */
  redrawAfterGpuLoss(): void {
    if (this.window.isDestroyed()) return;
    this.window.webContents.invalidate();
    for (const panel of this.nativePanels()) if (!panel.view.webContents.isDestroyed()) panel.view.webContents.invalidate();
    this.panels.applyBounds();
  }

  private nativePanels(): (ModuleView | BrowserPanel)[] {
    return this.panels.adapters().flatMap((view) => (view instanceof ModuleView || view instanceof BrowserPanel ? [view] : []));
  }

  /**
   * Panel menu > Show in game. The click is the user's consent; the panel must be one of the workspace shown now, and of a
   * type the module marked `inGame`. It is over the game only while the user holds the in-game layer open.
   */
  private showPanelInGame(instanceId: string): void {
    const workspace = this.workspace;
    const record = workspace && this.records(workspace.id).find((item) => item.instanceId === instanceId);
    const module = record && this.modules.get(record.moduleId);
    if (!workspace || !record || !module || !this.moduleView(instanceId)) throw new WorkspaceError("error.panelClosed");
    if (!this.canShowInGame(record)) throw new WorkspaceError("error.panelNotInGame");
    const viewport = this.modulePanels.typeOf(record)?.viewport ?? this.shown(module.manifest).viewport;
    const result = this.gameOverlays.showPanel(
      { owner: module.owner, moduleId: module.manifest.id, workspaceId: workspace.id, instanceId },
      { width: viewport.preferredWidth, height: viewport.preferredHeight },
    );
    if (result === "full") this.notice = translate(this.language, "overlays.full");
  }

  /** The name a panel's tab shows, for Settings > Overlays; null once the panel is gone. */
  private panelName(instanceId: string): string | null {
    const view = this.moduleView(instanceId);
    if (view) {
      const module = this.modules.get(view.moduleId);
      return view.typeName ?? (module ? this.shown(module.manifest).name : null);
    }
    // Its workspace is not the one shown: named from its record.
    const record = this.recordOf(instanceId);
    const module = record && this.modules.get(record.moduleId);
    if (!record || !module) return null;
    return this.modulePanels.typeOf(record)?.name ?? this.shown(module.manifest).name;
  }

  /** A panel's record, in whichever workspace it is. */
  private recordOf(instanceId: string, workspaceId?: string): InstanceRecord | undefined {
    for (const id of workspaceId ? [workspaceId] : Object.keys(this.library.workspaces)) {
      const record = this.records(id).find((item) => item.instanceId === instanceId);
      if (record) return record;
    }
    return undefined;
  }

  /** What the in-game layer knows of a panel: its tab's name, whether its type allows the game, when it was used, the size it prefers. */
  private panelInfo(instanceId: string, workspaceId?: string): PanelInfo | null {
    const record = this.recordOf(instanceId, workspaceId);
    const module = record && this.modules.get(record.moduleId);
    if (!record) return null;
    // Unknown (module not loaded yet) counts as allowed: a panel is dropped only when its type is known to say no. A module without panel types says it at the top (`inGame`), as To-Dos does.
    // A Browser panel can never be lent to the layer, so it doesn't stay in a setup.
    const allowed = record.moduleId !== BROWSER_MODULE_ID && (this.modulePanels.typeOf(record) === undefined || this.canShowInGame(record));
    const viewport = module && (this.modulePanels.typeOf(record)?.viewport ?? this.shown(module.manifest).viewport);
    return {
      name: this.panelName(instanceId),
      allowed,
      usedAt: this.moduleView(instanceId)?.usedAt ?? 0,
      preferred: viewport ? { width: viewport.preferredWidth, height: viewport.preferredHeight } : null,
      minimum: viewport ? panelMinimum(viewport) : null,
    };
  }

  private frozenShown: (() => void) | null = null;

  /** Resolves once the host UI says the panels' still images are on screen, or after FROZEN_SHOWN_CAP_MS. */
  private frozenOnScreen(): Promise<void> {
    this.frozenShown?.();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        if (this.frozenShown === done) this.frozenShown = null;
        resolve();
      };
      const timer = setTimeout(done, FROZEN_SHOWN_CAP_MS);
      this.frozenShown = done;
    });
  }

  /** Each panel's start, step by step, in ms since its workspace began to open (TAVORA_TIMINGS). */
  private logStartSteps(views: PanelViewAdapter[], startedAt: number): void {
    if (!timingLog) return;
    const at = (ms: number) => Math.round(ms - startedAt);
    if (this.openingPlacedAt !== null) timingLog(`  host UI placed the panels at ${at(this.openingPlacedAt)} ms`);
    for (const view of views.filter((item): item is ModuleView => item instanceof ModuleView)) {
      const steps = [...view.startSteps].map(([name, ms]) => `${name} ${at(ms)}`).join(", ");
      if (steps) timingLog(`  ${view.moduleId}${view.typeName ? ` (${view.typeName})` : ""}: ${steps}`);
    }
  }

  /** With TAVORA_TIMINGS, says how long each panel took to draw once shown: without being covered, it showed empty that long. */
  private logDraws(views: PanelViewAdapter[], what: string): void {
    if (!timingLog) return;
    const shownAt = performance.now();
    for (const view of views.filter((item): item is ModuleView => item instanceof ModuleView)) {
      void view.drawn.then(() => timingLog?.(`${what}: ${view.moduleId}${view.typeName ? ` (${view.typeName})` : ""} drew ${Math.round(performance.now() - shownAt)} ms after it was shown`));
    }
  }

  /** A place on the window from the host UI, or null when it is none. */
  private windowRect(raw: unknown) {
    return clampRect(raw, this.window.getContentBounds());
  }

  /** Tavora's emblem as a data: URL for the cover's fire, from the built host UI (or its dev server); null when it cannot be read. */
  private static async readEmblem(options: HostOptions): Promise<string | null> {
    const name = "brand/emblem-transparent-512.png";
    try {
      const bytes = options.devServer
        ? Buffer.from(await (await fetch(new URL(name, options.devServer), { signal: AbortSignal.timeout(2_000) })).arrayBuffer())
        : await readFile(path.join(options.rendererDir, name));
      return `data:image/png;base64,${bytes.toString("base64")}`;
    } catch {
      return null;
    }
  }

  /**
   * Opens the dialog that sets an overlay's key (`overlay`), or the in-game layer's own (null). It is answered by
   * hotkey-answer. The set-overlay-key action and the Key row of a frame's menu on the Overlay page (which the layer on
   * the canvas can show too, and it can't run host actions) both come here.
   */
  private askOverlayKey(overlay: GameOverlaySubject | null): void {
    if (overlay && !this.gameOverlays.hasKey(overlay)) return;
    const binding = overlay ? toggleBinding(overlay) : layerBinding();
    const names = this.gameOverlays.dialogNames(binding);
    void this.streaming.askOverlayKey(binding, names.label, { module: names.module, action: names.action });
  }

  // ── Settings over the Overlay page ───────────────────────────────────

  /**
   * The Overlay page's Settings button: the panel behind the item comes up in its dialog over the page, which stays where it is
   * (the panel runs in the background while the page is open; one that does not is started quietly), and hears which thing
   * the user means (panel.onOpenSettings). A page without a handler shows the panel as it is. Closing the dialog leaves the
   * user on the Overlay page. An overlay names no panel, so the first panel of its module in that workspace is used.
   */
  private openSettingsOverOverlayPage(item: { workspaceId: string; moduleId: string; instanceId: string | null; key: string | null }): void {
    const entry = this.library.workspaces[item.workspaceId];
    if (this.window.isDestroyed() || !entry || entry.trashedAt) return;
    const record = this.records(entry.id).find((one) => (item.instanceId ? one.instanceId === item.instanceId : one.moduleId === item.moduleId));
    const module = record && this.modules.get(record.moduleId);
    if (!record || !module) return;
    if (!this.panels.has(record.instanceId)) this.createView(record, { id: entry.id, displayName: entry.name, kind: entry.kind });
    const view = this.moduleView(record.instanceId);
    if (!view) return;
    this.panelDialogs.openSettings(record.instanceId, module, view, item.key);
  }

  // ── State ────────────────────────────────────────────────────────────

  private supportsWorkspace(module: InstalledModule, workspaceId: string): boolean {
    const { games } = module.manifest;
    const entry = this.library.workspaces[workspaceId];
    // A personal workspace belongs to no game: only modules for any game that did not opt out go there.
    if (entry?.kind === "personal") return allowsPersonalWorkspaces(module.manifest);
    if (!entry) return games.length === 0 || games.includes(workspaceId);
    return isForWorkspaceGame(games, entry);
  }

  private workspaceView(workspace: WorkspaceEntry): WorkspaceView {
    return {
      id: workspace.id,
      kind: workspace.kind,
      name: workspace.name,
      ...this.gameIcons.view(workspace),
      gameIds: workspaceGameIds(workspace),
      builtIn: workspace.catalogId !== null,
      steamAppId: workspace.steamAppId,
      addedAt: workspace.addedAt,
      lastOpenedAt: workspace.lastOpenedAt,
    };
  }

  /** The catalog modules new for the user's games, named in their language; the game by the user's own workspace name. */
  private newModulesView(): NewModuleView[] {
    return this.moduleCatalog.newModules().map(({ entry, game }) => {
      const texts = shownTexts(entry, this.language);
      const workspace = game.workspaceIds.map((id) => this.library.workspaces[id]).find((item) => item !== undefined);
      return {
        id: entry.id,
        name: texts.name,
        description: texts.description,
        game: workspace?.name ?? game.name ?? this.gameName(game.id) ?? game.id,
        workspaceIds: game.workspaceIds,
      };
    });
  }

  /** What the host UI shows. */
  private viewState(): HostViewState {
    const library = this.library;
    const current = this.workspace;
    const workspace = current ? this.workspaces.workspace(current.id) : emptyWorkspace();
    const workspaces: Record<string, WorkspaceView> = {};
    for (const entry of Object.values(library.workspaces)) {
      if (entry.trashedAt === null) workspaces[entry.id] = this.workspaceView(entry);
    }
    const pending = this.questions.snapshot();
    return {
      screen: this.screen,
      currentWorkspaceId: current?.id ?? null,
      library: {
        workspaces,
        folders: structuredClone(library.folders),
        root: sortedRoot(library, this.openedAtStart),
        favorites: [...library.favorites],
        recent: recentWorkspaces(library, 8).map((entry) => entry.id),
        trash: trashedWorkspaces(library).map((entry) => ({
          workspace: this.workspaceView(entry),
          trashedAt: entry.trashedAt!,
          purgeAt: purgeDate(entry).toISOString(),
        })),
        sort: library.sort,
        startup: library.startup,
        closeAction: closeActionOf(library),
        gameStart: library.gameStart,
        gameEndWorkspaceId: library.gameEndWorkspaceId && isLive(library, library.gameEndWorkspaceId) ? library.gameEndWorkspaceId : null,
        grayscaleText: library.grayscaleText,
        onlineSearch: library.onlineSearch,
        autoUpdate: library.autoUpdate,
        autoUpdateModules: library.autoUpdateModules,
        newModules: newModulesOn(library),
        steamIcons: library.steamIcons,
        moduleIcons: library.moduleIcons,
        panelStyle: library.panelStyle,
        tabOverflow: library.tabOverflow,
        toasts: library.toasts,
        steamProfile: library.steamProfile,
        askedModules: [...library.askedModules],
        onboarded: library.onboarded,
        makesModules: library.makesModules,
        seenVersion: library.seenVersion,
        rail: { ...library.rail },
        browser: { sharedSites: [...library.browser.sharedSites], adblockOff: [...library.browser.adblockOff] },
        moduleLinks: moduleLinksOf(library),
        logoLook: logoLookOf(library),
      },
      newModules: this.newModulesView(),
      modules: [...this.modules.values()].map((module) => ({
        id: module.manifest.id,
        owner: module.owner,
        name: this.shown(module.manifest).name,
        description: this.shown(module.manifest).description ?? null,
        available: current !== null && this.supportsWorkspace(module, current.id),
        ...(current !== null && library.workspaces[current.id] && isMadeForGame(module.manifest.games, library.workspaces[current.id]!) ? { madeForGame: true as const } : {}),
        ...(module.manifest.games.length ? { games: moduleGames(module.manifest.games, (id) => this.gameName(id)) } : {}),
        minWidth: module.manifest.viewport.minWidth,
        minHeight: module.manifest.viewport.minHeight,
        ...(module.manifest.viewport.wide ? { wide: { ...module.manifest.viewport.wide } } : {}),
        panels: panelTypes(this.shown(module.manifest)).map((type) => ({
          id: type.id,
          name: type.name,
          icon: this.moduleInfo.get(module.manifest.id)?.panelIcons[type.id] ?? null,
          minWidth: type.viewport.minWidth,
          minHeight: type.viewport.minHeight,
          ...(type.viewport.wide ? { wide: { ...type.viewport.wide } } : {}),
        })),
        provenance: module.provenance,
        development: isExampleModule(module.manifest.id) || module.developmentFolder !== undefined,
        ...(module.developmentFolder !== undefined ? { developmentFolder: true as const } : {}),
        project: module.developmentProject !== undefined,
        version: module.manifest.version,
        origin: this.moduleInfo.get(module.manifest.id)?.origin ?? { kind: "dev" as const, folder: "" },
        removable: this.moduleInfo.get(module.manifest.id)?.removable ?? false,
        fromCatalog: this.catalogModules.has(module.manifest.id),
        ...(this.catalogModules.has(module.manifest.id) || (this.official.on && module.shippedVersion !== undefined) ? { updatable: true as const } : {}),
        support: module.manifest.support ?? null,
        publisher: publisherOf(module),
        publisherName: ((key) => (key ? this.publisherNames.name(key) : null))(publisherOf(module)),
        localDataWaiting: this.moduleLeftovers.localWaiting(module),
        icon: this.moduleInfo.get(module.manifest.id)?.icon ?? null,
        permissions: {
          asks: {
            network: [...module.manifest.permissions.network],
            connectors: [...(module.manifest.permissions.connectors ?? [])],
            folders: (module.manifest.permissions.folders ?? []).map(folderKey),
            ...(module.manifest.permissions.organize ? { organize: module.manifest.permissions.organize.map(organizeKey) } : {}),
            ...(withGamePanelType(module.manifest) ? { withGame: true } : {}),
          },
          granted: this.grants.allowed(module),
          missing: this.missingWithRules(module),
        },
        ...((name) => (name ? { gameName: name } : {}))(this.withGameName(module)),
        ...(module.manifest.accounts?.length ? { accounts: module.manifest.accounts.map((item) => ({ service: accountName(item), kind: isApiKeyAccount(item) ? ("api-key" as const) : ("oauth" as const) })) } : {}),
        organize: this.organize.view(module),
        usedIn: this.workspacesUsing(module.manifest.id),
        notes: this.notesSeen.view(module),
        ...((pending, back) => {
          const view = (waiting: PendingUpdate) => ({ version: waiting.version, asks: { network: [...waiting.asks.network], connectors: [...waiting.asks.connectors], folders: [...waiting.asks.folders], ...(waiting.asks.organize ? { organize: [...waiting.asks.organize] } : {}), ...(waiting.asks.withGame ? { withGame: true } : {}) } });
          return {
            update: pending ? { ...view(pending), notes: pending.notes, ...(pending.back === "taken-back" ? { takenBack: { reason: pending.reason ?? null } } : {}) } : null,
            // An older version the user picked that waits for their yes isn't an update: only its own dialog shows it.
            ...(back ? { goingBack: view(back) } : {}),
          };
        })(this.lifecycle.updates.pending(module.manifest.id), this.lifecycle.updates.goingBack(module.manifest.id)),
        ...((blocked) => (blocked ? { updateNeedsNewer: { ...blocked } } : {}))(this.lifecycle.updates.needsNewer(module.manifest.id)),
        ...(this.catalogModules.has(module.manifest.id) && isVersionKept(this.library, module.owner, module.manifest.id) ? { keepVersion: true as const } : {}),
      })),
      moduleProblems: this.moduleProblems.filter((problem) => !problem.developmentFolder && !problem.official).map(({ folder, path: full, message, kind, values }) => ({ folder, path: full, message, ...(kind ? { kind } : {}), ...(values ? { values } : {}) })),
      devBuild: !app.isPackaged,
      startWithWindows: this.startMode,
      officialPublish: this.officialPublishing.view(),
      developmentFolders: this.developmentFolders.view(),
      leftoverModuleData: this.moduleLeftovers.view(),
      panels: workspace.instances.map((record) => {
        const view = this.nativePanel(record.instanceId);
        const type = this.modulePanels.typeOf(record);
        const module = this.modules.get(record.moduleId);
        // A development module that cannot load right now is named from its manifest until it loads.
        const name = type?.name ?? (module ? this.shown(module.manifest).name : (waitingModules(this.moduleProblems).get(record.moduleId) ?? movedModule(record.moduleId)?.name ?? record.moduleId));
        const panelType = record.panelType ?? null;
        const openedFrom = this.panels.openedFrom(record.instanceId);
        const placement = this.panels.placement(record.instanceId);
        if (type === undefined) {
          // Discord voice is paused (shared/discord-voice.ts), installed or not: its panel says so and offers nothing.
          const paused = isVoicePaused(record.moduleId);
          // A module that left Tavora for the catalog and is not installed yet: its panel offers to install it.
          const moved = !paused && !module && movedModule(record.moduleId) !== undefined;
          return {
            instanceId: record.instanceId,
            moduleId: record.moduleId,
            panelType,
            name: moved || paused ? name : (record.panelType ?? name),
            status: "unavailable" as const,
            waiting: false,
            content: null,
            ...(moved ? { moved } : {}),
            ...(paused ? { paused } : {}),
          };
        }
        const content = record.content?.title ?? null;
        if (!(view instanceof BrowserPanel)) {
          const status = view?.status ?? "loading";
          // Hidden until its page has its data.
          const overGame = this.panels.isLent(record.instanceId);
          // A new page is also waiting until it has drawn once: its loader stays under the see-through view until then.
          const question = this.panelQuestions.of(record, workspace.instances);
          const phase = view?.phase ?? "loading";
          const waiting = !question && !overGame && (phase === "loading" || phase === "settling" || phase === "revealed");
          const inGame = this.gameOverlays.hasPanel(record.instanceId);
          const live = this.gameOverlays.liveFor(record.instanceId, this.modules.get(record.moduleId)?.owner ?? "", record.moduleId, current?.id ?? "");
          return {
            instanceId: record.instanceId,
            moduleId: record.moduleId,
            panelType,
            name,
            status,
            waiting,
            content,
            ...(question ? { question } : {}),
            ...(overGame ? { overGame } : {}),
            ...(this.canShowInGame(record) ? { canInGame: true } : {}),
            ...(inGame ? { inGame } : {}),
            ...(live ? { live } : {}),
            ...(placement ? { placement } : {}),
          };
        }
        const browser = view.state;
        // A Browser tab is named after its page, like a browser tab.
        const title = (browser.title || browser.host).trim().slice(0, 80);
        return { instanceId: record.instanceId, moduleId: record.moduleId, panelType, name: title || name, status: view.status, waiting: false, content: null, browser, ...(openedFrom ? { openedFrom } : {}) };
      }),
      layout: workspace.layout,
      layoutEpoch: this.workspaces.epoch,
      opening: this.panels.opening,
      ...pending,
      folderSaved: this.folderSaves.notice,
      folderSaves: this.folderSaves.view(),
      fileRules: ((rules) => ({ save: [...rules.save], organize: rules.organize.map(({ type, roots }) => ({ type, roots: [...roots] })) }))(this.safetyLists.fileRules()),
      runningGameId: this.running.filter((id) => id !== this.workspaceId && isLive(this.library, id)).at(-1) ?? null,
      workspaceRunning: this.workspaceId !== null && this.running.includes(this.workspaceId),
      startable: this.startableNow(),
      unlistedGame: this.unlistedRunning.length ? unlistedToOffer(this.unlistedRunning, liveWorkspaces(this.library), this.running, this.library.gameStart) : null,
      pendingGameSwitch: pending.pendingGameSwitch && isLive(this.library, pending.pendingGameSwitch) ? pending.pendingGameSwitch : null,
      streaming: this.streaming.view(),
      gameOverlays: this.gameOverlays.view(),
      hotkeyRequest: ((request) => request && { ...request, streamDeck: STREAM_DECK_OFFERED && (this.streamDeck?.takesDialogKey() ?? false) })(this.streaming.request()),
      streamDeck: STREAM_DECK_OFFERED ? (this.streamDeck?.view() ?? null) : null,
      moduleFiles: { folder: this.files.root(), custom: this.files.custom, available: this.files.available, moving: this.files.moving },
      snapshots: workspace.snapshots.map(({ id, name, savedAt }) => ({ id, name, savedAt })),
      notice: this.notice,
      saveFailing: this.saveFailing,
      keptAside: unreadableFilesKept(),
      sweepHold: this.sweepHold,
      sealedHeld: sealedFilesHeld(),
      profile: this.userProfile.view(),
      restartPending: library.grayscaleText !== this.options.grayscaleText,
      appearance: this.appearance.view(),
      language: { setting: library.language, resolved: this.language },
      appVersion: app.getVersion(),
      update: this.updates?.state ?? { status: "idle", checkedAt: null, failed: false },
    };
  }

  /** The language of Tavora's texts now. */
  get language(): Language {
    return Host.languageOf(this.library, this.options);
  }

  private static languageOf(library: Pick<Library, "language">, options: Pick<HostOptions, "systemLocale">): Language {
    return resolveLanguage(library.language, options.systemLocale ?? app.getLocale());
  }

  /** A module's manifest with its name, description, panel and action names in Tavora's language now. */
  shown(manifest: ModuleManifest): ModuleManifest {
    return translateManifest(manifest, this.language);
  }

  private pushState(): void {
    clearImmediate(this.statePush);
    this.statePush = undefined;
    // Hotkeys follow the workspace shown now and its panels, which most changes that push the state can move.
    this.streaming?.sync();
    // So do the panels running with their game: one of that type added to (or closed in) its workspace takes over.
    this.syncWithGame();
    this.syncConnection();
    // Stream Deck keys show the state that may have changed (nothing to do while no plugin is connected).
    this.streamDeck?.refresh();
    // A module that may no longer organize a folder (a version that stopped asking, its folder taken back) loses its
    // Automatic now, so a later yes never brings it back without Tavora's question.
    // Optional: the state may be pushed while Tavora is still being set up.
    void this.organize?.settle().catch((error: unknown) => console.error("[tavora] turning off organizing automatically failed", error));
    if (!this.window.isDestroyed()) this.window.webContents.send("host:state", this.viewState());
    // Modules came or went, the language changed or a panel opened: Settings' accounts follow (sent only when changed).
    // Optional: the state may be pushed while Tavora is still being set up.
    this.connectedAccounts?.changed();
    if (this.canvas) {
      this.canvas.sendHostState(this.viewState());
      this.layout.refresh();
    }
  }

  private statePush: ReturnType<typeof setImmediate> | undefined;

  /**
   * The connection watcher runs while the System Monitor module is in any workspace and the user has granted
   * it System info, whether or not a panel is shown, so drops are logged. Asked after every change of panels or grants.
   */
  private syncConnection(): void {
    if (!this.connection) return;
    const present = this.workspaces.workspacesUsing(SYSTEM_MONITOR_ID).length > 0;
    const monitor = this.modules.get(SYSTEM_MONITOR_ID);
    this.connection.setActive(process.platform === "win32" && present && monitor !== undefined && this.connectorsOf(monitor).has("system-info"));
  }

  /** Pushes the state once for a burst of changes, such as every panel of a workspace that just opened loading at once. */
  private pushStateSoon(): void {
    this.statePush ??= setImmediate(() => this.pushState());
  }

  private saveLibrary(): void {
    this.savedData.saveLibrary(this.library);
  }

  /** Also tells the caller whether the write landed. */
  private saveProfile(): Promise<void> {
    return this.savedData.saveProfile(this.profile);
  }

  /**
   * The host page sends what it has not saved yet (the dock waits a moment after each change before it saves the
   * layout), as the window closes or Tavora quits. Resolves once it has, or after PAGE_SAVE_CAP_MS when it doesn't
   * answer.
   */
  private pageSaved(): Promise<void> {
    if (this.window.isDestroyed() || this.window.webContents.isDestroyed()) return Promise.resolve();
    const seq = ++this.pageSaveSeq;
    return new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.pageSaves.delete(seq);
        resolve();
      };
      const timer = setTimeout(done, PAGE_SAVE_CAP_MS);
      this.pageSaves.set(seq, done);
      this.window.webContents.send("host:save-now", seq);
    });
  }

  /**
   * Every panel's page saves what it still has and closes, once, as the window closes or Tavora quits. Resolves when
   * they have, at most a moment after CLOSE_CAP_MS whatever a page does.
   */
  private closePanelPages(): Promise<void> {
    if (this.panelPages.step !== "running") return this.panelPages.done;
    this.left.stop();
    const limit = new Promise<void>((resolve) => setTimeout(resolve, CLOSE_CAP_MS + 500).unref());
    const done: Promise<void> = Promise.race([Promise.resolve().then(() => this.panels.disposeAll()), limit])
      .catch((error: unknown) => console.error("[tavora] closing the panels failed", error))
      .then(() => void (this.panelPages = { step: "closed", done }));
    this.panelPages = { step: "closing", done };
    return done;
  }

  /** Resolves once pending writes are on disk, with everything still running (the cloud copy calls this before each sync). */
  async saveAll(): Promise<void> {
    this.workspaces.flush();
    await this.gameOverlays?.save();
    await this.streaming?.save();
    return this.savedData.flush();
  }

  /** Quitting: resolves once pending writes are on disk; keys go back to the system and the overlay server stops. */
  async flush(): Promise<void> {
    // What is waiting goes to disk at once (an update's installer doesn't wait long), and again once the pages have saved.
    this.workspaces.flush();
    // The connection log is written at quit (its dispose), here too when Quit comes before the window closes, and
    // quitting waits for it.
    this.connection.dispose();
    await Promise.all([this.pageSaved(), this.closePanelPages(), this.savedData.flush(), this.connection.flush(), settleSerial()]);
    await this.gameOverlays?.shutdown();
    await this.streaming?.shutdown();
    await this.streamDeck?.shutdown();
    await this.connectedAccounts.flush();
    return this.savedData.flush();
  }

  /** Looks at the running programs while "When a game starts", game overlays or a panel running with its game need it. */
  private syncGameWatcher(): void {
    // A panel that listens for its games (game.running) keeps it running too, so it never hears from a watch that is off.
    if (this.library.gameStart !== "off" || this.gameOverlays?.needsWatcher() || this.withGameWanted() || this.gameStates?.watched || this.streamDeck?.needsWatcher()) this.gameWatcher.start();
    else this.gameWatcher.stop();
  }

  /** Closes every window Tavora drew over a game and every preview, at once (quitting, a signal, the process exiting). */
  closeOverlayWindows(): void {
    this.gameOverlays?.closeNow();
    this.previews?.closeAll();
    this.layout?.close();
  }

  /**
   * What a Stream Deck key can do, for Settings: Tavora's own actions, every overlay and panel in the setups, and the
   * module actions Tavora knows a target of (from their hotkeys, and from keys set already).
   */
  private streamDeckActions(): DeckActionOption[] {
    const say = (key: MessageKey) => translate(this.language, key);
    const options: DeckActionOption[] = [];
    const add = (option: Omit<DeckActionOption, "value">) => {
      const value = actionValue(option.action);
      if (!options.some((other) => other.value === value)) options.push({ ...option, value });
    };
    const tavora = say("streamDeck.group.tavora");
    add({ action: { type: "start-stop" }, label: say("overlays.startKeyLabel"), group: tavora, workspaceId: null });
    add({ action: { type: "layer" }, label: say("overlays.layerLabel"), group: tavora, workspaceId: null });
    add({ action: { type: "open" }, label: say("streamDeck.action.open"), group: tavora, workspaceId: null });
    const overlays = say("streamDeck.group.overlays");
    for (const item of this.gameOverlays.keyItems()) {
      const { owner, moduleId, workspaceId, target } = item.binding;
      add({ action: { type: "overlay", owner, moduleId, workspaceId, target }, label: item.label, group: overlays, workspaceId: item.workspaceId });
    }
    const moduleName = (moduleId: string) => this.installed.shown(moduleId)?.manifest.name ?? moduleId;
    for (const hotkey of this.streaming.hotkeyViews()) {
      add({
        action: { type: "module", owner: hotkey.owner, moduleId: hotkey.moduleId, workspaceId: hotkey.workspaceId, action: hotkey.action, target: hotkey.target, label: hotkey.label },
        label: `${hotkey.label} · ${hotkey.actionName}`,
        group: hotkey.moduleName,
        workspaceId: hotkey.workspaceId,
      });
    }
    // What keys do already stays on offer, also an overlay that is gone (so the Picker shows what the key does).
    for (const key of this.streamDeck?.store.all() ?? []) {
      for (const action of [key.everywhere, ...Object.values(key.games)]) {
        if (action?.type === "module") {
          const name = this.installed.shown(action.moduleId)?.manifest.actions?.find((one) => one.id === action.action)?.name ?? action.action;
          add({ action, label: `${action.label} · ${name}`, group: moduleName(action.moduleId), workspaceId: action.workspaceId });
        } else if (action?.type === "overlay") {
          add({ action, label: translate(this.language, "streamDeck.gone", { name: action.target }), group: overlays, workspaceId: action.workspaceId });
        }
      }
    }
    return options;
  }

  /** Stream overlays, game overlays, overlay previews and the Overlay page, wired from the objects that own what they read (overlay-wiring.ts). */
  private async startOverlays(): Promise<void> {
    const { options } = this;
    const services = await createOverlayServices({
      options: { userData: options.userData, hidden: !!options.hidden, devServer: options.devServer, devTools: options.devTools, hostPreload: options.hostPreload, titleBar: TITLE_BAR_HEIGHT, modulePreload: options.modulePreload, testGameWindow: options.testGameWindow },
      window: this.window,
      pictures: this.overlayPictures,
      reloads: this.overlayReloads,
      library: this.library,
      workspaces: new LibraryWorkspaces(this.library),
      installed: this.installed,
      grants: this.grants,
      panels: this.panels,
      watcher: this.gameWatcher,
      ports: {
        shell: {
          openSetting: (setting) => this.openSetting(setting),
          notify: (message) => {
            this.notice = message;
            if (!options.hidden && Notification.isSupported()) new Notification({ title: "Tavora", body: message, silent: true }).show();
            this.pushStateSoon();
          },
          focus: () => {
            this.showWindow();
            this.window.webContents.focus();
          },
        },
        language: () => this.language,
        theme: () => this.appearance.host,
        changed: () => this.pushStateSoon(),
        overlaysChanged: () => {
          this.syncGameWatcher();
          this.pushStateSoon();
        },
        overGameChanged: (changed) => this.tellOverGameChanged(changed),
        startStopOverlays: () => this.setOverlaysHidden(!this.gameOverlays.hidden),
        // Before the overlays are wired (a stream can't open before the server listens, but to be safe) there is nothing to sync.
        streamsChanged: () => {
          if (this.gameOverlays) this.syncOverlayPanels();
        },
        // Stream Deck keys show Clock & Counter's items as their overlays do (made after the overlays: nothing before).
        // Only Tavora's own Clock & Counter, as installed: another module can't take its place on a key.
        published: (subject, state) => {
          const module = this.installed.shown(subject.moduleId);
          if (module?.owner === subject.owner && module.provenance === "official") this.streamDeck?.published(subject, state);
        },
        // A game started or quit (or came in front): the panels behind its setup's items run, those of setups that can't show rest.
        liveSetupsChanged: () => {
          if (this.gameOverlays) this.syncOverlayPanels();
        },
        fontCss: () => fontStylesheet(this.appearance.host.font),
        saveLibrary: () => this.saveLibrary(),
        workspaceId: () => this.workspaceId,
        askConnector: (module, connector, call) => this.connectorQuestions.ask(module, connector, call),
        panelInfo: (instanceId, workspaceId) => this.panelInfo(instanceId, workspaceId),
        page: {
          sources: () => this.overlaySources(),
          keepRunning: (panels) => this.runForOverlayPage(panels),
          leave: () => this.leaveOverlayPage(),
          openSettings: (target) => this.openSettingsOverOverlayPage(target),
          askKey: (target) => this.askOverlayKey(target),
          choosePicture: () =>
            this.fileDialogs.pick(
              "layout-picture",
              {
                title: translate(this.language, "overlays.layout.chooseTitle"),
                properties: ["openFile"],
                filters: [{ name: translate(this.language, "dialog.images"), extensions: ["png", "jpg", "jpeg", "webp"] }],
              },
            ),
          rememberPicture: (file) => this.fileDialogs.remember("layout-picture", file),
        },
      },
    });
    this.streaming = services.streaming;
    this.gameOverlays = services.gameOverlays;
    this.previews = services.previews;
    this.layout = services.layout;
    const names = new LibraryWorkspaces(this.library);
    this.streamDeck = await StreamDeck.create({
      userData: options.userData,
      version: app.getVersion(),
      // A development Tavora is Electron with the app's folder: started bare from a key it would be an empty Electron.
      app: app.isPackaged ? process.execPath : "",
      enabled: () => streamDeckOn(this.library),
      saveEnabled: (on) => {
        setStreamDeckOn(this.library, on);
        this.saveLibrary();
      },
      streaming: this.streaming,
      gameInFront: () => this.gameOverlays.frontGame(),
      gamesRunning: () => this.gameWatcher.runningNow,
      workspaceShown: () => this.workspaceId,
      isWorkspace: (id) => Object.hasOwn(this.library.workspaces, id),
      workspaceName: (id) => names.name(id),
      moduleName: (id) => this.installed.shown(id)?.manifest.name ?? null,
      showWindow: () => this.showWindow(),
      openKey: (keyId) => {
        this.streamDeck?.focusKey(keyId);
        if (STREAM_DECK_OFFERED) this.openSetting("stream-deck");
        else this.showWindow();
      },
      profileSwitch: () => streamDeckProfilesOn(this.library),
      saveProfileSwitch: (on) => {
        setStreamDeckProfilesOn(this.library, on);
        this.saveLibrary();
      },
      gamePlaying: () => this.gameWatcher.runningNow.size > 0,
      actionOptions: () => this.streamDeckActions(),
      notify: (message) => {
        this.notice = message;
        this.pushStateSoon();
      },
      language: () => this.language,
      face: (action) =>
        liveFace(action, {
          keyState: (binding) => this.gameOverlays.keyState(binding),
          overlayName: (binding) => this.gameOverlays.dialogNames(binding).label,
          actionName: (owner, moduleId, id) => {
            const module = this.installed.shown(moduleId);
            return module?.owner === owner ? (module.manifest.actions?.find((action) => action.id === id)?.name ?? null) : null;
          },
          // A built-in module's line icon, as in Tavora's own UI; another module's picture.
          icon: (_owner, moduleId) => (Object.hasOwn(MODULE_LINE_ICONS, moduleId) ? { line: MODULE_LINE_ICONS[moduleId]! } : this.moduleInfo.get(moduleId)?.icon ? { picture: moduleId } : null),
          published: (subject) => this.streamDeck?.stateOf(subject),
        }),
      paint: (face, language) => paintKey(face, language, (moduleId) => this.moduleInfo.get(moduleId)?.icon ?? null),
      prepare: loadGlyphs,
      changed: () => {
        // A key that does something in one game needs to know which game runs.
        this.syncGameWatcher();
        this.pushStateSoon();
      },
    });
    this.syncGameWatcher();
  }
}

/**
 * Serves the trusted host UI, plus game icons and the profile picture the user picked, and blocks
 * all network for the host renderer. With a dev server, the host UI comes
 * from there instead, and only that server is reachable.
 */
async function registerHostProtocol(rendererDir: string, imageDirs: Record<string, string>, devServer?: string): Promise<void> {
  const root = devServer ? null : await realpath(rendererDir);
  // Pictures the user picked, each folder under its own URL prefix.
  const images = new Map<string, string>();
  for (const [prefix, dir] of Object.entries(imageDirs)) {
    await mkdir(dir, { recursive: true });
    images.set(`/${prefix}/`, await realpath(dir));
  }
  const origin = `${HOST_SCHEME}://app`;
  protocol.handle(HOST_SCHEME, async (request) => {
    // URL.origin is "null" for custom schemes in Node, so compare the host.
    const url = new URL(request.url);
    let file: string | null = null;
    if (url.host === "app") {
      const prefix = [...images.keys()].find((start) => url.pathname.startsWith(start));
      if (prefix) file = await resolveAsset(images.get(prefix)!, url.pathname.slice(prefix.length - 1));
      else if (root) file = await resolveAsset(root, url.pathname);
    }
    if (!file) return new Response("Not found", { status: 404 });
    return new Response(await readFile(file), {
      headers: {
        "Content-Type": contentTypeFor(file),
        "Content-Security-Policy": HOST_CSP,
        "X-Content-Type-Options": "nosniff",
      },
    });
  });
  const allowed = [`${origin}/`, "devtools://"];
  if (devServer) {
    const server = new URL(devServer);
    allowed.push(`${server.origin}/`, `ws://${server.host}/`);
    if (server.port) holdOwnPort(Number(server.port));
    // Vite injects styles while it hot-reloads, so its pages get a looser
    // policy; still no remote content.
    session.defaultSession.webRequest.onHeadersReceived({ urls: [`${server.origin}/*`] }, (details, callback) => {
      callback({ responseHeaders: { ...details.responseHeaders, "Content-Security-Policy": [devCsp(server)] } });
    });
  }
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !allowed.some((prefix) => details.url.startsWith(prefix)) });
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
}

/** Clears what a browser session keeps: its storage and its cache. */
async function clearSession(ses: Electron.Session): Promise<void> {
  await ses.clearStorageData();
  await ses.clearCache();
}

function devCsp(server: URL): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: ${HOST_SCHEME}://app`,
    "font-src 'self'",
    `connect-src 'self' ws://${server.host}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}
