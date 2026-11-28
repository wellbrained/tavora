<script setup lang="ts">
import { ScreenLayout } from "@tavora/official-ui/components/ui/screen-layout";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@tavora/official-ui/components/ui/select";
import { ref } from "vue";

// Two 2560×1440 monitors side by side, and a wider one on the right: positions in pixels, as the PC reports them.
const MONITORS = [
  { x: 0, y: 0, width: 2560, height: 1440 },
  { x: 2560, y: 0, width: 3440, height: 1440 },
];
const SHAPES = [
  { value: "16:9", label: "Widescreen · 16:9", width: 16, height: 9 },
  { value: "21:9", label: "Ultrawide · 21:9", width: 21, height: 9 },
  { value: "32:9", label: "Super ultrawide · 32:9", width: 32, height: 9 },
];
const choice = ref("monitor-1");
</script>

<template>
  <Select v-model="choice">
    <SelectTrigger class="w-64" aria-label="Preview as" data-testid="select-screens"><SelectValue /></SelectTrigger>
    <SelectContent class="max-w-96 min-w-80">
      <SelectGroup>
        <SelectLabel>Screen shapes</SelectLabel>
        <SelectItem v-for="shape in SHAPES" :key="shape.value" :value="shape.value" class="items-center">
          <template #thumb><ScreenLayout :screens="[{ x: 0, y: 0, width: shape.width, height: shape.height }]" /></template>
          {{ shape.label }}
        </SelectItem>
      </SelectGroup>
      <SelectSeparator />
      <SelectGroup>
        <SelectLabel>Your monitors</SelectLabel>
        <SelectItem value="monitor-1" description="XF272U · Left · Main screen · 2560×1440" class="items-center">
          <template #thumb><ScreenLayout :screens="MONITORS" :active="0" /></template>
          Monitor 1 · 16:9
        </SelectItem>
        <SelectItem value="monitor-2" description="LG ULTRAGEAR+ · Right · 3440×1440" class="items-center">
          <template #thumb><ScreenLayout :screens="MONITORS" :active="1" /></template>
          Monitor 2 · 21:9
        </SelectItem>
      </SelectGroup>
    </SelectContent>
  </Select>
</template>
