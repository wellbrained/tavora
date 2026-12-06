<script setup lang="ts">
// The list grows to the widest row, up to 20rem. For rows with a picture and two texts, `list-width="wide"` lets it
// grow to 32rem; it never goes past the room there is, and what still doesn't fit is cut short.
import { Picker } from "@tavora/official-ui/components/ui/picker";
import { ref } from "vue";

const friend = ref("cohh");
const wide = ref("cohh");
const FRIENDS = [
  { value: "cohh", label: "CohhCarnage", game: "Talk Shows & Podcasts", state: "Live" },
  { value: "nik", label: "nik_streams", game: "Satisfactory", state: "Offline" },
  { value: "ava", label: "AvaPlaysEverythingOnEarth", game: "Path of Exile 2", state: "Live" },
];
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <Picker v-model="friend" label="Friend" :options="FRIENDS">
      <template #option="{ option }">
        <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
        <span class="text-muted-foreground min-w-0 truncate text-xs">{{ FRIENDS.find((f) => f.value === option.value)?.game }} · {{ FRIENDS.find((f) => f.value === option.value)?.state }}</span>
      </template>
    </Picker>
    <Picker v-model="wide" label="Friend" list-width="wide" :options="FRIENDS">
      <template #option="{ option }">
        <span class="min-w-0 flex-1 truncate">{{ option.label }}</span>
        <span class="text-muted-foreground min-w-0 truncate text-xs">{{ FRIENDS.find((f) => f.value === option.value)?.game }} · {{ FRIENDS.find((f) => f.value === option.value)?.state }}</span>
      </template>
    </Picker>
  </div>
</template>
