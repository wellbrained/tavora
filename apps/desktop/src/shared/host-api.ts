import type { StreamDeckView } from "./stream-deck-view";
import type { FileRulesView } from "./file-rules";
import type { Language, LanguageSetting, MessageKey } from "./i18n";
// Contract between the trusted host UI (renderer) and the main process.
// Types only: imported by both sides, so it must not import Electron or Node.
import type { IconTone } from "./icon-tone";
import type { ProfileBanner } from "./profile-banner";
import type { ModuleProblemKind, ModuleProblemValues } from "./module-problem";
import type { ContactDraft, ConversationDetailResult, InboxView } from "./conversations";
import type { HostAction } from "./host-actions";
import type { LayoutCanvasPlace, LayoutMessage, LayoutStills, LayoutView } from "./layout-view";
import type { HostToast, ToastsEvent } from "./host-toasts";
import type { Slots } from "./panel-layout";

// The leaderboard words the profile card needs, as module-schema and the SDK's protocol have them. Written out here:
// the host UI type-checks packages from their builds, which aren't there yet when CI type-checks.
export type ProfileRankKind = "streak" | "score" | "total" | "average" | "rate";
export type ProfileRankPeriod = "day" | "week" | "month" | "year" | "all";
/** A user's standing on a board in one period (the SDK's LeaderboardStanding). */
export interface ProfileRankStanding {
  rank: number;
  of: number;
  current?: number;
  best?: number;
  value?: number;
  games?: number;
  wins?: number;
}

/** The ranks shown in the profile card (Settings keeps the choice, library.profileRanks). */
export interface ProfileRanksSetting {
  hidden: boolean;
  period: ProfileRankPeriod;
}

/** One board in the profile card: its name in Tavora's language, what it counts, and the user's standing per period. */
export interface ProfileRankBoard {
  id: string;
  name: string;
  kind: ProfileRankKind;
  /** A streak board with one result per day (the streak counts days). */
  daily?: boolean;
  /** The short text after a number, such as "pts". */
  unit?: string;
  periods: Record<ProfileRankPeriod, ProfileRankStanding | null>;
}

/** Where the user stands on the boards of the catalog modules they agreed to be shown on (host:profile-ranks). */
export interface ProfileRanksView {
  /** False while the service can't be reached (or accounts are off). */
  online: boolean;
  signedIn: boolean;
  modules: { id: string; name: string; boards: ProfileRankBoard[] }[];
}

/**
 * loading: the page is loading. ready: loaded and running. failed: the page
 * could not be loaded. unresponsive: the page stopped answering and may
 * recover. crashed: the renderer is gone until the panel is reloaded.
 */
/** `unavailable`: the module no longer offers this panel's type, so nothing runs in it. */
export type InstanceStatus = "loading" | "ready" | "failed" | "unresponsive" | "crashed" | "unavailable";

export type Screen = "welcome" | "workspace" | "overlay";
export type RootSort = "recent" | "manual";
export type Startup = "welcome" | "last-workspace";
/** What closing the window does: keep Tavora running in the tray, or quit it. */
export type CloseAction = "tray" | "quit";
/** Settings > General, "Start with Windows": not at all, in the tray (no window), or with the window. */
export type StartWithWindows = "off" | "tray" | "window";
/** What Tavora does when a game of the library starts: switch to it, ask, only mark it on the rail, or not look at all. */
export type GameStart = "switch" | "ask" | "show" | "off";
export type RootItem = { kind: "workspace"; id: string } | { kind: "folder"; id: string };

export type IconView = { kind: "monogram"; text: string } | { kind: "image"; url: string };

/** Tavora's own pages for module developers that Settings > Development opens in the browser. */
export type DeveloperLink = "docs" | "discussions" | "issue";

/** Tavora's legal pages on its website; Settings > About opens them in the browser, in the app's language. */
export type LegalPage = "privacy" | "terms" | "imprint";

/** One package in Tavora's third-party notices (out/licences/licences.json, scripts/licences.mjs). */
export interface LicenceEntry {
  name: string;
  version: string;
  /** The SPDX id or expression, as the package states it. */
  license: string;
  group: "libraries" | "fonts" | "data" | "helper";
  /** Indexes into LicenceList.texts. */
  texts: number[];
  /** Its licence file was missing, so the text is the standard one with the holder the package names. */
  inferred?: boolean;
}

/** Everything Tavora bundles with its licence texts, for Settings > About > Licences. */
export interface LicenceList {
  entries: LicenceEntry[];
  texts: string[];
}

/** Why a development project did not load, for the fix Settings suggests. */
export type DevelopmentProblemKind = ModuleProblemKind;

/** One version of a module's patch notes, as its changelog file says; plain text. */
export interface ModuleNote {
  version: string;
  date?: string;
  notes: string[];
}

export interface WorkspaceView {
  id: string;
  /** A game workspace, linked to a game, or a personal workspace that belongs to no game. */
  kind: "game" | "personal";
  name: string;
  icon: IconView;
  /**
   * The game's own icon (a file kept on this PC, from the installed game or Steam, as an address in the
   * host's own protocol), or null. Shown only while the user has not picked
   * an image and the setting is on; the host UI sets it on a tile.
   */
  steamIcon: string | null;
  /** How that icon sits in its tile: filling it, or on a light or dark backdrop (see shared/icon-tone.ts). Null without an icon. */
  steamIconTone: IconTone | null;
  /** What the user chose: its game's own icon, their letters, or their own image. */
  iconChoice: "original" | "letters" | "image" | "service";
  /** The service logo a personal workspace wears (shared/service-logos.ts), or null; an id this Tavora does not know counts as none. */
  serviceIcon: string | null;
  /**
   * The game's own icon from this PC or Steam, as an address, when Tavora does not have an icon for the game
   * yet and the user could offer this one; otherwise null. Never the user's own picture.
   */
  shareIcon: string | null;
  /** The ids its game goes by, to find it among the games a module is made for; none for a personal workspace. */
  gameIds: string[];
  /** Picked from the built-in list rather than added by name. */
  builtIn: boolean;
  /** The game's Steam app id, null without one: with the id, it names the game when the user asks for a module for it. */
  steamAppId: number | null;
  addedAt: string;
  lastOpenedAt: string | null;
}

export interface FolderView {
  id: string;
  name: string;
  /** Up to three characters shown instead of the icon collage. */
  label: string | null;
  workspaces: string[];
}

export interface PanelView {
  instanceId: string;
  moduleId: string;
  /** Which of the module's panel types this is; null for a module without types. */
  panelType: string | null;
  /** The tab's name: the panel type's short name, or the module's name. */
  name: string;
  status: InstanceStatus;
  /** A module panel whose page is still loading: the host UI shows a loader in its place. */
  waiting: boolean;
  /**
   * The panel's module asks for access first (main/host.ts questionOf): `ask`, the question is this panel's content until
   * answered; `wait`, another panel of the module asks and this one starts with it.
   */
  question?: "ask" | "wait";
  /** The full name of what the panel shows, as the module last set it (panel.setContent); the tab's hover text. */
  content: string | null;
  /** Set for Browser panels: what their toolbar shows. */
  browser?: BrowserState;
  /** The panel is over the game right now (the in-game layer is open); its slot says so. */
  overGame?: boolean;
  /** The panel's type may be shown in the game (the manifest's `inGame`); its menu offers Show in game. */
  canInGame?: boolean;
  /** The user shows this panel in their game (it appears when the in-game layer opens). */
  inGame?: boolean;
  /** The tab shows the Live badge: the panel is in the game, or its module has an overlay that shows over the game. */
  live?: boolean;
  /** A Browser tab opened from another one: docked beside it, and left in the background when asked. */
  openedFrom?: { instanceId: string; background: boolean };
  /** A panel opened with others from one click (panels.openMany): docked around the panel that asked, not where new panels go. */
  placement?: PanelPlacement;
  /** The panel of a module that left Tavora for the catalog (Discord, AI Usage) and is not installed: it offers to install it. */
  moved?: boolean;
  /** A panel of the Discord module while Discord voice is paused (shared/discord-voice.ts): it says so and doesn't run. */
  paused?: boolean;
}

/**
 * Where the panels one panels.openMany call opened go (main/host.ts openPanels): the same object on each of them. With
 * `slots`, the module's panelLayout trimmed to the clicking panel (`anchor`) and the new panels, by instance id; the host
 * UI fits it into the anchor's group. Without, each docks where a new panel goes, and the anchor keeps the focus.
 */
export interface PanelPlacement {
  /** Tells the calls apart: the panels of one call are placed together. */
  id: string;
  anchor: string;
  slots: Slots | null;
}

/** One of a module's named panel types, as Add module and the tabs show it. */
export interface PanelTypeView {
  id: string;
  name: string;
  /** The type's own icon (or the module's) as a data address, or null. */
  icon: string | null;
  minWidth: number;
  minHeight: number;
  /** The smallest content area while the panel is wider than tall, when the type has a layout for that. */
  wide?: { minWidth: number; minHeight: number };
}

/** A Browser panel's page, as its toolbar shows it. Nothing here comes from the page but its title. */
export interface BrowserState {
  /** The page's address; empty before anything was opened. */
  url: string;
  /** The page's host as the toolbar shows it (punycode for lookalike scripts). */
  host: string;
  title: string;
  /** https, so the toolbar shows no "Not secure". */
  secure: boolean;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** The site the page belongs to (its registrable domain), or null. */
  site: string | null;
  /** The page uses the sign-in shared by all workspaces, rather than this workspace's own. */
  shared: boolean;
  /** Ad blocking is on for this site. */
  adblock: boolean;
  /** Ads and trackers blocked on this page. */
  blocked: number;
  /** Why the page is not shown, or null; the host UI words it. */
  error: BrowserError | null;
  /** A video or other element fills the page view. */
  fullscreen: boolean;
  audible: boolean;
  muted: boolean;
  /** Counts refused downloads, so the host UI can say so each time one is refused. */
  downloadsRefused: number;
}

/**
 * The Discord connector's connection. off: no module panel uses it. signed-out:
 * Tavora was never approved, or the user signed out. not-running: the Discord
 * app was not found (Tavora keeps looking). approving: Discord shows its pop-up.
 * error: `error` says what went wrong.
 */
