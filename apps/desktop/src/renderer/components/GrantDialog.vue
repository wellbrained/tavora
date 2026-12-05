<script setup lang="ts">
// The consent dialog (decision log, module grants row of 2026-10-16): what a module asks for that the
// user has not granted, shown when the module is first added or when an update asks for more.
// Tavora draws it, never the module, so a module cannot fake or hide what it asks for. A connector
// shows what the module would read through it: for AI Usage, the accounts set up right now; for
// Discord, what it can see and do in the Discord app, with Tavora's sign-in. For a catalog update that
// asks for more (`request.update`), it shows what the update asks for that the installed version did
// not, and the update's patch notes; allowing installs the update, and until then the installed
// version keeps running (catalog threat model, C4).
// With `inPanel` the same question is the content of the panel that asks (decision of 2026-10-28): the module's first
// panel when it is added or still misses access, or the running panel that asks for a connector on request. Cancel then
// closes the panels that wait for the answer; Allow lets the host start them (main/host.ts questionOf).
// Running while its game runs (a panel type's `withGame`, main/with-game.ts) is asked here too, with the rest.
// Folders in AppData\Local, Roaming or Steam's cloud saves are chosen by the user in the system's folder dialog. When
// one of them is there to choose, Allow first shows the folder step (`step`): every folder it asks for, with what Tavora
// found and a Choose button for the rest, which opens the system's dialog for that one folder. Done then grants (or
// updates) as Allow did; Back goes back to the question. Decision of 2026-12-01 (Nik): one list of folders.
// A game's install folder (`Game/<game>`) always shows the folder step: the folder Tavora found, with its place on this
// PC, which Done takes, and Change to choose another; Choose when none was found, which doesn't hold up Done (decision
// of 2026-12-01, Nik: picture A).
import { Check, Cpu, Folder, FolderPen, FolderSearch, Gamepad2, Gauge, Globe, Headphones, KeyRound, Monitor, Music, Radio, Save, ShieldCheck, Trophy } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { TextLink } from "@tavora/official-ui/components/ui/text-link";
import { Button } from "@tavora/official-ui/components/ui/button";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { act, aiUsage, closeDialog, dialog, discord, nextUpdateAsk, openPanels, openSettings, state, stopUpdateAsks, type GrantRequest } from "../host";
import { t } from "../i18n";
import { extensionList, type FolderView } from "../../shared/folder-keys";
import type { GrantFolderChoice } from "../../shared/host-api";
import { choosePlaceLabel, folderLabel, folderPathLabel, foldersOf, separator } from "../folder-label";
import { organizeEntries, organizeExtensions, organizeText } from "../../shared/organize-type";
import { allowedOrganizeTypes, allowedSaves } from "../../shared/file-rules";
import ModalDialog from "./ModalDialog.vue";
import ModuleIcon from "./ModuleIcon.vue";
import { moduleFrom } from "./module-from";
import ModuleNotes from "./settings/ModuleNotes.vue";

const props = defineProps<{ request: GrantRequest; inPanel?: boolean }>();
/** Names the question in a panel; two modules can ask at the same time. */
const titleId = computed(() => `grant-question-${props.request.moduleId}`);
/** Why the last answer to the question shown now wasn't saved; another question starts without one. */
const error = ref<string | null>(null);
watch(
  () => props.request,
  () => (error.value = null),
);
const busy = ref(false);
/**
 * Where the dialog is: the question, or the folder step after Allow with where each folder stands (main
 * module-lifecycle.ts folderChoices). Another question starts at the question again.
 */
const step = ref<{ kind: "question" } | { kind: "folders"; rows: GrantFolderChoice[] }>({ kind: "question" });
watch(
  () => props.request,
  () => (step.value = { kind: "question" }),
);

const installed = computed(() => state.value?.modules.find((item) => item.id === props.request.moduleId) ?? null);
/**
 * Whose copy the question shows: the owner first seen for it. When another owner's copy takes the id while it is open (a
 * development folder over a catalog copy), that is a module that went, never a question for the new copy.
 */
