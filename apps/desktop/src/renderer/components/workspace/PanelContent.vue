<script setup lang="ts">
// Stands where a module panel's native view is drawn. The view covers it,
// so this only shows while the view is hidden: a still image of the module
// during menus and drags, or the module's name and state. A Browser panel
// also gets its toolbar here, above the page, and its start and error pages.
// A module whose update asks for more gets a bar above its view to review it, and so does one whose
// catalog update waits for the user's yes because it asks for more (the panel keeps running the
// installed version until then).
// A panel that is over the game right now (the in-game layer is open) leaves a quiet note in its slot (game-overlay-window.ts).
// A panel whose type the module no longer offers says so, with Remove and the
// module's other panel types (the decision log, named panels round 4).
// A panel of Discord or AI Usage, which left Tavora for the catalog, offers to install it. While Discord voice is paused
// (shared/discord-voice.ts) a Discord panel only says so, installed or not; closing its tab closes it as usual.
// A panel whose module asks for access first shows the question as its content, or waits while another of its panels
// asks (decision of 2026-10-28; main/host.ts questionOf). Tavora's question before a module's leaderboard results go
// public shows the same way, in the panel that asked (LeaderboardQuestion.vue).
import type { IDockviewPanelProps } from "dockview-vue";
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { ProgressButton } from "@tavora/official-ui/components/ui/progress-button";
import { ShieldAlert, Trash2 } from "@lucide/vue";
import { useTask } from "@tavora/official-ui/use-task";
import { act, dialog, frozen, installProgress, needsGrant, showToast, state, type GrantRequest } from "../../host";
import { t } from "../../i18n";
import GrantDialog from "../GrantDialog.vue";
import LeaderboardQuestion from "../LeaderboardQuestion.vue";
import BrowserToolbar from "./BrowserToolbar.vue";
import CampfireLoader from "./CampfireLoader.vue";
import { inwardStart, onScreen } from "../../../shared/panel-edges";
import { DOCK } from "./dock-context";

const props = defineProps<{ params: IDockviewPanelProps }>();
const dock = inject(DOCK)!;
const id = props.params.api.id;
const element = ref<HTMLElement | null>(null);
const panel = computed(() => state.value?.panels.find((item) => item.instanceId === id));
const image = computed(() => frozen.value[id] ?? null);
const module = computed(() => state.value?.modules.find((item) => item.id === panel.value?.moduleId));
/** A running panel whose module asks for more after an update (it keeps what was granted): the bar offers a review. */
const reviewNeeded = computed(() => module.value !== undefined && !panel.value?.question && !panel.value?.paused && needsGrant(module.value));
/** The leaderboards question this panel asked for (leaderboards.show). */
const leaderboardQuestion = computed(() => {
  const pending = state.value?.pendingLeaderboard;
  return pending && pending.instanceId === id ? pending : null;
});
/**
 * The question this panel shows: what its module asks for on request now, or the access it still needs. The same
 * question stays the same object while the state changes around it: the dialog takes a new object for a new question
 * (it starts over and drops an answer on its way, such as the folder step after Allow).
 */
let shownQuestion: GrantRequest | null = null;
const question = computed<GrantRequest | null>(() => {
  if (panel.value?.question !== "ask" || leaderboardQuestion.value) return (shownQuestion = null);
  const pending = state.value?.pendingConnector;
  const next: GrantRequest =
    pending && pending.moduleId === panel.value.moduleId
      ? { kind: "grant", moduleId: pending.moduleId, slot: null, review: true, onRequest: { id: pending.id, connectors: [...pending.connectors] } }
      : { kind: "grant", moduleId: panel.value.moduleId, slot: null, review: false };
  return (shownQuestion = shownQuestion && sameQuestion(shownQuestion, next) ? shownQuestion : next);
});

function sameQuestion(a: GrantRequest, b: GrantRequest): boolean {
  return a.moduleId === b.moduleId && a.onRequest?.id === b.onRequest?.id && a.onRequest?.connectors.join() === b.onRequest?.connectors.join();
}
const updateWaiting = computed(() => (panel.value?.paused ? null : (module.value?.update ?? null)));

// Discord and AI Usage left Tavora for the catalog: their panels install them from there with one press.
// The install always ends, so the button can be pressed again; a throw says so (a refusal `act` says itself).
const installer = useTask();
const installing = installer.busy;
async function installMoved() {
  if (!panel.value) return;
  const moduleId = panel.value.moduleId;
  await installer.run(() => act({ type: "install-catalog-module", moduleId }));
  if (installer.error.value) showToast(t("error.generic"));
}

