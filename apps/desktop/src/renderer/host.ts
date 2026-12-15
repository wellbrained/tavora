// Host UI state: the latest view state from the main process, plus the
// dialog, menu and toast that are shown over it.
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, type Component } from "vue";
import { handleUndoKey, setWindowBehind, toast, undoable } from "@tavora/official-ui/components/ui/toast";
import { layers, openDialogLayers } from "@tavora/official-ui/lib/layers";
import { EMPTY_INBOX, type InboxView } from "../shared/conversations";
import { folderView } from "../shared/folder-keys";
import type { AccountView, ActionResult, ReleaseCopy, ReleaseStats, ReleaseStatus, ModuleConnector, AiUsageView, CloudCopyView, ConnectedAccountsView, DeveloperKeysView, DiscordView, HostAction, PairingView, HostShortcut, HostViewState, ModuleMenu, PanelBounds, PanelDialog, OrganizeQuestionView, FolderSaveQuestionView, PanelPicture, PublishView, StartGameLabel } from "../shared/host-api";
import { keyInput, shortcutForKey } from "../shared/shortcuts";
import { asksMore } from "../shared/module-updates";
import { noteShortcut } from "./shortcut-origin";
import { SETTING_SECTIONS, type SettingsPlace, type SettingsSection } from "./components/settings/settings-index";
import { MAC, numberedWorkspaces } from "./shortcuts";
import { isLanguageReady, loadLanguage, setLanguage, t } from "./i18n";
import { applyTheme } from "./theme";
import { CLASSIC_STYLE_ID as CLASSIC_STYLE } from "../shared/styles";
import { developerSetup } from "./developer-setup";
import { createDialogQueue } from "./dialog-queue";
import { answerStep, askAllStep, dialogsHolding, measureStep, NO_WATCH, openWatch, POPUPS, type PopupRequest, type PopupWatch } from "./overlay-area";
import { noPopups, popupsStep, type PopupsEvent, type PopupsOverPanels } from "../shared/popups-over-panels";
import { DISCORD_VOICE_PAUSED } from "../shared/discord-voice";

export const api = window.tavoraHost;
export const state = shallowRef<HostViewState | null>(null);

/** A state that waits for its language's texts to load, and the ones behind it, so they land in order. */
let waiting: Promise<void> | null = null;
api.onState((next) => {
  const wanted = next.language.resolved;
  if (!waiting && isLanguageReady(wanted)) return void (state.value = next);
  const mine = (waiting = (waiting ?? Promise.resolve()).then(() => loadLanguage(wanted)).then(() => void (state.value = next)));
  void mine.then(() => {
    if (waiting === mine) waiting = null;
  });
});
/** The first state; rejects when the main process fails to give one, so start.ts can show why. */
export const firstState = api.getState().then(async (initial) => {
  if (!initial) return;
  // Its language comes first, so the window draws once in the right one.
  await loadLanguage(initial.language.resolved);
  if (!state.value) state.value = initial;
});
watch(state, (next) => {
  if (!next) return;
  applyTheme(next.appearance);
  setLanguage(next.language.resolved);
});

/**
 * What each release copy loaded from a development folder still needs, by module id, as the catalog says;
 * null while unknown (not asked yet, offline). Asked when Settings opens, when a copy changes while it is
 * open and after a Publish; nothing runs in the background otherwise.
 */
export const releaseStatus = shallowRef<Record<string, ReleaseStatus> | null>(null);
/** Installs and ratings of the release copies the catalog lists, from the same look; null while unknown. */
export const releaseStats = shallowRef<Record<string, ReleaseStats> | null>(null);
let releaseAsk = 0;

/** The release copies loaded now: development-folder modules with a publishable id (not local.…). */
function releaseCopies(): ReleaseCopy[] {
  return (state.value?.modules ?? []).filter((module) => module.origin.kind === "dev" && !module.id.startsWith("local.")).map((module) => ({ id: module.id, version: module.version }));
}

/** One look at the catalog for the release copies' statuses and stats; a newer ask makes an older answer not count. */
export async function refreshReleases(): Promise<void> {
  const ask = ++releaseAsk;
  const copies = releaseCopies();
  const answer = copies.length ? await api.releases(copies) : null;
  if (ask !== releaseAsk) return;
  releaseStatus.value = answer?.statuses ?? null;
  releaseStats.value = answer?.stats ?? null;
}

/** How many release copies need publishing; 0 while unknown. */
export const releasePendingCount = computed(() => {
  const known = releaseStatus.value;
  if (!known) return 0;
  return releaseCopies().filter((copy) => known[copy.id] === "new-version" || known[copy.id] === "not-published").length;
});

/** Settings > Connections > Discord: the Discord connector's sign-in. */
export const discord = shallowRef<DiscordView | null>(null);
api.onDiscord((next) => (discord.value = next));
void api.getDiscord().then((initial) => {
  if (initial && !discord.value) discord.value = initial;
});

/** Whether an installed module asks for this connector; Settings > Connections shows Discord and AI usage only then. */
export function asksFor(connector: ModuleConnector): boolean {
  return (state.value?.modules ?? []).some((module) => module.permissions.asks.connectors.includes(connector));
}

/**
 * Modules' connected accounts (docs/features/connected-accounts.md): Settings > Connections > Accounts and Tavora's
 * sign-in dialog, which opens when the view has one (a module asked, or Sign in again in Settings).
 */
export const connectedAccounts = shallowRef<ConnectedAccountsView | null>(null);
api.onConnectedAccounts((next) => (connectedAccounts.value = next));
void api.getConnectedAccounts().then((initial) => {
  if (initial && !connectedAccounts.value) connectedAccounts.value = initial;
});

/**
 * The AI usage accounts, for Settings > Connections and the consent dialog. Asked for only once a
 * module wants them, so Tavora reads no AI login for a user without such a module.
 */
export const aiUsage = shallowRef<AiUsageView | null>(null);
api.onAiUsage((next) => (aiUsage.value = next));
const stopAiUsageWatch = watch(
  () => asksFor("ai-usage"),
  (asks) => {
    if (!asks) return;
    queueMicrotask(() => stopAiUsageWatch());
    void api.getAiUsage().then((initial) => {
      if (initial && !aiUsage.value) aiUsage.value = initial;
    });
  },
  { immediate: true },
);

/** Settings > Account: the address, the devices and where a sign-in is. */
export const account = shallowRef<AccountView | null>(null);
api.onAccount((next) => (account.value = next));
void api.getAccount().then((initial) => {
  if (initial && !account.value) account.value = initial;
});

/** The header's inbox icon, the conversations and the notes about them. */
export const inbox = shallowRef<InboxView>(EMPTY_INBOX);
api.onInbox((next) => (inbox.value = next));
void api.getInbox().then((initial) => {
  if (initial && inbox.value === EMPTY_INBOX) inbox.value = initial;
});
/** The inbox is its own dialog (like Settings), so a confirmation can open on top of it. `id` is the conversation to show; `module` starts a new request. */
export const inboxOpen = shallowRef<{ id?: string } | null>(null);
export function openInbox(id?: string): void {
  inboxOpen.value = id ? { id } : {};
  void act({ type: "inbox-refresh" }, { quiet: true });
}

/** How far each catalog install has downloaded, in whole percent, by module id; a module not in it reports none. */
export const installProgress = shallowRef<Readonly<Record<string, number>>>({});
api.onInstallProgress(({ moduleId, percent }) => {
  const { [moduleId]: _gone, ...rest } = installProgress.value;
  installProgress.value = percent === null ? rest : { ...rest, [moduleId]: percent };
});

/** Settings > Account > Cloud copy, and the questions it asks over the app. */
export const cloudCopy = shallowRef<CloudCopyView | null>(null);
api.onCloudCopy((next) => (cloudCopy.value = next));
void api.getCloudCopy().then((initial) => {
  if (initial && !cloudCopy.value) cloudCopy.value = initial;
});
/** Settings > Account > Module developer, and the pack command's sign request over the app. */
export const developerKeys = shallowRef<DeveloperKeysView | null>(null);
api.onDeveloperKeys((next) => (developerKeys.value = next));
void api.getDeveloperKeys().then((initial) => {
  if (initial && !developerKeys.value) developerKeys.value = initial;
});