const shownOwner = ref<string | null>(null);
watch(
  [() => props.request, installed],
  ([request], [previous]) => {
    if (request !== previous) shownOwner.value = null;
    shownOwner.value ??= installed.value?.owner ?? null;
  },
  { immediate: true },
);
const module = computed(() => (installed.value && installed.value.owner === shownOwner.value ? installed.value : null));
const update = computed(() => {
  if (!props.request.update) return null;
  // An older version the user picked that asks for more: answered like an update, with no patch notes to show.
  if (props.request.goingBack) return module.value?.goingBack ? { ...module.value.goingBack, notes: [] } : null;
  return module.value?.update ?? null;
});
const asks = computed(() =>
  props.request.onRequest ? { network: [], connectors: props.request.onRequest.connectors, folders: [] } : props.request.update ? update.value?.asks : module.value?.permissions.missing,
);
const hosts = computed(() => asks.value?.network ?? []);
/** Websites, and programs on this PC (`localhost:<port>`, read only), shown apart. */
const sites = computed(() => hosts.value.filter((host) => !host.startsWith("localhost:")));
const programs = computed(() => hosts.value.filter((host) => host.startsWith("localhost:")).map((host) => host.slice("localhost:".length)));
const connectors = computed(() => asks.value?.connectors ?? []);
/** Folders on this PC to read (permissions.folders), with what the module may see in each. */
// Where it may save shows only what the file rules allow now; the grant still names the folder as the manifest asks.
const folders = computed(() => foldersOf(asks.value?.folders ?? []).map((folder) => ({ ...folder, save: allowedSaves(folder.save, state.value?.fileRules, module.value?.developmentFolder === true) })));
/** The user's game that a Steam app id stands for, so its number says something; null for one not in the library. */
function steamGame(folder: FolderView): string | null {
  if (folder.steamAppId === null) return null;
  return Object.values(state.value?.library.workspaces ?? {}).find((workspace) => workspace.steamAppId === folder.steamAppId)?.name ?? null;
}
/** Files Tavora organizes for it (permissions.organize): asked apart from reading the folder. */
// An entry the file rules allow none of now isn't asked for (grants.ts missingUnderRules); one they allow some of shows
// every type it names, as the grant covers them all.
const organize = computed(() => organizeEntries(asks.value?.organize).filter((entry) => allowedOrganizeTypes(entry, state.value?.fileRules).length > 0));
/** The words for what it organizes: those for its type, or for any file when there are several. */
const organizeWords = computed(() => organizeText([...new Set(organize.value.flatMap((entry) => entry.types))]));
/** Whether a folder it asks for lets it ask to save files: the note under the folders says how. */
const saves = computed(() => folders.value.some((folder) => folder.save.length > 0));
/** Where it may save, as paths in the folder the way Windows writes them. */
const savePaths = (paths: readonly string[]) => paths.map((item) => item.split("/").join(separator)).join(", ");
/** Whether files in a folder it reads may be organized too: then nothing says they can't change. */
const organizes = computed(() => organize.value.length > 0 || (module.value?.permissions.granted.organize?.length ?? 0) > 0);
/** The games whose running it may know (game.running): those its manifest names. Not repeated when an update asks for more. */
const knowsGames = computed(() => (update.value || props.request.onRequest ? [] : (module.value?.games ?? [])));
/** Running a panel out of sight while the module's game runs. */
const withGame = computed(() => asks.value?.withGame === true);
/**
 * The accounts it names, when it is added (Q6, picture 5): a note that it asks to sign in later. The real yes is
 * Tavora's sign-in dialog, which shows what it may do.
 */
const accounts = computed(() => {
  if (props.request.update || props.request.review || props.request.onRequest) return [];
  // Two accounts of one service read as one line.
  const seen = new Set<string>();
  return (module.value?.accounts ?? []).filter((item) => !seen.has(`${item.kind}:${item.service}`) && seen.add(`${item.kind}:${item.service}`));
});
const aiAccounts = computed(() => aiUsage.value?.accounts ?? []);
const discordUser = computed(() => discord.value?.user ?? null);

/**
 * Cancel goes back to the module library when the request came from there and it stays open. `request` is the question
 * answered: after an answer was saved, another may be shown, even this module's next one in this same dialog (it is
 * keyed by module). That one stays, unanswered.
 */
