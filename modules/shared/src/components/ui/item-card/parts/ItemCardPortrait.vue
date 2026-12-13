<script setup lang="ts">
// A unit's portrait (`image`, a picture-sheet cell cut out first): it sticks out at the top left over the title bar and
// the body.
import type { TooltipContent } from "@tavora/sdk"
import { useCardPicture } from "../picture"

const props = defineProps<{ content: TooltipContent }>()
const { src } = useCardPicture(() => props.content.image)
</script>

<template>
  <div v-if="src" class="tavora-item-card-portrait"><img :src="src" alt="" /></div>
</template>
