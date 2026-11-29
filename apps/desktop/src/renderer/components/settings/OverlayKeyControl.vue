<script setup lang="ts">
// The key of a game overlay setting in Settings: its key caps (or "No key yet") and the button that opens Tavora's
// hotkey dialog. The row says when another app holds the key.
import { Button } from "@tavora/official-ui/components/ui/button";
import { Kbd } from "@tavora/official-ui/components/ui/kbd";
import type { OverlayKeyView } from "../../../shared/host-api";
import { hotkeyKeys } from "../../../shared/hotkey-keys";
import { t } from "../../i18n";

defineProps<{ hotkey: OverlayKeyView | null; name: string; testid: string }>();
defineEmits<{ set: [] }>();

const mac = navigator.platform.startsWith("Mac");
</script>

<template>
  <span class="flex items-center gap-2">
    <span v-if="hotkey" class="flex flex-none items-center gap-1">
      <Kbd v-for="key in hotkeyKeys(hotkey.accelerator, mac)" :key="key">{{ key }}</Kbd>
    </span>
    <span v-else class="text-muted-foreground text-xs">{{ t("overlays.key.none") }}</span>
    <Button
      variant="secondary"
      size="sm"
      :aria-label="t(hotkey ? 'overlays.key.changeLabel' : 'overlays.key.setLabel', { name })"
      :data-testid="testid"
      @click="$emit('set')"
    >
      {{ hotkey ? t("overlays.key.change") : t("overlays.key.set") }}
    </Button>
  </span>
</template>
