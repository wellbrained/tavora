<script setup lang="ts">
// Notes: a list and an editor side by side, or one at a time when the panel
// is narrow. Every Notes panel of a workspace shows the same notes; which note a
// panel shows is that panel's own state. Over the game (the in-game layer, opened
// by the note key or the layer key) the panel shows one note with a lighter
// toolbar; with Keep on screen the top of that note stays over the game
// (panel.setLive, drawn by overlay.ts) while the layer is closed.
import { connectModule, errorMessage } from "@tavora/official-ui";
import { bindDrag } from "@tavora/official-ui/lib/bind-drag";
import { settingsDialogSize } from "@tavora/official-ui/components/ui/module-settings";
import { handleUndoKey, Toaster, toast, undoable } from "@tavora/official-ui/components/ui/toast";
import type { JsonValue, TavoraSDK } from "@tavora/sdk";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import GameNoteSwitcher from "./GameNoteSwitcher.vue";
import NoteEditor from "./NoteEditor.vue";
import NoteList from "./NoteList.vue";
import Settings from "./Settings.vue";
import { setLanguage, t } from "./i18n";
import { de, en } from "./locales";
import { collectImageIds, emptyContent, leftEmpty, otherPanelState, panelStateToSave, parseNote, restoreCleared, nudged, reordered, SCRATCHPAD_ID, sections, sizePx, UNTITLED, type NoteData, type NoteEntry, type RichText } from "./notes";
import { buildLiveNote, KEY_TARGET, OPEN_ACTION, OVER_GAME_KEY, parseOverGame, type LiveColors, type OverGameSettings } from "./overGame";
import { createNotesStore, type NotesStore } from "./store";

/** Below this width the list and the editor take turns. */
const NARROW_PX = 560;
/** The sidebar can be dragged between these widths; collapsed it is a strip of icons. */
const SIDEBAR_MIN = 200;
const SIDEBAR_MAX = 340;
const SIDEBAR_DEFAULT = 240;
const SIDEBAR_STEP = 16;
const RAIL_PX = 40;

const clampSidebar = (value: number) => Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, Math.round(value)));

const sdk = shallowRef<TavoraSDK | null>(null);
const store = shallowRef<NotesStore | null>(null);
const error = ref<string | null>(null);
const sidebarWidth = ref(SIDEBAR_DEFAULT);
const collapsed = ref(false);
const query = ref("");
const width = ref(window.innerWidth);
const narrow = computed(() => width.value < NARROW_PX);
/** In a narrow panel: whether the list or the editor is showing. */
const showList = ref(false);
/** How long a notice stays when left alone. */
const TOAST_MS = 10_000;
/** A short message to the user, such as a picture that could not be added. */
function showNotice(message: string) {
  toast({ title: message, duration: TOAST_MS, testid: "undo-toast" });
}
const editor = ref<InstanceType<typeof NoteEditor> | null>(null);
const list = ref<InstanceType<typeof NoteList> | null>(null);
/** A note made with New note that has no text yet; it is dropped if left empty. */
let freshId: string | null = null;

const selectedId = computed(() => store.value?.selectedId.value ?? SCRATCHPAD_ID);
const entries = computed(() => store.value?.entries.value ?? new Map<string, NoteEntry>());
const selected = computed(() => entries.value.get(selectedId.value));
const order = computed(() => store.value?.order.value ?? []);
/** The scratchpad as the list shows it before anything has been saved to it. */
const scratchpadEntry = computed(() => sections(entries.value.values()).scratchpad);

/** What a panel remembers for itself: its note, how its sidebar looks, and the note it shows over the game. */
interface PanelState {
  selected?: string;
  sidebarWidth?: number;
  collapsed?: boolean;
  gameNote?: string;
}

/** What a newer version kept in the panel's state besides; saved back as it was. */
let otherState: Record<string, JsonValue> = {};

