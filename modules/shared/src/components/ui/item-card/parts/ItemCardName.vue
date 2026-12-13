<script setup lang="ts">
// The card's name row: the title, its badges at the right. Without a picture the tags' texts follow the badges.
import type { TooltipContent } from "@tavora/sdk"
import { computed } from "vue"
import { tagBadges } from "../content"
import { useCardPicture } from "../picture"

const props = defineProps<{ content: TooltipContent }>()
// A cell still being cut counts as a picture, so its tags don't show as badges for a moment.
const { src, waiting } = useCardPicture(() => props.content.image)
const badges = computed(() => (src.value || waiting.value ? (props.content.badges ?? []) : tagBadges(props.content)))
</script>

<template>
  <div class="tavora-item-card-name">
    <h3 :data-tone="content.tone">{{ content.title }}</h3>
    <div v-if="badges.length" class="tavora-item-card-badges">
      <span v-for="(badge, i) in badges" :key="i" class="tavora-item-card-badge">{{ badge }}</span>
    </div>
  </div>
</template>
