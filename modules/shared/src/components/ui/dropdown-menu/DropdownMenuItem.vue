<script setup lang="ts">
import type { DropdownMenuItemProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { reactiveOmit } from "@vueuse/core"
import { DropdownMenuItem, injectDropdownMenuRootContext, useForwardProps } from "reka-ui"
import { computed, mergeProps, provide, ref } from "vue"
import { cutLabelKey, withCutLabel } from "../../../lib/cut-label"
import { useMenuAction, type MenuAction } from "../../../lib/menu-action"
import { ACTIVATE_KEYS, useAriaDisabled, useSoftDisabled } from "../../../lib/soft-disabled"
import { cn } from "../../../lib/utils"
import { menuReason, menuReasonRow } from "../menu-reason"
import { ActionRow } from "../action-row"

defineOptions({ inheritAttrs: false })
const props = withDefaults(defineProps<DropdownMenuItemProps & {
  /**
   * Why it is off. With `disabled` the row stays reachable by hover and the arrow keys, shows the reason where a hint sits
   * and can't be chosen. Without a reason a disabled row is skipped, as before.
   */
  disabledReason?: string
  /**
   * What choosing the row runs, instead of `@select`. When it returns a Promise the menu stays open with the row busy
   * until it settles (it can't be chosen again meanwhile), then closes; a failure shows a toast. Only for work that
   * runs by itself: an action that opens a dialog or picker uses `@select`.
   */
  action?: MenuAction
  class?: HTMLAttributes["class"]
  inset?: boolean
  /** Red. Not while the row is off: it then looks like any other off row. */
  variant?: "default" | "destructive"
  /** One line under the name. With it, or with the `icon` slot, the item shows as a row with an icon tile. */
  description?: string
}>(), {
  variant: "default",
})

const delegatedProps = reactiveOmit(props, "inset", "variant", "description", "class", "disabledReason", "action")

const forwardedProps = useForwardProps(delegatedProps)
// Reka skips rows marked `data-disabled`, so a row with a reason is not marked: it is `aria-disabled` and ignores a click or Enter / Space.
const soft = useSoftDisabled(() => ({ disabled: props.disabled, reason: props.disabledReason }), { keys: ACTIVATE_KEYS, dataDisabled: false, shownInside: true })
// Reka writes `aria-disabled` itself (and would blank ours), so it is set on the row's element.
const item = ref<{ $el?: unknown } | null>(null)
useAriaDisabled(() => item.value, soft.soft)
/** The reason the row shows, while it is off. */
const reason = computed(() => (soft.soft() ? props.disabledReason?.trim() || undefined : undefined))
const root = injectDropdownMenuRootContext(null)
const menu = useMenuAction(() => props.action, root)
// The name of a row with an icon tile is one line; a cut one is said by the row.
const cutLabel = ref("")
provide(cutLabelKey, (label) => { cutLabel.value = label })
</script>

<template>
  <DropdownMenuItem
    ref="item"
    data-slot="dropdown-menu-item"
    :data-inset="inset ? '' : undefined"
    :data-variant="disabled ? 'default' : variant"
    v-bind="withCutLabel(mergeProps(forwardedProps, soft.attrs(), action ? { onSelect: menu.select } : {}), cutLabel)"
    :disabled="soft.disabled()"
    :data-reason="reason ? '' : undefined"
    :aria-busy="menu.busy.value || undefined"
    :class="cn(`relative flex cursor-default items-center gap-2 rounded-lg px-2 py-1.5 text-sm outline-hidden select-none focus:bg-[color-mix(in_srgb,var(--foreground)_5%,var(--accent))] focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-(--disabled-opacity) aria-disabled:cursor-not-allowed aria-disabled:opacity-(--disabled-opacity) data-[inset]:pl-8 tavora-busy aria-busy:bg-[color-mix(in_srgb,var(--foreground)_5%,var(--accent))] data-[variant=destructive]:aria-busy:bg-destructive/10 dark:data-[variant=destructive]:aria-busy:bg-destructive/20 data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-destructive/10 data-[variant=destructive]:focus:text-destructive dark:data-[variant=destructive]:focus:bg-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground focus:[&_svg:not([class*='text-'])]:text-accent-foreground data-[variant=destructive]:*:[svg]:text-destructive!`, (description || $slots.icon) && 'gap-3 py-2', menuReasonRow, props.class)"
  >
    <ActionRow v-if="description || $slots.icon" :description="description">
      <template v-if="$slots.icon" #icon><slot name="icon" /></template>
      <slot />
    </ActionRow>
    <slot v-else />
    <span v-if="reason" data-slot="menu-reason" :class="menuReason" aria-hidden="true">{{ reason }}</span>
  </DropdownMenuItem>
</template>
