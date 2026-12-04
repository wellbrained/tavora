<script setup lang="ts">
// PDF Viewer: a tab per open file, and a list of every file kept for this game. Files are picked or dropped, copied
// into the module's file store and listed in one document that every panel of the workspace shares. Which files a
// panel has open, and which one it shows, is that panel's own state. A file picked in Tavora's open dialog stays linked
// to its original: when the tab is shown, a bar offers to reload it after it changed, or to remove it once it's gone.
import { FilePlus2, FolderOpen, Pencil, Trash2, Upload } from "@lucide/vue";
import { connectModule, ConfirmDialog, errorMessage, NameDialog } from "@tavora/official-ui";
import { Button } from "@tavora/official-ui/components/ui/button";
import { EmptyState } from "@tavora/official-ui/components/ui/empty-state";
import { Notice } from "@tavora/official-ui/components/ui/notice";
import { Progress } from "@tavora/official-ui/components/ui/progress";
import { Popover, PopoverContent, PopoverTrigger } from "@tavora/official-ui/components/ui/popover";
import { TabStrip, type StripTab } from "@tavora/official-ui/components/ui/tabs";
import { Toaster, toast } from "@tavora/official-ui/components/ui/toast";
import { TavoraError, type JsonValue, type TavoraSDK } from "@tavora/sdk";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import FileList from "./FileList.vue";
import ImagePane from "./ImagePane.vue";
import PdfPane from "./PdfPane.vue";
import { ACCEPT_ATTRIBUTE, formatBytes, PICK_EXTENSIONS, sortPicked, versionOf, type FileEntry, type LinkStatus } from "./files";
import { setLanguage, t } from "./i18n";
import { de, en } from "./locales";
import { createFilesStore, FileProblem, type FilesStore } from "./store";
import { closeTab, emptyTabs, followRenamed, keepExisting, openTab, parseTabState, reorderTabs, savedTabState, type TabState } from "./tabs";

const TOAST_MS = 8000;

const sdk = shallowRef<TavoraSDK | null>(null);
const store = shallowRef<FilesStore | null>(null);
const error = ref<string | null>(null);
const tabState = ref<TabState>(emptyTabs());
const listOpen = ref(false);
const usage = ref("");
const dragging = ref(false);
const picker = ref<HTMLInputElement | null>(null);
const renaming = ref<FileEntry | null>(null);
/** The file the delete dialog asks about; `gone`: its original was not found, so Tavora's copy may be the only one. */
const removing = ref<{ file: FileEntry; gone: boolean } | null>(null);
const busy = ref(false);
/** What the last check of each file's original found, by file id. */
const statuses = ref(new Map<string, LinkStatus>());
const reloading = ref(false);
/** Whether this Tavora links picked files to their originals (files.check and the rest). */
const canLink = ref(false);
/** How far the start is, for the bar shown until the panel is ready. */
const starting = ref(20);

const cleanup: (() => void)[] = [];

const files = computed(() => store.value?.files.value ?? []);
const byId = computed(() => new Map(files.value.map((file) => [file.id, file])));
const tabs = computed<StripTab[]>(() =>
  tabState.value.tabs.flatMap((id) => {
    const file = byId.value.get(id);
    return file ? [{ id, label: file.name, closable: true, renamable: true }] : [];
  }),
);
const active = computed(() => (tabState.value.active ? (byId.value.get(tabState.value.active) ?? null) : null));
const activeStatus = computed(() => (active.value?.link ? statuses.value.get(active.value.id) : undefined));
/** Files whose original can be shown in its folder: linked, and not found gone or unlinked on this PC. */
const located = computed(() => new Set(files.value.filter((file) => file.link && !["gone", "unlinked"].includes(statuses.value.get(file.id) ?? "")).map((file) => file.id)));

function notice(message: string) {
  toast({ title: message, duration: TOAST_MS, testid: "notice-toast" });
}

/** The panel went while it was still starting: what arrives after that is closed again, not kept. */
let unmounted = false;

