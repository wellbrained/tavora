<script setup lang="ts">
// Tavora's hotkey dialog (HostViewState.hotkeyRequest), opened by a module's hotkeys.set: the user presses the keys
// for one action. Tavora draws it and catches the keys, never the module, which only hears that the action fired.
// The main process lets every hotkey go while it is open, so keys set already can be caught here too.
// A key another app holds as a hotkey never reaches this window (Windows keeps it from every other window), so the
// dialog says so instead of staying silent: a hint when only modifiers came through, a quiet line when nothing does.
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { Keyboard, Trash2 } from "@lucide/vue";
import { Kbd } from "@tavora/official-ui/components/ui/kbd";
import { Notice } from "@tavora/official-ui/components/ui/notice";
import { createModifierWatch, hotkeyFromInput, hotkeyKeys, type Modifier } from "../../shared/hotkey-keys";
import { intlLocale } from "../../shared/i18n-core";
import { act, state } from "../host";
import { language, t } from "../i18n";
import ModalDialog from "./ModalDialog.vue";

/** How long the dialog waits for any key before it says a key may be taken. */
const IDLE_MS = 5000;

const request = computed(() => state.value?.hotkeyRequest ?? null);
const mac = navigator.platform.startsWith("Mac");

/** The keys pressed last, waiting for Save. */
const picked = ref<string | null>(null);
/** Why the keys pressed last can't be a hotkey (said here, before Save). */
const problem = ref<string | null>(null);
/** The keys sent with the last Save: the host's error is about these, so it hides once other keys are picked. */
const sent = ref<string | null>(null);
/** The modifiers that were pressed and let go with no other key coming through; cleared by the next real key. */
const modifiersOnly = ref<Modifier[] | null>(null);
/** No key has come in for a while since the dialog opened. */
const idle = ref(false);
const modifiers = createModifierWatch();
let gotKey = false;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

function waitForKey() {
  clearTimeout(idleTimer);
  gotKey = false;
  idle.value = false;
  idleTimer = setTimeout(() => {
    if (!gotKey) idle.value = true;
  }, IDLE_MS);
}

watch(
  () => request.value?.id,
  () => {
    picked.value = null;
    problem.value = null;
    sent.value = null;
    modifiersOnly.value = null;
    modifiers.reset();
    waitForKey();
  },
);

function onKey(event: KeyboardEvent) {
  if (!request.value || event.repeat) return;
  gotKey = true;
  idle.value = false;
  modifiers.down(event.code);
  // Escape closes, Tab moves between the buttons; neither can be a hotkey here.
  if (event.code === "Escape" || (event.code === "Tab" && !event.ctrlKey && !event.altKey && !event.metaKey)) return;
  if (event.code === "Enter" && picked.value) return;
  // Enter and Space press the button they are on (Remove, Cancel), whatever was picked.
  if ((event.code === "Enter" || event.code === "Space") && !event.ctrlKey && !event.altKey && !event.metaKey && event.target instanceof Element && event.target.closest("button")) return;
  event.preventDefault();
  event.stopPropagation();
  const result = hotkeyFromInput(event);
  if ("accelerator" in result) {
    picked.value = result.accelerator;
    problem.value = null;
  } else if (result.problem !== "modifier-only") {
    picked.value = null;
    problem.value = t(result.problem === "needs-modifier" ? "hotkey.needsModifier" : "hotkey.unsupported");
  }
  if ("accelerator" in result || result.problem !== "modifier-only") modifiersOnly.value = null;
}

function onKeyUp(event: KeyboardEvent) {
  if (!request.value) return;
  const only = modifiers.up(event.code);
  if (only) modifiersOnly.value = only;
}

onMounted(() => {
  addEventListener("keydown", onKey, true);
  addEventListener("keyup", onKeyUp, true);
  addEventListener("blur", modifiers.reset);
  waitForKey();
});
onBeforeUnmount(() => {
  removeEventListener("keydown", onKey, true);
  removeEventListener("keyup", onKeyUp, true);
  removeEventListener("blur", modifiers.reset);
  clearTimeout(idleTimer);
});

const KEY_NAMES = { Ctrl: "hotkey.key.ctrl", Alt: "hotkey.key.alt", Shift: "hotkey.key.shift", Super: "hotkey.key.super" } as const;
const modifierNames = computed(() =>
  new Intl.ListFormat(intlLocale(language.value), { type: "conjunction" }).format((modifiersOnly.value ?? []).map((modifier) => t(KEY_NAMES[modifier]))),
);

const shown = computed(() => picked.value ?? request.value?.current ?? null);
const error = computed(() => problem.value ?? (picked.value === sent.value ? request.value?.error : null) ?? null);

function answer(choice: "set" | "remove" | "cancel") {
  const asked = request.value;
  if (!asked) return;
  if (choice === "set" && picked.value) {
    sent.value = picked.value;
    void act({ type: "hotkey-answer", id: asked.id, choice, accelerator: picked.value });
  } else if (choice !== "set") void act({ type: "hotkey-answer", id: asked.id, choice });
}
</script>

<template>
  <ModalDialog
    v-if="request"
    :key="request.id"
    :title="t('hotkey.title', { action: request.actionName })"
    :description="t('hotkey.for', { label: request.label, module: request.moduleName })"
    testid="hotkey-dialog"
    :icon="Keyboard"
    @close="answer('cancel')"
  >
    <div class="bg-muted flex min-h-20 flex-col items-center justify-center gap-2 rounded-lg px-4 py-4 text-center" aria-live="polite" data-testid="hotkey-keys">
      <span v-if="shown" class="flex flex-wrap items-center justify-center gap-1">
        <Kbd v-for="key in hotkeyKeys(shown, mac)" :key="key" class="bg-background min-w-9 rounded-md px-2 py-1 text-sm">{{ key }}</Kbd>
      </span>
      <span v-else class="text-muted-foreground text-sm">{{ t("hotkey.press") }}</span>
      <span v-if="shown && !picked" class="text-muted-foreground text-xs">{{ t("hotkey.now") }}</span>
      <span v-if="idle && !picked" class="text-muted-foreground text-xs" data-testid="hotkey-idle">{{ t("hotkey.idle") }}</span>
    </div>
    <Notice v-if="modifiersOnly" variant="info" data-testid="hotkey-modifiers-only">{{ t("hotkey.swallowed", { keys: modifierNames }) }}</Notice>
    <p class="text-muted-foreground text-sm">{{ t("hotkey.hint") }}</p>
    <p v-if="request.streamDeck" class="text-muted-foreground text-sm" data-testid="hotkey-stream-deck">{{ t("hotkey.streamDeck") }}</p>
    <p v-if="error" class="text-destructive text-sm" role="alert" data-testid="hotkey-error">{{ error }}</p>
    <DialogFooter>
      <DialogButton v-if="request.current" type="button" variant="danger" :icon="Trash2" class="mr-auto" data-testid="hotkey-remove" @click="answer('remove')">{{ t("hotkey.remove") }}</DialogButton>
      <DialogButton type="button" close variant="ghost" data-testid="hotkey-cancel" @click="answer('cancel')">{{ t("common.cancel") }}</DialogButton>
      <DialogButton type="button" :disabled="!picked" data-testid="hotkey-save" @click="answer('set')">{{ t("hotkey.save") }}</DialogButton>
    </DialogFooter>
  </ModalDialog>
</template>
