<script setup lang="ts">
import type { SelectContentEmits, SelectContentProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { reactiveOmit } from "@vueuse/core"
import { injectSelectRootContext, SelectContent, SelectPortal, SelectViewport, useForwardPropsEmits } from "reka-ui"
import { useEdgeAlign } from "../../../lib/edge-align"
import { cn } from "../../../lib/utils"
import { leaveToolbar } from "../toolbar/context"

// What it holds is not part of a Toolbar around its trigger.
leaveToolbar()

defineOptions({
  inheritAttrs: false,
})

const props = withDefaults(
  defineProps<SelectContentProps & { class?: HTMLAttributes["class"] }>(),
  {
    position: "popper",
    sideOffset: 4,
  },
)
const emits = defineEmits<SelectContentEmits>()

const delegatedProps = reactiveOmit(props, "class")

const forwarded = useForwardPropsEmits(delegatedProps, emits)
const root = injectSelectRootContext()
// 10 is the room Reka's Select keeps to the window's edge on its own.
const edge = useEdgeAlign({ anchor: () => props.reference ?? root.triggerElement.value, align: () => props.align, side: () => props.side, padding: () => props.collisionPadding ?? 10 })
</script>

<template>
  <SelectPortal>
    <SelectContent
      data-slot="select-content"
      v-bind="{ ...$attrs, ...forwarded }"
      :align="edge.align.value"
      :class="cn(
        'bg-popover text-popover-foreground tavora-popup relative z-(--layer-floating) max-h-(--reka-select-content-available-height) max-w-[min(max(32rem,var(--reka-select-trigger-width,0px)),var(--reka-select-content-available-width,32rem))] min-w-[8rem] [overflow-wrap:anywhere] overflow-x-hidden overflow-y-auto overscroll-contain rounded-md border shadow-elevation-2',
        position === 'popper'
          && 'data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1',
        props.class,
      )"
    >
      <SelectViewport
        :class="cn('p-1', position === 'popper' && 'h-[var(--reka-select-trigger-height)] w-full min-w-[var(--reka-select-trigger-width)] scroll-my-1')"
      >
        <slot />
      </SelectViewport>
      <span :ref="edge.marker" hidden aria-hidden="true" />
    </SelectContent>
  </SelectPortal>
</template>