onMounted(async () => {
  try {
    const connection = await connectModule({ texts: { en, de } });
    if (connection.status !== "ready" || !connection.sdk) throw connection.error;
    if (unmounted) {
      connection.dispose();
      return;
    }
    const connected = connection.sdk;
    setLanguage(connection.language);
    cleanup.push(connection.onLanguage(setLanguage), connection.dispose);
    starting.value = 60;
    const opened = await createFilesStore(connected, { title: () => t("files.title") });
    if (unmounted) {
      void opened.dispose();
      return;
    }
    const saved = parseTabState(await connected.panel.getState<unknown>());
    tabState.value = keepExisting(saved, (id) => opened.find(id) !== undefined, opened.keeps);
    // Asking about an id nobody linked tells whether this Tavora has the call at all; an older one doesn't know it.
    canLink.value = await connected.files.check("0".repeat(32)).then(
      () => true,
      (reason) => !(reason instanceof TavoraError && reason.code === "UNKNOWN_METHOD"),
    );
    sdk.value = connected;
    store.value = opened;
    // Hidden or closed: what the panel remembers is written now. The file list and the page and zoom of each file
    // are saved by the document store on its own.
    cleanup.push(connected.lifecycle.onSuspend(flushNow), connected.lifecycle.onDispose(flushNow));
    // Back from hidden: the original may have changed meanwhile.
    cleanup.push(connected.lifecycle.onResume(() => tabState.value.active && void checkOriginal(tabState.value.active)));
    const checks = tabState.value.tabs.map((id) => checkOriginal(id));
    // With no file open, what shows first is in the page once the checks are (they can add a notice): Tavora shows the
    // panel now instead of waiting a moment. An open file draws only once the panel is in sight, so that one waits.
    if (!tabState.value.active) {
      await Promise.all(checks);
      await nextTick();
      void connected.panel.ready();
    }
  } catch (reason) {
    error.value = errorMessage(reason);
  }
});

onBeforeUnmount(() => {
  unmounted = true;
  cleanup.forEach((fn) => fn());
  void store.value?.dispose();
});

// Another panel reloaded a file's original: its tab follows the new copy. Another panel removed a file: its tab goes too.
watch(files, () => {
  if (!store.value) return;
  const renamed = new Map(files.value.flatMap((file) => (file.previous ? [[file.previous, file.id] as const] : [])));
  const next = keepExisting(followRenamed(tabState.value, renamed), (id) => byId.value.has(id), store.value.keeps);
  if (next !== tabState.value) tabState.value = next;
});

/** Writes which files this panel has open and which one it shows. */
function saveTabs(): Promise<void> {
  const state = tabState.value;
  return sdk.value ? sdk.value.panel.setState(savedTabState(state) as JsonValue).catch(() => undefined) : Promise.resolve();
}

async function flushNow() {
  await Promise.all([saveTabs(), store.value?.flush()]);
}

watch(tabState, () => void saveTabs(), { deep: true });

// ── Opening files

/** Tavora's open dialog, so the files stay linked to their originals; the plain picker on a Tavora without it. */
async function chooseFiles() {
  const connected = sdk.value;
  if (!connected || !canLink.value) {
    picker.value?.click();
    return;
  }
  let picked;
  try {
    picked = await connected.files.pickReadOnly({ extensions: PICK_EXTENSIONS, multiple: true });
  } catch (reason) {
    notice(errorMessage(reason));
    return;
  }
  for (const file of picked) {
    try {
      const entry = await store.value!.addLinked(file);
      statuses.value.set(entry.id, "same");
      tabState.value = openTab(tabState.value, entry.id);
    } catch (reason) {
      notice(problemText(reason, file.name));
    }
  }
}

async function addFiles(list: File[]) {
  const opened = store.value;
  if (!opened || !list.length) return;
  const { accepted, refused } = sortPicked(list);
  for (const name of refused) notice(t("add.notSupported", { name }));
  for (const index of accepted) {
    const file = list[index]!;
    try {
      const entry = await opened.add(file);
      tabState.value = openTab(tabState.value, entry.id);
    } catch (reason) {
      notice(problemText(reason, file.name));
    }
  }
}

function problemText(reason: unknown, name: string): string {
  if (reason instanceof FileProblem) {
    if (reason.kind === "type") return t("add.notSupported", { name });
    if (reason.kind === "size") return t("add.tooBig", { name, max: formatBytes(Number(reason.message)) });
    if (reason.kind === "full") return t("add.full", { name });
    return t("add.error", { name, error: reason.message });
  }
  return t("add.error", { name, error: errorMessage(reason) });
}

function onPicked(event: Event) {
  const input = event.target as HTMLInputElement;
  const picked = [...(input.files ?? [])];
  input.value = "";
  void addFiles(picked);
}

const hasFiles = (event: DragEvent) => [...(event.dataTransfer?.types ?? [])].includes("Files");

function onDragOver(event: DragEvent) {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragging.value = true;
}

function onDragLeave(event: DragEvent) {
  // Moving over a child fires leave on the parent too; only the edge of the panel ends the drop.
  if (event.relatedTarget instanceof Node && (event.currentTarget as HTMLElement).contains(event.relatedTarget)) return;
  dragging.value = false;
}

function onDrop(event: DragEvent) {
  dragging.value = false;
  if (!hasFiles(event)) return;
  event.preventDefault();
  void addFiles([...(event.dataTransfer?.files ?? [])]);
}

// ── The original file

