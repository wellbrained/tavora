<script setup lang="ts">
// A bar split by share, one colour per part, with the same names and numbers beside it (the colours alone say
// nothing to some people). The faction example with its names and numbers, then the three sizes, a single part and many parts. The colours are a
// game's own, so they are written out here.
// rules-allow-file: color the colours of a game's three factions
import { ShareBar, type ShareBarPart } from "@tavora/official-ui/components/ui/share-bar";
import { computed } from "vue";
import { t } from "../../i18n";

const factions = computed<ShareBarPart[]>(() => [
  { label: t("demo.shareBar.ezomyte"), value: 46, color: "#5b8fc9" },
  { label: t("demo.shareBar.maraketh"), value: 35, color: "#d2ab45" },
  { label: t("demo.shareBar.karui"), value: 18, color: "#c9594a" },
]);
const many = computed<ShareBarPart[]>(() =>
  Array.from({ length: 24 }, (_, index) => ({ label: t("demo.shareBar.clan", { number: String(index + 1) }), value: index < 3 ? 60 - index * 15 : 1 + (index % 3), color: `hsl(${index * 47} 55% 55%)` })),
);
const castles = computed(() => t("demo.shareBar.castles"));
const onePart = computed(() => t("demo.shareBar.onePart"));
const manyParts = computed(() => t("demo.shareBar.manyParts"));
</script>

<template>
  <div class="flex max-w-sm flex-col gap-4">
    <div class="flex flex-col gap-3">
      <ShareBar :parts="factions" :aria-label="castles" />
      <ul class="flex flex-col gap-1.5 text-sm">
        <li v-for="part in factions" :key="part.label" class="flex items-center gap-2">
          <span class="size-2.5 shrink-0 rounded-sm" :style="{ backgroundColor: part.color }" aria-hidden="true" />
          <span class="min-w-0 flex-1 truncate">{{ part.label }}</span>
          <span class="font-medium tabular-nums">{{ part.value }}</span>
        </li>
      </ul>
    </div>
    <div class="flex flex-col gap-2">
      <ShareBar v-for="size in ['sm', 'default', 'lg'] as const" :key="size" :parts="factions" :size="size" :aria-label="`${castles} (${size})`" />
    </div>
    <ShareBar :parts="[factions[0]!]" :aria-label="onePart" />
    <ShareBar :parts="many" size="lg" :aria-label="manyParts" />
  </div>
</template>
