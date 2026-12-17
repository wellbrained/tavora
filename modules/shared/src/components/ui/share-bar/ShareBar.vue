<script setup lang="ts">
// One bar split by share, each part in its own colour: castles held per faction, votes per answer. The colours are
// the caller's (a game's own), so the bar also tells screen readers every part's name and amount: put the names and
// numbers beside it too, never the colours alone. A part with nothing in it isn't drawn; a negative or odd number
// counts as nothing; with nothing to show the bar is an empty track, as Meter's. It jumps to new values without
// motion. A single amount out of a total is a Meter.
import type { HTMLAttributes } from "vue"
import { computed } from "vue"
import type { ShareBarPart } from "."
import { cn } from "../../../lib/utils"
import { uiLocale } from "../text"

const props = withDefaults(
  defineProps<{
    parts: ShareBarPart[]
    /** What the bar is ("Castles held"). Screen readers hear it with every part's name and amount after it. */
    ariaLabel?: string
    /** `sm` 4 px, `default` 6 px (as Meter), `lg` 8 px. */
    size?: "sm" | "default" | "lg"
    class?: HTMLAttributes["class"]
  }>(),
  { size: "default" },
)

const HEIGHT = { sm: "h-1", default: "h-1.5", lg: "h-2" } as const

/** The parts with amounts the bar can use: anything that isn't a positive number counts as nothing. */
const amounts = computed(() => props.parts.map(part => ({ ...part, amount: Number.isFinite(part.value) && part.value > 0 ? part.value : 0 })))
const total = computed(() => amounts.value.reduce((sum, part) => sum + part.amount, 0))
/** The drawn parts, each with its share in percent (so any size of number fills the bar the same way). */
const drawn = computed(() => amounts.value.filter(part => part.amount > 0).map(part => ({ ...part, share: (part.amount / total.value) * 100 })))

const spoken = computed(() => {
  const format = new Intl.NumberFormat(uiLocale.value)
  const list = amounts.value.map(part => `${part.label} ${format.format(part.amount)}`).join(", ")
  return [props.ariaLabel, list].filter(Boolean).join(": ")
})
</script>

<template>
  <div
    data-slot="share-bar"
    role="img"
    :aria-label="spoken || undefined"
    :class="cn('bg-secondary flex w-full gap-0.5 overflow-hidden rounded-full', HEIGHT[props.size], props.class)"
  >
    <!-- A few pixels at least, so a very small part can still be seen. -->
    <div
      v-for="(part, index) in drawn"
      :key="index"
      data-slot="share-bar-part"
      class="h-full min-w-[3px]"
      :style="{ flex: `${part.share} 1 0%`, backgroundColor: part.color }"
    />
  </div>
</template>
