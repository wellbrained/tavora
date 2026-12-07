<script setup lang="ts">
import type { ComboboxContentEmits, ComboboxContentProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { reactiveOmit } from "@vueuse/core"
import { ComboboxContent, ComboboxPortal, ComboboxViewport, useForwardPropsEmits } from "reka-ui"
import { useEdgeAlign, usePopupAnchor } from "../../../lib/edge-align"
import { cn } from "../../../lib/utils"
import { leaveToolbar } from "../toolbar/context"

// What it holds is not part of a Toolbar around its trigger.
leaveToolbar()

defineOptions({
  inheritAttrs: false,
})

const props = withDefaults(
  defineProps<ComboboxContentProps & { class?: HTMLAttributes["class"] }>(),
  {
    position: "popper",
    sideOffset: 4,
    // As every list; without room it takes the right edge (edge-align.ts).
    align: "start",
  },
)
const emits = defineEmits<ComboboxContentEmits>()

const delegatedProps = reactiveOmit(props, "class")

const forwarded = useForwardPropsEmits(delegatedProps, emits)
const anchor = usePopupAnchor()
const edge = useEdgeAlign({ anchor: () => props.reference ?? anchor(), align: () => props.align, side: () => props.side, padding: () => props.collisionPadding })
</script>

<template>
  <ComboboxPortal>
    <ComboboxContent
      data-slot="combobox-list"
      v-bind="{ ...$attrs, ...forwarded }"
      :align="edge.align.value"
      :class="cn(
        'bg-popover text-popover-foreground tavora-popup relative z-(--layer-floating) max-h-[min(18rem,var(--reka-combobox-content-available-height))] w-(--reka-combobox-trigger-width) min-w-[8rem] [overflow-wrap:anywhere] overflow-x-hidden overflow-y-auto overscroll-contain rounded-md border shadow-elevation-2',
        position === 'popper'
          && 'data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1',
        props.class,
      )"
    >
      <ComboboxViewport class="p-1">
        <slot />
      </ComboboxViewport>
      <span :ref="edge.marker" hidden aria-hidden="true" />
    </ComboboxContent>
  </ComboboxPortal>
</template>