/** Looks whether a file's original changed or is gone; a file without one is left alone. */
async function checkOriginal(id: string) {
  const opened = store.value;
  if (!opened?.find(id)?.link) return;
  try {
    const status = await opened.check(id);
    if (status) statuses.value.set(id, status);
  } catch {
    // Can't tell right now: no bar, the next look tries again.
  }
}

// A tab brought to the front, or its original reloaded or skipped (here or in another panel), is looked at again.
watch(
  () => (active.value?.link ? `${active.value.id}|${versionOf(active.value.link)}|${active.value.link.skipped ?? ""}` : ""),
  () => active.value && void checkOriginal(active.value.id),
);

async function reloadActive() {
  const file = active.value;
  if (!file || !store.value) return;
  reloading.value = true;
  try {
    const id = await store.value.reload(file.id);
    statuses.value.set(id, "same");
    tabState.value = followRenamed(tabState.value, new Map([[file.id, id]]));
  } catch (reason) {
    notice(t("original.reloadFailed", { name: file.name, error: errorMessage(reason) }));
    void checkOriginal(file.id);
  } finally {
    reloading.value = false;
  }
}

async function skipActive() {
  const file = active.value;
  if (!file) return;
  const before = statuses.value.get(file.id);
  statuses.value.set(file.id, "skipped");
  try {
    await store.value?.skip(file.id);
  } catch {
    // Not saved: the question about this version comes back, and the user hears why.
    if (before === undefined) statuses.value.delete(file.id);
    else statuses.value.set(file.id, before);
    notice(t("save.skipFailed", { name: file.name }));
    void checkOriginal(file.id);
  }
}

async function keepActive() {
  const file = active.value;
  if (!file) return;
  statuses.value.delete(file.id);
  await store.value?.unlink(file.id).catch(() => {
    notice(t("save.keepFailed", { name: file.name }));
    void checkOriginal(file.id);
  });
}

async function showInFolder(id: string) {
  try {
    await store.value?.showInFolder(id);
  } catch {
    notice(t("original.notFound"));
    void checkOriginal(id);
  }
}

// ── Links and passwords

/** A web link in a PDF: Tavora opens it in the Browser panel (only from a click, only public addresses). */
function openLink(url: string) {
  void sdk.value?.links.open(url).catch(() => notice(t("pdf.linkFailed")));
}

/** The reader gave up at a PDF's password: its tab closes and the file list opens. */
function cancelOpening(id: string) {
  tabState.value = closeTab(tabState.value, id);
  listOpen.value = true;
}

// ── Tabs and the list

function show(id: string) {
  tabState.value = openTab(tabState.value, id);
  listOpen.value = false;
}

const setActive = (id: string) => (tabState.value = { ...tabState.value, active: id });
const closeOne = (id: string) => (tabState.value = closeTab(tabState.value, id));
const reorder = (ids: string[]) => (tabState.value = reorderTabs(tabState.value, ids));

watch(listOpen, async (open) => {
  if (!open || !store.value) return;
  try {
    const used = await store.value.usage();
    usage.value = t("list.usage", { used: formatBytes(used.bytes), total: formatBytes(used.maxBytes) });
  } catch {
    usage.value = "";
  }
});

function askRename(id: string) {
  const file = byId.value.get(id);
  if (!file) return;
  listOpen.value = false;
  renaming.value = file;
}

async function rename(id: string, name: string) {
  renaming.value = null;
  const before = byId.value.get(id)?.name ?? name;
  await store.value?.rename(id, name).catch(() => notice(t("save.renameFailed", { name: before })));
}

async function askRemove(id: string) {
  if (!byId.value.has(id)) return;
  listOpen.value = false;
  // Looked at now: only open tabs are checked as they go, and the question must not promise an original that is gone.
  await checkOriginal(id);
  const file = byId.value.get(id);
  if (!file) return;
  removing.value = { file, gone: statuses.value.get(id) === "gone" };
}

