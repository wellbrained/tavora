<script setup lang="ts">
// A few rows that belong together under a small heading, such as Text or Background.
// Its Pickers and Selects beside a row's name are all as wide as the widest of them (still up to 20rem each), so their
// edges line up. Another section measures its own (lib/choice-in-row.ts).
import { useMutationObserver, useResizeObserver } from "@vueuse/core";
import { onBeforeUnmount, onMounted, useTemplateRef } from "vue";
import { measureChoices } from "../../../lib/choice-in-row";

defineProps<{ title?: string }>();
const section = useTemplateRef<HTMLElement>("section");
function measure() {
  if (section.value) measureChoices(section.value);
}
/** Again once the fonts are in: a font that arrives late widens the words without changing the page. */
function again() {
  measure();
  void document.fonts?.ready.then(measure);
}
// A new width of the section, new choices or words (a Select keeps them in `data-sizer`), and a new font or style, which
// Tavora sets on the page's root. A new width is measured in the next frame and a new height not at all: the rows may get
// taller from what this sets, which would only measure again.
let width = -1;
let frame = 0;
useResizeObserver(section, ([entry]) => {
  if (!entry || entry.contentRect.width === width) return;
  width = entry.contentRect.width;
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(measure);
});
onBeforeUnmount(() => frame && cancelAnimationFrame(frame));
// A row that shows or hides (`v-show`, `hidden`) counts too; what this sets on the section itself does not.
useMutationObserver(section, (records) => {
  if (records.some((record) => record.target !== section.value)) measure();
}, { childList: true, characterData: true, subtree: true, attributeFilter: ["data-sizer", "style", "hidden"] });
useMutationObserver(() => (typeof document === "undefined" ? undefined : document.documentElement), again, { attributes: true });
onMounted(again);
</script>

<template>
  <section ref="section" class="mt-6" :aria-label="title" data-slot="settings-section">
    <h3 v-if="title" class="text-muted-foreground mb-1 text-xs font-semibold tracking-wider uppercase">{{ title }}</h3>
    <div class="flex flex-col"><slot /></div>
  </section>
</template>