/** The review screen before a dev module goes to the catalog; null while none is open. */
export const publish = shallowRef<PublishView | null>(null);
api.onPublish((next) => (publish.value = next));
void api.getPublish().then((initial) => {
  if (initial && !publish.value) publish.value = initial;
});

/** Publishing is set up, isn't, or isn't known yet (see `developerSetup`). */
export const developerState = computed(() => developerSetup(account.value, developerKeys.value));
/** Publishing is set up. Until then Publish and Save as zip open the developer onboarding instead. */
export const developerReady = computed(() => developerState.value === "ready");

/**
 * Whether Publish or Save as zip may go on; otherwise it opens the onboarding. While the developer side is
 * unknown it is read first: offline that fails with its message and nothing opens.
 */
async function readyToPublish(then?: string): Promise<boolean> {
  // The dialog Publish was pressed in (none, or the library): the onboarding takes its place only while it still shows.
  const from = dialog.value;
  if (developerState.value === "unknown" && account.value?.account && !(await act({ type: "account-refresh" })).ok) return false;
  if (developerReady.value) return true;
  followDialog(from, then ? { kind: "developer-start", then } : { kind: "developer-start" });
  return false;
}

/** Publish on a dev module: the review screen, or the onboarding first while publishing isn't set up. */
export function publishModule(moduleId: string): void {
  void readyToPublish(moduleId).then((ready) => {
    if (ready) void act({ type: "publish-review", moduleId });
  });
}

/** Save as zip on a dev module: signed with the kept key, so it needs the same setup as Publish. */
export async function saveModuleZip(moduleId: string): Promise<void> {
  if (!(await readyToPublish())) return;
  const result = await act({ type: "save-module-zip", moduleId });
  if (result.ok && result.id) showToast(t("publish.zipSaved", { file: result.id }));
}

/** Approving a new PC from an old one: this PC asking, or another PC asking this one. */
export const pairing = shallowRef<PairingView | null>(null);
api.onPairing((next) => (pairing.value = next));
void api.getPairing().then((initial) => {
  if (initial && !pairing.value) pairing.value = initial;
});

/** The question the cloud copy asks over the app, unless the user put it off for now. */
export const copyLater = ref<"conflict" | "newer" | null>(null);
export const copyQuestion = computed<"closing" | "conflict" | "newer" | null>(() => {
  const view = cloudCopy.value;
  if (!view) return null;
  if (view.closing) return "closing";
  if (view.conflict && copyLater.value !== "conflict") return "conflict";
  if (view.restartToTake && copyLater.value !== "newer") return "newer";
  return null;
});
// Later puts off the question that shows: once it is gone (settled in Settings or on another PC), the next one is asked.
watch(
  () => [cloudCopy.value?.conflict, cloudCopy.value?.restartToTake] as const,
  ([conflict, restartToTake]) => {
    if ((copyLater.value === "conflict" && !conflict) || (copyLater.value === "newer" && !restartToTake)) copyLater.value = null;
  },
);

/** Places the search leaves out on this run: the account until accounts are on. */
export const hiddenSettings = computed<ReadonlySet<SettingsPlace>>(
  () => new Set<SettingsPlace>([...(account.value?.enabled ? [] : (["account"] as const)), ...(state.value?.streamDeck ? [] : (["stream-deck"] as const))]),
);

/** The settings for overlays over a game, on PCs that can show them. */
export const GAME_OVERLAY_SETTINGS = ["game-overlays", "overlay-layer-key", "overlay-start-key", "overlays-stay", "overlay-sidebar"] as const;

/** The user makes modules: they pressed Let's go, or have project folders or a developer account. */
export const makesModules = computed(() => Boolean(state.value?.library.makesModules || state.value?.developmentFolders.length || account.value?.developer));


/**
 * Single settings not shown on this run: Discord and AI usage until an installed module asks for them (Discord also
 * while its voice connection is paused, shared/discord-voice.ts), Leaderboards until one offers them, running with
 * the game until one asks for it, and the game overlays on a PC that can't show them.
 */
export const hiddenSettingIds = computed<ReadonlySet<string>>(
  () =>
    new Set([
      ...(asksFor("discord") && !DISCORD_VOICE_PAUSED ? [] : ["discord-connection"]),
      ...(asksFor("ai-usage") ? [] : ["ai-usage-accounts"]),
      // Until an installed module names an account.
      ...(connectedAccounts.value?.declared ? [] : ["connected-accounts"]),
      ...(asksFor("leaderboards") ? [] : ["leaderboards"]),
      // Until an installed module asks to run while its game runs.
      ...(state.value?.modules.some((module) => module.permissions.asks.withGame) ? [] : ["with-game"]),
      ...(state.value?.modules.some((module) => module.permissions.asks.organize?.length) ? [] : ["organize-files"]),
      // Until an installed module may ask to save files (a folder's `save`), or Tavora keeps a save.
      ...(state.value?.modules.some((module) => module.permissions.asks.folders.some((key) => (folderView(key)?.save.length ?? 0) > 0)) || state.value?.folderSaves?.length ? [] : ["saved-files"]),
      ...(state.value?.gameOverlays.supported ? [] : GAME_OVERLAY_SETTINGS),
      // Stream Deck, while Tavora doesn't offer it yet (main/host.ts STREAM_DECK_OFFERED).
      ...(state.value?.streamDeck ? [] : ["stream-deck", "stream-deck-use", "stream-deck-profiles"]),
      // Panel styles belong to Classic; in another style the row is hidden, so search doesn't lead there.
      ...(state.value && state.value.appearance.styleId !== CLASSIC_STYLE ? ["panel-style"] : []),
    ]),
);

let shown: ReturnType<typeof toast> | undefined;

/** One message at a time in the host window: a new one changes the last one in place. */
export function showToast(message: string): void {
  if (shown?.update({ title: message })) return;
  shown = toast({ title: message, testid: "toast" });
}

/**
 * Settings > Appearance > Notifications > Try it: a few toasts where the user put them, like every toast of Tavora's own
 * (they are drawn above the panels, see toast-bridge.ts).
 */
export function tryToasts(): void {
  void toast.promise(new Promise((resolve) => setTimeout(resolve, 1200)), {
    loading: t("settings.toasts.try.saving"),
    success: t("settings.toasts.try.saved"),
    error: t("settings.toasts.try.saved"),
  });
  setTimeout(() => toast({ title: t("settings.toasts.try.deleted"), action: { label: t("settings.toasts.try.undo"), onClick: () => toast.success(t("settings.toasts.try.back")) } }), 400);
}

/** What Start game says: start the game, open Battle.net, or open the Xbox app. */
export function startGameText(label: StartGameLabel): string {
  return t(label === "battlenet" ? "game.start.battlenet" : label === "xbox" ? "game.start.xbox" : "game.start");
}

/** Runs an action. Errors are shown as a toast unless the caller handles them. */
export async function act(action: HostAction, { quiet = false } = {}): Promise<ActionResult> {
  const started = performance.now();
  const result = await api.act(action);
  if (!result.ok && !quiet) showToast(result.error);
  if (result.ok && action.type === "open-workspace") void measureSwitch(started);
  return result;
}

/** How long a workspace switch took until the new screen was drawn, for Settings > Diagnostic info. */
async function measureSwitch(started: number): Promise<void> {
  await nextTick();
  await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  void api.act({ type: "record-timing", name: "workspace-switch", ms: performance.now() - started });
}

// ── Menus and dialogs ──────────────────────────────────────────────────

