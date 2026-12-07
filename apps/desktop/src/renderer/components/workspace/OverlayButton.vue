<script lang="ts">
import { ref } from "vue";

/**
 * The workspace shown last. The Overlay page has no workspace of its own, and keeps what this one had, so the header
 * doesn't move when you switch to it. Outside the component: the page draws a header of its own.
 */
const lastShown = ref<string | null>(null);
</script>

<script setup lang="ts">
// In the workspace header, while overlays are on in Settings (and on Windows): Start / Stop for everything over the game, and,
// joined to it in a game workspace, the way to that game's own overlay. Start is green. Stop is red while something shows over a
// game, and plain with a blue dot while the overlays wait for one. The tooltip says which. The rail has the way to the Overlay
// page as a whole (RailOverlayButton.vue).
import { Layers, Play, Square } from "@lucide/vue";
import { computed, watchEffect } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { ButtonGroup } from "@tavora/official-ui/components/ui/button-group";
import { hotkeyAria } from "../../../shared/hotkey-keys";
import { gameOverlay } from "../../game-overlay";
import { act, state } from "../../host";
import { t } from "../../i18n";

const onPage = computed(() => state.value!.screen === "overlay");
watchEffect(() => {
  if (state.value?.screen === "workspace") lastShown.value = state.value.currentWorkspaceId;
});
const workspace = computed(() => {
  const id = onPage.value ? lastShown.value : state.value!.currentWorkspaceId;
  return id ? state.value!.library.workspaces[id] : undefined;
});
const own = computed(() => gameOverlay(workspace.value));
const ownLabel = computed(() => t(own.value?.added ? "overlays.button.editFor" : "overlays.button.addFor", { game: workspace.value?.name ?? "" }));

const overlays = computed(() => state.value!.gameOverlays);
const look = computed(() => (overlays.value.hidden ? "stopped" : overlays.value.showing ? "live" : "ready"));
const tint = {
  stopped: "bg-success/15 text-success hover:bg-success/25 hover:text-success",
  live: "bg-destructive/15 text-destructive hover:bg-destructive/25 hover:text-destructive",
  ready: "",
};
/** The start or stop key, shown in the tooltip as key caps; not while another app holds it. */
const shortcut = computed(() => {
  const key = overlays.value.startKey;
  return key && !key.taken ? hotkeyAria(key.accelerator) : undefined;
});
const tip = { stopped: "overlays.button.startTip", live: "overlays.button.liveTip", ready: "overlays.button.readyTip" } as const;
</script>

<template>
  <ButtonGroup v-if="overlays.supported && overlays.enabled">
    <Button
      variant="secondary"
      :class="['h-9 min-w-[4.5rem] px-3 text-sm [&_svg]:size-5', tint[look]]"
      :title="t(tip[look])"
      :aria-keyshortcuts="shortcut"
      :data-state="look"
      data-testid="overlay-live"
      @click="act({ type: 'set-game-overlays-hidden', hidden: !overlays.hidden })"
    >
      <component :is="overlays.hidden ? Play : Square" class="fill-current" />
      {{ t(overlays.hidden ? "overlays.button.start" : "overlays.button.stop") }}
      <span v-if="look === 'ready'" class="bg-info ml-0.5 size-2 flex-none rounded-full" aria-hidden="true" />
      <span v-else-if="look === 'live'" class="bg-destructive ml-0.5 size-2 flex-none animate-pulse rounded-full motion-reduce:animate-none" aria-hidden="true" />
    </Button>
    <!-- On the Overlay page it is dimmed and can't be used, as the other buttons of a workspace are (HeaderTools.vue). -->
    <Button
      v-if="own"
      variant="secondary"
      size="icon"
      :class="['size-9 [&_svg]:size-5', onPage && 'opacity-50']"
      :inert="onPage"
      :title="ownLabel"
      :aria-label="ownLabel"
      data-testid="overlay-edit"
      @click="own.open()"
    >
      <Layers />
    </Button>
  </ButtonGroup>
</template>
