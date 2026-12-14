<script setup lang="ts">
// The Overlay page (docs/features/overlay-setups.md): the setup dropdown and toolbar above, the canvas on the left (the
// game window's shape with a soft square grid and the game's picture dimmed under it), the Sources on the right. What is
// set for a frame (Show, Opacity, Move to) is in its menu, on the canvas and on its row in the Sources. The live pages and
// the layer that takes the mouse are separate native views over the canvas (main/overlay-canvas.ts); this page only tells
// the main process where the canvas is.
import { Camera, Image as ImageIcon, Layers, Redo2, Trash2, Undo2 } from "@lucide/vue";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { Notice } from "@tavora/official-ui/components/ui/notice";
import { SegmentedControl } from "@tavora/official-ui/components/ui/segmented-control";
import { Picker } from "@tavora/official-ui/components/ui/picker";
import { ProgressButton } from "@tavora/official-ui/components/ui/progress-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@tavora/official-ui/components/ui/select";
import { Toolbar } from "@tavora/official-ui/components/ui/toolbar";
import { Tooltip, useTooltip } from "@tavora/official-ui/components/tooltip";
import { GRID_SETTINGS, type GridSetting } from "../../shared/layout-math";
import { LAYOUT_ALL_GAMES, LAYOUT_EVERYWHERE, LAYOUT_OUTSIDE_GAMES } from "../../shared/layout-view";
import { act, deleteWithUndo, state } from "../host";
import { t } from "../i18n";
import HeaderTools from "../components/workspace/HeaderTools.vue";
import OverlayCopied from "../components/layout/OverlayCopied.vue";
import OverlayCopy from "../components/layout/OverlayCopy.vue";
import OverlayKeyLine from "../components/layout/OverlayKeyLine.vue";
import OverlayPreviewAs from "../components/layout/OverlayPreviewAs.vue";
import { selectLook } from "../components/layout/select-look";
import OverlaySources from "../components/layout/OverlaySources.vue";
import { send, stills, useLayoutKeys, view } from "../components/layout/layout-state";
import { watchRemovals } from "../components/layout/removal-undo";
import { keyshortcuts } from "../shortcuts";

useLayoutKeys();

// Each remove gets a toast with Undo; leaving the page ends them.
const removals = watchRemovals({ view, send, title: (count) => t("overlays.layout.removed", { count }) });
onBeforeUnmount(() => removals.stop());

/** Where the game's picture is served from (main/layout-pictures.ts; the folder is one of the host UI's image folders). */
const PICTURE_ORIGIN = "tavora-host://app/";

const area = ref<HTMLElement>();
const canvas = ref<HTMLElement>();
const room = ref({ width: 0, height: 0 });

/** The canvas fits the room it has, whole, in the game window's shape. */
const size = computed(() => {
  const current = view.value;
  if (!current || room.value.width <= 0 || room.value.height <= 0) return { width: 0, height: 0, scale: 1 };
  const scale = Math.min(room.value.width / current.canvas.width, room.value.height / current.canvas.height);
  return { width: Math.max(1, Math.floor(current.canvas.width * scale)), height: Math.max(1, Math.floor(current.canvas.height * scale)), scale };
});

const gridStyle = computed(() => {
  const current = view.value;
  const cell = current ? current.cell * size.value.scale : 0;
  if (!current || cell < 4) return {};
  const line = "color-mix(in srgb, var(--foreground) 9%, transparent)";
  return {
    backgroundImage: `linear-gradient(to right, ${line} 1px, transparent 1px), linear-gradient(to bottom, ${line} 1px, transparent 1px)`,
    backgroundSize: `${cell}px ${cell}px`,
  };
});

// Tell the main process where the canvas is, so the live pages and the layer sit exactly on it.
let sent = "";
function report() {
  const box = canvas.value?.getBoundingClientRect();
  const bounds = box && box.width > 0 && box.height > 0 ? { x: Math.round(box.left), y: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) } : null;
  const text = JSON.stringify(bounds);
  if (text === sent) return;
  sent = text;
  send({ type: "bounds", bounds });
}

let observer: ResizeObserver | undefined;
let covering: MutationObserver | undefined;
let covered = false;
function measure() {
  const box = area.value;
  if (box) room.value = { width: Math.max(0, box.clientWidth - 32), height: Math.max(0, box.clientHeight - 32) };
}

/**
 * While a list, a menu or a dialog is open over the page, the live pages step aside: they would be drawn over it. The main
 * process first sends still pictures of them (layout-state.ts), so nothing on the canvas changes.
 */
function lookForCover() {
  const now = document.querySelector("[data-reka-popper-content-wrapper], [role=dialog], [role=listbox], [role=menu]") !== null;
  if (now === covered) return;
  covered = now;
  send({ type: "cover", covered: now });
}