function saveLayout() {
  // Over the game the panel shows its game note for a while; the note it shows in its slot is the one it keeps.
  const selected = place.value === "game" && slotNote !== null ? slotNote : selectedId.value;
  void sdk.value?.panel.setState(panelStateToSave(otherState, { selected, sidebarWidth: sidebarWidth.value, collapsed: collapsed.value, gameNote: gameNote.value }) satisfies PanelState);
}

// ── Where the panel is: its slot, its settings dialog, or over the game ──

type Place = "slot" | "dialog" | "game";
const place = ref<Place>("slot");
/** Tavora says the panel came to `to` (true) or left it (false). */
function moved(to: Exclude<Place, "slot">, there: boolean) {
  if (there) place.value = to;
  else if (place.value === to) place.value = "slot";
}

/** The note shown over the game: the scratchpad at first, then the one picked there last. */
const gameNote = ref(SCRATCHPAD_ID);
/** The note the panel showed in its slot before it went over the game, shown again when it comes back. */
let slotNote: string | null = null;
const noteExists = (id: string) => id === SCRATCHPAD_ID || entries.value.has(id);
/** The game note, or the scratchpad once it was deleted. */
const shownGameNote = computed(() => (noteExists(gameNote.value) ? gameNote.value : SCRATCHPAD_ID));
/** Going over the game and back runs one after the other, so a quick open and close can't cross. */
let gameMoves: Promise<void> = Promise.resolve();

function goOverGame() {
  gameMoves = gameMoves
    .then(async () => {
      if (place.value !== "game" || !store.value) return;
      slotNote ??= selectedId.value;
      await select(shownGameNote.value);
      // The layer gave the panel the keyboard: typing goes straight into the note.
      await editor.value?.focus();
    })
    .catch(() => undefined);
}

function backFromGame() {
  gameMoves = gameMoves
    .then(async () => {
      if (place.value === "game") return;
      const back = slotNote;
      slotNote = null;
      if (back !== null && noteExists(back)) await select(back);
      saveLayout();
    })
    .catch(() => undefined);
}

watch(place, (now, before) => {
  if (now === "game") goOverGame();
  else if (before === "game") backFromGame();
  // The key may have been changed or removed in Tavora's own list meanwhile.
  if (now === "dialog") void refreshKey();
});

/** Another note picked over the game: it is the game note from now on. */
async function pickGameNote(id: string) {
  gameNote.value = id;
  saveLayout();
  await select(id);
  await editor.value?.focus();
}

// ── Settings ─────────────────────────────────────────────────────────

const overGame = shallowRef<OverGameSettings>(parseOverGame(null));
/** Whether this Tavora opens the note from its key (panel.toggleOverGame). */
const canOpenOverGame = ref(false);
const hasKey = ref(false);
const keyNote = ref<string | null>(null);
/** When the settings last saved something, for the settings' "Saved". */
const savedAt = ref<number>();

function openSettings() {
  void sdk.value?.panel.openDialog(settingsDialogSize({ pages: 1, rows: 2 })).catch(() => showNotice(t("settings.openError")));
}

async function setKeepOnScreen(on: boolean) {
  overGame.value = { ...overGame.value, keepOnScreen: on };
  await sdk.value?.storage.set(OVER_GAME_KEY, overGame.value);
  savedAt.value = Date.now();
}

async function refreshKey() {
  const bindings = await sdk.value?.hotkeys.list().catch(() => null);
  if (bindings) hasKey.value = bindings.some((binding) => binding.action === OPEN_ACTION && binding.target === KEY_TARGET);
}

/** Opens Tavora's hotkey dialog for the note key; Tavora says which key it is, Notes only learns that there is one. */
async function setKey() {
  keyNote.value = null;
  try {
    await sdk.value?.hotkeys.set(OPEN_ACTION, KEY_TARGET, t("over.keyName"));
    await refreshKey();
  } catch {
    keyNote.value = t("over.keyFailed");
  }
}

