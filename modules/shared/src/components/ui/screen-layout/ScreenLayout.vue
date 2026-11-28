<script setup lang="ts">
// A small drawing of screens as outlines in their real arrangement, one of them filled: for a list row's `thumb` (such
// as "Monitor 2" in a list of monitors), where it shows which screen is meant. One screen alone is a shape (a 21:9 row).
// It fits a box of its own size, so rows line up; give `screens` in pixels or any one unit.
import { computed } from "vue"
import { cn } from "../../../lib/utils"
import { layoutBox, type LayoutScreen } from "./box"

const props = defineProps<{
  screens: LayoutScreen[]
  /** The screen drawn filled (an index of `screens`); none for plain outlines. */
  active?: number
  class?: string
}>()

const box = computed(() => layoutBox(props.screens))
</script>

<template>
  <svg
    data-slot="screen-layout"
    :viewBox="`0 0 ${box.width} ${box.height}`"
    preserveAspectRatio="xMidYMid meet"
    :class="cn('h-5 w-11 flex-none', props.class)"
    aria-hidden="true"
  >
    <rect
      v-for="(rect, index) in box.rects"
      :key="index"
      :x="rect.x"
      :y="rect.y"
      :width="rect.width"
      :height="rect.height"
      rx="2"
      stroke-width="1"
      vector-effect="non-scaling-stroke"
      :class="index === active ? 'fill-primary stroke-primary' : 'stroke-muted-foreground fill-none'"
    />
  </svg>
</template>