export type DiscordStatus = "off" | "signed-out" | "connecting" | "not-running" | "approving" | "connected" | "error";

export type DeviceOs = "windows" | "linux" | "macos" | "other";

/** A Tavora install signed into the account, as the service lists it. */
export interface AccountDevice {
  id: string;
  os: DeviceOs;
  /** The PC's name, or null for a sign-in from before devices had names. */
  name: string | null;
  createdAt: string;
  lastUsedAt: string;
  /** This PC. */
  current: boolean;
}

/** How changing the email proves the current address: see AccountPending's change-email. */
export type ChangeEmailProof = "code" | "discord" | "none";

/** Where a code is waiting: signing in (and, for a new address, asking to create the account), changing the email, deleting. */
export type AccountPending =
  | { kind: "sign-in"; email: string; step: "code" | "create" }
  /** A Discord login with no account yet: the user is asked before one is made. */
  | { kind: "discord-create"; name: string }
  /**
   * Changing the email waits for the code sent to the new address and the proof of the current one: a code sent there
   * (`code`), or a fresh Discord sign-in for an account without an address (`discord`). `none`: a service from before
   * that asks only for the new address's code.
   */
  | { kind: "change-email"; email: string; proof: ChangeEmailProof }
  /** Removing the email waits for the code sent to it. */
  | { kind: "remove-email" }
  /** Connecting or disconnecting Discord waits for the code sent to the account's address. */
  | { kind: "connect-discord" }
  | { kind: "remove-discord" }
  | { kind: "delete" };

/** Settings > Account. Sent on its own channel; the sign-in token never leaves the main process. */
export interface AccountView {
  /** False in release builds until accounts go live. */
  enabled: boolean;
  /** False where the sign-in cannot be kept encrypted: it lasts until Tavora quits. */
  canKeepSignIn: boolean;
  /** The sign-in methods: an email address, a Discord login (its username), or both. */
  account: { email: string | null; discord: { name: string } | null; createdAt: string } | null;
  /** Whether this build offers Discord login. */
  discordLogin: boolean;
  /** Null until read from the service. */
  devices: AccountDevice[] | null;
  pending: AccountPending | null;
  /** On a first sign-in here, the account's profile when it differs from this PC's: the user picks one, once. */
  profileChoice: { name: string; initials: string; picture: boolean } | null;
  /** The public name users see on modules signed with the account's linked keys, and when it can change again; null without one. */
  developer: { name: string; nextChangeAt: string } | null;
  /** Publisher keys linked to the account (fingerprints only, and the owner's note on each); null until read from the service. */
  publisherKeys: AccountLinkedKey[] | null;
  /**
   * Keys of the account paused when its email changed or a device was removed: still the account's, but they sign nothing
   * until linked again. Absent or null until read, and from a service from before them.
   */
  pausedKeys?: AccountLinkedKey[] | null;
  /** Emails about the account's publishing that the service couldn't send lately (a busy day), newest first. */
  unsentNotices?: AccountUnsentNotice[] | null;
  /** "I lost this key": requests to replace a linked key, and where each stands; null until read from the service. */
  keyRequests: KeyRequestView[] | null;
  /** A one-time code for `tavora-pack link`, while it is valid. */
  linkCode: { code: string; expiresAt: string } | null;
  /** Tokens that let CI publish with a key file; null until read from the service. */
  publishTokens: AccountPublishToken[] | null;
  /** A token just made: its secret is shown this once. */
  newPublishToken: { name: string; token: string } | null;
  /** The module id prefixes the account holds, and how many it may; null until read from the service. */
  prefixes: { held: AccountPrefix[]; max: number } | null;
  /** The prefix checked last (Check, Claim it), and what the catalog said about it. */
  prefixCheck: { prefix: string; state: PrefixState } | null;
}

/** A publisher key linked to the account, with the owner's short note on what it is for (absent or null without one; absent from a service from before notes). */
export interface AccountLinkedKey {
  fingerprint: string;
  linkedAt: string;
  note?: string | null;
  /** Tavora's own publisher key: it shows a fixed label instead of a note. */
  official?: boolean;
}

/** A module id prefix (the part before the first dot) the account holds in the catalog. */
export interface AccountPrefix {
  prefix: string;
  /** When it was claimed, or first published under (milliseconds). */
  claimedAt: number;
  /** Something was published under it already. */
  published: boolean;
}

/**
 * What the catalog says about an id prefix for this account: "held" is yours, "free" can become yours,
 * "taken" is another developer's, "reserved" nobody may have, "too-many" means you hold as many as you
 * may, and "invalid" isn't a prefix at all.
 */
export type PrefixState = "held" | "free" | "taken" | "reserved" | "too-many" | "invalid";

/** An email about the account's publishing that couldn't go out: a version published, sent for review, or taken back. */
export interface AccountUnsentNotice {
  kind: "published" | "waiting" | "withdrawn" | "pulled";
  id: string;
  name: string;
  version: string;
  at: string;
}

export interface AccountPublishToken {
  id: string;
  name: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
}

/** A request to replace a lost or leaked publisher key, which Tavora signs offline. */
export interface KeyRequestView {
  old: string;
  new: string;
  leaked: boolean;
  requestedAt: string;
  status: "waiting" | "done" | "declined";
}

/**
 * Settings > Account > Module developer: the publisher keys Tavora keeps in the account's key vault. Sent
 * on its own channel; the keys themselves stay in the main process.
 */
export interface DeveloperKeysView {
  /**
   * "ready": the keys are read. "none": the account has no key yet (making a publisher key makes it, and
   * shows its recovery key). "ask": another PC made it; its recovery key is typed in here first.
   */
  status: "loading" | "ready" | "none" | "ask" | "signed-out" | "offline";
  keys: { fingerprint: string }[];
  /** A key file on this PC that may hold the account's key can't be opened: the recovery key is asked for, and why. */
  keyBlocked: boolean;
  /** Whether this PC has the account's key (the recovery key opens it). */
  hasKey: boolean;
  /** The account's recovery key, while the user looks at it (made just now, or asked to see). */
  recoveryKey: string | null;
  /**
   * What is wrong with the account's key vault on Tavora's service, which keeps the publisher keys: "unopened" when
   * this PC's recovery key doesn't open it (the new key is typed in), "gone" when it is no longer there and this PC has
   * nothing to put back (the user may start it again empty). Meanwhile this PC uses the keys it read last. Null: fine.
   */
  vault: "unopened" | "gone" | null;
}

/**
 * The review screen before a dev module goes to the catalog (module-publish.ts). Tavora packs the project
 * folder as it is, signed with a kept publisher key, and shows what would be published. Its Publish uploads
 * exactly that zip; the click is the approval. Sent on its own channel; null while no review is open.
 */
/** A step of building a built-in module's update, shown while it runs. */
export type OfficialBuildStep = "fetch" | "check" | "worktree" | "install" | "build" | "pack";
/** A step of signing and uploading the previewed build. */
export type OfficialUploadStep = "sign" | "upload";
/** A step of publishing a built-in module, shown while it runs. */
export type OfficialPublishStep = OfficialBuildStep | OfficialUploadStep;

/**
 * A publish of a built-in module (main/official-publish.ts), from Publish to the end: nothing running; the update being
 * built (at `step`); its preview, waiting for Sign and upload; Sign and upload pressed, the key being loaded or picked;
 * signing and uploading (at `step`), which nothing can stop.
 */
export type OfficialPublishRun =
  | { phase: "idle" }
  | { phase: "building"; moduleId: string; name: string; step: OfficialBuildStep }
  | { phase: "preview"; moduleId: string; name: string; preview: OfficialPublishPreview }
  | { phase: "confirming"; moduleId: string; name: string; preview: OfficialPublishPreview }
  | { phase: "uploading"; moduleId: string; name: string; preview: OfficialPublishPreview; step: OfficialUploadStep };

/** Working out the Built-in modules list: not now, running (git fetch, catalogue, CI), or failed with a message for the user. */
export type OfficialPublishCheck = { phase: "idle" } | { phase: "checking" } | { phase: "failed"; error: string };

/**
 * Where a built-in module's newer version on main stands: `ready` to publish, already `published`, the catalogue has a
 * newer one (`catalogueNewer`), host code changed since the last release (`waitForRelease`), or CI for main is still
 * running or failed.
 */
export type OfficialPublishStatus = "ready" | "published" | "catalogueNewer" | "waitForRelease" | "ciPending" | "ciFailed";

export interface OfficialPublishRow {
  id: string;
  name: string;
  /** The version on main. */
  version: string;
  /** The version in the last app release. */
  shipped: string;
  /** The catalogue's newest, null when it has none. */
  listed: string | null;
  status: OfficialPublishStatus;
}

export interface OfficialPublishOverview {
  /** origin/main's commit and the last release tag the rows were worked out for. */
  commit: string;
  release: string;
  /** Built-in modules whose version on main is newer than in the last release. */
  rows: OfficialPublishRow[];
  /** Host files changed since the release that make modules wait for the next one (at most 20). */
  hostChanges: string[];
}

/** What Sign and upload sends: built and packed, not signed yet. */
export interface OfficialPublishPreview {
  id: string;
  name: string;
  version: string;
  shipped: string;
  listed: string | null;
  commit: string;
  release: string;
  minTavora: string;
  /** This version's patch notes from the module's changelog. */
  notes: string[];
  files: { name: string; size: number }[];
  /** Bytes, unpacked. */
  size: number;
}

export interface OfficialPublishView {
  available: boolean;
  /** Working out the overview, or why that failed last time. */
  check: OfficialPublishCheck;
  /** The last overview worked out; it stays while a new check runs. */
  overview: OfficialPublishOverview | null;
  /** The publish in progress. */
  run: OfficialPublishRun;
  /** The Tavora key: saved on this PC (sealed by the system), and whether this PC can save it at all. */
  key: { saved: boolean; canRemember: boolean };
}

