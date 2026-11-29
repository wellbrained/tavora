<script setup lang="ts">
// Under the Overlay page's canvas: the "Tavora over game" key, the same setting as in Settings > Overlays & Streaming,
// here where overlays are arranged. A quiet line: the key and Change, or Set key while there is none.
import { computed } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { Kbd } from "@tavora/official-ui/components/ui/kbd";
import { hotkeyKeys } from "../../../shared/hotkey-keys";
import { act, state } from "../../host";
import { t } from "../../i18n";

const mac = navigator.platform.startsWith("Mac");

const hotkey = computed(() => state.value?.gameOverlays.layerKey ?? null);
/** The sentence around the key caps. */
const around = computed(() => {
  const [before = "", after = ""] = t("overlays.keyLine.set").split("{keys}");
  const rest = after.trim();
  // A comma right after the keys ("Drück im Spiel Strg Shift Space, um …") sits against the last cap, not a gap away.
  return { before: before.trim(), after: rest, tight: /^[,.;:!?]/.test(rest) };
});
</script>

<template>
  <div v-if="state?.gameOverlays.supported" class="text-muted-foreground flex flex-none flex-wrap items-center justify-center gap-x-3 gap-y-1 px-3 pt-1 pb-2 text-sm" data-testid="overlay-key-line">
    <span class="flex flex-wrap items-center justify-center gap-x-2 gap-y-1" :title="t('settings.overlay-layer-key.details')" data-tooltip-side="top">
      <template v-if="hotkey">
        <span>{{ around.before }}</span>
        <span class="flex items-center gap-1">
          <Kbd v-for="key in hotkeyKeys(hotkey.accelerator, mac)" :key="key">{{ key }}</Kbd>
        </span>
        <span :class="around.tight && '-ml-1.5'">{{ around.after }}</span>
      </template>
      <span v-else>{{ t("overlays.keyLine.none") }}</span>
    </span>
    <span v-if="hotkey?.taken" class="text-destructive">{{ t("overlays.key.taken") }}</span>
    <Button
      variant="secondary"
      size="sm"
      :aria-label="t(hotkey ? 'overlays.key.changeLabel' : 'overlays.key.setLabel', { name: t('settings.overlay-layer-key.label') })"
      data-testid="overlay-page-layer-key"
      @click="act({ type: 'set-overlay-key' })"
    >
      {{ hotkey ? t("overlays.key.change") : t("overlays.key.set") }}
    </Button>
  </div>
</template>
