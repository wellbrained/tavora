<script setup lang="ts">
// Discord's logo in the text colour, sized like a lucide icon: for buttons and rows that open Tavora's Discord.
import { BRAND_LOGOS } from "../module-icons";

const path = BRAND_LOGOS["wellbrained.discord"]!.path;
</script>

<template>
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path :d="path" /></svg>
</template>