const stillStyle = (bounds: { x: number; y: number; width: number; height: number }) => ({ left: `${bounds.x}px`, top: `${bounds.y}px`, width: `${bounds.width}px`, height: `${bounds.height}px` });

onMounted(() => {
  observer = new ResizeObserver(() => {
    measure();
    requestAnimationFrame(report);
  });
  // The area is drawn once the first view has arrived, so it is watched from then on.
  watch(
    area,
    (box) => {
      observer?.disconnect();
      if (!box) return;
      observer?.observe(box);
      measure();
    },
    { immediate: true, flush: "post" },
  );
  covering = new MutationObserver(() => requestAnimationFrame(lookForCover));
  covering.observe(document.body, { childList: true });
  addEventListener("resize", report);
  void nextTick(() => requestAnimationFrame(lookForCover));
});
onBeforeUnmount(() => {
  observer?.disconnect();
  covering?.disconnect();
  removeEventListener("resize", report);
  // Whatever was open over the page goes with it.
  if (covered) send({ type: "cover", covered: false });
  send({ type: "bounds", bounds: null });
});
// The canvas moves when its size does, and the first view brings it.
watch([size, () => view.value?.gameId], () => requestAnimationFrame(report), { flush: "post" });

const isGame = computed(() => !!view.value && view.value.gameId !== LAYOUT_EVERYWHERE && view.value.gameId !== LAYOUT_OUTSIDE_GAMES && view.value.gameId !== LAYOUT_ALL_GAMES);
const setup = computed({
  get: () => view.value?.gameId ?? "",
  set: (value: string) => send({ type: "game", gameId: value }),
});
/** The setups as the list shows them: Everywhere, Outside games and All games say what they are for under their name, a game in a tooltip. */
function setupDescription(id: string): string | undefined {
  if (id === LAYOUT_EVERYWHERE) return t("overlays.layout.setup.everywhere");
  if (id === LAYOUT_OUTSIDE_GAMES) return t("overlays.layout.setup.outside");
  if (id === LAYOUT_ALL_GAMES) return t("overlays.layout.setup.all");
  return undefined;
}
const setupOptions = computed(() => (view.value?.games ?? []).map((item) => ({ value: item.id, label: item.name, description: setupDescription(item.id) })));
const setupTip = useTooltip<string>({ side: "right" });
/** A press on "Overlay for" opens the list, as for the Pickers: a Select on its own would only take the focus. */
const setupOpen = ref(false);
function showSetupList(open: boolean) {
  setupOpen.value = open;
  setupTip.hide();
}
const setupName = computed(() => view.value?.games.find((item) => item.id === view.value?.gameId)?.name ?? "");

/** The background picture goes at once; Undo on the toast puts it back. */
function removePicture() {
  void deleteWithUndo({ type: "remove-overlay-picture" }, t("overlays.layout.pictureRemoved"));
}

/**
 * Delete a game's overlay: it goes at once with its frames, and a toast offers Undo (the page's Ctrl+Z stays its own history
 * and never takes it back). The page falls back to All games, which then shows over the game; Undo brings the overlay
 * back as it was, and shows it again when the page is still where the delete left it. Everywhere, Outside games and All games have no button.
 */
function deleteSetup() {
  const current = view.value;
  if (!current || !isGame.value) return;
  const id = current.gameId;
  void deleteWithUndo({ type: "remove-game-setup", workspaceId: id }, t("overlays.layout.setupDeleted", { game: setupName.value }), () => {
    if (view.value?.gameId === LAYOUT_ALL_GAMES) send({ type: "game", gameId: id });
  });
}
const grid = computed({
  get: () => view.value?.grid ?? "normal",
  set: (value: GridSetting) => send({ type: "grid", grid: value }),
});
const gridOptions = computed(() => GRID_SETTINGS.map((value) => ({ value, label: t(`overlays.layout.grid.${value}`) })));
const pictureHint = computed(() => (view.value?.canTakePicture ? null : view.value?.pictureHint === "switch" ? t("overlays.layout.switchToGame") : t("overlays.layout.noGame")));
const previewChoice = computed({
  get: () => view.value?.preview.choice ?? "default",
  set: (choice: string) => send({ type: "preview", choice }),
});
const picture = computed(() => (view.value?.picture ? `${PICTURE_ORIGIN}${view.value.picture}` : null));
/**
 * What overlays do when you alt-tab out of the game: Settings > Overlays & Streaming's "Overlays on alt-tab", here where it
 * is noticed. One setting for every overlay, not this setup's own.
 */