function close(request: GrantRequest = props.request, answered = false) {
  if (!props.inPanel && dialog.value !== request) return;
  // Cancelled: the folders chosen in the folder step count for nothing, so a later Allow asks for them again.
  if (!answered && shownOwner.value && folders.value.some((folder) => folder.confirmed)) void act({ type: "forget-grant-folders", owner: shownOwner.value, moduleId: request.moduleId }, { quiet: true });
  // An older version the user picked no longer waits once its question is cancelled.
  if (!answered && request.goingBack) void act({ type: "forget-going-back", moduleId: request.moduleId }, { quiet: true });
  if (request.backToUpdates) return stopUpdateAsks();
  if (request.onRequest) void act({ type: "connector-answer", id: request.onRequest.id, allow: false }, { quiet: true });
  if (props.inPanel) {
    // Not allowed: the panels that were waiting for the answer close; nothing of the module is kept.
    if (!request.onRequest) for (const panel of state.value?.panels ?? []) if (panel.moduleId === request.moduleId && panel.question) void act({ type: "close-panel", instanceId: panel.instanceId });
    return;
  }
  dialog.value = request.backToLibrary ? { kind: "add-module" } : null;
}

// The module went away, or has nothing left to ask: nothing to answer (also once an answer that came too late is back).
// One from Update all goes on with the next update in the queue, as an answer would, instead of leaving it behind.
watch(
  [module, hosts, connectors, folders, organize, withGame, busy],
  () => {
    if (props.inPanel || busy.value || (module.value && hosts.value.length + connectors.value.length + folders.value.length + organize.value.length + (withGame.value ? 1 : 0) > 0)) return;
    if (props.request.backToUpdates && dialog.value === props.request) nextUpdateAsk();
    else closeDialog(props.request);
  },
  { immediate: true },
);

const from = computed(() => (module.value ? moduleFrom(module.value) : ""));

/** Each connector's question, so a prompt that asks for one thing leads with what it is for. */
const ASK = {
  "system-info": "grant.ask.systemInfo",
  media: "grant.ask.media",
  leaderboards: "grant.ask.leaderboards",
  "ai-usage": "grant.ask.aiUsage",
  discord: "grant.ask.discord",
  "stream-overlay": "grant.ask.overlay",
} as const;

const title = computed(() => {
  const current = module.value;
  if (!current) return "";
  if (step.value.kind === "folders") return t("grant.folderStep.title", { name: current.name });
  if (update.value) return t("grant.updateTitle", { name: current.name, version: update.value.version });
  if (props.request.review) return t("grant.reviewTitle", { name: current.name });
  if (organize.value.length && !connectors.value.length && !hosts.value.length && !folders.value.length && !withGame.value) return t(`grant.ask.organize.${organizeWords.value}`, { name: current.name });
  if (organize.value.length) return t("grant.title", { name: current.name });
  if (withGame.value && !connectors.value.length && !hosts.value.length && !folders.value.length) return t("grant.ask.withGame", { name: current.name });
  if (!connectors.value.length && !hosts.value.length && folders.value.length) return t("grant.ask.folder", { name: current.name });
  const only = connectors.value.length === 1 && !hosts.value.length && !folders.value.length ? (ASK as Record<string, (typeof ASK)[keyof typeof ASK]>)[connectors.value[0]!] : undefined;
  if (only) return t(only, { name: current.name });
  if (folders.value.length) return t("grant.title", { name: current.name });
  if (!connectors.value.length && programs.value.length === 1 && !sites.value.length) return t("grant.ask.program", { name: current.name, port: programs.value[0]! });
  if (!connectors.value.length && !programs.value.length && hosts.value.length === 1) return t("grant.ask.site", { name: current.name, host: hosts.value[0]! });
  if (!connectors.value.length && !programs.value.length && hosts.value.length > 1) return t("grant.ask.sites", { name: current.name, count: hosts.value.length });
  return t("grant.title", { name: current.name });
});

/** The accounts are chosen in Settings; the dialog closes so the page is not behind it. */
function editAccounts() {
  dialog.value = null;
  openSettings({ section: "connections", setting: "ai-usage-accounts" });
}

