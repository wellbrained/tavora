<script setup lang="ts">
// A card beside the lit row of a Listbox: `highlight` hands over the option and the row's element whenever the lit row
// changes (pointer, ↑ ↓, a new search), and null when no row is lit. The kit's Tooltip opens beside that element. A key
// scrolls the row into view, which the Tooltip takes for the page moving away, so a "scroll" puts the card back on the row.
import { Listbox, type ListboxOption } from "@tavora/official-ui/components/ui/listbox";
import { Tooltip, TooltipRows, type TooltipDismissReason } from "@tavora/official-ui";
import { ref, shallowRef } from "vue";

interface Skill extends ListboxOption {
  kind: string
  tags: string
  stats: { label: string; value: string }[]
}
const SKILLS: Skill[] = [
  { value: "ember", kind: "Spell", label: "Ember Bolt", description: "Spell · Fire", tags: "Spell, Fire", stats: [{ label: "Damage", value: "12–18" }, { label: "Mana cost", value: "8" }, { label: "Cast time", value: "0.8 s" }] },
  { value: "frost", kind: "Spell", label: "Frost Lance", description: "Spell · Cold", tags: "Spell, Cold", stats: [{ label: "Damage", value: "9–15" }, { label: "Mana cost", value: "11" }, { label: "Cast time", value: "1.0 s" }] },
  { value: "arc", kind: "Spell", label: "Arc", description: "Spell · Lightning", tags: "Spell, Lightning, Chaining", stats: [{ label: "Damage", value: "4–21" }, { label: "Mana cost", value: "10" }, { label: "Chains", value: "2" }] },
  { value: "cleave", kind: "Attack", label: "Cleave", description: "Attack · Melee", tags: "Attack, Melee, Area", stats: [{ label: "Damage", value: "100%" }, { label: "Attack speed", value: "1.2/s" }] },
  { value: "leap", kind: "Attack", label: "Leap Slam", description: "Attack · Movement", tags: "Attack, Melee, Movement", stats: [{ label: "Damage", value: "130%" }, { label: "Cooldown", value: "4 s" }], disabled: "Already added" },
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
// Whether the row can be seen: inside the window and inside its list, which scrolls.
function seen(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  const list = element.closest("[role=listbox]")?.getBoundingClientRect();
  return rect.bottom > 0 && rect.top < innerHeight && (!list || (rect.bottom > list.top && rect.top < list.bottom));
}
function dismissed(reason?: TooltipDismissReason) {
  // A key scrolls the row into view, and the page may scroll under the card: the card follows the row while it is seen.
  if (reason === "scroll" && row.value && seen(row.value)) anchor.value = row.value.getBoundingClientRect();
  else open.value = false;
}
</script>

<template>
  <div class="flex h-72 w-full max-w-64 flex-col">
    <Listbox :options="SKILLS" label="Skills" search="Search skills" :autofocus="false" class="flex-1" @highlight="show" />
    <Tooltip :open="open" :anchor="anchor" side="right" :title="lit?.label ?? ''" :badge="lit?.kind" :description="lit?.tags" divider @dismiss="dismissed">
      <TooltipRows :rows="lit?.stats ?? []" />
    </Tooltip>
  </div>
</template>
