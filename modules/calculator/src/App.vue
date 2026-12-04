<script setup lang="ts">
// Calculator: the sum and its result as you type, a keypad (the keyboard works too, with the Windows shortcuts @ for √,
// q for x² and F9 for ±), Copy, and the workspace's last results. The toolbar switches between the Basic keypad and Plus,
// which is laid out like the Windows one, and shows or hides the history; its Settings dialog picks the history length, the
// decimal places and the short form (1.5M) results show with, on one page without a menu or a Done button. All of these hold
// in every workspace.
// The keypad keeps a calculator size: its keys never shrink below a button nor grow past a big one. The history sits
// beside it once the panel is wide enough for both, else below; a panel too short for both scrolls.
// Save as… keeps the result under a name; the Values tab taps it into a sum, where it counts with its number now.
// The history and the values are one document of the workspace, so every panel of the workspace shares them and sees
// another panel's change at once.
import { BookmarkPlus, Check, Copy, Delete, Ellipsis, Eraser, History, Pencil, Settings as SettingsIcon, Trash2 } from "@lucide/vue";
import { connectModule, copyText as copyToClipboard, errorMessage, SegmentedControl, useFocusRecovery } from "@tavora/official-ui";
import { settingsDialogSize } from "@tavora/official-ui/components/ui/module-settings";
import { handleUndoKey, Toaster, undoable, type Undoable } from "@tavora/official-ui/components/ui/toast";
import { Button } from "@tavora/official-ui/components/ui/button";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { Toolbar } from "@tavora/official-ui/components/ui/toolbar";
import { Toggle } from "@tavora/official-ui/components/ui/toggle";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@tavora/official-ui/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@tavora/official-ui/components/ui/tabs";
import type { JsonValue, TavoraSDK } from "@tavora/sdk";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, type ComponentPublicInstance } from "vue";
import { copyText, decimalComma, EMPTY, evaluate, format, insert, press, pretty, reference, rounded, segments, type Entry } from "./calc";
import { remember, restoreHistory, type Calculation } from "./history";
import { BASIC, keyAction, meantElsewhere, pasteKeys, PLUS, type Key } from "./keys";
import { createListsStore, type ListsStore } from "./lists";
import { locale, setLanguage, t } from "./i18n";
import { de, en } from "./locales";
import { DECIMALS, DEFAULT_SETTINGS, HISTORY_LENGTHS, parseSettings, saveSettings, SETTINGS_KEY, type Mode, type Settings } from "./settings";
import SettingsDialog from "./SettingsDialog.vue";
import ValueDialog from "./ValueDialog.vue";
import { deleteValue, lookup, renameValue, restoreValue, saveValue, sameName, type Value } from "./values";

const VARIANT = { digit: "secondary", op: "outline", clear: "outline", equals: "default" } as const;
/** The keypad's rows by number of keys; written out so Tailwind finds the classes. */
const ROWS: Record<number, string> = {
  20: "grid-rows-[repeat(5,minmax(2rem,1fr))]",
  28: "grid-rows-[repeat(7,minmax(2rem,1fr))]",
};

const sdk = shallowRef<TavoraSDK | null>(null);
const error = ref<string | null>(null);
const saveError = ref<string | null>(null);
const entry = ref<Entry>(EMPTY);
/** Why the last Equals did not work, until the next key. */
const problem = ref<string | null>(null);
const lists = shallowRef<ListsStore | null>(null);
const history = computed<Calculation[]>(() => lists.value?.history.value ?? []);
const values = computed<Value[]>(() => lists.value?.values.value ?? []);
const lookupValue = computed(() => lookup(values.value));
const tab = ref<"history" | "values">("history");
/** The lists' open tab: only Values while the history is hidden. */
const shownTab = computed({
  get: () => (settings.value.history ? tab.value : "values"),
  set: (value: string | number) => {
    tab.value = value === "values" ? "values" : "history";
    void sdk.value?.panel.setState({ ...otherState, tab: tab.value }).catch(() => undefined);
  },
});
/** What a newer version keeps in the panel's state, saved back as it was. */
let otherState: Record<string, JsonValue> = {};
/** The value dialog that is open: Save as…, or Rename for a value's name. */
const valueDialog = ref<{ renaming?: string } | null>(null);
/** Deletes that can still be undone from their toasts; they end when the panel goes. */
const offers = new Set<Undoable>();/** Copy just worked: its button shows a tick for a moment. */
const copied = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;
const settings = ref<Settings>(DEFAULT_SETTINGS);