export interface PublishView {
  /** The project folder, as Settings > Development lists it. */
  project: string;
  /** "checking": packing and asking the catalog; "publishing": uploading; "published": done (see `published`). */
  status: "checking" | "ready" | "publishing" | "published";
  /** From the manifest; null when it can't be read. */
  module: { id: string; name: string; version: string; icon: string | null } | null;
  /** This version's patch notes from the project's changelog. */
  notes: string[];
  asks: ModulePermissions;
  /** The zip's size in bytes, once packed. */
  size: number | null;
  /** When the newest built file was written (milliseconds), and whether source files changed after it. */
  builtAt: number | null;
  sourceNewer: boolean;
  /** What the catalog lists: nothing yet, an older version, or unknown (offline). */
  catalog: { kind: "first" } | { kind: "update"; version: string } | { kind: "unknown" };
  /** The module's readme as its page will show it; null when the manifest names none or it can't be read. */
  readme: ReadmeBlock[] | null;
  /** What stops publishing, each with its fix on the screen. Publish works when this is empty. */
  problems: PublishProblem[];
  /** The id prefix becomes the account's with this publish (it may also be claimed right away). */
  newPrefix: { prefix: string; max: number } | null;
  /** The prefix the account would use for a new id: one it holds, or one made from the developer name. */
  ownPrefix: string | null;
  /** Why the last Publish didn't go through, in words. */
  error: string | null;
  /** What the catalog did: `waiting` when a person at Tavora looks at it before it lists (review before listing). */
  published: { id: string; version: string; waiting?: boolean } | null;
}

export type PublishProblem =
  /** The catalog lists this version or a newer one (`listed`), or it is a pre-release such as 1.0.0-beta.1 (`listed` null): the screen offers the next versions. */
  | { kind: "version"; listed: string | null; next: { patch: string; minor: string; major: string } }
  /** The id's prefix isn't the account's; the id can be changed while nothing is published under it. */
  | { kind: "prefix"; prefix: string; state: Exclude<PrefixState, "held" | "free"> }
  | { kind: "not-built" }
  /** Packing or the installer's checks refused it; `message` says why. */
  | { kind: "invalid"; message: string };

/**
 * Approving a new PC from an old one, instead of typing the recovery key. Sent on its own channel; the
 * keys stay in the main process.
 */
export interface PairingView {
  /** This PC asks another one for the account's key. */
  asking: {
    /** Through Tavora's service (signed in), or the cloud copy's folder (signed out), which can take minutes. */
    via: "service" | "folder";
    /**
     * "code": another PC answered; both show `code`, and this PC's user says whether they match. "confirmed": they
     * do, and the other PC's Add is still to come. The rest end it: the user starts again or types the key in.
     */
    step: "waiting" | "code" | "confirmed" | "declined" | "expired" | "failed";
    code: string | null;
    /** The name of the PC that answered. */
    from: string | null;
    /** Still "waiting" after a while: the page says to check the other PC. */
    slow: boolean;
  } | null;
  /** Another PC asks this one: "Add <name>?", with the code both show. */
  approve: { id: string; name: string | null; code: string } | null;
  /**
   * Goes up each time a PC asks while this one answers no more for now (too many tries ended without an Add); the
   * page shows a notice for each.
   */
  tooManyTries: number;
}

/** Why the cloud copy could not sync last time, worded by the host UI. */
export type CloudCopyProblem = "offline" | "signed-out" | "too-big" | "failed" | "deleted" | "new-key" | "no-folder" | "folder-locked" | "not-arrived" | "disk-full" | "key-blocked";

/** What the cloud copy is doing right now: one thing at a time, with how far an upload got (bytes read and sent of what changed). */
export type CloudCopyActivity =
  | { phase: "idle" }
  | { phase: "checking" }
  | { phase: "downloading" }
  | { phase: "uploading"; progress: { done: number; total: number } | null };

/**
 * Settings > Account > Cloud copy, and the questions it asks over the app. Sent on its own channel;
 * the copy key stays in the main process, except as the recovery key the user asks to see.
 */
export interface CloudCopyView {
  /** False where this PC can't keep the key encrypted: the copy can't be turned on here. */
  canKeepKey: boolean;
  /** A key file on this PC that may hold the key needed can't be opened: the recovery key is asked for, and why. */
  keyBlocked: boolean;
  /** A development run in its own desktop-dev folder: turning on asks first, as the copy belongs in the installed app. */
  devData: boolean;
  on: boolean;
  /** What it is doing right now (CloudCopyActivity's phase). */
  busy: Exclude<CloudCopyActivity["phase"], "idle"> | null;
  /** Bytes read and sent of what changed, while uploading. */
  progress: Extract<CloudCopyActivity, { phase: "uploading" }>["progress"];
  /** The copy as it was last seen; null when there is none or it was not read yet. */
  copy: { size: number; savedAt: string } | null;
  /** The folder the copy is kept in, or null for Tavora's service. */
  folder: string | null;
  /** The most a copy may hold, or null for no limit (a folder). */
  limit: number | null;
  /** False when the last copy left the pictures out to fit. */
  pictures: boolean;
  /** The recovery key, while the user looks at it (right after turning on, or when asked for). */
  recoveryKey: string | null;
  /** Turning on found a copy from another PC: its recovery key is asked for. */
  askKey: boolean;
  /** This PC and the copy both changed since they last matched: the user keeps one side. */
  conflict: boolean;
  /**
   * Why `conflict` asks, when it isn't that both changed; nothing goes up until the user chooses. `unfinished`: a copy
   * stopped halfway going in (try again, or go back to this PC's data). `lost`: part of this PC's data couldn't be opened.
   * `waiting`: a copy the user chose belongs to another account than the one signed in (sign in with it, or keep this
   * PC's data). Null otherwise.
   */
  conflictKind: "unfinished" | "lost" | "waiting" | "unreadable" | null;
  /** A newer copy from another PC is downloaded; a restart takes it. */
  restartToTake: boolean;
  /** Closing waits for the last upload. */
  closing: boolean;
  problem: CloudCopyProblem | null;
}

/** Settings > Integrations > Discord: the Discord connector's sign-in. Sent on its own channel. */
export interface DiscordView {
  status: DiscordStatus;
  /** The key of the text that says what went wrong; the host UI words it. */
  error: MessageKey | null;
  /** False where this PC can't encrypt, so the sign-in lasts only until Tavora closes. */
  canSaveSignIn: boolean;
  /** Who Tavora is signed in to Discord as. */
  user: { id: string; name: string } | null;
}

/** Which subscription an AI usage account belongs to. */
export type AiProvider = "claude" | "codex";

/** An account of the AI Usage connector, as Settings > Integrations shows it. */
export interface AiUsageAccount {
  id: string;
  provider: AiProvider;
  label: string;
  /** The CLI profile folder, such as C:\Users\you\.claude. Settings shows it; modules never get it. */
  directory: string;
  /** The plan from the saved login, such as "Pro" or "Max 5×"; null when unknown. */
  plan: string | null;
}

/** The AI Usage connector's accounts. Tokens never leave the main process. */
export interface AiUsageView {
  accounts: AiUsageAccount[];
}

/** Which module's account, by its id in the manifest (`accounts[].id`). */
export interface ConnectedAccountRef {
  owner: string;
  moduleId: string;
  account: string;
}

/**
 * One account a module signed in to (docs/features/connected-accounts.md, Q7), as Settings > Connections shows it.
 * Never a token, a key or a device code.
 */
export interface ConnectedAccountLine extends ConnectedAccountRef {
  moduleName: string;
  kind: "oauth" | "api-key";
  /** The service's name: Twitch, or the name an API key's manifest gives. */
  service: string;
  status: "signed-in" | "sign-in-again";
  /** Who it is at the service; null for an API key. */
  name: string | null;
  /** What the module may do with it, in Tavora's words (in a sentence: "read chat messages"). */
  can: string[];
  /** Where an API key goes; empty for a service Tavora knows. */
  hosts: string[];
  /** What the module keeps for it (`accounts[].keeps`), its own words; null when it says nothing. */
  keeps: string | null;
  /** A panel of the module is open, so it deletes what it kept right after a sign-out. */
  running: boolean;
}

/** A sign-out the module hasn't confirmed yet: it deletes what it kept the next time it opens (Q16). */
export interface ConnectedAccountForget extends ConnectedAccountRef {
  id: string;
  moduleName: string;
  service: string;
}

/**
 * Tavora's sign-in dialog, one at a time (Q8, picture 2). `consent` shows what the module may do (or, for an API key,
 * the field); `code` shows the code to type at the service while Tavora waits; the rest say why it stopped.
 */
export type AccountSignInStep =
  | { status: "consent" }
  | { status: "starting" }
  | { status: "code"; userCode: string; expiresAt: number }
  | { status: "expired" | "denied" | "failed" | "offline" };

export type AccountSignInView = ConnectedAccountRef & {
  id: string;
  moduleName: string;
  kind: "oauth" | "api-key";
  service: string;
  /** What the module may do once signed in, in Tavora's words (in a sentence; the dialog lists them). */
  can: string[];
  hosts: string[];
  /** The manifest gives a page where the user gets a key. */
  getKey: boolean;
  step: AccountSignInStep;
};

/**
 * Tavora's question before a module's accounts.signOut (picture 3): the one Settings asks before its Sign out, with what
 * the module keeps. Answered with `connected-account-sign-out-answer`.
 */
export type AccountSignOutView = ConnectedAccountRef & {
  id: string;
  moduleName: string;
  kind: "oauth" | "api-key";
  service: string;
  /** Who it is at the service; null for an API key. */
  name: string | null;
  /** What the module keeps for it (`accounts[].keeps`), its own words; null when it says nothing. */
  keeps: string | null;
  running: boolean;
};

/** Settings > Connections > Accounts, the sign-in dialog and the sign-out question a module asked for. */
export interface ConnectedAccountsView {
  /** A module that names an account is installed: only then does Settings show the row. */
  declared: boolean;
  accounts: ConnectedAccountLine[];
  forgets: ConnectedAccountForget[];
  signIn: AccountSignInView | null;
  signOut: AccountSignOutView | null;
}

/** Toolbar buttons of a Browser panel. */
/** `open-asked` and `stay` answer the panel's question about a page's move to the other session (error `otherSession`). */
export type BrowserCommand = "back" | "forward" | "reload" | "stop" | "open-external" | "mute" | "unmute" | "exit-fullscreen" | "open-asked" | "stay";

