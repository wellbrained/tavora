<script setup lang="ts" generic="T extends string">
// One choice from a list: a button showing the current one, and under it the list. With `search`
// set, a field on top narrows the list by label and keywords, and Enter picks the first match.
// Arrow keys, Home and End move through the list, as in any listbox.
// An option's `description` is a short line under its label in the list (not with the `option` or `value` slot).
// The list grows with its longest choice, up to 32rem and never past the room there is; what still doesn't fit goes on
// to another line, so nothing is cut off. Rows of your own (`option`) cut themselves only if you tell them to.
// Options with a `group` are listed under its heading. Slots, all optional: `value` (a choice as the button shows it, with
// a picture or icon: the button stays as wide as the widest choice, and the list rows show it too unless `option` is set.
// It is rendered once for every choice, so give nothing in it an id or test id), `current` (what the button shows; then the
// button is sized by its class, not by the longest choice; its `option` is undefined while the value isn't in
// `options`), `option` (a row, e.g. with badges at its end), `group` (a heading, e.g. with an icon) and `filters` (above
// the list, under the search: toggles that narrow `options`). Use `filters` with `search` (the field keeps the focus)
// and with `current` (a filter may hide the picked option, and the button still shows it).
// `size="auto"` makes the button as tall as its content (a big picture, two lines).
// `actions` are rows below the options, after a divider: an icon and a label, for what you do from the list instead of
// picking (add a friend). The arrow keys go on from the last option into them, Enter runs one: `@action` gets its id,
// the list closes and the value stays. They stay while searching and with no options. Props, not a slot, so the kit keeps
// the keyboard and the look the same everywhere.
// The button's label is always one line. Right in a settings row the button may take up to 20rem for its longest choice.
// `placeholder` is for a value that can be empty: the button says it, muted, while no option is picked.
// A label the button has to cut short shows whole in its tooltip (not while off: a title would change how an off button
// behaves, and the reason is what the tooltip then says). `disabled-reason` beside `disabled` says why it is off.
// A name with a smaller second text in `current` or `option` goes in one `items-baseline` span, so both share a baseline
// (Playground: Picker with groups); the kit centres the slot as a whole, so icons stay centred.
import { ChevronsUpDown, Search, X } from "@lucide/vue"
import type { HTMLAttributes } from "vue"
import { createReusableTemplate, unrefElement, useResizeObserver } from "@vueuse/core"
import { computed, onMounted, ref, useTemplateRef, watch } from "vue"
import { ListboxContent, ListboxFilter, ListboxGroup, ListboxGroupLabel, ListboxItem, ListboxRoot, PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from "reka-ui"
import type { ControlSize } from "../../../lib/control-size"
import { useEdgeAlign } from "../../../lib/edge-align"
import { pickerInRow } from "../../../lib/choice-in-row"
import { cn } from "../../../lib/utils"
import { Button } from "../button"
import { inputLook } from "../input/look"
import { uiText } from "../text"
import { leaveToolbar } from "../toolbar/context"
import { choiceHighlighted, choiceRow } from "../choice-row"
import { filterOptions, sectionsOf } from "./options"
import type { PickerAction, PickerOption } from "./types"
// Its buttons are parts of it, not stops of a Toolbar around it.
leaveToolbar()

defineOptions({ inheritAttrs: false })

const props = defineProps<{
  options: PickerOption<T>[]
  /** What the choice is about, read out for the button and the list. */
  label: string
  /** The search field's placeholder; leave it out for a list without search. */
  search?: string
  /** Said on the button, muted, while the value is none of the options. Without it the first option shows. Not with `current`. */
  placeholder?: string
  /** Shown when the search matches nothing. */
  empty?: string
  /** Test ids for the menu parts: `<testid>-menu`, `-search`, `-search-clear`, `-filters`, `-option-<value>`, `-none`. */
  testid?: string
  disabled?: boolean
  /** Why it is off. While `disabled` the button stays hoverable and focusable, and the reason shows in a tooltip beside it. */
  disabledReason?: string
  /** The button's size on the kit's scale, or `auto`: as tall as what `value` holds. */
  size?: ControlSize | "auto"
  /** @deprecated Every list grows up to 32rem now, so this changes nothing. */
  listWidth?: "default" | "wide"
  /** Rows after the options that run something instead of picking; see `@action`. */
  actions?: PickerAction[]
  class?: HTMLAttributes["class"]
}>()
const model = defineModel<T>({ required: true })
const slots = defineSlots<{
  value?: (props: { option: PickerOption<T> }) => unknown
  current?: (props: { option: PickerOption<T> | undefined }) => unknown
  option?: (props: { option: PickerOption<T> }) => unknown
  group?: (props: { group: string }) => unknown
  filters?: () => unknown
}>()
const open = defineModel<boolean>("open", { default: false })
const emit = defineEmits<{ action: [id: string] }>()
// An action is a list item too, so the arrow keys reach it; this prefix keeps its value apart from every option's.
const ACTION_PREFIX = "tavora-picker-action:"

/** One row of the list, the same with a group around it or without. */
const [DefineRow, Row] = createReusableTemplate<{ option: PickerOption<T> }>()
const rowClass = cn("data-[highlighted]:bg-accent flex min-h-[var(--style-control-height,32px)] w-full cursor-default items-center gap-2 rounded-sm px-3 text-left text-sm outline-none select-none", choiceRow, choiceHighlighted)
const query = ref("")
// Icons in a choice are dimmed, as in a Select; pictures keep their colours.
const valueClass = "flex min-w-0 items-center gap-2 [&_svg:not([class*='text-'])]:text-muted-foreground"
const current = computed(() => props.options.find((option) => option.value === model.value) ?? (slots.current || slots.filters || props.placeholder ? undefined : props.options[0]))
const shown = computed(() => (props.search ? filterOptions(props.options, query.value) : props.options))
/** The shown options by group, in the order each group's first option comes; ungrouped ones first. */
const sections = computed(() => sectionsOf(shown.value))
const part = (name: string) => (props.testid ? `${props.testid}-${name}` : undefined)

const filter = useTemplateRef<{ $el?: HTMLElement }>("filter")
/** The room the list keeps to the window's edge. */
const EDGE_ROOM = 8
const trigger = useTemplateRef<InstanceType<typeof PopoverTrigger>>("trigger")
const edge = useEdgeAlign({ anchor: () => unrefElement(trigger) as Element | undefined, align: () => "start", padding: () => EDGE_ROOM })

/** The picked label or the placeholder as the button shows it (not a choice drawn by the `current` or `value` slots). */
const shownLabel = useTemplateRef<HTMLElement>("shownLabel")
/** It is cut short: the button's tooltip then says it whole. */
const cut = ref(false)
function measure() {
  const element = shownLabel.value
  cut.value = !!element && element.scrollWidth > element.clientWidth
}
useResizeObserver(shownLabel, measure)
onMounted(measure)
watch(() => current.value?.label ?? props.placeholder, measure, { flush: "post" })

/** Empties the search and keeps the focus in it. */
function clear() {
  query.value = ""
  filter.value?.$el?.focus()
}

watch(open, (isOpen) => {
  if (isOpen) query.value = ""
})

function pick(value: unknown) {
  if (typeof value !== "string") return
  open.value = false
  if (value.startsWith(ACTION_PREFIX)) {
    emit("action", value.slice(ACTION_PREFIX.length))
    return
  }
  if (value !== model.value) model.value = value as T
}
</script>

<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger ref="trigger" as-child>
      <Button
        v-bind="$attrs"
        variant="secondary"
        :size="size === 'auto' ? 'default' : size"
        press="dip"
        :disabled="disabled"
        :disabled-reason="disabledReason"
        :title="($attrs.title as string | undefined) ?? (cut && !disabled ? (current?.label ?? placeholder) : undefined)"
        :class="cn('max-w-[var(--choice-max,14rem)] min-w-44 justify-between', pickerInRow, size === 'auto' && 'h-auto min-h-[var(--style-control-height,32px)] py-1.5 pl-1.5', props.class)"
        :aria-label="label"
        aria-haspopup="listbox"
        data-choice
        :data-own-label="slots.current ? '' : undefined"
      >
        <span v-if="slots.current" class="flex min-w-0 flex-1 items-center gap-2 text-left"><slot name="current" :option="current" /></span>
        <!-- The same trick with `value`: every choice is laid out, only the picked one shows. -->
        <span v-else-if="slots.value" class="grid min-w-0 text-left">
          <span v-for="option in options" :key="option.value" :class="cn('invisible col-start-1 row-start-1', valueClass)" aria-hidden="true" inert><slot name="value" :option="option" /></span>
          <span v-if="placeholder" class="invisible col-start-1 row-start-1 truncate font-normal" aria-hidden="true">{{ placeholder }}</span>
          <span v-if="current" :class="cn('col-start-1 row-start-1', valueClass)"><slot name="value" :option="current" /></span>
          <span v-else-if="placeholder" ref="shownLabel" class="text-muted-foreground col-start-1 row-start-1 truncate font-normal">{{ placeholder }}</span>
        </span>
        <!-- Every label sits in the same grid cell, hidden but for the current one, so the button is as wide as the longest
             choice (up to max-w) and keeps that width whichever is picked. -->
        <span v-else class="grid min-w-0 text-left">
          <span v-for="option in options" :key="option.value" class="invisible col-start-1 row-start-1 truncate" aria-hidden="true">{{ option.label }}</span>
          <!-- The placeholder counts toward the width too, so picking something does not resize the button. -->
          <span v-if="placeholder" class="invisible col-start-1 row-start-1 truncate font-normal" aria-hidden="true">{{ placeholder }}</span>
          <span ref="shownLabel" :class="cn('col-start-1 row-start-1 truncate', !current && 'text-muted-foreground font-normal')">{{ current?.label ?? placeholder }}</span>
        </span>
        <ChevronsUpDown class="size-4 flex-none" data-icon="end" />
      </Button>
    </PopoverTrigger>
    <PopoverPortal>
      <PopoverContent
        side="bottom"
        :align="edge.align.value"
        :side-offset="6"
        :collision-padding="EDGE_ROOM"
        :class="cn('bg-popover text-popover-foreground tavora-popup z-(--layer-floating) w-max min-w-[min(var(--reka-popover-trigger-width),var(--reka-popover-content-available-width))] overflow-hidden rounded-lg border shadow-elevation-3', 'max-w-[min(32rem,var(--reka-popover-content-available-width))] [overflow-wrap:anywhere]', search && 'min-w-[min(max(16rem,var(--reka-popover-trigger-width)),var(--reka-popover-content-available-width))]')"
        :data-testid="part('menu')"
      >
        <ListboxRoot :model-value="model" highlight-on-hover @update:model-value="pick">
          <!-- The search is a field of its own, inset from the list's edges, with the clear button SearchInput has. -->
          <div v-if="search" :class="cn('relative flex items-center p-2 pb-1', slots.filters && 'pb-0')">
            <Search class="text-muted-foreground pointer-events-none absolute left-5 size-4" aria-hidden="true" />
            <ListboxFilter
              ref="filter"
              v-model="query"
              auto-focus
              data-slot="input"
              :class="cn(...inputLook, 'pr-9 pl-9')"
              :placeholder="search"
              :aria-label="search"
              autocomplete="off"
              spellcheck="false"
              :data-testid="part('search')"
            />
            <!-- The × turns in with a little spring and leaves quick (motion.css, .tavora-clear-in / -out). -->
            <Transition enter-active-class="tavora-clear-in" leave-active-class="tavora-clear-out">
              <Button
                v-if="query"
                type="button"
                size="icon-xs"
                variant="ghost"
                class="absolute right-4"
                :aria-label="uiText.clearSearch"
                :title="uiText.clearSearch"
                data-slot="search-input-clear"
                :data-testid="part('search-clear')"
                @mousedown.prevent
                @click="clear"
              >
                <X aria-hidden="true" />
              </Button>
            </Transition>
          </div>
          <div v-if="slots.filters" class="border-b p-2" :data-testid="part('filters')"><slot name="filters" /></div>
          <ListboxContent :class="cn('max-h-60 overflow-y-auto overscroll-contain p-1 outline-none', actions?.length && 'scroll-pb-12')" :aria-label="label">
            <DefineRow v-slot="{ option }">
              <ListboxItem
                :value="option.value"
                :class="cn(rowClass, slots.option || slots.value ? 'py-px' : option.description ? 'py-1.5' : 'py-1')"
                :data-testid="part(`option-${option.value}`)"
              >
                <slot name="option" :option="option">
                  <span v-if="slots.value" :class="cn('flex-1', valueClass)"><slot name="value" :option="option" /></span>
                  <span v-else-if="option.description" class="flex min-w-0 flex-1 flex-col">
                    <span>{{ option.label }}</span>
                    <span class="text-muted-foreground text-xs font-normal">{{ option.description }}</span>
                  </span>
                  <span v-else class="min-w-0 flex-1">{{ option.label }}</span>
                </slot>
              </ListboxItem>
            </DefineRow>
            <!-- Options without a group sit right in the list, as in a Picker without groups. -->
            <template v-for="section in sections" :key="section.group">
              <template v-if="!section.group"><Row v-for="option in section.options" :key="option.value" :option="option" /></template>
              <ListboxGroup v-else class="not-first:mt-1 not-first:border-t not-first:pt-1">
                <ListboxGroupLabel data-slot="picker-group" class="text-muted-foreground flex min-h-7 items-center gap-2 px-3 py-1 text-xs font-medium">
                  <slot name="group" :group="section.group">{{ section.group }}</slot>
                </ListboxGroupLabel>
                <Row v-for="option in section.options" :key="option.value" :option="option" />
              </ListboxGroup>
            </template>
            <p v-if="!shown.length && empty" role="status" class="text-muted-foreground px-3 py-3 text-sm" :data-testid="part('none')">{{ empty }}</p>
            <!-- In the list, so the arrow keys reach them; stuck to its bottom, so they stay in view while it scrolls. -->
            <div v-if="actions?.length" class="bg-popover sticky bottom-0 z-(--layer-sticky) -mx-1 mt-1 -mb-1 border-t p-1" role="group" :aria-label="label" :data-testid="part('actions')">
              <ListboxItem v-for="action in actions" :key="action.id" :value="`${ACTION_PREFIX}${action.id}`" :class="cn(rowClass, 'gap-2 py-1')" :data-testid="part(`action-${action.id}`)">
                <component :is="action.icon" v-if="action.icon" class="text-muted-foreground size-4 flex-none" aria-hidden="true" />
                <span class="min-w-0 flex-1">{{ action.label }}</span>
              </ListboxItem>
            </div>
          </ListboxContent>
        </ListboxRoot>
        <span :ref="edge.marker" hidden aria-hidden="true" />
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
