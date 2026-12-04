<script setup lang="ts">
// A column's (or a row's, with `scope="row"`) heading. `align` and `numeric` match the column's cells.
// With `sort-key` the heading becomes a button that sorts by this column through the table's `v-model:sort`:
// the first press sorts `sort-first` (ascending unless you say descending, for scores), the next flips it.
// The sorted column shows its arrow; the others show a faint one on hover and focus. The arrow sits after the text, but
// in an end-aligned or numeric heading it sits before it, so the text ends at the column's edge like the numbers below.
import { computed, type HTMLAttributes } from "vue"
import { ArrowDown, ArrowUp, ArrowUpDown } from "@lucide/vue"
import { cn } from "../../../lib/utils"
import { nextSort, useTableContext, type TableSortDirection } from "./context"

const props = withDefaults(
  defineProps<{ class?: HTMLAttributes["class"]; scope?: "col" | "row"; align?: "start" | "end"; numeric?: boolean; sortKey?: string; sortFirst?: TableSortDirection }>(),
  { scope: "col", sortFirst: "ascending" },
)
const table = useTableContext()

const direction = computed(() => {
  const sort = table.sort()
  return props.sortKey && sort?.column === props.sortKey ? sort.direction : undefined
})
const iconFirst = computed(() => props.align === "end" || props.numeric)
const icon = computed(() => (direction.value === "ascending" ? ArrowUp : direction.value === "descending" ? ArrowDown : ArrowUpDown))
const iconClass = computed(() => (direction.value ? "size-3 shrink-0" : "size-3 shrink-0 opacity-0 transition-opacity group-hover/sort:opacity-55 group-focus-visible/sort:opacity-55"))
const press = () => props.sortKey && table.setSort(nextSort(table.sort(), props.sortKey, props.sortFirst))
</script>

<template>
  <th
    data-slot="table-head"
    :scope="scope"
    :aria-sort="direction"
    :data-numeric="numeric || undefined"
    :class="
      cn(
        'text-muted-foreground px-2 text-left align-middle text-xs font-medium',
        table.density() === 'compact' ? 'h-7' : 'h-9',
        align === 'end' && 'text-end',
        align === 'start' && 'text-start',
        numeric && 'tabular-nums',
        props.class,
      )
    "
  >
    <button
      v-if="sortKey"
      type="button"
      data-slot="table-sort"
      :class="cn('group/sort hover:text-foreground focus-visible:ring-ring/50 -mx-1 inline-flex items-center gap-1 rounded-sm px-1 py-0.5 outline-none focus-visible:ring-[3px]', direction && 'text-foreground')"
      @click="press"
    >
      <component :is="icon" v-if="iconFirst" :class="iconClass" aria-hidden="true" />
      <slot />
      <component :is="icon" v-if="!iconFirst" :class="iconClass" aria-hidden="true" />
    </button>
    <slot v-else />
  </th>
</template>
