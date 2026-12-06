<script setup lang="ts">
// `actions` are rows after the options, below a divider: an icon and a label for what you do from the list instead of
// picking. The arrow keys go on into them, Enter runs one; the list closes and the value stays. They stay while
// searching and when nothing matches.
import { Plus, Settings2 } from "@lucide/vue";
import { Picker } from "@tavora/official-ui/components/ui/picker";
import { ref } from "vue";

const friend = ref("cohh");
const last = ref("Nothing yet");
const FRIENDS = [
  { value: "cohh", label: "CohhCarnage", keywords: "talk shows" },
  { value: "nik", label: "nik_streams", keywords: "satisfactory" },
  { value: "ava", label: "AvaPlays", keywords: "path of exile" },
];
const ACTIONS = [
  { id: "add", label: "Add a friend's chat", icon: Plus },
  { id: "manage", label: "Manage friends", icon: Settings2 },
];
</script>

<template>
  <div class="flex flex-wrap items-center gap-3">
    <Picker v-model="friend" label="Friend" search="Search friends" empty="No friend found" :options="FRIENDS" :actions="ACTIONS" @action="last = $event" />
    <span class="text-muted-foreground text-sm">Last action: {{ last }}</span>
  </div>
</template>