/**
 * A docking layout: a tree of splits whose leaves are tab groups of panels.
 * A group without panels is an empty slot, waiting for a module.
 * Splits alternate direction level by level, starting with `direction` at
 * the root. Sizes are in pixels of the `width` by `height` area the layout
 * was saved at; restoring scales them to the area there is.
 */
export interface SavedLayout {
  width: number;
  height: number;
  /** "row" places the root's children side by side, "column" stacks them. */
  direction: "row" | "column";
  root: LayoutSplit;
}

export interface LayoutSplit {
  kind: "split";
  size: number;
  hidden?: true;
  children: LayoutNode[];
}

export interface LayoutGroup {
  kind: "group";
  size: number;
  hidden?: true;
  /** Panel instance ids, in tab order; none in an empty slot. */
  panels: string[];
  /** The panel whose tab is selected; null in an empty slot. */
  active: string | null;
  /** The group fills the workspace (Maximize); one group of a layout at most. */
  maximized?: true;
  /** The group the user last worked in, where new panels go; one group of a layout at most. */
  focused?: true;
}

export type LayoutNode = LayoutSplit | LayoutGroup;

/** A named layout the user saved for a workspace. */
export interface SnapshotView {
  id: string;
  name: string;
  savedAt: string;
}

/** Where a visible panel's content is, in window content coordinates. */
/** A still picture of a panel shown under its view; `gen` tells it from any other, so the host UI draws each once. */
export interface PanelPicture {
  url: string;
  gen: number;
}

/** How much a panel's page scrolls, in px: what its panel would need on top of its size for the scrollbars to go. */
export interface PanelOverflow {
  x: number;
  y: number;
}

export interface PanelBounds {
  instanceId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** The panel's group fills the workspace (Maximize). */
  maximized?: true;
}

/** What the host UI renders. Contains no module data. */
/**
 * Idle: nothing new (when it was last checked, and whether that check failed). Available: found,
 * waiting for the user (automatic download off, or its download failed or was refused). Every found
 * version carries what is new in it, from the update feed (empty when the feed has no notes).
 */
export type UpdateState =
  /**
   * failed: the last check didn't reach the feed ("check"), or reached it but couldn't confirm it is the newest
   * ("unconfirmed": its second signature didn't check out or expired).
   */
  | { status: "idle"; checkedAt: string | null; failed: false | "check" | "unconfirmed" }
  | { status: "checking" }
  /** failed: the last download broke off ("download") or its Tavora signature didn't check out ("refused"). */
  | { status: "available"; version: string; notes: string[]; failed: false | "download" | "refused" }
  /** How far along, 0 to 100. */
  | { status: "downloading"; version: string; notes: string[]; percent: number }
  | { status: "ready"; version: string; notes: string[] };

/** One variation of an installed theme, with its full palette for the preview. */
export interface ThemeVariationView {
  id: string;
  name: string;
  mode: "dark" | "light";
  radius: number;
  /** Every semantic colour token, as #rrggbb. */
  colors: Record<string, string>;
}

export interface ThemeView {
  id: string;
  name: string;
  description: string | null;
  author: string | null;
  /** Official themes ship with Tavora; local ones are in the user's themes folder. */
  provenance: "official" | "local";
  variations: ThemeVariationView[];
}

/** A design style Tavora has (main/styles.ts), for Settings > Appearance. */
export interface StyleView {
  id: string;
  name: string;
  description: string | null;
  author: string | null;
  /** Official styles ship with Tavora. Nothing else exists yet. */
  provenance: "official" | "local";
  /** The style's corner radius in px; Classic shows the theme variation's instead. */
  radius: number;
  /** The style's font id (shared/ui-fonts.ts). */
  font: string;
  /** Theme ids to show first with this style. */
  themes: string[];
  /** One look per part (the SDK's StyleLooks; the host page doesn't load the SDK's types). */
  looks: Record<string, string>;
  /** The sizes (the SDK's StyleValues). */
  values: Record<string, number>;
}

export interface AppearanceView {
  /** The theme and variation in use; the default when the picked one is not installed. */
  themeId: string;
  variationId: string;
  /** Whether the Tavora default is what is in use, so Reset has nothing to do. */
  isDefault: boolean;
  /** The Dark or Light version follows the system's setting, and changes with it. */
  followSystem: boolean;
  /** The user's own corner radius in px over the style's (0 to 16), or null for the style's ("Style default"). */
  radius: number | null;
  /** The corner radius in use: `radius`, else the style's (in Classic the theme variation's). */
  resolvedRadius: number;
  /** The interface font in use, the user's or the style's: its id and its CSS font-family. */
  font: { id: string; family: string };
  /** The user's own font id over the style's, or null for the style's ("Style default"). */
  fontOverride: string | null;
  /** The design style in use; Classic when the picked one is not installed. */
  styleId: string;
  styles: StyleView[];
  /**
   * What the style in use puts on <html> (the SDK's styleMarks): data-style, data-look-<part> and the --style-*
   * variables; null for what goes away.
   */
  styleMarks: { attributes: [name: string, value: string | null][]; properties: [name: string, value: string | null][] };
  /** Style folders that could not be used, and why, for style authors. */
  styleProblems: { folder: string; message: string }[];
  /** Styles that work, with a number Tavora kept in its range (soft notes, not errors). */
  styleHints: { folder: string; message: string }[];
  themes: ThemeView[];
  /** Theme folders that could not be used, and why, for theme authors. */
  problems: { folder: string; message: string; kind?: "needs-newer"; values?: { needs: string; current: string } }[];
  /** Themes that work but that older Tavoras can't open, with the `minTavora` to set (soft notes, not errors). */
  hints: { folder: string; needs: string }[];
}

/** A game running on this PC that is not in the library (HostViewState.unlistedGame). */
export interface UnlistedGame {
  name: string;
  steamAppId: number | null;
  /** The built-in game it is, when Tavora knows it. */
  catalogId: string | null;
}

/** Why the user's data can't be saved right now, or null when it is. */
export type SaveFailing = "disk-full" | "failing" | null;

/**
 * A catalog module new for the user's games (main/new-modules.ts): shown on the rail, on Home and as a dot on its game's
 * workspaces until the user opens its page or marks it as seen.
 */
export interface NewModuleView {
  id: string;
  /** Its name and description in the user's language. */
  name: string;
  description: string | null;
  /** The game of the user's it is made for, by name. */
  game: string;
  /**
   * The user's workspaces of that game; none when the game was only asked a module for. Its rows show the game's icon,
   * never the module's: a catalog icon is fetched only once the user opens its page, so the service can't tell the games.
   */
  workspaceIds: string[];
}