export interface MenuItem {
  label: string;
  testid?: string;
  danger?: boolean;
  /** Starts a new section of the menu. */
  separator?: boolean;
  disabled?: boolean;
  /** Marks the current choice in a list of choices; a list where any item sets this shows a check column. */
  checked?: boolean;
  /** With `checked`: one of a list where exactly one is current (the kit's radio look). Without it, `checked` is a tick that several can have. */
  radio?: boolean;
  /** Opens a nested list. */
  submenu?: () => MenuItem[];
  /** A section's heading, not something to pick. */
  heading?: boolean;
  /** A module's (or one of its panel types') icon in front of the label. */
  icon?: { moduleId: string; panelType?: string | null };
  /** A Lucide icon in front of the label. A menu gives one to every entry or to none, so the labels line up. */
  glyph?: Component;
  run?: () => unknown;
}

export interface PromptRequest {
  kind: "prompt";
  title: string;
  label: string;
  value: string;
  confirm: string;
  maxLength: number;
  /** Returns an error to show, or null when done. */
  submit(value: string): Promise<string | null>;
}

export interface ConfirmRequest {
  kind: "confirm";
  title: string;
  message: string;
  confirm: string;
  danger: boolean;
  /** A second paragraph under the message. */
  note?: string;
  run(): Promise<string | null>;
}

/**
 * Offering icons to Tavora: the games of these game workspaces ticked at first, or none. With `steam`, the games of the
 * last Steam import look-up with these appids instead, without adding them to the library.
 */
export interface ShareIconsRequest {
  kind: "share-icons";
  workspaceIds: string[];
  steam?: number[];
}

/** Adding a module; `slot` is the empty slot (a dock group id) it should fill, `view` the library view to open on. */
export interface AddModuleRequest {
  kind: "add-module";
  slot?: string;
  view?: "catalog" | "updates";
  /** Opens the catalog with this module's page, such as one just published. */
  browse?: string;
  /** With `view: "updates"`: Update all starts at once, as pressed there (the rail's menu). */
  updateAll?: true;
}

/** Asking where a link from a module should open (HostViewState.pendingLink). */
export interface LinkChoiceRequest {
  kind: "link-choice";
  url: string;
}

/** Tavora's question before it organizes files for a module, or does so automatically (HostViewState.pendingOrganize). */
export interface OrganizeRequest {
  kind: "organize";
  question: OrganizeQuestionView;
}

/** Tavora's question before it saves files for a module (HostViewState.pendingFolderSave). */
export interface FolderSaveRequest {
  kind: "folder-save";
  question: FolderSaveQuestionView;
}

/** A module's own storage went over the limit and its panels stopped: clear it? (HostViewState.pendingStorageOver). */
export interface StorageOverRequest {
  kind: "storage-over";
  question: NonNullable<HostViewState["pendingStorageOver"]>;
}

/** Game on this PC: where a game workspace's game is, and the program to show Tavora when no launcher knows it. */
export interface GameProgramRequest {
  kind: "game-program";
  workspaceId: string;
}

/** Change icon > Service logo: the logos a personal workspace can wear. */
export interface ServiceLogoRequest {
  kind: "service-logo";
  workspaceId: string;
}

/** A game of the library just started and the user chose to be asked (HostViewState.pendingGameSwitch). */
export interface GameSwitchRequest {
  kind: "game-switch";
  gameId: string;
}

/** A panel could not switch to what another panel asked for; asking whether to open it in a new panel (HostViewState.pendingNavigation). */
export interface NavigationChoiceRequest {
  kind: "navigation-choice";
  panel: string;
  content: string;
}

/**
 * The consent dialog: what a module asks for that the user has not granted. Drawn by Tavora,
 * never by the module. `slot` is where the module goes once allowed; a review (an update that asks
 * for more, from the bar on its panels) opens nothing.
 */
export interface GrantRequest {
  kind: "grant";
  moduleId: string;
  /** The panel types to open once allowed, for a module with panel types; one panel of each. */
  panelTypes?: string[];
  slot: string | null;
  /** Back to the module library once the panels are open, so more can be added (AddModuleDialog.vue). */
  backToLibrary?: boolean;
  review: boolean;
  /** A catalog update that asks for more (ModuleState.update): allowing it installs the update. */
  update?: boolean;
  /** With `update`: the older version the user picked that asks for more (ModuleState.goingBack), not an update. */
  goingBack?: boolean;
  /** Back to the library's Updates view when answered, going on with the ones queued by Update all. */
  backToUpdates?: boolean;
  /** A connector the module asks for on request, now that it needs it (HostViewState.pendingConnector). */
  onRequest?: { id: number; connectors: ModuleConnector[] };
}

export type DialogRequest =
  | PromptRequest
  | ConfirmRequest
  | ShareIconsRequest
  | LinkChoiceRequest
  | NavigationChoiceRequest
  | GameSwitchRequest
  | { kind: "add-game" }
  | { kind: "steam-import" }
  | GameProgramRequest
  | ServiceLogoRequest
  | AddModuleRequest
  | GrantRequest
  | OrganizeRequest
  | FolderSaveRequest
  | StorageOverRequest
  /** The developer onboarding; `then` is the module whose Publish opened it, reviewed once it is done. */
  | { kind: "developer-start"; then?: string }
  /** Signed in on a PC without the account's recovery key: unlock the cloud copy and publisher keys here. */
  | { kind: "recovery-ask" }
  /** Make a copy of an example that ships with Tavora (Settings > Development). */
  | { kind: "copy-example"; moduleId: string }
  /** Report a catalog module to Tavora (Settings > Modules). */
  | { kind: "report-module"; moduleId: string; name: string }
  /** Tavora's sign-in dialog for a module's account, by the id of the sign-in in `connectedAccounts`. */
  | { kind: "account-sign-in"; id: string }
  /** Tavora's question before a module's accounts.signOut, by its id in `connectedAccounts`. */
  | { kind: "account-sign-out"; id: string };

// Dialogs open on the page, from the kit's layer registry (lib/layers.ts): every dialog is built on the kit's Dialog, so a
// new one is covered without being listed anywhere, and told apart by its `data-testid`. Counted from the moment it opens
// until it starts to close, so one dialog in the slot handing over to the next never reads as none in between. The module
// panels (native views above this page) step aside for them, and the queue of dialogs (below) looks at them.
/** The panel shown big in a dialog. It is open on purpose and its view stays in sight, so it is not one that covers it. */
const PANEL_DIALOG = "panel-dialog";
/** Settings and the profile are places to work in: a question the host asks may open on top of them, as a confirmation does. */
const STACKABLE = new Set([PANEL_DIALOG, "settings", "profile-dialog"]);
/** The open dialogs (the panel dialog too), oldest first. */
const shownDialogs = computed(() => openDialogLayers(layers.value));
const openDialogs = computed(() => shownDialogs.value.length);
/** How many of them are not the panel dialog. */
const pageDialogs = computed(() => shownDialogs.value.filter((layer) => layer.name !== PANEL_DIALOG).length);
// The system draws the window buttons above the page, so a dialog backdrop can't dim them: while one is open, the host
// dims them instead.
watch(
  () => openDialogs.value > 0,
  (dimmed) => api.setDimmed(dimmed),
);

/** Dialogs open that a question the host asks on its own must not stack on: all but its own slot, Settings, the profile and the panel dialog. */
function blockingDialogs(): number {
  return shownDialogs.value.filter((layer) => !STACKABLE.has(layer.name ?? "")).length - (dialog.value ? 1 : 0);
}

const dialogSlot = shallowRef<DialogRequest | null>(null);
/**
 * The dialog shown in the slot. Writing a dialog opens it now, and a question the host asked on its own that it pushes
 * out is not lost: it goes back in the queue (dialog-queue.ts). Writing null closes it.
 */
export const dialog = computed<DialogRequest | null>({
  get: () => dialogSlot.value,
  set: (request) => (request ? dialogQueue.open(request) : (dialogSlot.value = null)),
});

/**
 * Closes `request`'s dialog if it is still the one shown. Work a dialog waits for can end after the user closed it, and
 * then it must not close whatever is shown now (a question that came up meanwhile).
 */
export function closeDialog(request: DialogRequest | null): void {
  if (request && dialogSlot.value === request) dialog.value = null;
}