/** The folder step's rows as the dialog shows them: the folder's view next to where it stands. */
const folderRows = computed(() =>
  step.value.kind === "folders" ? step.value.rows.flatMap((row) => ((view) => (view ? [{ ...row, view }] : []))(folders.value.find((folder) => folder.key === row.key))) : [],
);
/** Done waits until every folder there to choose is chosen. */
const folderStepDone = computed(() => !folderRows.value.some((row) => row.choice === "choose"));
/** Paths inside a game's install folder as this PC writes them (SC2Data\data\*.idx). */
const pathList = (paths: readonly string[]) => paths.map((item) => item.split("/").join(separator)).join(", ");
const choosing = ref<string | null>(null);

/**
 * Which version the folder step is for: none for a grant, the update's for an update, and null for an update that is
 * gone (the dialog closes then, as it has nothing left to ask).
 */
function stepVersion(request: GrantRequest): { update?: string } | null {
  if (!request.update) return {};
  return update.value ? { update: update.value.version } : null;
}

/** Where the asked folders stand now (grant-folder-choices); null when that couldn't be said (error shown). */
async function folderChoices(request: GrantRequest, owner: string, moduleId: string): Promise<GrantFolderChoice[] | null> {
  const version = stepVersion(request);
  if (!version) return null;
  const result = await act({ type: "grant-folder-choices", owner, moduleId, folders: folders.value.map((folder) => folder.key), ...version }, { quiet: true });
  if (!result.ok) {
    if (props.request === request) error.value = result.error;
    return null;
  }
  return result.folderChoices ?? [];
}

/** The folder step's Choose: the system's dialog for that folder, then where every folder stands again. */
async function chooseStepFolder(key: string) {
  const current = module.value;
  if (!current || choosing.value) return;
  const request = props.request;
  const version = stepVersion(request);
  if (!version) return;
  choosing.value = key;
  error.value = null;
  try {
    // Closed without a choice: the step stays as it is, and nothing is allowed.
    const result = await act({ type: "choose-grant-folder", owner: current.owner, moduleId: current.id, folder: key, ...version }, { quiet: true });
    if (props.request !== request || step.value.kind !== "folders") return;
    if (!result.ok) {
      error.value = result.error;
      return;
    }
    const rows = await folderChoices(request, current.owner, current.id);
    if (rows && props.request === request && step.value.kind === "folders") step.value = { kind: "folders", rows };
  } finally {
    choosing.value = null;
  }
}

/**
 * After an answer that granted nothing: the folder step shows where each folder stands now, so a folder chosen before
 * that can no longer be used asks to be chosen again.
 */
async function refreshStep(request: GrantRequest, owner: string, moduleId: string): Promise<void> {
  if (step.value.kind !== "folders") return;
  const rows = await folderChoices(request, owner, moduleId);
  if (rows && props.request === request && step.value.kind === "folders") step.value = { kind: "folders", rows };
}

/** Allow: the folder step first when a folder is there to choose, else the answer right away. */
async function allow() {
  const current = module.value;
  if (!current) return;
  const request = props.request;
  if (!request.onRequest && step.value.kind === "question" && folders.value.some((folder) => folder.confirmed)) {
    busy.value = true;
    error.value = null;
    const rows = await folderChoices(request, current.owner, current.id).finally(() => (busy.value = false));
    if (!rows || props.request !== request) return;
    // A game's install folder is always shown, so the user sees where it is before Done.
    if (rows.some((row) => row.choice === "choose" || folders.value.some((folder) => folder.key === row.key && folder.game !== null))) {
      step.value = { kind: "folders", rows };
      return;
    }
  }
  await answer();
}