export interface HostViewState {
  screen: Screen;
  currentWorkspaceId: string | null;
  library: {
    /** Workspaces not in Trash. */
    workspaces: Record<string, WorkspaceView>;
    folders: Record<string, FolderView>;
    /** Top level of the rail in display order. */
    root: RootItem[];
    favorites: string[];
    /** Most recently opened first, for the Welcome page. */
    recent: string[];
    trash: { workspace: WorkspaceView; trashedAt: string; purgeAt: string }[];
    sort: RootSort;
    startup: Startup;
    closeAction: CloseAction;
    gameStart: GameStart;
    /** The personal workspace to go back to when the open workspace's game closes, or null to stay. */
    gameEndWorkspaceId: string | null;
    grayscaleText: boolean;
    /** Whether search may ask the Tavora service online. */
    onlineSearch: boolean;
    /** New versions of Tavora download by themselves (installed builds only). */
    autoUpdate: boolean;
    /** Catalog module updates that ask for nothing new install by themselves. */
    autoUpdateModules: boolean;
    /** Tell me about new modules for my games (Settings > Modules). */
    newModules: boolean;
    /** Whether game icons may be taken from Steam on this PC. */
    steamIcons: boolean;
    /** Whether panel tabs show an icon before the module name. */
    moduleIcons: boolean;
    /** How panels are drawn: one box with a header bar, or a frame with underlined or folder tabs. */
    panelStyle: "classic" | "framed" | "folders";
    /** How a group shows the tabs that don't fit its tab row. */
    tabOverflow: "list" | "arrows";
    /** Where toasts show in every panel (the SDK's ToastPosition). */
    toasts: "bottom-center" | "bottom-right" | "top-center";
    /** The Steam profile the user asked Tavora to remember for the import, or null. */
    steamProfile: string | null;
    /** The games the user asked a module for (Ask for a module), as module-request.ts keys them; the button there stays a thanks. */
    askedModules: string[];
    /** False until the user finished or skipped the first-run welcome. */
    onboarded: boolean;
    /** True once the user said they want to make modules: Settings > Development shows its tools. */
    makesModules: boolean;
    /** The Tavora version whose news the user has seen (main/library.ts). */
    seenVersion: string | null;
    rail: { expanded: boolean; width: number };
    /** Sites the user marked: signed in for all workspaces, and ad blocking off. */
    browser: { sharedSites: string[]; adblockOff: string[] };
    /** Where links from modules open: in a Browser panel, or in the user's own browser. */
    moduleLinks: "tavora" | "browser";
    /** How service logos are drawn: plain, in brand colours, or in the theme colour. */
    logoLook: "plain" | "brand" | "theme";
  };
  /** Catalog modules new for the user's games, as the last check found them; none while the setting is off. */
  newModules: NewModuleView[];
  modules: {
    id: string;
    /** Whose copy this is (a publisher key's fingerprint, local or official): a grant from a dialog names it with the id. */
    owner: string;
    name: string;
    description: string | null;
    available: boolean;
    /** The open workspace is a game workspace and the module's manifest names its game (not set for modules for any game). */
    madeForGame?: true;
    /** The games its manifest names (not set for modules for any game). */
    games?: ModuleGame[];
    /** The smallest panel content area the module works in. */
    minWidth: number;
    minHeight: number;
    /** The smallest content area while the panel is wider than tall, when the module has a layout for that. */
    wide?: { minWidth: number; minHeight: number };
    /** Its panel types, in the manifest's order; empty for a module with one panel and no types. */
    panels: PanelTypeView[];
    /** Official modules ship with Tavora; local ones were found on disk. */
    provenance: "official" | "local";
    /** A playground or example for module authors, listed under Development. */
    development: boolean;
    /** Loaded from a development folder: it may save any type within the hard limits (main/folder-save-host.ts). */
    developmentFolder?: true;
    /** Loaded from a project folder (Settings > Development), so it can be published or saved as a zip. */
    project: boolean;
    version: string;
    /** Where it was found, without a full path: Tavora itself, an example, the user's modules folder or a development folder. */
    origin: { kind: "official" | "example" | "own" | "dev"; folder: string };
    /** Only a module in the user's own modules folder can be removed from Settings. */
    removable: boolean;
    /** Installed from Tavora's module catalog, so it can be reported from Settings. */
    fromCatalog: boolean;
    /** The catalog keeps it up to date: it came from the catalog, or it is one of Tavora's own modules and those may update too. */
    updatable?: true;
    /** The support link from the module's manifest (an https address or an email address), or null. */
    support: string | null;
    /** The fingerprint of the key that signed it, for a module installed from a signed zip; null otherwise. */
    publisher: string | null;
    /** The developer name the publisher key is linked to, as Tavora's service said ("by <name>"); null when unknown or unlinked. */
    publisherName: string | null;
    /** Signed, and an unsigned local copy of the same id left data that can be moved to it. */
    localDataWaiting: boolean;
    /** The icon from the module's manifest as a data address (PNG or WebP), or null. */
    icon: string | null;
    /** What the module may do: what its manifest asks for (`asks`), what the user granted of it, and what is still to answer. */
    permissions: { asks: ModulePermissions; granted: ModulePermissions; missing: ModulePermissions };
    /** For a module that runs with its game (`permissions.asks.withGame`) made for one game: that game's name in the library, for the consent dialog. */
    gameName?: string;
    /** The outside accounts its manifest names (`accounts`): the service's name, for the consent and remove questions. */
    accounts?: { service: string; kind: "oauth" | "api-key" }[];
    /** For a module that asks to organize files: what Settings shows; null until it was read. */
    organize: OrganizeView | null;
    /** Workspaces (ids in the library) with a panel of this module, for the dialogs that remove them. */
    usedIn: string[];
    /** The newest version the module's patch notes cover (null without any), and whether some are new to the user. */
    notes: { latest: string | null; unseen: boolean };
    /**
     * A catalog update that asks for more than the installed version and waits for the user's yes;
     * the installed version keeps running until then. Null when none is waiting. `takenBack`: the installed version was
     * taken back by its developer, and this is the version the catalog serves again, with the developer's reason.
     */
    update: { version: string; asks: ModulePermissions; notes: ModuleNote[]; takenBack?: { reason: string | null } } | null;
    /**
     * A newer version the catalog lists that needs a newer Tavora than this one (`needs`, its minTavora). It is only
     * shown, never installed, and not counted as an update waiting.
     */
    updateNeedsNewer?: { version: string; needs: string };
    /** An older version the user picked (Install this version) that asks for more and waits for their yes in the consent dialog. */
    goingBack?: { version: string; asks: ModulePermissions };
    /** Keep this version is on (Settings > Modules): its updates never install by themselves. */
    keepVersion?: true;
  }[];
  /** Folders in the modules folder that could not be loaded, and why, for module authors. */
  /** `path` is the folder's full path. Settings words the problem from `kind` and `values`; `message` is the English line for logs. */
  moduleProblems: { folder: string; path: string; message: string; kind?: ModuleProblemKind; values?: ModuleProblemValues }[];
  /** Settings > Development in a dev build with Tavora's own modules updating: the built-in modules can be published. */
  /** True only in a build run from source (not packaged): it unlocks developer-only helpers such as trying the first-run welcome. */
  devBuild: boolean;
  /** Whether Tavora starts when you sign in to Windows, and how (main/start-with-windows.ts). */
  startWithWindows: StartWithWindows;
  officialPublish: OfficialPublishView;
  /**
   * Folders added in Settings > Development: a module project, or a folder of projects. `problem` is
   * set when the folder itself has none or is gone; each project says the module it loads or why not.
   * `kind` lets Settings suggest the fix: "not-built", "no-module" or "missing".
   */
  developmentFolders: {
    folder: string;
    /** The user closed it: Settings shows only its heading. */
    collapsed: boolean;
    problem: string | null;
    kind: DevelopmentProblemKind | null;
    values?: ModuleProblemValues;
    /** `name` and `version` are what the manifest of a project that didn't load gives, when it has them. */
    projects: { project: string; moduleId: string | null; problem: string | null; kind: DevelopmentProblemKind | null; values?: ModuleProblemValues; name: string | null; version: string | null }[];
  }[];
  /** Saved data of modules that are not installed (or of another publisher than the installed one), kept until deleted. */
  leftoverModuleData: { owner: string; moduleId: string; publisher: string | null }[];
  /** Panels of the current workspace, in the order they were opened. */
  panels: PanelView[];
  /** The current workspace's saved layout; panels missing from it are placed by the host UI. */
  layout: SavedLayout | null;
  /** Changes whenever `layout` was replaced by the main process, e.g. by applying a snapshot. */
  layoutEpoch: number;
  /** The workspace was just opened and its panels are still loading; the host UI covers them, and they are shown together once all have their data. */
  opening: boolean;
  /** Where modules keep their pictures, and how that stands. */
  moduleFiles: { folder: string; custom: boolean; /** The folder is there (a custom one on a drive that is unplugged is not). */ available: boolean; moving: boolean };
  /** A web address a module asked to open while the workspace has no Browser panel; the host UI asks where it should open (link-choice). */
  pendingLink: string | null;
  /**
   * A panel of a module could not switch to content another of its panels asked for (panels.open); the host UI asks
   * whether to open it in a new panel (navigation-choice). `panel` is the panel type's name, `content` the title.
   */
  pendingNavigation: { panel: string; content: string } | null;
  /**
   * The running game the rail offers to switch to (main/game-watch.ts): the one that started last, other than
   * the game of the workspace open now. Its id is its game workspace's. Null when none, or while "When a game starts" is off.
   */
  runningGameId: string | null;
  /** Whether the game of the workspace open now runs on this PC; the header says so. False while "When a game starts" is off. */
  workspaceRunning: boolean;
  /**
   * The live game workspaces Tavora knows how to start that don't run now (Start game), with what the button says. Worked
   * out from the games the launchers installed and the programs the user picked (main/start-plan.ts). Running games are
   * left out by the game watcher's own list, also with "When a game starts" off; while the watcher doesn't run at all,
   * nothing is known about running games, so a running one is not left out then.
   */
  startable: Record<string, StartGameLabel>;
  /**
   * A game running on this PC that is not in the library, or only in Trash (main/game-watch.ts): the profile card says
   * it is played and the rail offers to add it. The one started last; null while a game of the library runs, when none
   * runs, or while "When a game starts" is off.
   */
  unlistedGame: UnlistedGame | null;
  /** A game that just started, while the user chose to be asked; the host UI asks whether to switch to it (game-switch). */
  pendingGameSwitch: string | null;
  snapshots: SnapshotView[];
  notice: string | null;
  /** The user's data can't be saved right now and Tavora keeps trying (main/saved-data.ts): the disk is full, or it fails otherwise. */
  saveFailing: SaveFailing;
  /**
   * How many of the user's saved files couldn't be opened this run: each was set aside (kept, never written over) and
   * Tavora started that part fresh. The host UI says so once each time it grows.
   */
  keptAside: number;
  /**
   * What the start's sweep hold has to say (main/module-data.ts holdLeftovers): `started` when the user's workspace list
   * couldn't be read and what it may have listed is kept for 30 days, `ended` when those days are up and it was removed
   * (`ended-without-backup` when no backup from before was there to keep). The host UI says so once.
   */
  sweepHold: "started" | "ended" | "ended-without-backup" | null;
  /**
   * How many sealed files (a sign-in or a key) couldn't be saved this run, as they couldn't be read (or moved aside):
   * they are kept as they are. The host UI says so once each time it grows.
   */
  sealedHeld: number;
  /** The user's local profile. */
  profile: { name: string; initials: string; pictureUrl: string | null; ranks: ProfileRanksSetting; banner: ProfileBanner };
  /** A setting that only applies on start was changed since Tavora started. */
  restartPending: boolean;
  /** Where the app is with finding and installing a newer version. */
  update: UpdateState;
  /** The app's version as major.minor.patch, from apps/desktop/package.json. */
  appVersion: string;
  appearance: AppearanceView;
  /** The language setting, and the language it comes to now (the system's, when following it). */
  language: { setting: LanguageSetting; resolved: Language };
  /** Settings > Streaming: Stream overlays and the hotkeys set for module actions. */
  streaming: StreamingView;
  /** Settings > Overlays: Game overlays over the user's games. */
  gameOverlays: GameOverlaysView;
  /** Settings > Connections > Stream Deck; null while the page isn't offered (an installed Tavora, until it is ready). */
  streamDeck: StreamDeckView | null;
  /** Tavora's hotkey dialog, opened by a module's hotkeys.set; null while it is closed. */
  hotkeyRequest: HotkeyRequestView | null;
  /**
   * A connector a module asks for on request (permissions.onRequest), such as stream overlays on its first Copy OBS link:
   * the host UI shows the consent dialog for it and answers with connector-answer.
   */
  pendingConnector: { id: number; moduleId: string; connectors: ModuleConnector[] } | null;
  /**
   * A module's question about its leaderboards (leaderboards.show), shown in the panel that asked (`instanceId`):
   * `consent` whether to show the user's name (`name`, as the boards will show it) and results; `sign-in` to sign in
   * first. The host UI answers with leaderboard-answer.
   */
  /**
   * Tavora's question before it organizes files for a module (`files`: where each one is below its home, and the folders
   * and name it gets) or does so automatically. `type`: the files' type (an extension of ORGANIZE_TYPES), or "" for several.
   */
  pendingOrganize: OrganizeQuestionView | null;
  /** Tavora's question before it saves files for a module (folders.save): every file, what changes in it, and where. */
  pendingFolderSave: FolderSaveQuestionView | null;
  /**
   * A module's own browser storage in a workspace went over the limit, so its panels there stopped: Tavora asks whether
   * to clear it (storage-over-answer). One at a time; the next waits for this one's answer.
   */
  pendingStorageOver: { id: number; moduleId: string; workspaceId: string } | null;
  /** A save Tavora just did for a module, for its message with Undo; `seq` tells one from the next. Null before the first. */
  folderSaved: FolderSavedNotice | null;
  /** The saves Tavora keeps the old files of, by module (installed or not), for Settings > Connections > Saved files. */
  folderSaves: FolderSavesView[];
  /** The file rules in force: what Tavora shows of saving and organizing leaves out the types they don't allow. */
  fileRules?: FileRulesView;
  pendingLeaderboard: { id: number; instanceId: string; moduleId: string; kind: "consent"; name: string } | { id: number; instanceId: string; moduleId: string; kind: "sign-in" } | null;
}