async function remove() {
  const file = removing.value?.file;
  if (!file || !store.value) return;
  busy.value = true;
  try {
    await store.value.remove(file.id);
    tabState.value = closeTab(tabState.value, file.id);
    statuses.value.delete(file.id);
    removing.value = null;
  } catch {
    removing.value = null;
    notice(t("save.removeFailed", { name: file.name }));
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Notice v-if="!store && error" variant="destructive" class="m-4" data-testid="status">{{ t("connectError") }}</Notice>
  <div v-else-if="!store" class="flex flex-col gap-2 p-4" data-testid="status">
    <Progress :model-value="starting" :aria-label="t('loading')" />
    <p class="text-muted-foreground text-sm">{{ t("loading") }}</p>
  </div>
  <div v-else class="relative flex h-full min-h-0 flex-col" data-testid="pdf-viewer-app" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop">
    <header class="bg-card flex items-center border-b px-1 py-1">
      <TabStrip class="min-w-0 flex-1" :tabs="tabs" :model-value="tabState.active ?? undefined" :aria-label="t('tabs.label')" @update:model-value="setActive" @close="closeOne" @reorder="reorder" @rename="rename">
        <template #add>
          <Button variant="ghost" size="icon-sm" :title="t('tabs.open')" :aria-label="t('tabs.open')" data-testid="open-file" @click="chooseFiles">
            <FilePlus2 />
          </Button>
        </template>
      </TabStrip>
      <Popover v-model:open="listOpen">
        <PopoverTrigger as-child>
          <Button variant="ghost" size="icon-sm" class="flex-none" :title="t('tabs.files')" :aria-label="t('tabs.files')" data-testid="file-list-toggle">
            <FolderOpen />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" class="w-80 max-w-[calc(100vw-1rem)]">
          <FileList :files="files" :active-id="tabState.active" :usage="usage" :located="located" @open="show" @rename="askRename" @remove="askRemove" @show-in-folder="showInFolder" />
        </PopoverContent>
      </Popover>
    </header>

    <Notice v-if="activeStatus === 'changed'" variant="info" class="m-1 mb-0 items-center py-1.5" :title="t('original.changed')" data-testid="original-changed">
      <template #action>
        <div class="flex gap-1">
          <Button size="sm" :disabled="reloading" data-testid="original-reload" @click="reloadActive">{{ t("original.reload") }}</Button>
          <Button size="sm" variant="ghost" :disabled="reloading" data-testid="original-not-now" @click="skipActive">{{ t("original.notNow") }}</Button>
        </div>
      </template>
    </Notice>
    <Notice v-else-if="activeStatus === 'gone'" variant="warning" class="m-1 mb-0 items-center py-1.5" :title="t('original.gone')" data-testid="original-gone">
      <template #action>
        <div class="flex gap-1">
          <Button size="sm" variant="destructive" data-testid="original-remove" @click="active && askRemove(active.id)">{{ t("original.remove") }}</Button>
          <Button size="sm" variant="ghost" data-testid="original-keep" @click="keepActive">{{ t("original.keep") }}</Button>
        </div>
      </template>
    </Notice>

    <main class="relative isolate min-h-0 flex-1">
      <PdfPane
        v-if="active?.kind === 'pdf'"
        :key="active.id"
        :url="store.url(active.id)"
        :view="active.view"
        @view="store.setView(active.id, $event)"
        @open-link="openLink"
        @cancel="cancelOpening(active.id)"
      />
      <ImagePane v-else-if="active" :key="active.id" :url="store.url(active.id)" :name="active.name" :view="active.view" @view="store.setView(active.id, $event)" />
      <div v-else class="flex h-full items-center justify-center p-4">
        <EmptyState :title="t('empty.title')" :description="t('empty.description')" class="w-full max-w-sm" data-testid="empty">
          <template #icon><Upload /></template>
          <template #action>
            <div class="flex flex-wrap justify-center gap-2">
              <Button data-testid="empty-open" @click="chooseFiles"><FilePlus2 />{{ t("empty.open") }}</Button>
              <Button v-if="files.length" variant="secondary" data-testid="empty-list" @click="listOpen = true"><FolderOpen />{{ t("empty.list") }}</Button>
            </div>
          </template>
        </EmptyState>
      </div>
    </main>

    <div v-if="dragging" class="bg-background/80 border-primary pointer-events-none absolute inset-1 flex items-center justify-center rounded-lg border-2 border-dashed" data-testid="drop-hint">
      <p class="text-sm font-medium">{{ t("drop.hint") }}</p>
    </div>

    <input ref="picker" type="file" multiple class="hidden" :accept="ACCEPT_ATTRIBUTE" :aria-label="t('pick.label')" data-testid="file-input" @change="onPicked" />

    <NameDialog v-if="renaming" :icon="Pencil" :title="t('rename.title')" :label="t('rename.label')" :confirm="t('rename.save')" :cancel="t('cancel')" :value="renaming.name" @submit="rename(renaming.id, $event)" @cancel="renaming = null" />
    <ConfirmDialog v-if="removing" :icon="Trash2" :confirm-icon="Trash2" :title="t(removing.gone ? 'remove.goneTitle' : 'remove.title', { name: removing.file.name })" :description="t(removing.gone ? 'remove.goneDescription' : 'remove.description')" :confirm="t(removing.gone ? 'remove.goneConfirm' : 'remove.confirm')" :cancel="t('cancel')" :busy="busy" @confirm="remove" @cancel="removing = null" />
    <Toaster />
  </div>
</template>