// ── Keep on screen: the live view over the game ──────────────────────

/** The theme's colours, as the panel has them now, for the live view (its page has no theme of its own). */
function readColors(): LiveColors {
  const css = getComputedStyle(document.documentElement);
  const read = (name: string) => css.getPropertyValue(name).trim();
  return { text: read("--foreground"), heading: read("--primary"), muted: read("--muted-foreground"), plate: read("--card"), border: read("--border"), code: read("--muted") };
}
const colors = shallowRef<LiveColors>(readColors());
/** How long the live view waits for typing to settle before it follows. */
const LIVE_MS = 250;
let liveTimer: ReturnType<typeof setTimeout> | undefined;
/** Counts the live view's updates, so a slow read never sends an older note after a newer one. */
let liveRun = 0;

function scheduleLive() {
  clearTimeout(liveTimer);
  liveTimer = setTimeout(() => void pushLive(), LIVE_MS);
}

/** The game note as saved: the shown one from its open document, any other read from the store. */
async function gameNoteData(notes: NotesStore, connected: TavoraSDK, id: string): Promise<NoteData | null> {
  if (id === SCRATCHPAD_ID) return notes.scratchpad.data;
  if (notes.selectedId.value === id && notes.current.value) return notes.current.value.data;
  const doc = await connected.documents.get(id);
  return doc ? parseNote(doc.data) : null;
}

async function pushLive() {
  const run = ++liveRun;
  const connected = sdk.value;
  const notes = store.value;
  if (!connected || !notes) return;
  if (!overGame.value.keepOnScreen) return void connected.panel.setLive(null).catch(() => undefined);
  const id = shownGameNote.value;
  const data = await gameNoteData(notes, connected, id).catch(() => null);
  if (run !== liveRun || !overGame.value.keepOnScreen) return;
  const look = id === SCRATCHPAD_ID ? notes.appearance.value.scratchpad : notes.appearance.value.notes;
  const state = data ? buildLiveNote(data.content, { font: look.font, size: sizePx(look.size) }, colors.value) : null;
  void connected.panel.setLive(state).catch(() => undefined);
}

watch([() => overGame.value.keepOnScreen, shownGameNote, () => store.value?.appearance.value, colors], scheduleLive);

function toggleCollapsed() {
  collapsed.value = !collapsed.value;
  saveLayout();
}

// Dragging the edge of the sidebar. The handle can also be moved with the arrow keys. Escape or a pointer the system takes away
// puts the width back and stores nothing.
const sidebarDrag = bindDrag();

function onResizeStart(event: PointerEvent) {
  if (event.button !== 0) return;
  sidebarDrag.start(
    event,
    () => {
      const started = sidebarWidth.value;
      return {
        move: (_, delta) => (sidebarWidth.value = clampSidebar(started + delta.x)),
        drop: saveLayout,
        cancel: () => (sidebarWidth.value = started),
      };
    },
    { capture: event.currentTarget as Element },
  );
}

function onResizeKey(event: KeyboardEvent) {
  const step = event.key === "ArrowLeft" ? -SIDEBAR_STEP : event.key === "ArrowRight" ? SIDEBAR_STEP : 0;
  if (!step) return;
  event.preventDefault();
  sidebarWidth.value = clampSidebar(sidebarWidth.value + step);
  saveLayout();
}

function resetSidebarWidth() {
  sidebarWidth.value = SIDEBAR_DEFAULT;
  saveLayout();
}

const cleanup: (() => void)[] = [];
const onResize = () => (width.value = window.innerWidth);
const flushNow = () => void editor.value?.flush();
/** The panel went while it was still connecting: what arrives after that is closed again, not kept. */
let unmounted = false;

