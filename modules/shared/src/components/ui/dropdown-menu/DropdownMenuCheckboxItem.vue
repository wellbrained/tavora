<script setup lang="ts">
import type { DropdownMenuCheckboxItemEmits, DropdownMenuCheckboxItemProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { Check } from "@lucide/vue"
import { reactiveOmit } from "@vueuse/core"
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItemIndicator,
  useForwardPropsEmits,
} from "reka-ui"
import { computed, mergeProps, ref } from "vue"
import { ACTIVATE_KEYS, useAriaDisabled, useSoftDisabled } from "../../../lib/soft-disabled"
import { cn } from "../../../lib/utils"
import { menuReason, menuReasonRow } from "../menu-reason"

defineOptions({ inheritAttrs: false })
const props = defineProps<DropdownMenuCheckboxItemProps & {
  class?: HTMLAttributes["class"]
  /**
   * Why it is off. With `disabled` the row stays reachable by hover and the arrow keys, shows the reason where a hint sits
   * and can't be ticked. Without a reason a disabled row is skipped, as before.
   */
  disabledReason?: string
}>()
const emits = defineEmits<DropdownMenuCheckboxItemEmits>()

const delegatedProps = reactiveOmit(props, "class", "disabledReason")

const forwarded = useForwardPropsEmits(delegatedProps, emits)
// As on DropdownMenuItem: Reka skips rows marked `data-disabled`, so a row with a reason is `aria-disabled` instead.
const soft = useSoftDisabled(() => ({ disabled: props.disabled, reason: props.disabledReason }), { keys: ACTIVATE_KEYS, dataDisabled: false, shownInside: true })
const item = ref<{ $el?: unknown } | null>(null)
useAriaDisabled(() => item.value, soft.soft)
/** The reason the row shows, while it is off. */
const reason = computed(() => (soft.soft() ? props.disabledReason?.trim() || undefined : undefined))
</script>

<template>
  <DropdownMenuCheckboxItem
    ref="item"
    data-slot="dropdown-menu-checkbox-item"
    v-bind="mergeProps(forwarded, soft.attrs())"
    :disabled="soft.disabled()"
    :data-reason="reason ? '' : undefined"
    :class="cn(
      `focus:bg-accent focus:text-accent-foreground relative flex cursor-default items-center gap-2 rounded-lg py-1.5 pr-2 pl-8 text-sm outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-(--disabled-opacity) aria-disabled:cursor-not-allowed aria-disabled:opacity-(--disabled-opacity) [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4`,
      menuReasonRow,
      props.class,
    )"
  >
    <span class="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
      <DropdownMenuItemIndicator>
        <slot name="indicator-icon">
          <Check class="size-4" />
        </slot>
      </DropdownMenuItemIndicator>
    </span>
    <slot />
    <span v-if="reason" data-slot="menu-reason" :class="menuReason" aria-hidden="true">{{ reason }}</span>
  </DropdownMenuCheckboxItem>
</template>
