<script setup lang="ts">
// In one settings section every Picker and Select beside a row's name is as wide as the widest of them, up to 20rem, so
// their edges line up. A longer choice ends in "…" and the tooltip says it whole. The next section has its own width.
import { SettingsRow, SettingsSection } from "@tavora/official-ui/components/ui/module-settings";
import { Picker } from "@tavora/official-ui/components/ui/picker";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@tavora/official-ui/components/ui/select";
import { Switch } from "@tavora/official-ui/components/ui/switch";
import { ref } from "vue";

const picks = ref<Record<string, string>>({ medicine: "deflect" });
const ROWS = [
  { id: "medallion", label: "The Medallion", hint: "Act 2", options: [
    { value: "charges", label: "+1 charm slot, 30% more charm charges" },
    { value: "longer", label: "+1 charm slot, 30% longer charm effects" },
  ] },
  { id: "medicine", label: "Tribal medicine", hint: "Act 4", options: [
    { value: "more", label: "30% more armour, evasion and energy shield" },
    { value: "deflect", label: "Armour also counts against elemental damage, more deflection and faster energy shield recharge" },
  ] },
  { id: "test", label: "Tawhoa's test", hint: "Act 4", options: [
    { value: "dex", label: "+5 Dexterity" },
    { value: "lightning", label: "+5% Lightning Res" },
  ] },
];
const shown = ref("open");
const labels = ref(true);
</script>

<template>
  <div class="w-full max-w-2xl">
    <SettingsSection title="Reward picks">
      <SettingsRow v-for="row in ROWS" :key="row.id" :label="row.label" :hint="row.hint">
        <Picker :model-value="picks[row.id] ?? ''" :label="row.label" :options="row.options" placeholder="Not picked yet" @update:model-value="picks[row.id] = $event" />
      </SettingsRow>
    </SettingsSection>
    <SettingsSection title="Map">
      <SettingsRow label="Show on map">
        <Select v-model="shown">
          <SelectTrigger aria-label="Show on map"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All rewards</SelectItem>
            <SelectItem value="open">Only open ones</SelectItem>
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow label="Labels">
        <Switch v-model="labels" aria-label="Labels" />
      </SettingsRow>
    </SettingsSection>
  </div>
</template>
