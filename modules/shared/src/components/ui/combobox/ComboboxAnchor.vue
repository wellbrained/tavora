<script setup lang="ts">
import type { ComboboxAnchorProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { reactiveOmit, unrefElement } from "@vueuse/core"
import { ComboboxAnchor, useForwardProps } from "reka-ui"
import { useTemplateRef } from "vue"
import { injectPopupAnchor } from "../../../lib/edge-align"
import { cn } from "../../../lib/utils"

const props = defineProps<ComboboxAnchorProps & { class?: HTMLAttributes["class"] }>()

const delegatedProps = reactiveOmit(props, "class")

const forwarded = useForwardProps(delegatedProps)
const element = useTemplateRef<InstanceType<typeof ComboboxAnchor>>("element")
const anchor = injectPopupAnchor()
if (anchor) anchor.value = () => props.reference ?? (unrefElement(element) as Element | undefined) ?? null
</script>

<template>
  <ComboboxAnchor
    ref="element"
    data-slot="combobox-anchor"
    v-bind="forwarded"
    :class="cn('relative w-full', props.class)"
  >
    <slot />
  </ComboboxAnchor>
</template>
