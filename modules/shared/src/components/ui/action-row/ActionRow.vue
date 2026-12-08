<script setup lang="ts">
// The inside of a menu item or list button that has an icon, a name and one line under it.
// It has no frame of its own: DropdownMenuItem puts it in its own. ActionList builds the same row on ListRow.
// The name stays on one line; a cut one shows whole in the tooltip (the row's, or its own in a button of yours).
import { inject, onBeforeUnmount, ref } from "vue"
import { cutLabelKey } from "../../../lib/cut-label"
import CutText from "../../../lib/CutText.vue"
import { ACTION_ICON_TILE } from "./icon-tile"

defineProps<{ description?: string }>()

const row = inject(cutLabelKey, null)
const cutLabel = ref("")
function cut(label: string) {
  cutLabel.value = label
  row?.(label)
}
onBeforeUnmount(() => row?.(""))
</script>

<template>
  <span v-if="$slots.icon" data-slot="action-row-icon" :class="ACTION_ICON_TILE" aria-hidden="true"><slot name="icon" /></span>
  <span class="flex min-w-0 flex-1 flex-col gap-0.5 text-left whitespace-normal" :title="row ? undefined : cutLabel || undefined">
    <CutText class="text-sm font-semibold" @cut="cut"><slot /></CutText>
    <span v-if="description" class="text-muted-foreground text-xs font-normal [overflow-wrap:anywhere]">{{ description }}</span>
  </span>
</template>