onMounted(async () => {
  addEventListener("resize", onResize);
  addEventListener("pagehide", flushNow);
  // Ctrl+Z outside the editor takes back the newest delete (in the editor it stays the editor's own undo).
  addEventListener("keydown", handleUndoKey);
  cleanup.push(() => removeEventListener("resize", onResize), () => removeEventListener("pagehide", flushNow), () => removeEventListener("keydown", handleUndoKey));
  try {
    const connection = await connectModule({ texts: { en, de } });
    if (connection.status !== "ready" || !connection.sdk) throw connection.error;
    const connected = connection.sdk;
    if (unmounted) {
      connection.dispose();
      return;
    }
    // The components read the module's own translator; it follows the language the handle reports.
    setLanguage(connection.language);
    cleanup.push(connection.onLanguage(setLanguage), connection.dispose);
    // The theme is on the page now: the live view takes its colours.
    colors.value = readColors();
    const notes = await createNotesStore(connected);
    const [state, savedOverGame] = await Promise.all([connected.panel.getState<PanelState>(), connected.storage.get(OVER_GAME_KEY), notes.load(), notes.loadAppearance(), notes.loadImageQuality()]);
    if (unmounted) {
      void notes.dispose().catch(() => undefined);
      return;
    }
    otherState = otherPanelState(state);
    if (typeof state?.sidebarWidth === "number" && Number.isFinite(state.sidebarWidth)) sidebarWidth.value = clampSidebar(state.sidebarWidth);
    collapsed.value = state?.collapsed === true;
    if (typeof state?.gameNote === "string") gameNote.value = state.gameNote;
    overGame.value = parseOverGame(savedOverGame);
    canOpenOverGame.value = connected.supports("panel.toggleOverGame");
    notes.onBeforeSwitch(() => editor.value?.flush());
    cleanup.push(connected.lifecycle.onSuspend(flushNow), connected.lifecycle.onDispose(flushNow));
    // The note key: Tavora opens the layer with this module's panel over the game, or closes it.
    cleanup.push(
      connected.hotkeys.onPress(({ action }) => {
        if (action === OPEN_ACTION && canOpenOverGame.value) void connected.panel.toggleOverGame().catch(() => undefined);
      }),
    );
    cleanup.push(connected.panel.onDialogChange((open) => moved("dialog", open)));
    // Another Notes panel of this workspace may have changed Keep on screen: read it again when this one comes back.
    cleanup.push(
      connected.lifecycle.onResume(() => {
        void connected.storage
          .get(OVER_GAME_KEY)
          .then((saved) => {
            const next = parseOverGame(saved);
            if (next.keepOnScreen !== overGame.value.keepOnScreen) overGame.value = next;
          })
          .catch(() => undefined);
      }),
    );
    // The live view follows the game note: typed here (its document), or saved by another panel.
    cleanup.push(
      notes.onChange((change) => change.id === shownGameNote.value && scheduleLive()),
      connected.documents.onChange((change) => change.id === shownGameNote.value && scheduleLive()),
      connection.onTheme(() => (colors.value = readColors())),
    );
    // A page that (re)loads while over the game asks; a change while it runs comes as an event and wins over a late
    // answer. An older Tavora has neither and keeps the full panel there.
    let heardOverGame = false;
    cleanup.push(
      connected.panel.onOverGameChange((over) => {
        heardOverGame = true;
        moved("game", over);
      }),
    );
    const overGameNow = connected.supports("panel.isOverGame") ? connected.panel.isOverGame().catch(() => false) : Promise.resolve(false);
    sdk.value = connected;
    store.value = notes;
    if ((await overGameNow) && !heardOverGame) moved("game", true);
    // Over the game before the notes were there (an event came first): show the game note now.
    if (place.value === "game") goOverGame();
    scheduleLive();
    void refreshKey();
    await nextTick();
    // What shows first is in the page: Tavora shows the panel now instead of waiting a moment.
    void connected.panel.ready();
    // Pictures no note uses any more (a deleted note's, or one removed from the text) are cleared out when a panel opens.
    void notes.removeUnusedImages().catch(() => undefined);
  } catch (reason) {
    error.value = errorMessage(reason);
  }
});

