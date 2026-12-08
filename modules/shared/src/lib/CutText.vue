<script setup lang="ts">
// A name that stays on one line and ends in "…" when there is no room. `cut` says its whole text while it is cut, and ""
// while it fits, so the control around it can show it in its tooltip (lib/cut-label.ts).
// Three classes and not `truncate`: a style keeps a button with a `.truncate` text out of its capitals (looks.css).
import { useMutationObserver, useResizeObserver } from "@vueuse/core"
import { onMounted, useTemplateRef } from "vue"

const emit = defineEmits<{ cut: [text: string] }>()
const text = useTemplateRef<HTMLElement>("text")
function measure() {
  const element = text.value
  emit("cut", element && element.scrollWidth > element.clientWidth ? element.textContent!.trim() : "")
}
/** Again once the fonts are in: a font that arrives late widens the words without resizing the line. */
function again() {
  measure()
  void document.fonts?.ready.then(measure)
}
useResizeObserver(text, measure)
// So does a new font or style, which Tavora sets on the page's root. Not through `onFontChange`: theme.ts needs the SDK,
// which the app that shares this component does not have.
useMutationObserver(document.documentElement, again, { attributes: true })
useMutationObserver(text, measure, { childList: true, characterData: true, subtree: true })
onMounted(again)
</script>

<template>
  <span ref="text" class="block overflow-hidden text-ellipsis whitespace-nowrap"><slot /></span>
</template>
