<script setup lang="ts">
import type { DropdownMenuContentEmits, DropdownMenuContentProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { reactiveOmit } from "@vueuse/core"
import {
  DropdownMenuContent,
  DropdownMenuPortal,
  injectDropdownMenuRootContext,
  useForwardPropsEmits,
} from "reka-ui"
import { useEdgeAlign } from "../../../lib/edge-align"
import { LayerAnchor, useLayer } from "../../../lib/layers"
import { cn } from "../../../lib/utils"
import { leaveToolbar } from "../toolbar/context"

// What it holds is not part of a Toolbar around its trigger.
leaveToolbar()

defineOptions({
  inheritAttrs: false,
})

const props = withDefaults(
  defineProps<DropdownMenuContentProps & { class?: HTMLAttributes["class"] }>(),
  {
    sideOffset: 4,
    // Starts at the button's left edge and opens to the right; without room there it takes the right edge (edge-align.ts).
    align: "start",
  },
)
const emits = defineEmits<DropdownMenuContentEmits>()

const delegatedProps = reactiveOmit(props, "class")

const forwarded = useForwardPropsEmits(delegatedProps, emits)
const root = injectDropdownMenuRootContext()
// On top of the page while open; a modal menu makes the page around it inert (layers.ts).
useLayer("menu", root.open, { modal: () => root.modal.value, kept: () => !!props.forceMount })
const edge = useEdgeAlign({ anchor: () => props.reference ?? root.triggerElement.value, align: () => props.align, side: () => props.side, padding: () => props.collisionPadding })
</script>

<template>
  <DropdownMenuPortal>
    <DropdownMenuContent
      data-slot="dropdown-menu-content"
      v-bind="{ ...$attrs, ...forwarded }"
      :align="edge.align.value"
      :class="cn('bg-popover text-popover-foreground tavora-popup z-(--layer-floating) max-h-(--reka-dropdown-menu-content-available-height) max-w-[min(32rem,var(--reka-dropdown-menu-content-available-width,32rem))] min-w-[max(8rem,var(--reka-dropdown-menu-trigger-width))] [overflow-wrap:anywhere] overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl border p-1 shadow-elevation-3', props.class)"
    >
      <LayerAnchor />
      <slot />
      <span :ref="edge.marker" hidden aria-hidden="true" />
    </DropdownMenuContent>
  </DropdownMenuPortal>
</template>