// A note shown by another panel's request (panels.open) or restored after a restart is this panel's note too.
watch(selectedId, () => {
  if (narrow.value) showList.value = false;
  saveLayout();
});

onBeforeUnmount(() => {
  unmounted = true;
  clearTimeout(liveTimer);
  cleanup.forEach((fn) => fn());
  const notes = store.value;
  // The editor hands its last typing to the note's document first; then the documents are saved and closed.
  if (notes) void (editor.value?.flush() ?? Promise.resolve()).catch(() => undefined).then(() => notes.dispose()).catch(() => undefined);
});

/** Saves what the editor holds, then drops a note made with New note that stayed empty. */
async function leaveCurrent(keep: string | null) {
  await editor.value?.flush();
  const fresh = freshId;
  if (fresh && fresh !== keep) {
    freshId = null;
    const entry = store.value!.entries.value.get(fresh);
    if (entry && leftEmpty(entry)) await store.value!.remove(fresh).catch(() => undefined);
  }
}

async function select(id: string) {
  if (narrow.value) showList.value = false;
  if (id === selectedId.value) return;
  await leaveCurrent(id);
  // A note that is gone, or one that could not be saved first, leaves the panel where it is.
  await store.value!.select(id).catch(() => undefined);
}

async function rename(id: string, title: string) {
  await store.value!.rename(id, title).catch(() => undefined);
}

/** Moves the scratchpad's text into a note of its own and leaves the scratchpad empty. */
async function saveAsNote() {
  const notes = store.value!;
  await editor.value?.flush();
  const { content, text } = notes.scratchpad.data;
  if (!text.trim()) return;
  await notes.create({ content, text });
  setScratchpad(emptyContent(), "");
  await notes.scratchpad.flush();
}

async function create() {
  query.value = "";
  await leaveCurrent(null);
  freshId = await store.value!.create();
  await nextTick();
  await editor.value?.focus();
}

async function togglePin(id: string) {
  const entry = entries.value.get(id);
  if (entry) await store.value!.setPinned(id, !entry.pinned);
}

/** Replaces the scratchpad's text. */
function setScratchpad(content: RichText, text: string) {
  store.value!.scratchpad.update((draft: NoteData) => {
    draft.content = content;
    draft.images = collectImageIds(content);
    draft.text = text;
  });
}

/** Each delete or clear gets its own offer to undo it (the kit's undoable): another one never takes it away. */
function offerUndo(message: string, run: () => Promise<boolean | void>) {
  undoable({ title: message, undo: run });
}


/** Deletes a note, or clears the scratchpad, at once; the user can undo it for a few seconds. */
async function removeNote(entry: NoteEntry) {
  const notes = store.value!;
  const open = entry.id === selectedId.value;
  // What is typed but not yet saved belongs in the copy that Undo brings back.
  if (open) await editor.value?.flush();
  if (entry.id === SCRATCHPAD_ID) {
    const before = notes.scratchpad.data;
    setScratchpad(emptyContent(), "");
    if (open) editor.value?.reload();
    offerUndo(t("undo.cleared"), async () => {
      // What was typed since is saved first; when there is any, the old text can't come back over it.
      if (selectedId.value === SCRATCHPAD_ID) await editor.value?.flush();
      // Checked inside the change, which runs again on a newer copy after a conflict: newer text there stays too.
      const back = await restoreCleared(notes.scratchpad, before);
      if (back && selectedId.value === SCRATCHPAD_ID) editor.value?.reload();
      return back;
    });
    return;
  }
  const undo = await notes.remove(entry.id);
  if (freshId === entry.id) freshId = null;
  const title = entry.title === UNTITLED ? t("untitled") : entry.title;
  offerUndo(t("undo.deleted", { title }), async () => {
    await undo();
    list.value?.restoreFocus(entry.id);
    await select(entry.id);
  });
}

