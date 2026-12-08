<script setup lang="ts">
// With `search`, a field on top narrows the list by label and keywords. A label too long for the button shows whole in
// its tooltip; `disabled-reason` says why a picker is off; `placeholder` is what the button says before anything is picked.
import { Picker } from "@tavora/official-ui/components/ui/picker";
import { ref } from "vue";

const game = ref("satisfactory");
const server = ref("long");
const off = ref("one");
const language = ref("en");
const quality = ref("balanced");
const reward = ref("");
const LANGUAGES = [
  { value: "en", label: "English", keywords: "englisch" },
  { value: "de", label: "Deutsch", keywords: "german" },
  { value: "fr", label: "Français", keywords: "french" },
  { value: "es", label: "Español", keywords: "spanish" },
  { value: "ja", label: "日本語", keywords: "japanese" },
];
</script>

<template>
  <div class="flex flex-wrap items-center gap-2">
    <Picker
      v-model="game"
      label="Game"
      :options="[
        { value: 'satisfactory', label: 'Satisfactory' },
        { value: 'enshrouded', label: 'Enshrouded' },
        { value: 'poe2', label: 'Path of Exile 2' },
      ]"
    />
    <!-- A short line under each choice in the list; the button shows the label only. -->
    <Picker
      v-model="quality"
      label="Quality"
      :options="[
        { value: 'fast', label: 'Fast', description: 'Quick to load, less detail.' },
        { value: 'balanced', label: 'Balanced', description: 'Good for most PCs.' },
        { value: 'best', label: 'Best', description: 'Sharpest, needs a strong PC.' },
      ]"
    />
    <Picker
      v-model="reward"
      label="Reward"
      placeholder="Not picked yet"
      :options="[
        { value: 'life', label: 'Life' },
        { value: 'mana', label: 'Mana' },
      ]"
    />
    <Picker v-model="language" label="Language" search="Search languages" empty="No language found" :options="LANGUAGES" />
    <Picker v-model="server" label="Server" :options="[{ value: 'long', label: 'A server with a very long name that is cut short' }]" />
    <Picker v-model="off" label="Channel" disabled disabled-reason="Connect first." :options="[{ value: 'one', label: 'General' }]" />
  </div>
</template>
