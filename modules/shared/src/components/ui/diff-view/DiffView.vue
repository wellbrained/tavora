<script setup lang="ts">
// What changes in a text file, line by line: each line with its number, a − or + mark and a soft red or green tint,
// a row for each run of unchanged lines left out ("12 lines the same"), and a note for changed lines past what is shown.
// A value in `secrets` shows as •••• until the user presses Show on its line. It only draws the lines it is given:
// working out what changed (and where secrets are) is the caller's. Scrolls on its own in the theme's mono font.
import type { HTMLAttributes } from "vue"
import { Eye, EyeOff } from "@lucide/vue"
import { ref, watch } from "vue"
import { cn } from "../../../lib/utils"
import { Button } from "../button"
import { uiText } from "../text"
import type { DiffLine, DiffRow } from "./types"

const props = defineProps<{
  /** The rows to draw. Pass the same array while they stay the same: a new array hides every shown value again. */
  rows: readonly DiffRow[]
  /** Changed lines left out after the last row, counted in a note. */
  more?: number
  /** Names the list for screen readers, such as the file's path. */
  label?: string
  class?: HTMLAttributes["class"]
}>()

/** Lines whose secrets the user chose to see, by row; new rows hide them all again. */
const shown = ref(new Set<number>())
watch(() => props.rows, () => (shown.value = new Set()))

function toggle(index: number) {
  const next = new Set(shown.value)
  if (!next.delete(index)) next.add(index)
  shown.value = next
}

/**
 * The secrets of a line inside its text, sorted, and overlapping ones joined, so nothing of a secret shows whatever
 * order or overlap the caller gave them in.
 */
function spans(line: DiffLine): [number, number][] {
  const sorted = (line.secrets ?? [])
    .map(([from, to]): [number, number] => [Math.max(0, Math.min(from, line.text.length)), Math.max(0, Math.min(to, line.text.length))])
    .filter(([from, to]) => to > from)
    .sort((a, b) => a[0] - b[0])
  const joined: [number, number][] = []
  for (const span of sorted) {
    const last = joined.at(-1)
    if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1])
    else joined.push([...span])
  }
  return joined
}

/** A line's text in pieces: plain text, and each secret value apart. */
function pieces(line: DiffLine): { text: string, secret: boolean }[] {
  const out: { text: string, secret: boolean }[] = []
  let at = 0
  for (const [from, to] of spans(line)) {
    if (from > at) out.push({ text: line.text.slice(at, from), secret: false })
    out.push({ text: line.text.slice(from, to), secret: true })
    at = to
  }
  if (at < line.text.length) out.push({ text: line.text.slice(at), secret: false })
  return out
}

const count = (one: string, many: string, value: number) => (value === 1 ? one : many.replace("{count}", String(value)))
</script>

<template>
  <div data-slot="diff-view" :class="cn('thin-scroll overflow-y-auto font-mono text-xs leading-6', props.class)" tabindex="0" role="group" :aria-label="label">
    <template v-for="(row, index) in rows" :key="index">
      <p v-if="'gap' in row" data-slot="diff-gap" class="text-muted-foreground bg-foreground/4 px-3 text-center">··· {{ count(uiText.diffSame, uiText.diffSameMany, row.gap) }} ···</p>
      <p v-else data-slot="diff-line" :data-kind="row.kind" :class="cn('flex items-start', row.kind === '-' && 'bg-destructive/12', row.kind === '+' && 'bg-success/12')">
        <span class="text-muted-foreground w-10 flex-none pr-2 text-right tabular-nums select-none">{{ row.kind === "-" ? row.old : row.new }}</span>
        <span :class="cn('w-4 flex-none text-center select-none', row.kind === '-' && 'text-destructive', row.kind === '+' && 'text-success')" aria-hidden="true">{{ row.kind === "-" ? "−" : row.kind === "+" ? "+" : "" }}</span>
        <span class="min-w-0 flex-1 pr-2 break-all whitespace-pre-wrap"
          ><template v-for="(piece, at) in pieces(row)" :key="at"
            ><span v-if="piece.secret && shown.has(index)" data-slot="diff-secret">{{ piece.text }}</span
            ><span v-else-if="piece.secret" data-slot="diff-hidden"><span class="text-muted-foreground tracking-widest" aria-hidden="true">••••••••</span><span class="sr-only">{{ uiText.diffHidden }}</span></span
            ><template v-else>{{ piece.text }}</template></template
          ></span
        >
        <Button v-if="spans(row).length" type="button" variant="ghost" size="xs" class="mr-1 font-sans" data-slot="diff-show" @click="toggle(index)">
          <component :is="shown.has(index) ? EyeOff : Eye" />{{ shown.has(index) ? uiText.diffHide : uiText.diffShow }}
        </Button>
      </p>
    </template>
    <p v-if="more" data-slot="diff-more" class="text-muted-foreground px-3 py-1 font-sans">{{ count(uiText.diffMore, uiText.diffMoreMany, more) }}</p>
  </div>
</template>
