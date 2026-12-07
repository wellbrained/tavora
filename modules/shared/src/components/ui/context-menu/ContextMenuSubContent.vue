<script setup lang="ts">
import type { DropdownMenuSubContentEmits, DropdownMenuSubContentProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { reactiveOmit } from "@vueuse/core"
import {
  ContextMenuSubContent,
  useForwardPropsEmits,
} from "reka-ui"
import { cn } from "../../../lib/utils"

// A submenu opens beside its parent with the same 4 px gap as other menus: its trigger row sits 5 px inside the
// parent (p-1 + border), so it moves out by 9 px, and up by 5 px so its first row lines up with the trigger.
const props = withDefaults(defineProps<DropdownMenuSubContentProps & { class?: HTMLAttributes["class"] }>(), {
  sideOffset: 9,
  alignOffset: -5,
})
const emits = defineEmits<DropdownMenuSubContentEmits>()

const delegatedProps = reactiveOmit(props, "class")

const forwarded = useForwardPropsEmits(delegatedProps, emits)
</script>

<template>
  <ContextMenuSubContent
    data-slot="context-menu-sub-content"
    v-bind="forwarded"
    :class="
      cn(
        'bg-popover text-popover-foreground tavora-popup z-(--layer-floating) max-h-(--reka-context-menu-content-available-height) max-w-[min(32rem,var(--reka-context-menu-content-available-width,32rem))] min-w-[8rem] [overflow-wrap:anywhere] overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl border p-1 shadow-elevation-3',
        props.class,
      )
    "
  >
    <slot />
  </ContextMenuSubContent>
</template>