const modes = computed(() => [
  { value: "basic" as Mode, label: t("mode.basic"), testid: "mode-basic" },
  { value: "plus" as Mode, label: t("mode.plus"), testid: "mode-plus" },
]);
const mode = computed({ get: () => settings.value.mode, set: (value: Mode) => choose({ mode: value }) });

const keys = computed(() => (settings.value.mode === "basic" ? BASIC : PLUS));

const SETTINGS_SIZE = settingsDialogSize({ pages: 1, rows: 3 });
/** When a setting was last saved, for "Saved" in the settings footer. */
const savedAt = ref<number>();

/** Settings is open in a dialog in the middle of the panel (an older Tavora has no dialog over the workspace). */
const settingsOpen = ref(false);
/** This panel is shown as a dialog over the workspace; its page is then the settings. */
const dialogOpen = ref(false);

/** Opens the settings as a dialog over the workspace, or in the panel when Tavora can't. */
function openSettings(): void {
  const connected = sdk.value;
  if (!connected?.supports("panel.openDialog")) {
    settingsOpen.value = true;
    return;
  }
  // One page of three rows: no menu, so the narrow settings dialog (the host's usual top edge, a Tavora before 0.23.78 centres it).
  void connected.panel.openDialog(SETTINGS_SIZE).catch(() => (settingsOpen.value = true));
}

function closeSettings(): void {
  if (dialogOpen.value) void sdk.value?.panel.closeDialog();
  settingsOpen.value = false;
}

// The Settings dialog's controls hand over strings.
const historyLength = computed({
  get: () => String(settings.value.historyLength),
  set: (value: string) => {
    const length = HISTORY_LENGTHS.find((option) => String(option) === value);
    if (!length) return;
    keepHistory(length);
  },
});

/** The history keeps `length` results from now on; anything older goes. */
function keepHistory(length: Settings["historyLength"]): void {
  choose({ historyLength: length });
  if (history.value.length > length) save((items) => items.slice(0, length));
}

/** Reset this page: the three settings go back to their defaults, and Undo brings them back with the results that dropped off. */
function resetSettings(): () => void {
  const before = settings.value;
  const kept = history.value;
  choose({ decimals: DEFAULT_SETTINGS.decimals, short: DEFAULT_SETTINGS.short });
  keepHistory(DEFAULT_SETTINGS.historyLength);
  return () => {
    choose({ decimals: before.decimals, short: before.short, historyLength: before.historyLength });
    save((items) => restoreHistory(items, kept, before.historyLength));
  };
}

const decimals = computed({
  get: () => String(settings.value.decimals),
  set: (value: string) => {
    const picked = DECIMALS.find((option) => String(option) === value);
    if (picked !== undefined) choose({ decimals: picked });
  },
});
/** The history as long as the player picked. */
const recent = computed(() => history.value.slice(0, settings.value.historyLength));

/** The newest choice made here, so an older save that ends later doesn't put the panel back. */
let choices = 0;

/** Changes a toolbar choice and keeps it for every workspace; only what changed is saved, over the newest stored settings. */
function choose(change: Partial<Settings>): void {
  settings.value = { ...settings.value, ...change };
  savedAt.value = Date.now();
  const choice = ++choices;
  if (!sdk.value) return;
  void saveSettings(sdk.value, change)
    .then((stored) => {
      saveError.value = null;
      if (choice === choices) settings.value = stored;
    })
    .catch((reason: unknown) => {
      saveError.value = t("settingsError", { error: errorMessage(reason) });
    });
}

