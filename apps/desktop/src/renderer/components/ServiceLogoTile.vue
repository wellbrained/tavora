<script setup lang="ts">
// A service's logo filling its tile, in the look the user chose (Change icon > Service logo): plain (the theme's text
// colour on a neutral tile), the brand's own colours, or the theme colour. The caller sizes and rounds the tile.
import { computed } from "vue";
import type { ServiceLogo } from "../../shared/service-logos";
import { state } from "../host";

const props = defineProps<{ logo: ServiceLogo }>();

const style = computed(() => {
  const look = state.value?.library.logoLook ?? "plain";
  if (look === "brand") return { backgroundColor: props.logo.color, color: props.logo.glyph };
  return { backgroundColor: "var(--secondary)", color: look === "theme" ? "var(--primary)" : "var(--foreground)" };
});
</script>

<template>
  <span class="flex size-full items-center justify-center" :style="style" :data-service="logo.id">
    <svg viewBox="0 0 24 24" fill="currentColor" style="width: 58%; height: 58%" aria-hidden="true"><path :d="logo.path" /></svg>
  </span>
</template>