// The still image is shown at the size it was taken (its pixels over the
// screen's pixel ratio), so resizing a split crops or reveals it instead of
// stretching it.
const imageBox = ref<{ left: number; top: number; width: number; height: number } | null>(null);
// It sits on the screen pixels the view drew on: with display scaling the slot's edges have fractions, while the view's
// are rounded inwards to whole pixels and then onto the screen's (shared/panel-edges.ts). Anywhere else the content
// would jump a pixel as the picture comes and goes.
const viewEdge = (slotEdge: number) => onScreen(inwardStart(slotEdge), devicePixelRatio) - slotEdge;
function onImageLoad(event: Event) {
  const img = event.target as HTMLImageElement;
  const slot = element.value?.getBoundingClientRect();
  imageBox.value = {
    left: slot ? viewEdge(slot.left) : 0,
    top: slot ? viewEdge(slot.top) : 0,
    width: img.naturalWidth / devicePixelRatio,
    height: img.naturalHeight / devicePixelRatio,
  };
}
watch(image, () => (imageBox.value = null));

onMounted(() => dock.register(id, element.value!));
onBeforeUnmount(() => dock.unregister(id, element.value!));
</script>

<template>
  <div class="panel-body flex size-full flex-col">
  <BrowserToolbar v-if="panel?.browser" :instance-id="id" :browser="panel.browser" />
  <div
    v-if="panel && updateWaiting"
    class="bg-info/10 flex flex-none items-center gap-2 border-b px-3 py-1.5 text-sm"
    role="status"
    :data-testid="`update-review-${id}`"
  >
    <ShieldAlert class="text-info size-4 flex-none" aria-hidden="true" />
    <span class="min-w-0 flex-1 truncate">{{ t("grant.updateBar", { name: panel.name, version: updateWaiting.version }) }}</span>
    <Button
      size="sm"
      variant="outline"
      class="h-7"
      :data-testid="`update-review-open-${id}`"
      @click="dialog = { kind: 'grant', moduleId: panel.moduleId, slot: null, review: true, update: true }"
    >
      {{ t("grant.review") }}
    </Button>
  </div>
  <div
    v-else-if="panel && reviewNeeded"
    class="bg-warning/10 flex flex-none items-center gap-2 border-b px-3 py-1.5 text-sm"
    role="status"
    :data-testid="`grant-review-${id}`"
  >
    <ShieldAlert class="text-warning size-4 flex-none" aria-hidden="true" />
    <span class="min-w-0 flex-1 truncate">{{ t("grant.reviewBar", { name: panel.name }) }}</span>
    <Button size="sm" variant="outline" class="h-7" :data-testid="`grant-review-open-${id}`" @click="dialog = { kind: 'grant', moduleId: panel.moduleId, slot: null, review: true }">
      {{ t("grant.review") }}
    </Button>
  </div>
  <div ref="element" class="relative min-h-0 w-full flex-1 overflow-hidden" :data-testid="`panel-content-${id}`">
    <div v-if="leaderboardQuestion" :key="`leaderboard-${leaderboardQuestion.id}`" class="flex size-full justify-center overflow-y-auto p-6" :data-testid="`panel-question-${id}`">
      <LeaderboardQuestion :question="leaderboardQuestion" class="my-auto" />
    </div>
    <div v-else-if="question" :key="question.onRequest?.id ?? 'access'" class="flex size-full justify-center overflow-y-auto p-6" :data-testid="`panel-question-${id}`">
      <GrantDialog in-panel :request="question" class="my-auto" />
    </div>
    <p v-else-if="panel?.question === 'wait'" class="text-muted-foreground flex size-full items-center justify-center p-4 text-center text-sm" :data-testid="`panel-question-wait-${id}`">
      {{ t("grant.waiting") }}
    </p>
    <div
      v-else-if="panel?.overGame"
      class="text-muted-foreground flex size-full flex-col items-center justify-center gap-3 p-4 text-center text-sm"
      :data-testid="`panel-over-game-${id}`"
    >
      <p>{{ t("panel.overGame") }}</p>
    </div>
    <!-- A new element for each picture, decoded before it is painted, so Chromium says when it is on screen (host.ts). -->
    <img
      v-else-if="image"
      :key="image.gen"
      :src="image.url"
      v-bind="{ elementtiming: `frozen:${id}` }"
      decoding="sync"
      alt=""
      class="absolute top-0 left-0 max-w-none"
      :style="
        imageBox
          ? { left: `${imageBox.left}px`, top: `${imageBox.top}px`, width: `${imageBox.width}px`, height: `${imageBox.height}px` }
          : { width: '100%', height: '100%' }
      "
      draggable="false"
      @load="onImageLoad"
    />
    <div
      v-else-if="panel?.status === 'unavailable'"
      class="flex size-full flex-col items-center justify-center gap-3 overflow-y-auto p-4 text-center"
      :data-testid="`panel-type-gone-${id}`"
    >
      <template v-if="panel.paused">
        <p class="font-medium" :data-testid="`panel-paused-${id}`">{{ t("panel.discordPaused") }}</p>
        <p class="text-muted-foreground max-w-sm text-sm">{{ t("panel.discordPausedText") }}</p>
      </template>
      <template v-else-if="panel.moved">
        <p class="max-w-sm text-sm" :data-testid="`panel-module-moved-${id}`">{{ t("panel.moved", { module: panel.name }) }}</p>
        <p v-if="!state?.library.onlineSearch" class="text-muted-foreground max-w-sm text-sm">{{ t("panel.movedOffline") }}</p>
        <!-- The panel turns into the module once it is in, so this button never gets to say it is done. -->
        <ProgressButton v-else size="sm" :status="installing ? 'busy' : 'idle'" :progress="installProgress[panel.moduleId] ?? null" :busy-label="t('catalog.installing')" :done-label="t('catalog.installed')" :failed-label="t('catalog.installFailed')" data-testid="install-moved-module" @click="installMoved()">
          {{ t("catalog.install") }}
        </ProgressButton>
      </template>
      <p v-else-if="!module" class="max-w-sm text-sm" :data-testid="`panel-module-waiting-${id}`">{{ t("panel.moduleWaiting", { module: panel.name }) }}</p>
      <p v-else class="max-w-sm text-sm">{{ t("panel.typeGone", { module: module.name, type: panel.name }) }}</p>
      <template v-if="!panel.paused && module?.panels.length">
        <p class="text-muted-foreground text-sm">{{ t("panel.typeGoneChoose", { module: module.name }) }}</p>
        <div class="flex max-w-md flex-wrap justify-center gap-2">
          <Button
            v-for="type in module.panels"
            :key="type.id"
            size="sm"
            variant="outline"
            :data-testid="`choose-panel-type-${type.id}`"
            @click="act({ type: 'choose-panel-type', instanceId: id, panelType: type.id })"
          >
            {{ type.name }}
          </Button>
        </div>
      </template>
      <Button v-if="!panel.paused" size="sm" variant="danger" data-testid="remove-unavailable-panel" @click="act({ type: 'close-panel', instanceId: id })"><Trash2 />{{ t("panel.remove") }}</Button>
    </div>
    <div v-else-if="panel?.browser?.error" class="flex size-full flex-col items-center justify-center gap-3 p-4 text-center" :data-testid="`browser-error-${id}`">
      <p class="font-medium">{{ t(`browser.error.${panel.browser.error.kind}`, { detail: panel.browser.error.detail }) }}</p>
      <p class="text-muted-foreground max-w-sm truncate text-sm">{{ panel.browser.host }}</p>
      <div v-if="panel.browser.error.kind === 'otherSession'" class="flex flex-wrap justify-center gap-2">
        <Button variant="outline" size="sm" @click="act({ type: 'browser-command', instanceId: id, command: 'open-asked' })">{{ t("browser.openSite") }}</Button>
        <Button variant="ghost" size="sm" @click="act({ type: 'browser-command', instanceId: id, command: 'stay' })">{{ t("browser.stay") }}</Button>
      </div>
      <Button v-else variant="outline" size="sm" @click="act({ type: 'browser-command', instanceId: id, command: 'reload' })">{{ t("browser.tryAgain") }}</Button>
    </div>
    <div v-else-if="panel?.browser && !panel.browser.url" class="text-muted-foreground flex size-full flex-col items-center justify-center gap-1 p-4 text-center text-sm">
      <p class="text-foreground font-medium">{{ t("browser.startTitle") }}</p>
      <p>{{ t("browser.startText") }}</p>
    </div>
    <CampfireLoader v-else-if="panel?.waiting" :name="panel.name" :data-testid="`panel-loading-${id}`" />
    <div v-else class="text-muted-foreground flex size-full items-center justify-center p-4 text-center">
      {{ panel?.name }}
    </div>
  </div>
  </div>
</template>
