<script setup lang="ts">
// The list grows with its longest choice, up to 32rem and never past the room there is; what still doesn't fit goes on
// to another line. Rows of your own (`option`) wrap too, unless you cut them.
import { Picker } from "@tavora/official-ui/components/ui/picker";
import { ref } from "vue";

const reward = ref("mana");
const REWARDS = [
  { value: "mana", label: "25% faster mana regeneration" },
  { value: "charms", label: "+1 charm slot, 30% longer charm effects" },
  { value: "armour", label: "30% more armour, evasion and energy shield" },
];
const closing = ref("keep");
const CLOSING = [
  { value: "keep", label: "Keep it open", description: "Nothing changes when you leave the game." },
  { value: "hide", label: "Hide the overlay", description: "Every overlay on all screens goes away until you start the game again." },
];
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <Picker v-model="reward" label="Reward" :options="REWARDS" />
    <Picker v-model="closing" label="When the game ends" :options="CLOSING" />
  </div>
</template>