/**
 * Goes on from `from` to `next` after work it waited for: only while `from` (null: no dialog) is still the one shown.
 * The user may have opened or closed something meanwhile, or a question may have come up; that stays.
 */
export function followDialog(from: DialogRequest | null, next: DialogRequest): void {
  if (dialogSlot.value === from) dialog.value = next;
}

// Just signed in, on a PC without the account's recovery key while the account has one: ask for it
// now, once (the decision log: asked at sign-in, made only when the cloud copy or publishing needs it).
// While another dialog shows, the question waits for it to close instead of being dropped.
let askAfterSignIn = false;
function askForRecoveryKey(): void {
  const status = developerKeys.value?.status;
  // Not known yet (or the vault couldn't be read): it waits for the next read.
  if (!askAfterSignIn || !status || status === "loading" || status === "signed-out" || status === "offline") return;
  if (status !== "ask") return void (askAfterSignIn = false);
  // The publishing setup asks for it in its own key step: once is enough.
  if (dialogSlot.value?.kind === "developer-start") return void (askAfterSignIn = false);
  // Not over another dialog (Search, Pairing ...) either: it waits for them like the host's other questions do.
  if (dialog.value || blockingDialogs() > 0) return;
  askAfterSignIn = false;
  dialog.value = { kind: "recovery-ask" };
}
watch(
  () => (account.value ? Boolean(account.value.account) : null),
  (signedIn, before) => {
    askAfterSignIn = before === false && signedIn === true;
    askForRecoveryKey();
  },
);
watch(() => developerKeys.value?.status, askForRecoveryKey);

// What the host asks on its own (the four questions below) goes through a queue: it shows at once when no dialog is
// open and otherwise waits, so it never takes the slot from a dialog the user is working in (dialog-queue.ts).
const dialogQueue = createDialogQueue(
  {
    get: () => dialogSlot.value,
    set: (request) => (dialogSlot.value = request),
    blocked: () => blockingDialogs() > 0,
  },
  (request) => {
    switch (request.kind) {
      case "grant":
        return request.onRequest ? 4 : undefined;
      case "organize":
        return 3.5;
      case "navigation-choice":
        return 3;
      case "link-choice":
        return 2;
      case "game-switch":
        return 1;
      default:
        return undefined;
    }
  },
);
// Something closed: the next waiting question shows. The slot is free, or the last dialog besides the slot's own went.
watch(dialogSlot, (open) => {
  if (open === null) dialogQueue.next();
  // On every change: a free slot asks the recovery key question, the publishing setup taking it settles it.
  askForRecoveryKey();
});
watch(openDialogs, () => {
  dialogQueue.next();
  askForRecoveryKey();
});
/** A question that ended (answered, or its panel or game went away) must not show later, nor stay on screen. */
const dropRequest = (kind: DialogRequest["kind"]) => dialogQueue.cancel((request) => request.kind === kind);

// A panel could not switch to what another panel of its module asked for: ask whether to open it in a new one.
// (The view state hands out a new object on every update, so the watcher follows what the question says.)
watch(
  () => JSON.stringify(state.value?.pendingNavigation ?? null),
  () => {
    const pending = state.value?.pendingNavigation;
    if (pending) dialogQueue.request({ kind: "navigation-choice", ...pending });
    else dropRequest("navigation-choice");
  },
);

// Tavora's sign-in dialog for a module's account. By its id: a new sign-in is a dialog of its own. Not ranked, so no
// question replaces it while the user types a key or a code; it closes itself once the sign-in ends (the view drops it).
watch(
  () => connectedAccounts.value?.signIn?.id ?? null,
  (id) => {
    dialogQueue.cancel((request) => request.kind === "account-sign-in" && request.id !== id);
    if (id) dialogQueue.request({ kind: "account-sign-in", id });
  },
);

// Tavora's question before a module signs out of an account (accounts.signOut). By its id, like the sign-in; it goes
// once answered, or when its module is removed.
watch(
  () => connectedAccounts.value?.signOut?.id ?? null,
  (id) => {
    dialogQueue.cancel((request) => request.kind === "account-sign-out" && request.id !== id);
    if (id) dialogQueue.request({ kind: "account-sign-out", id });
  },
);

// A module asked to open a link and no Browser panel is open: ask where.
watch(
  () => state.value?.pendingLink ?? null,
  (url) => {
    if (url) dialogQueue.request({ kind: "link-choice", url });
    else dropRequest("link-choice");
  },
);

// Tavora asks before it organizes files. By its id: each question is one of its own, kept as it was asked.
watch(
  () => state.value?.pendingOrganize?.id ?? null,
  () => {
    dropRequest("organize");
    const question = state.value?.pendingOrganize;
    if (question) dialogQueue.request({ kind: "organize", question });
  },
);

// Tavora asks before it saves files for a module. By its id, like organizing.
watch(
  () => state.value?.pendingFolderSave?.id ?? null,
  () => {
    dropRequest("folder-save");
    const question = state.value?.pendingFolderSave;
    if (question) dialogQueue.request({ kind: "folder-save", question });
  },
);

// A module's storage went over the limit and its panels stopped: Tavora asks whether to clear it. By its id, like a
// save: the next module's question shows once this one is answered.
watch(
  () => state.value?.pendingStorageOver?.id ?? null,
  () => {
    dropRequest("storage-over");
    const question = state.value?.pendingStorageOver;
    if (question) dialogQueue.request({ kind: "storage-over", question });
  },
);

/** Undoes a save Tavora did for a module, and says how it went: the files left as they are, when the game changed them since. */
export async function undoFolderSave(owner: string, moduleId: string, id: string): Promise<void> {
  const result = await act({ type: "undo-folder-save", owner, moduleId, id });
  if (!result.ok) return;
  const kept = result.kept ?? [];
  if (kept.length === 0) toast.success(t("folderSave.undone"), { testid: "folder-save-undone" });
  else toast.warning(t("folderSave.undoneExcept", { count: kept.length }), { description: t("folderSave.keptFiles", { names: kept.map((file) => file.split("/").at(-1)).join(", ") }), testid: "folder-save-undone" });
}

// A save Tavora just did for a module: a message with Undo. Each save once (by its seq); one from before this page
// started (it was reloaded) is never shown again.
let lastSaved: number | null = null;
watch(
  () => (state.value ? (state.value.folderSaved?.seq ?? 0) : null),
  (seq) => {
    if (seq === null) return;
    if (lastSaved === null || seq <= lastSaved) {
      lastSaved = Math.max(lastSaved ?? 0, seq);
      return;
    }
    lastSaved = seq;
    const saved = state.value?.folderSaved;
    if (!saved) return;
    const name = state.value?.modules.find((module) => module.id === saved.moduleId)?.name ?? saved.moduleId;
    toast.success(t("folderSave.saved", { count: saved.files }), {
      description: name,
      action: { label: t("folderSave.undo"), onClick: () => void undoFolderSave(saved.owner, saved.moduleId, saved.id) },
      testid: "folder-save-saved",
      actionTestid: "folder-save-undo",
    });
  },
  { immediate: true },
);

// A game started while the user chose to be asked: ask whether to switch. It goes away when the game closes.
watch(
  () => state.value?.pendingGameSwitch ?? null,
  (gameId) => {
    if (gameId) dialogQueue.request({ kind: "game-switch", gameId });
    else dropRequest("game-switch");
  },
);

// A module needs a connector it asks for on request (its first Copy OBS link): Tavora's consent dialog asks.
// The panel that asks shows the question itself (PanelContent.vue); the window only when none of its panels is in view.
const connectorAskedInPanel = (pending: { moduleId: string }) => state.value?.panels.some((panel) => panel.moduleId === pending.moduleId && panel.question === "ask") ?? false;
watch(
  () => {
    const pending = state.value?.pendingConnector;
    return pending ? `${pending.id}:${connectorAskedInPanel(pending)}` : null;
  },
  () => {
    const pending = state.value?.pendingConnector ?? null;
    if (pending && !connectorAskedInPanel(pending)) dialogQueue.request({ kind: "grant", moduleId: pending.moduleId, slot: null, review: true, onRequest: { id: pending.id, connectors: [...pending.connectors] } });
    else dialogQueue.cancel((request) => request.kind === "grant" && request.onRequest !== undefined);
  },
);

