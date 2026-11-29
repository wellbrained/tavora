<script setup lang="ts">
// The panel list that drops from a module's card over the card below, so the grid keeps its rows. The card is
// `relative` and squares its lower corners while it shows.
import { cn } from "@tavora/official-ui/lib/utils";
import type { HostViewState } from "../../shared/host-api";
import PanelTypeRows from "./PanelTypeRows.vue";

defineProps<{ module: HostViewState["modules"][number]; tinted?: boolean }>();
const emit = defineEmits<{ add: [panelType: string] }>();
</script>

<template>
  <div class="bg-card absolute inset-x-[-1px] top-[calc(100%-0.5rem)] z-(--layer-sticky) rounded-b-xl border border-t-0 border-primary/40 shadow-elevation-3">
    <div :class="cn('bg-background/40 rounded-b-xl px-4 pt-2 pb-3', tinted && 'bg-primary/5')">
      <PanelTypeRows class="border-t pt-3" :module="module" @add="emit('add', $event)" />
    </div>
  </div>
</template>
