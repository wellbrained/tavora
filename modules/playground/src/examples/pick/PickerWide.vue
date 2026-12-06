<script setup lang="ts">
// The list grows to the widest row, up to 20rem. For rows with a picture and two texts, `list-width="wide"` lets it
// grow to 32rem; it never goes past the room there is, and what still doesn't fit is cut short.
import { Picker } from "@tavora/official-ui/components/ui/picker";
import { ref } from "vue";

const WIDTHS = ["default", "wide"] as const;
const picked = ref({ default: "cohh", wide: "cohh" });
const FRIENDS = [
  { value: "cohh", label: "CohhCarnage" },
  { value: "nik", label: "nik_streams" },
  { value: "ava", label: "AvaPlaysEverythingOnEarth" },
];
const detail: Record<string, string> = { cohh: "Talk Shows & Podcasts · Live", nik: "Satisfactory · Offline", ava: "Path of Exile 2 · Live" };
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <Picker v-for="width in WIDTHS" :key="width" v-model="picked[width]" label="Friend" :list-width="width" :options="FRIENDS">
      <template #option="{ option }">
        <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
        <span class="text-muted-foreground min-w-0 truncate text-xs">{{ detail[option.value] }}</span>
      </template>
    </Picker>
  </div>
</template>