/** Settings is its own dialog, so a confirmation can open on top of it. */
export const settingsOpen = ref(false);

/** Where Settings opens: a section, and optionally a setting to point out. */
export const settingsTarget = shallowRef<{ section: SettingsSection; setting?: string }>({ section: "general" });

/** Opens Settings on a page. The account is in the profile dialog, so a way to it (such as a search result) opens that, over Settings if it is open. */
export function openSettings(target: { section: SettingsPlace; setting?: string } = { section: "general" }): void {
  if (target.section === "account") {
    openProfile("account");
    return;
  }
  settingsTarget.value = { section: target.section, setting: target.setting };
  settingsOpen.value = true;
}

/**
 * The first-run welcome run as a dry run (dev build only, from Settings > General): its screens work, but nothing is
 * written; the game, the modules and the sign-in are only pretended. Closing it changes nothing in the library.
 */
export const trialWelcome = ref(false);

/** The parts of the profile dialog, in its menu. */
export type ProfileSection = "profile" | "account" | "cloud-copy" | "messages";
/** The profile dialog: the user's picture, name and ranks, the account, the cloud copy and messages. */
export const profileOpen = ref(false);
export const profileTarget = shallowRef<ProfileSection>("profile");
export function openProfile(section: ProfileSection = "profile"): void {
  profileTarget.value = section;
  profileOpen.value = true;
}

// A copy added, removed or built to another version while Settings is open: ask again.
watch(
  () => releaseCopies().map((copy) => `${copy.id}@${copy.version}`).join(","),
  () => {
    if (settingsOpen.value) void refreshReleases();
  },
);

// A Publish that went through: ask again, so the badge goes once the new version is listed.
watch(
  () => publish.value?.status,
  (status) => {
    if (status === "published") void refreshReleases();
  },
);

/** The search box behind Ctrl+K. */
export const searchOpen = ref(false);
/** What the search box starts with when it opens; Home hands over what was typed into its own field. */
export const searchStart = ref("");
export function openSearch(text = ""): void {
  searchStart.value = text;
  searchOpen.value = true;
}
/** Bumped by Ctrl+\; the rail toggles itself when it changes. */
export const railToggles = ref(0);

/** Asks a Browser panel's toolbar to focus its address bar; a new object each time. */
export const addressFocus = shallowRef<{ instanceId: string } | null>(null);
/** Asks the workspace to bring a panel to the front of its group (panels.open); a new object each time. */
export const panelToShow = shallowRef<{ instanceId: string } | null>(null);
/** Ctrl+Tab and Ctrl+Shift+Tab: the workspace steps through the tabs of the panel you work in; a new object each time. */
export const tabStep = shallowRef<{ by: 1 | -1 } | null>(null);
/**
 * After panels.openMany: brings the panels that were open already to the front of their groups, then gives the focus
 * back to the panel that asked (`anchor`); a new object each time.
 */
export const panelsToFront = shallowRef<{ anchor: string; instanceIds: string[] } | null>(null);
/** Asks the workspace to make a panel's group fill it, or to put it back (panel.setMaximized); a new object each time. */
export const panelToMaximize = shallowRef<{ instanceId: string; maximized: boolean } | null>(null);

function runShortcut(shortcut: HostShortcut): void {
  if (shortcut.startsWith("address:")) addressFocus.value = { instanceId: shortcut.slice("address:".length) };
  else if (shortcut.startsWith("panel:")) panelToShow.value = { instanceId: shortcut.slice("panel:".length) };
  else if (shortcut.startsWith("panels:")) {
    // panels:<anchor>:<id>,<id>
    const [anchor = "", ids = ""] = shortcut.slice("panels:".length).split(":");
    panelsToFront.value = { anchor, instanceIds: ids ? ids.split(",") : [] };
  }
  else if (shortcut.startsWith("maximize:")) panelToMaximize.value = { instanceId: shortcut.slice("maximize:".length), maximized: true };
  else if (shortcut.startsWith("restore:")) panelToMaximize.value = { instanceId: shortcut.slice("restore:".length), maximized: false };
  else if (shortcut.startsWith("close:")) void closePanel(shortcut.slice("close:".length));
  else if (shortcut.startsWith("setting:")) {
    const setting = shortcut.slice("setting:".length);
    const section = SETTING_SECTIONS.find(([id]) => id === setting)?.[1];
    if (section) openSettings({ section, setting });
  }
  else if (shortcut === "next-tab" || shortcut === "previous-tab") tabStep.value = { by: shortcut === "next-tab" ? 1 : -1 };
  else if (shortcut === "search") searchOpen.value = !searchOpen.value;
  else if (shortcut === "shortcuts") openSettings({ section: "shortcuts" });
  else if (shortcut === "settings") openSettings();
  else if (shortcut === "toggle-rail") railToggles.value++;
  else if (shortcut === "home") void act({ type: "show-welcome" });
  else {
    const library = state.value?.library;
    const workspaceId = library ? numberedWorkspaces(library)[Number(shortcut.slice("workspace-".length)) - 1] : undefined;
    if (workspaceId) void act({ type: "open-workspace", workspaceId });
  }
}

// The window went behind the game: toasts wait there, since nobody sees them count down.
api.onWindowBehind(setWindowBehind);

/** What pages still have to save as the window closes or Tavora quits (the workspace's layout); each resolves once sent. */
const unsaved = new Set<() => Promise<unknown>>();

/** Has `save` run as the window closes or Tavora quits, until the returned function is called. */
export function saveBeforeQuit(save: () => Promise<unknown>): () => void {
  unsaved.add(save);
  return () => unsaved.delete(save);
}

api.onSaveNow(async () => {
  await Promise.all([...unsaved].map((save) => save()));
});

api.onShortcut((shortcut) => {
  noteShortcut(shortcut);
  runShortcut(shortcut);
});

// Main catches Tavora's shortcuts before any page sees the key (and stops it
// there, so this never runs twice for one press). This covers key events that
// reach the page without passing through main, such as synthetic ones in tests.
addEventListener("keydown", (event) => {
  const shortcut = shortcutForKey(keyInput(event), MAC);
  if (!shortcut) return;
  event.preventDefault();
  runShortcut(shortcut);
});


// ── Undo instead of "Are you sure?" ───────────────────────────────────

/**
 * Deletes at once (a layout, a folder, a workspace to Trash) and offers Undo for a few seconds (`undoable` in the kit).
 * The action answers with a token; Undo sends it back, and once the toast went without Undo the main process forgets
 * it, so the delete is final. A failed delete shows its reason as usual. Answers whether the delete went through.
 * `onUndone` runs once the thing is back (to show it again, say).
 */
export async function deleteWithUndo(action: HostAction, title: string, onUndone?: () => void): Promise<boolean> {
  const result = await act(action);
  if (!result.ok) return false;
  const token = result.id;
  if (!token) return true;
  undoable({
    title,
    undo: async () => {
      const back = (await act({ type: "undo-delete", token }, { quiet: true })).ok;
      if (back) onUndone?.();
      return back;
    },
    onFinal: () => void act({ type: "undo-forget", token }, { quiet: true }),
  });
  return true;
}

/** The user closes a panel (its tab's ✕, its menu, Ctrl+W): "… closed" with Undo, which puts it back where it was. */
export async function closePanel(instanceId: string): Promise<boolean> {
  const name = state.value?.panels.find((panel) => panel.instanceId === instanceId)?.name;
  // The layout as docked now, not as last saved a moment ago: Undo puts the panel back into it. A save that fails
  // still closes the panel; Undo then goes by the layout last saved.
  await Promise.allSettled([...unsaved].map((save) => save()));
  return deleteWithUndo({ type: "close-panel", instanceId, undo: true }, name ? t("panel.closed", { name }) : t("panel.closedUnnamed"));
}