/**
 * Stream overlays (main/overlays.ts): whether they are on, the port, and how the server stands: off, running, or
 * not running because the port is in use or something else failed.
 */
export interface StreamingView {
  overlays: { enabled: boolean; port: number; status: "off" | "running" | "in-use" | "failed" };
  /** The overlay links OBS can use, for the Preview buttons. */
  links: { owner: string; moduleId: string; moduleName: string; workspaceId: string; workspaceName: string; key: string }[];
  /** Every hotkey set for a module action, in every workspace (main/hotkeys.ts). `taken`: another program holds the key right now. */
  hotkeys: HotkeyView[];
}

/** A key set for game overlays (the layer key, an overlay's toggle key), and whether another program holds it right now. */
export type { LayoutMessage, LayoutView };

export interface OverlayKeyView {
  accelerator: string;
  taken: boolean;
}

/**
 * Settings > Overlays: the master switch, the layer key and "Hide all for now". The overlays and panels in game
 * themselves are in the Overlay layout window (main/overlay-layout.ts). `supported` is false where Tavora can't draw
 * over a game (not Windows); Settings then hides the section.
 */
export interface GameOverlaysView {
  supported: boolean;
  enabled: boolean;
  /** Overlays stay on the game's window (right above it, not above every window) when the user switches to another window. */
  stay: boolean;
  /** Which side of the Overlay page the sidebar with the panels sits on. */
  sidebar: "left" | "right";
  /** "Hide all for now" is on: nothing shows until Tavora starts again or the user shows it again. */
  hidden: boolean;
  /** Something shows over a game right now (the header button's Live look). */
  showing: boolean;
  /** The game workspaces that have an overlay setup of their own (Add overlay on the workspace, Delete overlay on the Overlay page). */
  gameSetups: string[];
  layerKey: OverlayKeyView | null;
  /** The key that starts and stops overlays, from anywhere. */
  startKey: OverlayKeyView | null;
}

export interface HotkeyView {
  owner: string;
  workspaceId: string;
  workspaceName: string;
  moduleId: string;
  moduleName: string;
  action: string;
  actionName: string;
  target: string;
  label: string;
  accelerator: string;
  taken: boolean;
}

/** What Tavora's hotkey dialog shows: which action of which module, for what, and the key it has now. */
export interface HotkeyRequestView {
  id: number;
  moduleName: string;
  actionName: string;
  label: string;
  current: string | null;
  /** Why the last key was refused, in the user's language. */
  error: string | null;
  /** A Tavora key on a Stream Deck can take the action too: press it while the dialog is open. */
  streamDeck?: boolean;
}

/** A file in Tavora's question before it organizes: where it is below its home, and the folders and name it gets. */
export interface OrganizeFileView {
  from: string;
  folder: string[];
  name: string;
}

export type OrganizeQuestionView = { id: number; moduleId: string; type: string } & ({ files: OrganizeFileView[] } | { automatic: true; example: OrganizeFileView | null });

/**
 * One line of a file's changes in Tavora's save dialog: kept (` `), taken out (`-`) or added (`+`), with its number
 * in the old and the new file. `secrets`: where secret values are in `text` (from, to), each shown as •••• until Show.
 */
export interface SaveDiffLine {
  kind: " " | "-" | "+";
  old: number | null;
  new: number | null;
  text: string;
  secrets?: [number, number][];
}

/**
 * What changes in one file: its changed lines with a few around them (`gap`: unchanged lines left out; `more`: changed
 * lines past what is shown), or only that it isn't text (`binary`), is too big to compare (`too-big`), changed a lot
 * (`many`), stays as it is (`same`) or only changes its line endings or encoding (`format`).
 */
export type SaveDiffView = { kind: "lines"; changed: number; more: number; lines: (SaveDiffLine | { gap: number })[] } | { kind: "binary" | "too-big" | "many" | "same" | "format" };

/** One file in Tavora's save dialog: its path inside the folder, the module's label, whether it replaces a file, its sizes, and its changes. */
export interface FolderSaveFileView {
  path: string;
  label: string | null;
  replaced: boolean;
  sizeBefore: number | null;
  sizeAfter: number;
  diff: SaveDiffView;
}

/** Tavora's question before it saves files for a module: the folder as the manifest names it, the module's title, and every file. */
export interface FolderSaveQuestionView {
  id: number;
  moduleId: string;
  title: string | null;
  folder: string;
  files: FolderSaveFileView[];
}

/** A save Tavora did, as Settings lists it, while its old files are kept: `undone` once it was undone. */
export interface FolderSaveEntryView {
  id: string;
  at: number;
  title: string | null;
  folder: string;
  replaced: number;
  created: number;
  state: "saved" | "undone";
}

/** One module's saves Settings lists, newest first. */
export interface FolderSavesView {
  owner: string;
  moduleId: string;
  saves: FolderSaveEntryView[];
}

/** A save just done, for the message after it. */
export interface FolderSavedNotice {
  seq: number;
  owner: string;
  moduleId: string;
  id: string;
  files: number;
  folder: string;
}

/** What Tavora organizes for a module: the grant keys it does automatically. */
export interface OrganizeView {
  automatic: string[];
}

/** What a module may do as far as grants decide it (main/grants.ts): hosts for network.fetch and connectors. */
export interface ModulePermissions {
  network: string[];
  /** Connectors whose sign-in it may use, such as "ai-usage". */
  connectors: ModuleConnector[];
  /** Folders on this PC it may read (permissions.folders), each as its grant key (module-schema folderKey, parseFolderKey). */
  folders: string[];
  /** Files Tavora organizes for it, each as its grant key (module-schema organizeKey); left out when there are none. */
  organize?: string[];
  /** Runs a panel hidden while its game runs (a panel type's `withGame`); left out when not. */
  withGame?: boolean;
}

/** The connectors Tavora has (module-schema CONNECTORS). */
export type ModuleConnector = "ai-usage" | "discord" | "leaderboards" | "media" | "stream-overlay" | "system-info";

/** Everything the host UI can ask the main process to do: the table in host-actions.ts. */
export type { HostAction, HostActionType } from "./host-actions";

/** `id` is set when the action created something (a workspace, a folder). */
/** One entry of a module's menu, as the main process checked it (the SDK's MenuEntry). */
export type ModuleMenuEntry =
  | { type: "item"; id: string; label: string; hint?: string; color?: string; checked?: boolean; radio?: boolean; disabled?: boolean; disabledReason?: string; danger?: boolean }
  | { type: "separator" }
  | { type: "heading"; label: string }
  | { type: "submenu"; label: string; color?: string; disabled?: boolean; items: ModuleMenuEntry[] };

/** A module's menu for the host UI to draw over its panel (ui.showMenu); `at` is in the panel's CSS pixels. */
export interface ModuleMenu {
  requestId: number;
  instanceId: string;
  items: ModuleMenuEntry[];
  at: { x: number; y: number; width?: number; height?: number };
  side?: "bottom" | "top" | "right" | "left";
  align?: "start" | "center" | "end";
}

/**
 * `limited`: the service took only some icons for now (it takes so many an hour); the rest can be shared later.
 * `cancelled`: the user didn't confirm a folder in the system's dialog, so nothing was granted or installed.
 */
/**
 * Where a folder stands in the consent dialog's folder step (grant-folder-choices): Tavora found it, the user chooses
 * it (in AppData\Local, Roaming or Steam's cloud saves) or chose it already, or it isn't on this PC yet.
 */
export interface GrantFolderChoice {
  key: string;
  choice: "found" | "choose" | "chosen" | "missing";
  /**
   * A game's install folder (`Game/<game>`): where it is on this PC, found by Tavora or chosen (`found`, `chosen`),
   * shown so the user can check it before Done; none when it wasn't found (`missing`). Only Tavora's window sees it,
   * never a module.
   */
  place?: string;
}

export type ActionResult =
  | { ok: true; cancelled?: true; id?: string; shared?: number; limited?: true; added?: number; updated?: number; waiting?: number; restored?: true; existing?: true; folderChoices?: GrantFolderChoice[]; kept?: string[]; asks?: true }
  | { ok: false; error: string };

/** What the Start game button says: start the game, open Battle.net (it starts the game from there), or open the Xbox app. */
export type StartGameLabel = "start" | "battlenet" | "xbox";

/** What Game on this PC shows for a game workspace: the program the user picked, and the one a launcher found, read on this PC and kept on it. */
export interface GameProgramView {
  /** The file the user showed Tavora (an absolute path) and its folder, or null. */
  picked: { file: string; folder: string } | null;
  /** The game a launcher installed that goes with it: its program, its folder and which launcher knows it. */
  found: { file: string; folder: string; source: "battlenet" | "epic" | "gog" | "steam" | "windows" } | null;
}

/** A game installed on this PC, for the Add a game picker. Everything in it was read on this PC and stays on it. */
export interface InstalledGameView {
  /** Names the game across lists: `steam:<id>` or its name reduced to letters and digits. */
  key: string;
  name: string;
  steamAppId: number | null;
  /** The built-in game's id when it is one; the id the workspace is made with. */
  catalogId: string | null;
  /** The game's own icon as a data address, or null (the picker draws the rail's initials tile). */
  icon: string | null;
  /** Steam's last play or when Tavora last saw it running ("played"), else when it was installed; milliseconds since 1970. */
  activity: { kind: "played" | "installed"; at: number } | null;
  /** The workspace of this game when the user already has it. */
  workspaceId: string | null;
}

/** Most covers the Add a game dialog shows (and asks for) at once. */
export const MAX_PICKER_COVERS = 6;
/** With nothing typed, how many of this PC's other games the Add a game list shows under the covers; typing finds the rest. */
export const MAX_PICKER_LINES = 10;