const comma = computed(() => decimalComma(locale()));
const shownError = computed(() => saveError.value ?? lists.value?.error.value ?? null);
const show = (text: string) => pretty(text, comma.value);
/** A result as it shows, with the decimal places and short form picked; the number itself keeps every digit. */
const showResult = (text: string) => show(rounded(text, settings.value.decimals, settings.value.short));
const keyLabel = (key: Key) => (key.key === "." && comma.value ? "," : key.label);

const outcome = computed(() => evaluate(entry.value.text, lookupValue.value));
/** A value in the sum was deleted. */
const missing = computed(() => !outcome.value.ok && outcome.value.reason === "missing");

/** The result so far, shown under the sum while typing. */
const preview = computed(() => {
  if (entry.value.fresh || !outcome.value.ok) return "";
  const result = format(outcome.value.value);
  return result === entry.value.text ? "" : result;
});

function key(name: string): void {
  problem.value = null;
  if (name === "=") return equals();
  if (name === "ans") return void (history.value[0] && use(history.value[0]));
  entry.value = press(entry.value, name);
}

/** The result as Copy writes it, or null while there is none. */
const copyable = computed(() => copyText(entry.value, comma.value, lookupValue.value));
/** The result as Save as… keeps it, or null while there is none. */
const savable = computed(() => (outcome.value.ok ? format(outcome.value.value) : null));

async function copy(): Promise<void> {
  const text = copyable.value;
  if (text === null) return;
  try {
    await copyToClipboard(text);
    copied.value = true;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => (copied.value = false), 1500);
  } catch {
    problem.value = t("copyError");
  }
}

function equals(): void {
  const text = entry.value.text;
  if (!text || entry.value.fresh) return;
  const worked = outcome.value;
  if (!worked.ok) {
    problem.value = t(`error.${worked.reason}`);
    return;
  }
  const result = format(worked.value);
  entry.value = { text: result, fresh: true };
  if (result !== text) save((items) => remember(items, { expression: text, result }, settings.value.historyLength));
}

function use(calculation: Calculation): void {
  problem.value = null;
  entry.value = insert(entry.value, calculation.result);
}

// ── History and values ───────────────────────────────────────────────

const save = (change: (items: Calculation[]) => Calculation[]) => lists.value?.changeHistory(change);
const saveValues = (change: (items: Value[]) => Value[]) => lists.value?.changeValues(change);

/** Saves the current result under a name, or renames a value, from the value dialog. */
function submitValue(name: string): void {
  const renaming = valueDialog.value?.renaming;
  valueDialog.value = null;
  if (renaming !== undefined) return saveValues((items) => renameValue(items, renaming, name) ?? items);
  const number = savable.value;
  if (number === null) return;
  saveValues((items) => saveValue(items, { name, value: number }) ?? items);
  tab.value = "values";
}

/** Offers Undo for a few seconds on a toast (undoable in the kit); Ctrl+Z takes back the newest one. */
function offerUndo(title: string, undo: () => boolean | void): void {
  const offer = undoable({ title, undo, onFinal: () => offers.delete(offer) });
  offers.add(offer);
}

// A deleted value hands the focus to the next one (or the one before, or the list); Undo gives it back.
const valuesList = ref<ComponentPublicInstance | null>(null);
const valuesFocus = useFocusRecovery(valuesList);

/** Deletes a value at once; Undo puts it back in its place, unless a value took its name meanwhile. */
function removeValue(name: string): void {
  const index = values.value.findIndex((item) => sameName(item.name, name));
  const value = values.value[index];
  if (!value) return;
  saveValues((items) => deleteValue(items, name));
  offerUndo(t("values.deleted", { name: value.name }), () => {
    if (!restoreValue(values.value, value, index)) return false;
    saveValues((items) => restoreValue(items, value, index) ?? items);
    valuesFocus.restore(value.name);
  });
}

/** Opens a dialog from the item menu once the menu has closed, so the dialog keeps the focus. */
const later = (open: () => void) => setTimeout(open, 120);

function tap(value: Value): void {
  problem.value = null;
  entry.value = reference(entry.value, value.name);
}