// Ctrl+Z takes back the newest delete, outside text fields. Not on the Overlay page: its own undo (layout-state.ts) has
// the frames it removed, so one press never undoes twice.
addEventListener("keydown", (event) => {
  if (state.value?.screen === "overlay") return;
  handleUndoKey(event);
});
export function prompt(request: Omit<PromptRequest, "kind" | "value" | "maxLength"> & { value?: string; maxLength?: number }) {
  dialog.value = { kind: "prompt", value: "", maxLength: 80, ...request };
}

export function confirmAction(request: Omit<ConfirmRequest, "kind" | "danger"> & { danger?: boolean }) {
  dialog.value = { kind: "confirm", danger: false, ...request };
}

type ModuleState = HostViewState["modules"][number];

/** Update all: modules whose update asks for new access, still to answer one after another. */
export const updateQueue = ref<string[]>([]);

/** Opens the consent dialog for a waiting update; answering it returns to the library's Updates view. */
export function askForUpdate(moduleId: string): void {
  dialog.value = { kind: "grant", moduleId, slot: null, review: true, update: true, backToUpdates: true };
}

/** After an update was answered: the next one queued by Update all, or back to the Updates view. */
export function nextUpdateAsk(): void {
  let next = updateQueue.value.shift();
  while (next !== undefined && !state.value?.modules.find((item) => item.id === next)?.update) next = updateQueue.value.shift();
  if (next !== undefined) askForUpdate(next);
  else dialog.value = { kind: "add-module", view: "updates" };
}

/** "Not now" on an update from the Updates view: the rest of the queue is dropped. */
export function stopUpdateAsks(): void {
  updateQueue.value = [];
  dialog.value = { kind: "add-module", view: "updates" };
}

/**
 * Update for one module from outside the Updates view (Home, a module's page): its waiting update installs now, or one
 * that asks for more opens the consent dialog in place of `from` (the dialog shown; null for none). With none waiting
 * yet, the catalog is asked first. Answers an error to show, or null.
 */
export async function updateModuleNow(moduleId: string, from: DialogRequest | null): Promise<string | null> {
  const waiting = () => state.value?.modules.find((item) => item.id === moduleId)?.update ?? null;
  if (!waiting()) {
    const checked = await act({ type: "check-module-updates" }, { quiet: true });
    if (!checked.ok) return checked.error;
  }
  const update = waiting();
  if (!update) return t("error.updateGone");
  if (asksMore(update)) {
    followDialog(from, { kind: "grant", moduleId, slot: null, review: true, update: true, ...(from?.kind === "add-module" ? { backToLibrary: true } : {}) });
    return null;
  }
  const result = await act({ type: "apply-module-update", moduleId, version: update.version }, { quiet: true });
  return result.ok ? null : result.error;
}

/** Whether the module asks for something the user has not granted yet. */
export function needsGrant(module: ModuleState): boolean {
  return module.permissions.missing.network.length > 0 || module.permissions.missing.connectors.length > 0 || module.permissions.missing.folders.length > 0 || !!module.permissions.missing.organize?.length || module.permissions.missing.withGame === true;
}

/**
 * Adds a module to the current workspace, into `slot` if given; `panelTypes` picks which of its panel
 * types to open, one panel each (its continuing type when left out). A module that asks for something
 * not granted yet is added too, and its first new panel asks (PanelContent.vue); its pages start once allowed.
 * `stay` keeps the module library open afterwards, so more panels can be added from it.
 */
export function addModule(moduleId: string, slot: string | null = null, panelTypes: string[] = [], { stay = false } = {}): void {
  const module = state.value?.modules.find((item) => item.id === moduleId);
  if (!module) return;
  // Its panel asks in the workspace, so the library steps aside for it even when asked to stay.
  if (needsGrant(module)) {
    dialog.value = null;
    void openPanels(moduleId, slot, panelTypes);
    return;
  }
  if (!stay) dialog.value = null;
  void openPanels(moduleId, slot, panelTypes);
}

/**
 * One of a module's panel types (null: a module without types) from the modules menu or Ctrl+K: a panel of it
 * already open in this workspace comes to the front (the one used last), else one is added.
 */
export function showOrAddPanel(moduleId: string, panelType: string | null): void {
  const open = state.value?.panels.some((panel) => panel.moduleId === moduleId && panel.panelType === panelType);
  if (open) void act({ type: "open-module", moduleId, ...(panelType ? { panelType } : {}), reuse: true });
  else addModule(moduleId, null, panelType ? [panelType] : []);
}

/** Opens a module's panels one after another, the first into `slot`; stops at the first that fails (its error is shown). */
export async function openPanels(moduleId: string, slot: string | null, panelTypes: string[]): Promise<void> {
  nextPanelSlot.value = slot;
  const types = panelTypes.length ? panelTypes : [undefined];
  for (const [index, panelType] of types.entries()) {
    // One click, one welcome: only the last panel of an Add all, the one in front, may open its dialog on its own.
    const result = await act({ type: "open-module", moduleId, ...(panelType ? { panelType } : {}), ...(index < types.length - 1 ? { moreFollow: true } : {}) });
    if (!result.ok) return;
  }
}

/** Names joined as a sentence in Tavora's language: "A, B and C". */
export function listOf(names: string[]): string {
  return new Intl.ListFormat(state.value?.language.resolved ?? "en", { type: "conjunction" }).format(names);
}

/** The names of the workspaces a module is used in, for the dialogs that remove its panels. */
export function workspacesUsing(module: ModuleState): string[] {
  const workspaces = state.value?.library.workspaces ?? {};
  return module.usedIn.flatMap((workspaceId) => (workspaces[workspaceId] ? [workspaces[workspaceId].name] : []));
}

/** Prompt submit helper: runs the action and reports its error inline. */
export async function submitAction(action: HostAction): Promise<string | null> {
  const result = await act(action, { quiet: true });
  return result.ok ? null : result.error;
}

/**
 * The save for a change that shows at once (`useOptimistic`, modules/shared/src/optimistic.ts): runs the action and
 * rejects with the reason when it fails. The reason is not toasted here; `notSaved` does that once, after the
 * change was put back.
 */
export function savedBy<T>(build: (value: T) => HostAction): (value: T) => Promise<void> {
  return async (value) => {
    const result = await act(build(value), { quiet: true });
    if (!result.ok) throw new Error(result.error);
  };
}

/** The message after a change that showed at once could not be saved and was put back. `text` replaces the usual line. */
export function notSaved(error: unknown, text: string = t("common.notSaved")): void {
  toast({ title: text, description: error instanceof Error ? error.message : undefined, variant: "error", duration: 6000, testid: "toast-not-saved" });
}

// Module panels are separate native views drawn above this page, so they
// are hidden while a menu, dialog or drag floats over the workspace. Still
// images of them stand in meanwhile.
const openMenus = ref(0);

/** What the pointer holds in the workspace: a panel or group being dragged, or a split being resized; null for nothing. */
export const dragging = ref<"panel" | "resize" | null>(null);

/** The empty slot (a dock group id) the next panel to open goes into, if any. */
export const nextPanelSlot = ref<string | null>(null);

/** A module's menu to draw over its panel (ui.showMenu), or null. */
export const moduleMenu = shallowRef<ModuleMenu | null>(null);
api.onModuleMenu((menu) => (moduleMenu.value = menu));

/** The panel shown big in a dialog over the workspace (PanelDialog.vue), or null. */
export const panelDialog = shallowRef<PanelDialog | null>(null);
/** The title the open dialog's panel gave itself (panel.setDialogTitle), or null for the module's name. */
export const panelDialogTitle = shallowRef<string | null>(null);
/** Whether the open dialog's page has drawn in its frame; the frame stays invisible until then (PanelDialog.vue). */
export const panelDialogDrawn = ref(false);
let panelDialogChanges = 0;
api.onPanelDialog(async (shown) => {
  const change = ++panelDialogChanges;
  // A welcome (a panel just added opened its dialog on its own) is the next step after Add: the library steps aside,
  // so the welcome sits over the workspace, not inside the library.
  if (shown && !shown.closesOnClickBeside && dialog.value?.kind === "add-module") {
    dialog.value = null;
    await nextTick();
    if (change !== panelDialogChanges) return;
  }
  panelDialogTitle.value = null;
  panelDialogDrawn.value = false;
  panelDialog.value = shown;
});
api.onPanelDialogDrawn((instanceId) => {
  if (panelDialog.value?.instanceId === instanceId) panelDialogDrawn.value = true;
});
api.onPanelDialogTitle((instanceId, title) => {
  if (panelDialog.value?.instanceId === instanceId) panelDialogTitle.value = title;
});