async function answer() {
  const current = module.value;
  if (!current) return;
  // The question this answer is for: once it is saved, the dialog may show another one (see close).
  const request = props.request;
  busy.value = true;
  error.value = null;
  if (request.onRequest) {
    // Only this connector; the module's panels go on running and get it at once.
    await act({ type: "connector-answer", id: request.onRequest.id, allow: true }, { quiet: true }).finally(() => (busy.value = false));
    if (!props.inPanel) closeDialog(request);
    return;
  }
  if (request.update) {
    // Exactly the version this dialog shows; the main process checks the zip again before it installs.
    const result = await act({ type: "apply-module-update", moduleId: current.id, version: update.value?.version ?? "", ...(request.goingBack ? { goingBack: true } : {}) }, { quiet: true }).finally(() => (busy.value = false));
    if (!result.ok) {
      if (props.request === request) error.value = result.error;
      return;
    }
    // A folder wasn't confirmed in the system's dialog: nothing changed, so the question stays.
    if (result.cancelled) return refreshStep(request, current.owner, current.id);
    if (dialog.value !== request) return;
    if (request.backToUpdates) nextUpdateAsk();
    else closeDialog(request);
    return;
  }
  // Exactly what this dialog shows: the main process grants only what the module still asks for.
  const result = await act(
    { type: "grant-module", owner: current.owner, moduleId: current.id, network: [...hosts.value], connectors: [...connectors.value], folders: folders.value.map((folder) => folder.key), ...(organize.value.length ? { organize: organize.value.map((entry) => entry.key) } : {}), ...(withGame.value ? { withGame: true } : {}) },
    { quiet: true },
  ).finally(() => (busy.value = false));
  if (!result.ok) {
    if (props.request === request) error.value = result.error;
    return;
  }
  // A folder wasn't confirmed in the system's dialog: nothing was granted, so the question stays.
  if (result.cancelled) return refreshStep(request, current.owner, current.id);
  // In a panel, the host starts the panels that waited for this answer.
  if (props.inPanel) return;
  close(request, true);
  if (request.review) return;
  // Another owner's copy took the id while the answer was on its way: nothing was granted, and its panels would only ask.
  if (state.value?.modules.find((item) => item.id === current.id)?.owner !== current.owner) return;
  void openPanels(current.id, request.slot, request.panelTypes ?? []);
}
</script>