/** Clears the history at once; Undo brings it back below anything worked out since. */
function clearHistory(): void {
  const cleared = history.value;
  if (!cleared.length) return;
  save(() => []);
  offerUndo(t("history.cleared"), () => save((items) => restoreHistory(items, cleared, settings.value.historyLength)));
}

// ── Keyboard and paste ───────────────────────────────────────────────


function onKeydown(event: KeyboardEvent): void {
  if (dialogOpen.value) {
    // Esc closes an open list first; the keypad keys aren't for the settings.
    const inPopup = (event.target as Element | null)?.closest?.("[role=listbox], [role=menu]");
    if (event.key === "Escape" && !event.defaultPrevented && !inPopup) closeSettings();
    return;
  }
  if (meantElsewhere(event.target, event.defaultPrevented)) return;
  if (handleUndoKey(event)) return;
  const action = keyAction(event, {
    selection: !!window.getSelection()?.toString(),
    focusedControl: event.target instanceof HTMLElement && !!event.target.closest("button, [role='radio'], [role='tab']"),
  });
  if (!action) return;
  event.preventDefault();
  if (action.type === "copy") void copy();
  else key(action.name);
}

function onPaste(event: ClipboardEvent): void {
  if (dialogOpen.value || meantElsewhere(event.target, event.defaultPrevented)) return;
  const text = event.clipboardData?.getData("text") ?? "";
  if (!text) return;
  event.preventDefault();
  problem.value = null;
  for (const name of pasteKeys(text, comma.value)) entry.value = press(entry.value, name);
}

const cleanup: (() => void)[] = [];
/** The panel went while it was still connecting: what arrives after that is closed again, not kept. */
let unmounted = false;

onMounted(async () => {
  window.addEventListener("keydown", onKeydown);
  window.addEventListener("paste", onPaste);
  cleanup.push(
    () => window.removeEventListener("keydown", onKeydown),
    () => window.removeEventListener("paste", onPaste),
  );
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
    settings.value = parseSettings(await connected.storage.app.get(SETTINGS_KEY));
    // Back from hidden: a panel in another workspace may have changed the settings meanwhile.
    cleanup.push(
      connected.lifecycle.onResume(() => {
        const choice = choices;
        void connected.storage.app.get(SETTINGS_KEY).then(
          (raw) => void (choice === choices && (settings.value = parseSettings(raw))),
          () => undefined,
        );
      }),
    );
    const stored = await createListsStore(connected);
    if (unmounted) {
      void stored.dispose().catch(() => undefined);
      return;
    }
    cleanup.push(() => void stored.dispose().catch(() => undefined));
    lists.value = stored;
    cleanup.push(connected.panel.onDialogChange((open) => (dialogOpen.value = open)));
    const kept = await connected.panel.getState().catch(() => null);
    if (kept && typeof kept === "object" && !Array.isArray(kept)) {
      otherState = kept as Record<string, JsonValue>;
      if (otherState.tab === "values") tab.value = "values";
    }
    sdk.value = connected;
    await nextTick();
    // What shows first is in the page: Tavora shows the panel now instead of waiting a moment.
    void connected.panel.ready();
  } catch (reason) {
    error.value = errorMessage(reason);
  }
});

onBeforeUnmount(() => {
  unmounted = true;
  cleanup.forEach((fn) => fn());
  clearTimeout(copiedTimer);
  // The panel goes: what was deleted stays deleted.
  for (const offer of offers) offer.close();
});
</script>