/**
 * Still images of the panels, by instance id, shown in their slots under the views: while a menu or dialog is over them,
 * and while a panel that came back to its slot has not drawn yet.
 */
export const frozen = shallowRef<Record<string, PanelPicture>>({});
/** The pictures the host waits on that are not painted on screen yet. */
const unpainted = new Set<string>();
// Chromium reports a picture (elementtiming "frozen:<instance id>", PanelContent.vue) once a frame with it is on
// screen. Put in the page is not enough: a big image can take a few frames more, and the slot shows empty until then.
new PerformanceObserver((list) => {
  if (!unpainted.size) return;
  for (const entry of list.getEntries() as (PerformanceEntry & { identifier: string })[]) unpainted.delete(entry.identifier.replace(/^frozen:/, ""));
  if (!unpainted.size) api.frozenShown();
}).observe({ type: "element" });
api.onFrozen((changes, awaited) => {
  const next = { ...frozen.value };
  for (const [id, picture] of Object.entries(changes)) {
    if (picture) next[id] = picture;
    else delete next[id];
  }
  frozen.value = next;
  // The host hides those panels once their (new) pictures are on screen.
  for (const id of awaited) if (next[id]) unpainted.add(id);
  for (const id of unpainted) if (!next[id]) unpainted.delete(id);
  if (awaited.length && !unpainted.size) api.frozenShown();
});

/** For a menu component: reports its open state, also when it unmounts open. */
export function useFloating(): (open: boolean) => void {
  let isOpen = false;
  const set = (open: boolean) => {
    if (open === isOpen) return;
    isOpen = open;
    openMenus.value += open ? 1 : -1;
  };
  onBeforeUnmount(() => set(false));
  return set;
}

/** A hover hint floats (it counts as one of openMenus). */
const hintOpen = ref(false);
let hintRelease: ReturnType<typeof setTimeout> | undefined;
/** For the page's hover hints, which float like a menu. Closing waits a moment, so moving from one hint to the next does not show and hide the panels each time. */
export function setHintFloating(open: boolean): void {
  clearTimeout(hintRelease);
  const set = (value: boolean) => {
    if (value === hintOpen.value) return;
    hintOpen.value = value;
    openMenus.value += value ? 1 : -1;
  };
  if (open) set(true);
  else hintRelease = setTimeout(() => set(false), 400);
}

/** A note about the inbox (or the developer note) waits and nothing else is open, so InboxNotes.vue shows it. */
export const noteShown = computed(() => (inbox.value.note !== null || inbox.value.developerNote) && dialog.value === null && !settingsOpen.value && !profileOpen.value && inboxOpen.value === null);

// Module panels step aside for a menu, a drag and every dialog on the page (the slot, Settings, the profile, the inbox,
// search, the panel dialog, Pairing, Publish ... whatever is built on the kit's Dialog). A dialog keeps them out until
// its backdrop has faded, so they don't come back bright beside it (overlay-area.ts).
const closingSince = new Map<number, number>();
const holdingDialogs = ref(0);
let holdCheck: ReturnType<typeof setTimeout> | undefined;
function countHoldingDialogs(): void {
  clearTimeout(holdCheck);
  const { count, recheckIn } = dialogsHolding(layers.value, closingSince, performance.now());
  holdingDialogs.value = count;
  if (recheckIn !== null) holdCheck = setTimeout(countHoldingDialogs, recheckIn);
}
watch(layers, countHoldingDialogs, { immediate: true, flush: "sync" });

/** The user drags the window's edge: the views can't follow the page's layout fast enough, so they step aside meanwhile. */
const windowResizing = ref(false);
api.onWindowResizing((resizing) => (windowResizing.value = resizing));

/** Every panel steps aside for a dialog, a drag or a window being resized; for a menu or hint only those it lies over. */
const overlayWhole = computed(() => holdingDialogs.value > 0 || dragging.value !== null || windowResizing.value);
export const overlayOpen = computed(() => openMenus.value > 0 || overlayWhole.value);

// A page dialog above the panel dialog: the panel's view is native and would draw over it, so it steps aside meanwhile.
watch(
  () => panelDialog.value !== null && pageDialogs.value > 0,
  (covered) => api.setDialogCovered(covered),
);

/** Where the panels are, as last told to the host, to find the ones under a menu. */
let placedPanels: readonly PanelBounds[] = [];
/** Tells the host where each visible panel's content is (WorkspacePage.vue). */
export function reportPanelBounds(bounds: PanelBounds[]): void {
  placedPanels = bounds;
  api.setPanelBounds(bounds);
}

// A menu, hint or dialog opens in this page at once, but the panels (native views above it) step aside only after their
// pictures are on screen. Until then it would show half-covered (or a dialog's backdrop dim the page beside bright
// panels), so they stay hidden while the class is on (styles.css).
const panelsOut = ref(false);
/** Waiting for the panels to step aside: popups and dialogs stay unseen meanwhile. */
export const overlayPending = computed(() => overlayOpen.value && !panelsOut.value);
/** How long a popup may wait for the panels to step aside before it shows anyway. */
const PANELS_OUT_CAP_MS = 1200;
let panelsOutCap: ReturnType<typeof setTimeout> | undefined;
/** What has been asked of the host for the overlay open now, and answered (overlay-area.ts). */
let watchState: PopupWatch = NO_WATCH;
/**
 * The overlay as the host has it (shared/popups-over-panels.ts): stepped here with each request sent, by the same function
 * the host steps with them, and seen as `data-status` on <html>. The panels' own steps are the host's alone.
 */
const overPanels = shallowRef<PopupsOverPanels<never>>(noPopups());
function stepPopups(event: PopupsEvent<never>): void {
  overPanels.value = popupsStep(overPanels.value, event);
}
watch(() => overPanels.value.overlay.status, (status) => (document.documentElement.dataset.status = status), { immediate: true, flush: "sync" });
/** Every panel is asked to step aside (a dialog, a drag, the window being resized, or a menu that was not found). */
const askedAll = () => overPanels.value.overlay.status === "all";
/**
 * While only a menu or hint is open, each popup stays unseen until it has been measured and the panels under it are out
 * (styles.css: html.overlay-partial, data-panels-clear). These wait for the answer to the request that asked for theirs.
 */
const heldPopups = new Map<HTMLElement, number>();
let measureFrame = 0;

/** Sends a request; the first one (or one for every panel) keeps popups and dialogs unseen until it is answered. */
function sendRequest(request: PopupRequest | null): void {
  if (!request) return;
  stepPopups(request.only ? { type: "ask", only: request.only } : { type: "ask" });
  api.setOverlay(true, request.only, request.seq);
  if (request.seq === watchState.awaited) waitFor();
}

/** Popups and dialogs wait (the class is on) until the awaited request is answered, or PANELS_OUT_CAP_MS passed. */
function waitFor(): void {
  panelsOut.value = false;
  clearTimeout(panelsOutCap);
  panelsOutCap = setTimeout(() => (panelsOut.value = true), PANELS_OUT_CAP_MS);
}

/** Keeps a popup unseen until request `seq` is answered, or PANELS_OUT_CAP_MS passed. */
function holdPopup(popup: HTMLElement, seq: number): void {
  heldPopups.set(popup, seq);
  popup.removeAttribute("data-panels-clear");
  setTimeout(() => heldPopups.get(popup) === seq && clearPopup(popup), PANELS_OUT_CAP_MS);
}

