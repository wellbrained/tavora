<script setup lang="ts">
import type { SelectValueProps } from "reka-ui"
import { reactiveOmit, useMutationObserver, useResizeObserver } from "@vueuse/core"
import { SelectValue } from "reka-ui"
import { inject, onBeforeUnmount, onMounted, useTemplateRef, watch } from "vue"
import { cn } from "../../../lib/utils"
import { isTruncated } from "../../tooltip/use-tooltip"
import { choiceLabelsKey, cutValueKey, pickedLabel } from "./empty"

const props = defineProps<SelectValueProps & {
  /** @deprecated A value is always one line now, so this changes nothing. A cut one shows whole in the trigger's tooltip. */
  wrap?: boolean
}>()
const forwarded = reactiveOmit(props, "wrap")
const labels = inject(choiceLabelsKey, null)

// The trigger shows the whole value in its tooltip while this one cuts it.
const report = inject(cutValueKey, null)
const text = useTemplateRef<HTMLElement>("text")
function measure() {
  const element = text.value
  report?.(element && isTruncated(element) ? element.textContent!.trim() : "")
}
useResizeObserver(text, measure)
useMutationObserver(text, measure, { childList: true, characterData: true, subtree: true })
onMounted(measure)
watch(text, measure, { flush: "post" })
onBeforeUnmount(() => report?.(""))
</script>

<template>
  <SelectValue
    v-slot="{ selectedLabel, modelValue }"
    data-slot="select-value"
    v-bind="forwarded"
    :class="cn('min-w-0', !$slots.default && '[[data-slot=settings-control]>[data-choice]_&]:grid')"
  >
    <!-- Your own content wins. Otherwise: the live label of what is picked (or the placeholder), on one line that ends in
         "…" when there is no more room. One line is a clamp that breaks anywhere, not `truncate`: so the words never hold
         the field, or what is around it, wider than its place.
         Right in a settings row every choice (and the placeholder) is measured in the same cell, drawn from an attribute so
         it is not text of the field: the field is as wide as the longest one, whichever is picked. -->
    <slot>
      <span
        ref="text"
        :class="cn('col-start-1 row-start-1 min-w-0 text-start whitespace-normal line-clamp-1 break-all', Array.isArray(modelValue) && '[[data-slot=settings-control]>[data-choice]_&]:w-0 [[data-slot=settings-control]>[data-choice]_&]:min-w-full')"
      >{{ (labels ? pickedLabel(modelValue, labels, selectedLabel) : selectedLabel.join(", ")) || props.placeholder }}</span>
      <span
        v-for="(label, index) in [...(labels?.all() ?? []), ...(props.placeholder ? [props.placeholder] : [])]"
        :key="index"
        class="invisible col-start-1 row-start-1 hidden h-0 overflow-hidden text-start whitespace-nowrap before:content-[attr(data-sizer)] [[data-slot=settings-control]>[data-choice]_&]:block"
        :data-sizer="label"
        aria-hidden="true"
      />
    </slot>
  </SelectValue>
</template>