export interface CatalogMatch {
  id: string;
  name: string;
}

/** Why a Browser panel's page is not shown: `detail` is what the engine said, for the "unknown" kind. */
export interface BrowserError {
  /** `otherSession`: the page wants to take the panel to a site of the other session by itself; the user opens it. */
  kind: "cert" | "notFound" | "offline" | "noAnswer" | "badAddress" | "unknown" | "crashed" | "otherSession";
  detail: string;
}

/** A game from the Tavora service. `id` is its canonical id. */
export interface OnlineGame {
  id: string;
  name: string;
  /** The game's Steam application id, or null; used to fetch its icon on this PC. */
  steamAppId: number | null;
}

/**
 * `unreachable` means the service did not answer in time, so the list falls
 * back to the built-in games; `off` means the user turned online search off.
 */
export interface OnlineSearchResult {
  status: "ok" | "unreachable" | "off";
  games: OnlineGame[];
}

/** A game in a Steam library, with Tavora's id for it when the service knows one. */
export interface SteamImportGame {
  appid: number;
  name: string;
  id: string | null;
}

/** `status` says whether the user already has the game (`trash`: removed, not deleted yet). */
export interface SteamGameView extends SteamImportGame {
  status: "new" | "owned" | "trash";
}

export type SteamLibraryResult = { status: "ok"; games: SteamGameView[] } | { status: "error"; error: string };

/** A game of a Steam import, not in the library, with the icon this PC has for it as a data address. */
export interface SteamShareView {
  appid: number;
  name: string;
  icon: string;
}

export type SteamShareResult = { status: "ok"; games: SteamShareView[] } | { status: "error"; error: string };

/** A module listed in Tavora's module catalog, as the main process checked it. Every text is plain text. */
export interface CatalogModuleView {
  id: string;
  name: string;
  description: string | null;
  version: string;
  minTavora: string | null;
  /** Set (to `minTavora`) only when this Tavora is older than that: Browse says so and offers no Install. */
  needsTavora?: string;
  /** What its manifest asks for; the user is asked again when it is added. */
  permissions: ModulePermissions;
  /** The fingerprint of the publisher key that signed it. */
  owner: string;
  /** The developer name of that key's account, for "by <name>"; null when it has none. */
  publisher: string | null;
  /** The zip's size in bytes. */
  size: number;
  /** How many times it was installed from Browse, as the catalog counts it. */
  installs: number;
  /** Whether it may go where the user is (the open workspace); Browse lists the rest too. */
  fits: boolean;
  /** The games it is made for; empty for any game. */
  games: ModuleGame[];
  /** The Steam app ids of those games, as the catalog knows them, to find the modules for a game on this PC no list named yet. */
  gameSteamAppIds: number[];
  /** Whether Tavora itself published it (signed with the pinned Tavora key); the picker ticks these by default. */
  official: boolean;
  publishedAt: string;
  /** The module's web page, http or https, shown as plain text; open-catalog-homepage opens it. */
  homepage: string | null;
  /** Where users send feedback: an https address or an email address, shown only as a Send feedback button; open-module-support opens it. */
  support: string | null;
  /** How many screenshots the listing has; catalogPage fetches them. */
  screenshots: number;
  /** Whether the listing has an icon; catalogIcon fetches it. */
  icon: boolean;
  /** Every version's ratings together, or null without any. Below MIN_RATINGS_SHOWN the card shows no stars. */
  rating: CatalogRating | null;
}

/** A game a module is made for. */
export interface ModuleGame {
  /** The game's own id in Tavora. */
  id: string;
  name: string;
  /** Other names people search for, such as "PoE 2"; only the built-in games have some. */
  aliases: string[];
}

/** Ratings a module needs before its average shows; below that it says "New". */
export const MIN_RATINGS_SHOWN = 3;

/** A catalog module's ratings: the average to one decimal, how many, and how many gave 1, 2, 3, 4 and 5 stars. */
export interface CatalogRating {
  average: number;
  count: number;
  stars: [number, number, number, number, number];
}

/** A review on a catalog module's page. Every text is plain text; the account behind it is never known here. */
export interface CatalogReviewView {
  id: string;
  stars: number;
  text: string;
  /** The version it was given on. */
  version: string;
  /** When it was written or last changed. */
  date: string;
  /** The author's profile name and picture (a checked PNG data address); null when they have none. */
  author: { name: string | null; initials: string | null; picture: string | null };
  /** The publisher's one reply. */
  reply: { text: string; date: string } | null;
}

/** The user's own rating of a module. `hidden`: Tavora hid its text after a report; its stars still count. */
export interface CatalogOwnReview {
  stars: number;
  text: string | null;
  version: string;
  hidden: boolean;
  /** The word filter flagged its text: it waits for the maintainer, its text isn't shown and its stars don't count yet. */
  held: boolean;
}

/** A catalog module's ratings and reviews, and what the user can do there. */
export interface CatalogReviews {
  rating: CatalogRating | null;
  /** The newest reviews with text, newest first. */
  reviews: CatalogReviewView[];
  /** The user's own rating; null without one, or signed out. */
  mine: CatalogOwnReview | null;
  /**
   * `rate`: signed in. `sign-in`: signed out.
   * `own`: the user's own module, which they can't rate but can reply under its reviews.
   */
  can: "rate" | "sign-in" | "own";
  /** The installed version a new rating is given on; null when it isn't installed. */
  installedVersion: string | null;
}

/** What a release copy still needs: a first publish, a newer version, or nothing; in-review: this version is published and waits for a person at Tavora. */
export type ReleaseStatus = "not-published" | "new-version" | "in-review" | "current";

/** A listed module's installs and ratings, as the catalog's index counts them, for the developer's own modules. */
export interface ReleaseStats {
  /** The version the catalog lists now. */
  version: string;
  installs: number;
  rating: CatalogRating | null;
}

/** What the catalog says about the developer's release copies: each copy's status, and installs and ratings for those it lists. */
export interface Releases {
  statuses: Record<string, ReleaseStatus>;
  stats: Record<string, ReleaseStats>;
}

/** A release copy loaded from a development folder: its id and the version in its manifest. */
export interface ReleaseCopy {
  id: string;
  version: string;
}

export type CatalogReviewsResult = ({ status: "ok" } & CatalogReviews) | { status: "off" | "unavailable" | "busy" | "unreachable" | "gone" };

/**
 * One piece of inline text in a readme: its words, and how they are marked. Only the words are ever
 * shown, as text. A `url` is an http or https address a click may open (open-readme-link).
 */
export interface ReadmeSpan {
  text: string;
  bold?: true;
  italic?: true;
  code?: true;
  url?: string;
}

/** A list item: its words, and the items nested under it (one level). */
export interface ReadmeItem {
  spans: ReadmeSpan[];
  children?: ReadmeSpan[][];
}

/** One block of a module's readme, as plain text with typed spans (catalog-readme.ts). */
export type ReadmeBlock =
  | { kind: "heading"; level: 1 | 2 | 3; text: string }
  | { kind: "paragraph"; spans: ReadmeSpan[] }
  | { kind: "list"; ordered: boolean; items: ReadmeItem[] }
  | { kind: "code"; text: string };

/** What a catalog module's page shows beyond its card, checked by the main process. Every text is plain text. */
export interface CatalogPage {
  /** The listing as the main process just read it again. */
  module: CatalogModuleView;
  /** Checked PNG or WebP data addresses, in the listing's order; the ones that failed a check are left out. */
  screenshots: string[];
  readme: ReadmeBlock[];
  /** Every published version with its patch notes, newest first. */
  versions: CatalogVersionView[];
}

/**
 * One published version on a module's page. `installable`: the catalog still hands out its zip (Install this version).
 * `takenBack`: its developer took it back, with their reason when they gave one. A service from before 2026-12 says neither.
 */
export interface CatalogVersionView {
  version: string;
  publishedAt: string;
  notes: string[];
  installable?: true;
  takenBack?: { reason: string | null };
}

/** An installed module's page from its own files: its readme and screenshots, as plain text and checked pictures. */
export type ModulePageResult = { status: "ok"; readme: ReadmeBlock[]; screenshots: string[] } | { status: "gone" };

export type CatalogPageResult = ({ status: "ok" } & CatalogPage) | { status: "off" | "unavailable" | "busy" | "unreachable" | "gone" };

/**
 * `off`: the user turned the online features off. `unavailable`: the catalog is switched off on the
 * service. `busy`: too many requests, try later. `unreachable`: no usable answer.
 */
export type CatalogListResult = { status: "ok"; modules: CatalogModuleView[] } | { status: "off" | "unavailable" | "busy" | "unreachable" };

/** Where to look in the catalog instead of the open workspace: a workspace, or a game that has none yet (the welcome's dry run). */
export type CatalogTarget = { workspaceId: string } | { game: string };