<template>
  <p v-if="!sdk" class="text-muted-foreground p-4 text-sm" data-testid="status">
    {{ error ? t("connectError", { error }) : t("loading") }}
  </p>
  <SettingsDialog
    v-else-if="dialogOpen"
    page
    v-model:decimals="decimals"
    v-model:history-length="historyLength"
    :short="settings.short"
    :saved-at="savedAt"
    :reset="resetSettings"
    @update:short="(on: boolean) => choose({ short: on })"
    @close="closeSettings"
  />
  <div v-else class="@container flex h-full min-h-0 flex-col" data-testid="calculator-app">
    <Toolbar variant="bar" class="flex-none" :label="t('calc.toolbar')">
      <SegmentedControl v-model="mode" size="sm" :label="t('mode.label')" :options="modes" />
      <span class="flex-1" />
      <Toggle
        variant="ghost"
        size="sm"
        :model-value="settings.history"
        :label="t('history.show')"
        data-testid="toggle-history"
        @update:model-value="choose({ history: $event })"
      >
        <History />
      </Toggle>
      <Button variant="ghost" size="icon-sm" :aria-label="t('options.title')" :title="t('options.title')" data-testid="options" @click="openSettings">
        <SettingsIcon />
      </Button>
    </Toolbar>
      <SettingsDialog
        v-if="settingsOpen"
        v-model:decimals="decimals"
        v-model:history-length="historyLength"
        :short="settings.short"
        :saved-at="savedAt"
        :reset="resetSettings"
        @update:short="(on: boolean) => choose({ short: on })"
        @close="closeSettings"
      />
    <p v-if="shownError" class="text-destructive flex-none px-3 pt-1 text-xs">{{ shownError }}</p>
    <div
      class="flex min-h-0 flex-1 flex-col items-center gap-3 overflow-y-auto p-3 @min-[36rem]:flex-row @min-[36rem]:items-start @min-[36rem]:justify-center"
      data-testid="calculator-body"
    >
      <section class="flex w-full max-w-sm flex-[0_1_26rem] flex-col gap-2 @min-[36rem]:h-full @min-[36rem]:max-h-[26rem] @min-[36rem]:min-h-min @min-[36rem]:w-80 @min-[36rem]:flex-none">
        <div class="bg-muted/40 flex flex-none items-start gap-1 rounded-lg border px-3 py-2">
          <div class="min-w-0 flex-1 text-right">
            <p class="truncate font-mono text-3xl tabular-nums" role="group" :aria-label="t('calc.display')" data-testid="display">
              <template v-if="entry.text">
                <span
                  v-for="(segment, index) in segments(entry.fresh ? rounded(entry.text, settings.decimals, settings.short) : entry.text, comma)"
                  :key="index"
                  :class="segment.name !== undefined && (lookupValue(segment.name) === undefined ? 'text-destructive' : 'text-primary')"
                >{{ segment.text }}</span>
              </template>
              <template v-else>0</template>
            </p>
            <p
              class="h-5 truncate text-sm"
              :class="problem || missing ? 'text-destructive' : 'text-muted-foreground'"
              role="status"
              aria-live="polite"
              data-testid="preview"
            >
              {{ problem ?? (missing ? t("error.missing") : preview ? `= ${showResult(preview)}` : "") }}
            </p>
          </div>
          <div class="grid flex-none grid-cols-2">
            <Button
              variant="ghost"
              size="icon-sm"
              class="col-start-2"
              :aria-label="t('calc.back')"
              :title="t('calc.back')"
              :disabled="!entry.text"
              @click="key('back')"
            >
              <Delete />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              :aria-label="t('calc.saveAs')"
              :title="t('calc.saveAs')"
              :disabled="savable === null"
              data-testid="save-value"
              @click="valueDialog = {}"
            >
              <BookmarkPlus />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              :aria-label="t(copied ? 'calc.copied' : 'calc.copy')"
              :title="t(copied ? 'calc.copied' : 'calc.copy')"
              :disabled="copyable === null"
              data-testid="copy"
              @click="copy"
            >
              <Check v-if="copied" />
              <Copy v-else />
            </Button>
          </div>
        </div>
        <div class="grid flex-1 grid-cols-4 gap-1.5" :class="ROWS[keys.length]" data-testid="keypad" role="group" :aria-label="t('calc.keypad')">
          <Button
            v-for="item in keys"
            :key="item.key"
            :variant="VARIANT[item.kind]"
            class="h-auto py-0 text-lg"
            :class="item.kind === 'clear' && 'text-destructive hover:text-destructive'"
            :aria-label="item.name ? t(item.name) : undefined"
            :title="item.name ? t(item.name) : undefined"
            :data-testid="`key-${item.key}`"
            :disabled="item.key === 'ans' && !history.length"
            @click="key(item.key)"
          >
            {{ keyLabel(item) }}
          </Button>
        </div>
      </section>

      <section
        v-if="settings.history || values.length"
        class="flex min-h-40 w-full max-w-sm flex-1 flex-col @min-[36rem]:h-full @min-[36rem]:max-h-[26rem]"
        data-testid="history"
      >
        <Tabs v-model="shownTab" class="min-h-0 flex-1 gap-1">
          <div class="flex h-8 flex-none items-center gap-1 border-b">
            <TabsList class="border-b-0">
              <TabsTrigger v-if="settings.history" value="history" data-testid="tab-history">{{ t("history.title") }}</TabsTrigger>
              <TabsTrigger value="values" data-testid="tab-values">{{ t("values.title") }}</TabsTrigger>
            </TabsList>
            <span class="flex-1" />
            <Button
              v-if="shownTab === 'history' && history.length"
              variant="danger"
              size="icon-sm"
              :aria-label="t('history.clear')"
              :title="t('history.clear')"
              data-testid="clear-history"
              @click="clearHistory"
            >
              <Trash2 />
            </Button>
          </div>
          <TabsContent value="history" class="flex min-h-0 flex-col" data-testid="history-list">
            <p v-if="!history.length" class="text-muted-foreground py-2 text-sm">{{ t("history.empty") }}</p>
            <ol v-else class="min-h-0 flex-1 overflow-y-auto">
              <li v-for="(item, index) in recent" :key="`${index}:${item.expression}`">
                <ListRow class="py-1 text-right" :title="t('history.use', { result: showResult(item.result) })" data-testid="history-item" @click="use(item)">
                  <span class="text-muted-foreground block truncate font-mono text-sm">{{ show(item.expression) }} =</span>
                  <span class="block truncate font-mono text-lg tabular-nums" data-testid="history-result">{{ showResult(item.result) }}</span>
                </ListRow>
              </li>
            </ol>
          </TabsContent>
          <TabsContent ref="valuesList" value="values" class="flex min-h-0 flex-col" data-testid="values-list">
            <p v-if="!values.length" class="text-muted-foreground py-2 text-sm">{{ t("values.empty") }}</p>
            <ul v-else class="min-h-0 flex-1 overflow-y-auto">
              <li v-for="item in values" :key="item.name" class="flex items-center gap-1" :data-focus-row="item.name">
                <ListRow class="min-w-0 flex-1" :title="t('values.use', { name: item.name })" data-testid="value-item" @click="tap(item)">
                  <span class="text-primary">{{ item.name }}</span>
                  <template #trailing><span class="text-foreground max-w-40 truncate font-mono text-lg tabular-nums">{{ showResult(item.value) }}</span></template>
                </ListRow>
                <DropdownMenu>
                  <DropdownMenuTrigger as-child>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      class="text-muted-foreground flex-none"
                      :aria-label="t('values.more', { name: item.name })"
                      :title="t('values.more', { name: item.name })"
                      data-testid="value-menu"
                    >
                      <Ellipsis />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem data-testid="value-rename" @select="later(() => (valueDialog = { renaming: item.name }))">
                      <Pencil />
                      {{ t("values.rename") }}
                    </DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" data-testid="value-delete" @select="removeValue(item.name)">
                      <Trash2 />
                      {{ t("values.delete") }}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            </ul>
          </TabsContent>
        </Tabs>
      </section>
    </div>
    <ValueDialog
      v-if="valueDialog && (valueDialog.renaming !== undefined || savable !== null)"
      :values="values"
      :renaming="valueDialog.renaming"
      :shown="valueDialog.renaming === undefined && savable !== null ? showResult(savable) : undefined"
      @submit="submitValue"
      @cancel="valueDialog = null"
    />
  </div>
  <!-- Deleted values and a cleared history say so here, with Undo. -->
  <Toaster />
</template>