/** Opens a link in the Browser; the host only allows it right after the click that asked. */
function openLink(href: string) {
  void sdk.value?.links.open(href).catch(() => showNotice(t("link.openFailed")));
}

async function reorder(id: string, target: string, after: boolean) {
  const next = reordered(entries.value.values(), order.value, id, target, after);
  if (next) await store.value!.setOrder(next).catch(() => undefined);
}

async function move(id: string, delta: -1 | 1) {
  const next = nudged(entries.value.values(), order.value, id, delta);
  if (next) await store.value!.setOrder(next).catch(() => undefined);
}
</script>

<template>
  <p v-if="!store" class="text-muted-foreground p-4 text-sm" data-testid="status">
    {{ error ? t("connectError") : t("loading") }}
  </p>
  <Settings
    v-else-if="place === 'dialog'"
    :keep-on-screen="overGame.keepOnScreen"
    :has-key="hasKey"
    :can-open="canOpenOverGame"
    :key-note="keyNote"
    :saved-at="savedAt"
    @update:keep-on-screen="setKeepOnScreen"
    @set-key="setKey"
  />
  <div v-else class="flex h-full min-h-0" data-testid="notes-app" :data-narrow="narrow" :data-place="place">
    <aside
      v-show="place !== 'game' && (!narrow || showList)"
      :class="narrow ? 'w-full' : 'relative flex-none border-r'"
      :style="narrow ? undefined : { width: `${collapsed ? RAIL_PX : sidebarWidth}px` }"
      class="bg-card h-full min-w-0"
      data-testid="sidebar"
      :data-collapsed="collapsed && !narrow"
    >
      <NoteList
        ref="list"
        v-model:query="query"
        :entries="entries"
        :order="order"
        :selected-id="selectedId"
        :collapsed="collapsed"
        :narrow="narrow"
        @select="select"
        @create="create"
        @toggle-pin="togglePin"
        @remove="removeNote"
        @rename="rename"
        @reorder="reorder"
        @move="move"
        @toggle-collapsed="toggleCollapsed"
        @settings="openSettings"
      />
      <div
        v-if="!narrow && !collapsed"
        class="hover:bg-primary/40 absolute inset-y-0 -right-[3px] z-(--layer-sticky) w-1.5 cursor-col-resize touch-none"
        role="separator"
        aria-orientation="vertical"
        tabindex="0"
        data-testid="sidebar-resize"
        :aria-label="t('list.resize')"
        :aria-valuenow="sidebarWidth"
        :aria-valuemin="SIDEBAR_MIN"
        :aria-valuemax="SIDEBAR_MAX"
        @pointerdown.prevent="onResizeStart"
        @keydown="onResizeKey"
        @dblclick="resetSidebarWidth"
      />
    </aside>
    <main v-show="place === 'game' || !narrow || !showList" class="h-full min-w-0 flex-1">
      <NoteEditor
        ref="editor"
        :store="store"
        :note-id="selectedId"
        :entry="selected"
        :narrow="narrow"
        :game="place === 'game'"
        :look="selectedId === SCRATCHPAD_ID ? store.appearance.value.scratchpad : store.appearance.value.notes"
        @set-style="(patch) => store!.setStyle(selectedId === SCRATCHPAD_ID ? 'scratchpad' : 'notes', patch)"
        @back="showList = true"
        @toggle-pin="togglePin(selectedId)"
        @clear="removeNote(entries.get(SCRATCHPAD_ID) ?? scratchpadEntry)"
        @save-as-note="saveAsNote"
        @open-link="openLink"
        @notice="showNotice"
      >
        <template v-if="place === 'game'" #lead>
          <GameNoteSwitcher :entries="entries" :order="order" :selected-id="selectedId" @select="pickGameNote" />
        </template>
      </NoteEditor>
    </main>
    <Toaster />
  </div>
</template>
