<script setup lang="ts">
// A card beside the lit row of a Listbox: `highlight` hands over the option and the row's element whenever the lit row
// changes (pointer, ↑ ↓, a new search), and null when no row is lit. The kit's Tooltip opens beside that element. A key
// scrolls the row into view, which the Tooltip takes for the page moving away, so a "scroll" puts the card back on the row.
import { Listbox, type ListboxOption } from "@tavora/official-ui/components/ui/listbox";
import { Tooltip, TooltipRows, type TooltipDismissReason } from "@tavora/official-ui";
import { computed, ref, shallowRef } from "vue";

interface Skill extends ListboxOption {
  tags: string
  stats: { label: string; value: string }[]
}
const SKILLS: Skill[] = [
  { value: "ember", label: "Ember Bolt", description: "Spell · Fire", tags: "Spell, Fire", stats: [{ label: "Damage", value: "12–18" }, { label: "Mana cost", value: "8" }, { label: "Cast time", value: "0.8 s" }] },
  { value: "frost", label: "Frost Lance", description: "Spell · Cold", tags: "Spell, Cold", stats: [{ label: "Damage", value: "9–15" }, { label: "Mana cost", value: "11" }, { label: "Cast time", value: "1.0 s" }] },
  { value: "arc", label: "Arc", description: "Spell · Lightning", tags: "Spell, Lightning, Chaining", stats: [{ label: "Damage", value: "4–21" }, { label: "Mana cost", value: "10" }, { label: "Chains", value: "2" }] },
  { value: "cleave", label: "Cleave", description: "Attack · Melee", tags: "Attack, Melee, Area", stats: [{ label: "Damage", value: "100%" }, { label: "Attack speed", value: "1.2/s" }] },
  { value: "leap", label: "Leap Slam", description: "Attack · Movement", tags: "Attack, Melee, Movement", stats: [{ label: "Damage", value: "130%" }, { label: "Cooldown", value: "4 s" }], disabled: "Already added" },
];

const lit = shallowRef<Skill | null>(null);
const row = shallowRef<HTMLElement | null>(null);
const anchor = ref<DOMRect>();
const open = ref(false);

function show(option: ListboxOption | null, element: HTMLElement | null) {
  lit.value = (option as Skill | null) ?? null;
  row.value = element;
  anchor.value = element?.getBoundingClientRect();
  open.value = !!element;
}
function dismissed(reason?: TooltipDismissReason) {
  if (reason === "scroll" && row.value) anchor.value = row.value.getBoundingClientRect();
  else open.value = false;
}
const rows = computed(() => lit.value?.stats ?? []);
</script>

<template>
  <div class="flex h-72 w-full max-w-64 flex-col">
    <Listbox :options="SKILLS" label="Skills" search="Search skills" :autofocus="false" class="flex-1" @highlight="show" />
    <Tooltip :open="open" :anchor="anchor" side="right" :title="lit?.label ?? ''" :badge="lit?.description?.split(' · ')[0]" :description="lit?.tags" divider @dismiss="dismissed">
      <TooltipRows :rows="rows" />
    </Tooltip>
  </div>
</template>