<template>
  <component
    :is="inPanel ? 'section' : ModalDialog"
    v-if="module"
    v-bind="inPanel ? { class: 'flex w-full max-w-[460px] flex-col gap-4', 'aria-labelledby': titleId, 'data-testid': 'grant-question' } : { title, icon: step.kind === 'folders' ? FolderSearch : ShieldCheck, size: 'lg', testid: 'grant-dialog' }"
    @close="close()"
  >
    <h2 v-if="inPanel" :id="titleId" class="text-lg font-semibold">{{ title }}</h2>
    <div class="flex items-center gap-3">
      <span class="module-tile size-10" aria-hidden="true">
        <ModuleIcon :module-id="module.id" size="size-[34px]" />
      </span>
      <span class="text-muted-foreground text-sm" data-testid="grant-from">{{ from }}</span>
    </div>
    <section v-if="step.kind === 'folders'" class="flex flex-col gap-3" :aria-label="t('grant.folderStep.title', { name: module.name })" data-testid="grant-folder-step">
      <p class="text-muted-foreground text-sm">{{ folderRows.some((row) => row.choice === "choose" || (row.view.game !== null && row.choice === "missing")) ? t("grant.folderStep.intro") : t("grant.folderStep.introFound") }}</p>
      <ul class="flex flex-col gap-2">
        <li v-for="row in folderRows" :key="row.key" class="bg-muted flex items-center gap-3 rounded-md px-3 py-2.5 text-sm" :data-choice="row.choice" data-testid="grant-folder-row">
          <span v-if="row.view.game !== null" class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="font-medium">{{ folderLabel(row.view) }}</span>
            <span v-if="row.place" class="text-muted-foreground font-mono break-all" data-testid="grant-folder-place">{{ row.place }}</span>
          </span>
          <span v-else class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="font-mono break-all">{{ row.view.confirmed ? choosePlaceLabel(row.view) : folderLabel(row.view) }}</span>
            <span v-if="row.view.steamAppId !== null && row.choice === 'choose'" class="text-muted-foreground">{{ t("grant.folderStep.steamAccount") }}</span>
          </span>
          <template v-if="row.view.game !== null">
            <span v-if="row.choice === 'missing'" class="text-muted-foreground shrink-0">{{ t("grant.folderStep.notFound") }}</span>
            <span v-else class="text-muted-foreground flex shrink-0 items-center gap-1"><Check class="size-4" /> {{ row.choice === "chosen" ? t("grant.folderStep.chosen") : t("grant.folderStep.found") }}</span>
            <Button variant="outline" size="sm" :disabled="(choosing !== null && choosing !== row.key) || busy" data-testid="grant-folder-choose" :action="() => chooseStepFolder(row.key)">
              {{ row.choice === "missing" ? t("grant.folderStep.choose") : t("grant.folderStep.change") }}
            </Button>
          </template>
          <Button v-else-if="row.choice === 'choose'" variant="outline" size="sm" :disabled="(choosing !== null && choosing !== row.key) || busy" data-testid="grant-folder-choose" :action="() => chooseStepFolder(row.key)">
            {{ t("grant.folderStep.choose") }}
          </Button>
          <span v-else-if="row.choice === 'missing'" class="text-muted-foreground shrink-0">{{ t("grant.folderStep.missing") }}</span>
          <span v-else class="text-muted-foreground flex shrink-0 items-center gap-1"><Check class="size-4" /> {{ row.choice === "chosen" ? t("grant.folderStep.chosen") : t("grant.folderStep.found") }}</span>
        </li>
      </ul>
    </section>
    <template v-else>
    <p v-if="update" class="text-sm" data-testid="grant-update-intro">{{ t("grant.updateIntro", { name: module.name, installed: module.version, version: update.version }) }}</p>
    <section v-for="item in accounts" :key="`${item.kind}:${item.service}`" class="flex flex-col gap-2" :aria-label="t(item.kind === 'api-key' ? 'grant.accountKey' : 'grant.account', { service: item.service })" data-testid="grant-account">
      <h3 class="flex items-center gap-2 font-medium"><KeyRound class="size-4" /> {{ t(item.kind === "api-key" ? "grant.accountKey" : "grant.account", { service: item.service }) }}</h3>
      <p class="text-muted-foreground text-sm">{{ t(item.kind === "api-key" ? "grant.accountKeyNote" : "grant.accountNote") }}</p>
    </section>
    <section v-if="connectors.includes('ai-usage')" class="flex flex-col gap-2" :aria-label="t('grant.aiUsage')" data-testid="grant-ai-usage">
      <h3 class="flex items-center gap-2 font-medium"><Gauge class="size-4" /> {{ t("grant.aiUsage") }}</h3>
      <ul v-if="aiAccounts.length" class="bg-muted flex flex-col gap-1 rounded-md px-3 py-2 text-sm" data-testid="grant-ai-accounts">
        <li v-for="account in aiAccounts" :key="account.id" class="truncate">
          {{ account.label }} <span class="text-muted-foreground">· {{ t(`aiUsage.provider.${account.provider}`) }}</span>
        </li>
      </ul>
      <p v-else class="bg-muted text-muted-foreground rounded-md px-3 py-2 text-sm">{{ t("grant.aiUsageNone") }}</p>
      <p class="text-muted-foreground text-sm">
        {{ t("grant.aiUsageNote") }}
        <TextLink wrap class="text-foreground underline underline-offset-2" @click="editAccounts">{{ t("grant.aiUsageAccounts") }}</TextLink>
      </p>
    </section>
    <section v-if="connectors.includes('system-info')" class="flex flex-col gap-2" :aria-label="t('grant.systemInfo')" data-testid="grant-system-info">
      <h3 class="flex items-center gap-2 font-medium"><Cpu class="size-4" /> {{ t("grant.systemInfo") }}</h3>
      <p class="text-muted-foreground text-sm">{{ t("grant.systemInfoNote") }}</p>
    </section>
    <section v-if="connectors.includes('media')" class="flex flex-col gap-2" :aria-label="t('grant.media')" data-testid="grant-media">
      <h3 class="flex items-center gap-2 font-medium"><Music class="size-4" /> {{ t("grant.media") }}</h3>
      <p class="text-muted-foreground text-sm">{{ t("grant.mediaNote") }}</p>
    </section>
    <section v-if="connectors.includes('leaderboards')" class="flex flex-col gap-2" :aria-label="t('grant.leaderboards')" data-testid="grant-leaderboards">
      <h3 class="flex items-center gap-2 font-medium"><Trophy class="size-4" /> {{ t("grant.leaderboards") }}</h3>
      <p class="text-muted-foreground text-sm">{{ t("grant.leaderboardsNote") }}</p>
    </section>
    <section v-if="connectors.includes('discord')" class="flex flex-col gap-2" :aria-label="t('grant.discord')" data-testid="grant-discord">
      <h3 class="flex items-center gap-2 font-medium"><Headphones class="size-4" /> {{ t("grant.discord") }}</h3>
      <ul class="bg-muted flex list-disc flex-col gap-1 rounded-md py-2 pr-3 pl-7 text-sm" data-testid="grant-discord-can">
        <li>{{ t("grant.discordRead") }}</li>
        <li>{{ t("grant.discordJoin") }}</li>
        <li>{{ t("grant.discordVoice") }}</li>
      </ul>
      <p class="text-muted-foreground text-sm">
        {{ discordUser ? t("grant.discordAs", { name: discordUser.name }) : t("grant.discordSignIn") }}
        {{ t("grant.discordNote") }}
      </p>
    </section>
    <section v-if="connectors.includes('stream-overlay')" class="flex flex-col gap-2" :aria-label="t('grant.overlay')" data-testid="grant-overlay">
      <h3 class="flex items-center gap-2 font-medium"><Radio class="size-4" /> {{ t("grant.overlay") }}</h3>
      <p class="text-muted-foreground text-sm">{{ t("grant.overlayNote") }}</p>
    </section>
    <section v-if="sites.length" class="flex flex-col gap-2" :aria-label="t('grant.network')">
      <h3 class="flex items-center gap-2 font-medium"><Globe class="size-4" /> {{ t("grant.network") }}</h3>
      <ul class="bg-muted flex flex-col gap-1 rounded-md px-3 py-2 text-sm" data-testid="grant-hosts">
        <li v-for="host in sites" :key="host" class="font-mono break-all">{{ host }}</li>
      </ul>
      <p class="text-muted-foreground text-sm">{{ t("grant.networkNote") }}</p>
    </section>
    <section v-if="programs.length" class="flex flex-col gap-2" :aria-label="t('grant.programs')">
      <h3 class="flex items-center gap-2 font-medium"><Monitor class="size-4" /> {{ t("grant.programs") }}</h3>
      <ul class="bg-muted flex flex-col gap-1 rounded-md px-3 py-2 text-sm" data-testid="grant-programs">
        <li v-for="port in programs" :key="port">{{ t("grant.programPort", { port }) }}</li>
      </ul>
      <p class="text-muted-foreground text-sm">{{ t("grant.programsNote") }}</p>
    </section>
    <section v-if="folders.length" class="flex flex-col gap-2" :aria-label="t('grant.folders')">
      <h3 class="flex items-center gap-2 font-medium"><Folder class="size-4" /> {{ t("grant.folders") }}</h3>
      <ul class="bg-muted flex flex-col gap-2 rounded-md px-3 py-2 text-sm" data-testid="grant-folders">
        <li v-for="folder in folders" :key="folder.key" class="flex flex-col gap-0.5">
          <span :class="folder.game !== null ? 'font-medium' : 'font-mono break-all'">{{ folderLabel(folder) }}</span>
          <span v-if="folder.paths.length" class="text-muted-foreground wrap-anywhere" data-testid="grant-folder-paths">{{ t("grant.folderPaths", { paths: pathList(folder.paths) }) }}</span>
          <span v-if="folder.game !== null" class="text-muted-foreground">{{ t("grant.folderFilesOnly") }}</span>
          <span v-if="steamGame(folder)" class="text-muted-foreground wrap-anywhere" data-testid="grant-folder-game">{{ t("grant.folderSteam", { game: steamGame(folder)! }) }}</span>
          <span v-if="folder.read.length" class="text-muted-foreground">{{ t("grant.folderRead", { types: extensionList(folder.read) }) }}</span>
          <span v-if="folder.save.length" class="flex items-start gap-1.5 wrap-anywhere" data-testid="grant-folder-save"><Save class="mt-0.5 size-3.5 flex-none" aria-hidden="true" />{{ t("grant.folderSave", { paths: savePaths(folder.save) }) }}</span>
          <span v-if="folder.files.length" class="text-muted-foreground wrap-anywhere">{{ t("grant.folderFiles", { names: folder.files.join(", ") }) }}</span>
          <span v-if="folder.patterns.length" class="text-muted-foreground wrap-anywhere">{{ t("grant.folderPatterns", { names: folder.patterns.join(", ") }) }}</span>
          <span v-if="folder.anyFile" class="text-muted-foreground">{{ t("grant.folderAnyFile") }}</span>
          <span v-if="folder.nameOnly.length" class="text-muted-foreground">{{ t("grant.folderNames", { types: extensionList(folder.nameOnly) }) }}</span>
          <span v-if="folder.confirmed" data-testid="grant-folder-confirm">{{ folder.game !== null ? t("grant.folderConfirmGame") : t("grant.folderConfirm") }}</span>
        </li>
      </ul>
      <p class="text-muted-foreground text-sm">{{ t(saves ? "grant.foldersNoteSave" : organizes ? "grant.foldersNoteOrganize" : "grant.foldersNote") }}</p>
    </section>
    <section v-if="organize.length" class="flex flex-col gap-2" :aria-label="t(`grant.organize.${organizeWords}`)" data-testid="grant-organize">
      <h3 class="flex items-center gap-2 font-medium"><FolderPen class="size-4" /> {{ t(`grant.organize.${organizeWords}`) }}</h3>
      <ul class="bg-muted flex flex-col gap-2 rounded-md px-3 py-2 text-sm">
        <li v-for="entry in organize" :key="entry.key" class="flex flex-col gap-0.5">
          <span class="font-mono break-all">{{ folderPathLabel(entry.path) }}</span>
          <span class="text-muted-foreground">{{ t("grant.organizeTypes", { types: organizeExtensions(entry.types) }) }}</span>
        </li>
      </ul>
      <p class="text-muted-foreground text-sm">{{ t("grant.organizeNote") }}</p>
    </section>
    <section v-if="withGame" class="flex flex-col gap-2" :aria-label="module.gameName ? t('grant.withGame', { game: module.gameName }) : t('grant.withGameAny')" data-testid="grant-with-game">
      <h3 class="flex items-center gap-2 font-medium"><Gamepad2 class="size-4" /> {{ module.gameName ? t("grant.withGame", { game: module.gameName }) : t("grant.withGameAny") }}</h3>
      <p class="text-muted-foreground text-sm">{{ t("grant.withGameNote") }}</p>
    </section>
    <section v-if="knowsGames.length" class="flex flex-col gap-2" :aria-label="knowsGames.length === 1 ? t('grant.gameRunning', { game: knowsGames[0]!.name }) : t('grant.gamesRunning')" data-testid="grant-game-running">
      <h3 class="flex items-center gap-2 font-medium"><Gamepad2 class="size-4" /> {{ knowsGames.length === 1 ? t("grant.gameRunning", { game: knowsGames[0]!.name }) : t("grant.gamesRunning") }}</h3>
      <p class="text-muted-foreground text-sm">{{ knowsGames.length === 1 ? t("grant.gameRunningNote") : t("grant.gamesRunningNote", { games: knowsGames.map((game) => game.name).join(", ") }) }}</p>
    </section>
    <ModuleNotes v-if="update && update.notes.length" :module-id="module.id" :version="update.version" :unseen="false" :entries="update.notes" />
    <p class="text-muted-foreground text-sm">{{ t("grant.later") }}</p>
    </template>
    <p v-if="error" class="text-destructive text-sm" role="alert">{{ error }}</p>
    <DialogFooter v-if="step.kind === 'folders'">
      <DialogButton type="button" close data-testid="grant-folder-back" :disabled="busy || choosing !== null" @click="step = { kind: 'question' }">{{ t("common.back") }}</DialogButton>
      <DialogButton type="button" :busy="busy" data-testid="grant-folder-done" :disabled="busy || choosing !== null || !folderStepDone" @click="folderStepDone && answer()">{{ t("grant.folderStep.done") }}</DialogButton>
    </DialogFooter>
    <DialogFooter v-else>
      <DialogButton type="button" close autofocus data-testid="grant-cancel" @click="close()">
        {{ request.review ? t("grant.notNow") : t("common.cancel") }}
      </DialogButton>
      <DialogButton type="button" :busy="busy" data-testid="grant-allow" :disabled="busy" @click="allow">{{ update ? t("grant.updateAllow") : t("grant.allow") }}</DialogButton>
    </DialogFooter>
  </component>
</template>

<style>
/* A light theme gets a lighter scrim, so the cream dialog doesn't sit on near-black. The kit's overlay comes right before its content. */
html:not(.dark) [data-slot="dialog-overlay"]:has(+ [data-testid="grant-dialog"]) {
  background-color: rgb(0 0 0 / 0.35);
}
</style>