/** Exposed to the host UI as `window.tavoraHost` by the host preload. */
export interface TavoraHostApi {
  getState(): Promise<HostViewState | null>;
  act(action: HostAction): Promise<ActionResult>;
  searchCatalog(query: string): Promise<CatalogMatch[]>;
  /** The games installed on this PC, most recently played first, with their icons. Never rejects; empty when nothing was found. */
  installedGames(): Promise<InstalledGameView[]>;
  /** Where a game workspace's game is on this PC (Game on this PC). Never rejects; nothing found for a workspace that is not a live game. */
  gameProgram(workspaceId: string): Promise<GameProgramView>;
  /** Steam's cover art from this PC for up to MAX_PICKER_COVERS games, by Steam app id (null: none). Never rejects. */
  gameCovers(appids: number[]): Promise<Record<number, string | null>>;
  /** Popular built-in games the user does not have yet, for the first-run welcome's tiles. */
  popularGames(): Promise<CatalogMatch[]>;
  /** The third-party licences that ship with Tavora; null when the file can't be read. Never rejects. */
  licences(): Promise<LicenceList | null>;
  /** A module's patch notes, newest first, up to the installed version; empty without any. */
  moduleNotes(moduleId: string): Promise<ModuleNote[]>;
  /** Asks the Tavora service; a newer call cancels an older one. Never rejects. */
  searchOnline(query: string): Promise<OnlineSearchResult>;
  /** The games a Steam profile (link or SteamID64) owns, through the Tavora service. Never rejects. */
  steamLibrary(profile: string): Promise<SteamLibraryResult>;
  /** Of these games from the last steamLibrary answer, the ones not added whose icon this PC has and Tavora lacks. Never rejects. */
  steamShareIcons(appids: number[]): Promise<SteamShareResult>;
  /** The catalog modules for the current workspace, or for another target (the first-run welcome asks for a game). Never rejects. */
  browseCatalog(target?: CatalogTarget): Promise<CatalogListResult>;
  /** Every module in the catalog whatever workspace is open (their `games` tell which ones they are for), for the Add a game list. */
  catalogForGames(): Promise<CatalogListResult>;
  /** A catalog module's page: its readme, screenshots and versions. Never rejects. */
  catalogPage(moduleId: string): Promise<CatalogPageResult>;
  /** An installed module's page from its own folder: readme and screenshots. Works offline. Never rejects. */
  modulePage(moduleId: string): Promise<ModulePageResult>;
  /** The icon of a module from the last catalog list, as a checked data address, or null. Never rejects. */
  catalogIcon(moduleId: string): Promise<string | null>;
  /** The pictures of a Stream Deck's keys Tavora knows, by key id (SVG documents), for Settings' grid. */
  streamDeckPictures(device: string): Promise<Record<string, string>>;
  /** A catalog module's ratings and reviews, and the user's own rating. Never rejects. */
  catalogReviews(moduleId: string): Promise<CatalogReviewsResult>;
  /** Of these release copies, which still need publishing, and installs and ratings of the listed ones, from one look at the catalog; null when it can't be reached. Never rejects. */
  releases(copies: ReleaseCopy[]): Promise<Releases | null>;
  /** Where the visible panels are. Panels not listed are hidden. */
  /** Tavora's own toasts are drawn by a page above the panels (main/toast-view.ts); the host page keeps their list. */
  toasts: {
    /** The toasts now, without their functions. */
    sync(items: HostToast[]): void;
    /** A button or close button on a toast was pressed. */
    onEvent(listener: (event: ToastsEvent) => void): void;
    /** The toast page is down for good (true) or back (false): while it is down, this page draws the toasts itself. */
    onFallback(listener: (on: boolean) => void): void;
  };
  setPanelBounds(bounds: PanelBounds[]): void;
  /** Where the workspace is (the card that covers it while a workspace opens), or null when it is not on screen. */
  setWorkspaceBounds(bounds: { x: number; y: number; width: number; height: number } | null): void;
  /**
   * How much each of these panels' pages scrolls across (x) and down (y), in px; 0 for a panel that is not on screen,
   * left out for a page that did not answer. `since`: once each page has a new size, how much the parts that did not
   * scroll at the last call without it scroll now.
   */
  panelOverflow(instanceIds: string[], since?: boolean): Promise<Record<string, PanelOverflow>>;
  /**
   * Hides module panels while a menu, dialog or drag would be drawn under
   * them: `only` these (the ones a menu or hint lies over, added to those
   * already out), or every panel when left out. Before hiding, the host sends
   * a still image of each to `onFrozen`, so the workspace does not go blank.
   * After it closes, the pictures go once their panels have drawn again.
   * `seq` comes back with `onOverlayReady`.
   */
  setOverlay(open: boolean, only?: string[], seq?: number): void;
  /**
   * A menu, hint or dialog is about to open (a right-click, a press on a menu button or entry, a hover): the host starts
   * taking the panels' pictures now, so it finds them ready. `near`: where a menu or hint will open (its element), so only
   * panels it could reach are pictured; left out, every panel (a dialog may come).
   */
  prepareOverlay(near?: { x: number; y: number; width: number; height: number }): void;
  /** The panels asked for by `setOverlay(true, …, seq)` are out of the way: only now can a menu be drawn there without a view covering part of it. */
  onOverlayReady(listener: (seq: number) => void): void;
  /** The user is dragging the window's edge (true), or stopped (false): the panels step aside meanwhile, as for a drag. */
  onWindowResizing(listener: (resizing: boolean) => void): void;
  /** The window is closing or Tavora quits: the page sends what it has not saved yet, and the host waits until it has. */
  onSaveNow(listener: () => Promise<void>): void;
  /** The Overlay layout window's side (main/overlay-layout.ts): its pages get the view and answer with messages. */
  layout: {
    getState(): Promise<LayoutView | null>;
    onState(listener: (view: LayoutView) => void): void;
    send(message: LayoutMessage): void;
    /** Still pictures of the live pages and the layer while a list or menu is open (empty once it closed). */
    onStills(listener: (stills: LayoutStills) => void): void;
    /** The stills are on screen: the live pages step aside only then. */
    stillsShown(): void;
    /** For the layer: where the canvas is in the window, to draw it there while its view takes the whole window (its menu is open). */
    onCanvas(listener: (place: LayoutCanvasPlace) => void): void;
  };
  /** Dims the window buttons along with the page while a dialog backdrop covers it. */
  setDimmed(dimmed: boolean): void;
  /** A page dialog is open above the panel dialog (the panel shown big): its view steps aside until that closes. */
  setDialogCovered(covered: boolean): void;
  /** The page colour behind the window buttons (#rrggbb), so they sit on it without a box of their own. */
  setButtonsBackground(color: string): void;
  onState(listener: (state: HostViewState) => void): void;
  /**
   * Still images to show in the panels' slots under their views changed (while a menu or dialog is open, and while a
   * panel that came back has not drawn yet): only the changes, null for none any more. `awaited`: the new ones the host
   * waits on before it hides their panels.
   */
  onFrozen(listener: (changes: Record<string, PanelPicture | null>, awaited: string[]) => void): void;
  /** The awaited images from `onFrozen` are on screen: the host hides the panels only then, so their slots never show empty. */
  frozenShown(): void;
  /** Tavora-wide keyboard shortcuts, also when a module panel has focus. */
  onShortcut(listener: (shortcut: HostShortcut) => void): void;
  /** Tavora's window went behind another program (the game) or came back in front; also told once when the page loads while it is behind. Toasts wait while it is behind. */
  onWindowBehind(listener: (behind: boolean) => void): void;
  getDiscord(): Promise<DiscordView | null>;
  onDiscord(listener: (view: DiscordView) => void): void;
  getAiUsage(): Promise<AiUsageView | null>;
  onAiUsage(listener: (view: AiUsageView) => void): void;
  /** Modules' connected accounts; null from anything but the host UI. */
  getConnectedAccounts(): Promise<ConnectedAccountsView | null>;
  onConnectedAccounts(listener: (view: ConnectedAccountsView) => void): void;
  getAccount(): Promise<AccountView | null>;
  /** The user's ranks for the profile card; null from anything but the host UI. Never rejects. */
  profileRanks(): Promise<ProfileRanksView | null>;
  onAccount(listener: (view: AccountView) => void): void;
  /** A catalog install's download, in whole percent so far; `percent` is null once it ended. */
  onInstallProgress(listener: (progress: { moduleId: string; percent: number | null }) => void): void;
  getCloudCopy(): Promise<CloudCopyView | null>;
  onCloudCopy(listener: (view: CloudCopyView) => void): void;
  getDeveloperKeys(): Promise<DeveloperKeysView | null>;
  onDeveloperKeys(listener: (view: DeveloperKeysView) => void): void;
  getPublish(): Promise<PublishView | null>;
  onPublish(listener: (view: PublishView | null) => void): void;
  /** The header's inbox icon, the conversations and the notes about them (main/inbox.ts). */
  getInbox(): Promise<InboxView | null>;
  onInbox(listener: (view: InboxView) => void): void;
  /** One conversation with its messages; reading it marks it read. Never rejects. */
  conversation(id: string): Promise<ConversationDetailResult>;
  /** Before Contact the developer opens: whether the developer takes messages, and the versions that go with a request. Never rejects. */
  contactDraft(moduleId: string): Promise<ContactDraft>;
  getPairing(): Promise<PairingView | null>;
  onPairing(listener: (view: PairingView) => void): void;
  /** A module asked for a menu (or null: close the one shown). */
  onModuleMenu(listener: (menu: ModuleMenu | null) => void): void;
  /** The user chose an item of the module menu, or closed it (null). */
  answerModuleMenu(requestId: number, id: string | null): void;
  /** A panel asked to be shown big in a dialog over the workspace (panel.setDialog), or null: its dialog closed. */
  onPanelDialog(listener: (dialog: PanelDialog | null) => void): void;
  /** The panel changed the title of its open dialog (panel.setDialogTitle); null goes back to the module's name. */
  onPanelDialogTitle(listener: (instanceId: string, title: string | null) => void): void;
  /** The dialog's page has drawn (or is hidden): the frame may show. */
  onPanelDialogDrawn(listener: (instanceId: string) => void): void;
  /** Where the dialog's frame leaves room for the panel's page, in window pixels; the host moves the page there. */
  /** The dialog's frame is on screen: the host moves the panel's page into it. */
  panelDialogShown(instanceId: string): void;
  placePanelDialog(bounds: { x: number; y: number; width: number; height: number }): void;
  /** The user closed the panel's dialog (its close button or a click beside it). */
  closePanelDialog(): void;
}

/** A panel shown big in a dialog over the workspace: its module's name and icon for the frame, and the size it asked for. */
export interface PanelDialog {
  instanceId: string;
  title: string;
  icon: string | null;
  width: number;
  height: number;
  /**
   * A click beside the frame closes it: true for a dialog opened by a click, false for one a panel just added opened on
   * its own (a welcome), which closes only with its close button, Esc or the module.
   */
  closesOnClickBeside: boolean;
}

/**
 * `address:<instance id>` focuses that Browser panel's address bar (Ctrl+L in its page). `maximize:<instance id>` and
 * `restore:<instance id>` make that panel's group fill the workspace or put it back (panel.setMaximized). `close:<instance id>`
 * closes that panel with Undo, as its tab's ✕ does (Ctrl+W in a Browser panel's page).
 */
export type HostShortcut = "search" | "shortcuts" | "next-tab" | "previous-tab" | "settings" | "toggle-rail" | "home" | `workspace-${number}` | `address:${string}` | `panel:${string}` | `panels:${string}` | `maximize:${string}` | `restore:${string}` | `close:${string}` | `setting:${string}`;
