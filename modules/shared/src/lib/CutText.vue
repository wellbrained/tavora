<script setup lang="ts">
// A name that stays on one line and ends in "…" when there is no room. `cut` says its whole text while it is cut, and ""
// while it fits, so the control around it can show it in its tooltip (lib/cut-label.ts).
// Three classes and not `truncate`: a style keeps a button with a `.truncate` text out of its capitals (looks.css).
import { useMutationObserver, useResizeObserver } from "@vueuse/core"
import { onBeforeUnmount, onMounted, useTemplateRef } from "vue"
import { onFontChange } from "../theme"

const emit = defineEmits<{ cut: [text: string] }>()
const text = useTemplateRef<HTMLElement>("text")
function measure() {
  const element = text.value
  emit("cut", element && element.scrollWidth > element.clientWidth ? element.textContent!.trim() : "")
}
useResizeObserver(text, measure)
useMutationObserver(text, measure, { childList: true, characterData: true, subtree: true })
onMounted(() => {
  measure()
  // A font that arrives late widens the words without resizing the line.
  void document.fonts?.ready.then(measure)
})
onBeforeUnmount(onFontChange(measure))
</script>

<template>
  <span ref="text" class="block overflow-hidden text-ellipsis whitespace-nowrap"><slot /></span>
</template>