const stay = computed({
  get: () => (state.value?.gameOverlays.stay ? "stay" : "hide"),
  set: (value: string) => void act({ type: "set-overlays-stay", enabled: value === "stay" }),
});
const stayOptions = computed(() => [
  { value: "stay", label: t("overlays.layout.stay.on") },
  { value: "hide", label: t("overlays.layout.stay.off") },
]);
const stayDetails = computed<Record<string, string>>(() => ({ stay: t("overlays.layout.stay.onDetails"), hide: t("overlays.layout.stay.offDetails") }));
</script>

<template>
  <main class="flex h-full min-w-0 flex-col" data-testid="overlay-page">
    <!-- pl-6 leaves room for the rail's round expand button, which hangs over the rail's edge. -->
    <header class="app-drag flex h-14 flex-none items-center gap-3 pr-[calc(100vw-env(titlebar-area-x,0px)-env(titlebar-area-width,100vw)+0.5rem)] pl-6">
      <span class="bg-secondary flex size-8 flex-none items-center justify-center rounded-lg" aria-hidden="true"><Layers class="size-5" /></span>
      <h1 class="max-w-72 min-w-0 truncate text-lg font-semibold">{{ t("overlays.button.open") }}</h1>
      <span class="ml-auto" />
      <HeaderTools on-overlay />
    </header>
    <div v-if="view" class="flex min-h-0 flex-1 gap-2 px-2 pb-2" :class="{ 'flex-row-reverse': state?.gameOverlays.sidebar === 'left' }" data-testid="overlay-body">
      <section class="bg-card flex min-w-0 flex-1 flex-col rounded-lg border">
        <Toolbar variant="bar" wrap class="gap-x-4 gap-y-2 rounded-t-lg px-3 py-2" :label="t('overlays.layout.toolbarLabel')">
          <div class="flex items-center gap-1">
            <label class="flex items-center gap-2 text-sm">
              <span class="text-muted-foreground" @click.prevent="showSetupList(true)">{{ t("overlays.layout.setup") }}</span>
              <!-- A Select for its description rows, dressed like the Pickers beside it. -->
              <Select v-model="setup" :open="setupOpen" @update:open="showSetupList">
                <SelectTrigger
                  :class="selectLook"
                  :aria-label="t('overlays.layout.setup')"
                  data-testid="layout-game"
                >
                  <!-- Every name sits in the same cell, hidden but for the picked one, so the button keeps one width (as a Picker). -->
                  <template #value>
                    <span class="grid min-w-0">
                      <span v-for="item in setupOptions" :key="item.value" class="invisible col-start-1 row-start-1 truncate" aria-hidden="true">{{ item.label }}</span>
                      <SelectValue class="col-start-1 row-start-1" />
                    </span>
                  </template>
                </SelectTrigger>
                <SelectContent align="start" :side-offset="2" :collision-padding="8" class="shadow-elevation-3 max-w-96 min-w-92 rounded-lg" data-testid="layout-game-menu">
                  <SelectItem
                    v-for="item in setupOptions"
                    :key="item.value"
                    :value="item.value"
                    :description="item.description"
                    :aria-description="item.description"
                    class="[&>span]:min-w-0"
                    v-bind="item.description ? {} : setupTip.on(t('overlays.layout.setup.game', { game: item.label }))"
                    :data-testid="`layout-game-option-${item.value}`"
                  >
                    <span class="block truncate">{{ item.label }}</span>
                  </SelectItem>
                </SelectContent>
              </Select>
              <Tooltip v-bind="setupTip.props" compact :description="setupTip.content ?? undefined" />
            </label>
            <!-- Only a game's own overlay can go; Everywhere, Outside games and All games always exist. -->
            <Button v-if="isGame" variant="danger" size="icon-sm" :aria-label="t('overlays.layout.deleteSetup', { game: setupName })" :title="t('overlays.layout.deleteSetup', { game: setupName })" data-testid="layout-delete-setup" @click="deleteSetup"><Trash2 /></Button>
          </div>
          <OverlayCopy />
          <div class="flex items-center gap-2 text-sm">
            <span class="text-muted-foreground">{{ t("overlays.layout.grid") }}</span>
            <SegmentedControl v-model="grid" :options="gridOptions" :label="t('overlays.layout.grid')" />
          </div>
          <OverlayPreviewAs v-model="previewChoice" :options="view.preview.options" />
          <div class="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" :disabled="!view.canUndo" :aria-label="t('overlays.layout.undo')" :title="t('overlays.layout.undo')" :aria-keyshortcuts="keyshortcuts('layout.undo')" data-testid="layout-undo" @click="send({ type: 'undo' })"><Undo2 /></Button>
            <Button variant="ghost" size="icon-sm" :disabled="!view.canRedo" :aria-label="t('overlays.layout.redo')" :title="t('overlays.layout.redo')" :aria-keyshortcuts="keyshortcuts('layout.redo')" data-testid="layout-redo" @click="send({ type: 'redo' })"><Redo2 /></Button>
          </div>
          <div class="ml-auto flex flex-wrap items-center gap-2">
            <label class="flex items-center gap-2 text-sm">
              <span class="text-muted-foreground">{{ t("overlays.layout.stay") }}</span>
              <!-- The choice says what happens; its title says when they go, or, while overlays are off, why it is off. -->
              <Picker
                v-model="stay"
                :options="stayOptions"
                :label="t('overlays.layout.stayLabel')"
                :disabled="!state?.gameOverlays.enabled"
                :title="state?.gameOverlays.enabled ? stayDetails[stay] : t('overlays.stayOff')"
                testid="layout-stay"
              />
            </label>
            <!-- Off, it still shows why: a disabled button with a title keeps its hint (see the kit's Button). Everywhere, Outside games and All games have no one window to take. -->
            <!-- Busy from the click until the main process has kept the picture or failed (the picture itself shows, so no "done" is kept).
                 A failure leaves a notice (a success clears it), so the failed label, which a screen reader hears when busy ends in idle, is given only then. -->
            <ProgressButton
              v-if="isGame"
              variant="ghost"
              size="sm"
              :status="view.pictureStatus === 'taking' ? 'busy' : 'idle'"
              :busy-label="t('overlays.layout.takingPicture')"
              :done-label="t('overlays.layout.takePicture')"
              :failed-label="view.notice ? t('overlays.layout.pictureFailedShort') : undefined"
              :disabled="!view.canTakePicture && view.pictureStatus !== 'taking'"
              :title="pictureHint ?? undefined"
              :aria-description="pictureHint ?? undefined"
              data-testid="layout-take-picture"
              @click="send({ type: 'take-picture' })"
              ><Camera />{{ t("overlays.layout.takePicture") }}</ProgressButton
            >
            <Button variant="ghost" size="sm" data-testid="layout-choose-picture" @click="send({ type: 'choose-picture' })"><ImageIcon />{{ t("overlays.layout.choosePicture") }}</Button>
            <Button v-if="view.picture" variant="danger" size="sm" data-testid="layout-remove-picture" @click="removePicture"><Trash2 />{{ t("overlays.layout.removePicture") }}</Button>
          </div>
        </Toolbar>
        <div v-if="view.notice || view.copied || !view.enabled" class="flex flex-col gap-2 border-b px-3 py-2">
          <OverlayCopied />
          <Notice v-if="view.notice" variant="warning" data-testid="layout-notice">
            {{ view.notice }}
            <template #action><Button variant="ghost" size="xs" @click="send({ type: 'dismiss-notice' })">{{ t("common.close") }}</Button></template>
          </Notice>
          <Notice v-if="!view.enabled" variant="info" data-testid="layout-off">{{ t("overlays.layout.off") }}</Notice>
        </div>
        <div ref="area" class="relative min-h-0 min-w-0 flex-1 overflow-hidden">
          <div
            ref="canvas"
            class="bg-muted absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-sm shadow-elevation-1 ring-1"
            :style="{ width: `${size.width}px`, height: `${size.height}px`, ...gridStyle }"
            role="img"
            :aria-label="t('overlays.layout.canvas')"
            data-testid="layout-canvas"
          >
            <img v-if="picture" :src="picture" alt="" class="pointer-events-none absolute inset-0 size-full object-contain opacity-40" data-testid="layout-picture" />
          </div>
          <p v-if="isGame && !view.seen" class="text-muted-foreground absolute right-4 bottom-1 left-4 truncate text-center text-xs">{{ t("overlays.layout.unseen") }}</p>
          <p v-else-if="!view.picture" class="text-muted-foreground absolute right-4 bottom-1 left-4 truncate text-center text-xs" data-testid="layout-picture-hint">{{ t("overlays.layout.pictureHint") }}</p>
        </div>
        <OverlayKeyLine />
      </section>
      <aside class="flex w-[22rem] flex-none flex-col gap-2" :aria-label="setupName">
        <OverlaySources />
      </aside>
    </div>
    <div class="pointer-events-none fixed inset-0 z-10" aria-hidden="true" data-testid="layout-stills">
      <img v-for="still in stills.items" :key="still.id" :src="still.url" alt="" class="absolute" :style="stillStyle(still.bounds)" />
      <img v-if="stills.layer" :src="stills.layer.url" alt="" class="absolute" :style="stillStyle(stills.layer.bounds)" />
    </div>
  </main>
</template>