function clearPopup(popup: HTMLElement): void {
  heldPopups.delete(popup);
  popup.setAttribute("data-panels-clear", "");
}

function setPartial(partial: boolean): void {
  document.documentElement.classList.toggle("overlay-partial", partial);
  if (partial) return;
  heldPopups.clear();
  for (const popup of document.querySelectorAll("[data-panels-clear]")) popup.removeAttribute("data-panels-clear");
}

api.onOverlayReady((seq) => {
  const { watch, showAll } = answerStep(watchState, seq);
  watchState = watch;
  for (const [popup, wanted] of heldPopups) if (wanted <= seq) clearPopup(popup);
  if (showAll && overlayOpen.value) panelsOut.value = true;
});

/** Each frame while only menus or hints are open: measures their popups and acts on measureStep (overlay-area.ts). */
function measurePopups(): void {
  measureFrame = 0;
  if (!overlayOpen.value || overlayWhole.value || askedAll()) return;
  // A hint measures itself unseen (its own inline style) before it is placed.
  const popups = [...document.querySelectorAll<HTMLElement>(POPUPS)].map((popup) => ({ popup, box: popup.getBoundingClientRect(), hidden: popup.style.visibility === "hidden" }));
  const { watch, request, hold, show } = measureStep(watchState, popups, placedPanels, { width: innerWidth, height: innerHeight });
  watchState = watch;
  sendRequest(request);
  if (askedAll()) return setPartial(false);
  for (const { popup, seq } of hold) if ((heldPopups.get(popup) ?? 0) < seq) holdPopup(popup, seq);
  for (const popup of show) if (!heldPopups.has(popup) && !popup.hasAttribute("data-panels-clear")) clearPopup(popup);
  measureFrame = requestAnimationFrame(measurePopups);
}

function stopMeasuring(): void {
  cancelAnimationFrame(measureFrame);
  measureFrame = 0;
}

/** Every panel steps aside: a dialog, a drag or the window being resized. */
function askAll(): void {
  stopMeasuring();
  setPartial(false);
  const { watch, request } = askAllStep(watchState);
  watchState = watch;
  sendRequest(request);
}

// Closing waits one turn of the event loop. A dialog that hands over to the next one (the prompt closes, a question that
// waited opens) is gone and replaced within that turn, and the panels must not show for a moment in between. Only a
// change the host is told of resets this: a menu that closes and opens again within one tick sends nothing.
let overlayRelease: ReturnType<typeof setTimeout> | undefined;
watch(overlayOpen, (open) => {
  if (!open) {
    overlayRelease = setTimeout(() => {
      overlayRelease = undefined;
      stepPopups({ type: "close" });
      api.setOverlay(false);
      stopMeasuring();
      watchState = openWatch(watchState);
      setPartial(false);
      clearTimeout(panelsOutCap);
      panelsOut.value = false;
    }, 0);
    return;
  }
  // It never closed: the panels are still out of the way.
  if (overlayRelease !== undefined) {
    clearTimeout(overlayRelease);
    overlayRelease = undefined;
    return;
  }
  watchState = openWatch(watchState);
  stepPopups({ type: "open" });
  if (overlayWhole.value) return askAll();
  // Popups stay unseen until the first request is answered; measuring waits for them to be placed. After that each new
  // one waits on its own until it is measured (setPartial).
  waitFor();
  setPartial(true);
  measureFrame = requestAnimationFrame(measurePopups);
});
// A dialog or drag while a menu is open (a menu entry that opens a dialog): every panel steps aside now.
watch(overlayWhole, (whole) => {
  if (whole && overlayOpen.value && !askedAll()) askAll();
});
watch(overlayPending, (waiting) => document.documentElement.classList.toggle("overlay-pending", waiting), { immediate: true, flush: "sync" });

// Pictures of the panels take a moment. Taking them when the user reaches for a menu or dialog (the press that opens it,
// a right-click, a hint about to show) rather than once it has opened makes it appear at once. A menu or hint needs only
// the panels near where it opens; a menu's entry or a button for a dialog may need them all.
const OPENS_POPUP = '[aria-haspopup]:not([aria-haspopup="false"]), [data-slot$="-trigger"]';
const OPENS_DIALOG = '[aria-haspopup="dialog"], [data-slot="dialog-trigger"], [role^="menuitem"]';
/** Has the host take the panels' pictures ahead of what `target` may open: near it, or everywhere for a dialog. */
export function prepareFor(target: EventTarget | null): void {
  const element = target instanceof Element ? target : null;
  if (!element || element.closest(OPENS_DIALOG)) return api.prepareOverlay();
  const { x, y, width, height } = (element.closest(OPENS_POPUP) ?? element).getBoundingClientRect();
  api.prepareOverlay({ x, y, width, height });
}
const opensSomething = (target: EventTarget | null) => target instanceof Element && target.closest(`${OPENS_POPUP}, ${OPENS_DIALOG}`) !== null;
document.addEventListener("pointerdown", (event) => (event.button === 2 || (event.button === 0 && event.ctrlKey) || opensSomething(event.target)) && prepareFor(event.target), true);
document.addEventListener("contextmenu", (event) => prepareFor(event.target), true);
document.addEventListener("keydown", (event) => (event.key === "ContextMenu" || (["Enter", " ", "ArrowDown"].includes(event.key) && opensSomething(event.target))) && prepareFor(event.target), true);
// While a menu, dialog, drag or window resize is on, the header's drag areas let clicks through, so a click there closes
// it (styles.css). Not for a hint alone: it closes by itself, and a drag area that changes under a resting pointer makes
// Windows tell the page the pointer left and came back, so a hint on the header would close and open again.
const clickAwayOpen = computed(() => openMenus.value > (hintOpen.value ? 1 : 0) || overlayWhole.value);
watch(clickAwayOpen, (open) => document.documentElement.classList.toggle("floating-open", open), { immediate: true });
// How panels are drawn (dock.css reads it). The panel style is a choice inside Classic only: every other style
// (data-style, set by theme.ts) builds on the Framed layout and draws it its own way.
const styleId = ref(document.documentElement.dataset.style ?? "");
new MutationObserver(() => (styleId.value = document.documentElement.dataset.style ?? "")).observe(document.documentElement, { attributes: true, attributeFilter: ["data-style"] });
watch(
  () => (styleId.value && styleId.value !== CLASSIC_STYLE ? "framed" : (state.value?.library.panelStyle ?? "framed")),
  (style) => (document.documentElement.dataset.panelStyle = style),
  { immediate: true },
);

// The window buttons get their own box in one colour, so it has to be the colour of the page behind them: the workspace
// canvas is darker than the theme's background. The first solid background under the top right corner, dialogs left out
// (the host dims the buttons for those).
const swatch = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
function solidHex(css: string): string | undefined {
  if (!swatch) return undefined;
  swatch.clearRect(0, 0, 1, 1);
  swatch.fillStyle = "#000000";
  swatch.fillStyle = css;
  swatch.fillRect(0, 0, 1, 1);
  const [r = 0, g = 0, b = 0, a = 0] = swatch.getImageData(0, 0, 1, 1).data;
  return a === 255 ? `#${[r, g, b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}` : undefined;
}
let buttonsBackground = "";
let buttonsCheck = 0;
function reportButtonsBackground(): void {
  cancelAnimationFrame(buttonsCheck);
  buttonsCheck = requestAnimationFrame(() => {
    const under = document.elementsFromPoint(window.innerWidth - 2, 2).filter((element) => !element.closest('[data-slot^="dialog"], [role="dialog"]'));
    const color = [...under, document.body, document.documentElement].map((element) => solidHex(getComputedStyle(element).backgroundColor)).find(Boolean);
    if (!color || color === buttonsBackground) return;
    buttonsBackground = color;
    api.setButtonsBackground(color);
  });
}
new MutationObserver(reportButtonsBackground).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-panel-style"] });
watch(() => [state.value?.screen, state.value?.currentWorkspaceId, state.value?.library.onboarded], () => void nextTick(reportButtonsBackground), { immediate: true });
