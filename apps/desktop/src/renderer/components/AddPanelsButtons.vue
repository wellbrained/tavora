<script setup lang="ts">
// A module's Add, the same on its library card, its catalog card and its window. One panel: Add (Add another
// while one is open here). Several panel types: Add all, which opens one of each, with a chevron for the list of
// them: a card drops it under itself (`expanded`, `toggle`), a window shows it in a popover (`popover`).
import { computed } from "vue";
import { Button, type ButtonVariants } from "@tavora/official-ui/components/ui/button";
import { ButtonGroup } from "@tavora/official-ui/components/ui/button-group";
import { Popover, PopoverContent, PopoverTrigger } from "@tavora/official-ui/components/ui/popover";
import { cn } from "@tavora/official-ui/lib/utils";
import { ChevronDown } from "@lucide/vue";
import type { HostViewState } from "../../shared/host-api";
import { state } from "../host";
import { t } from "../i18n";
import { ADD_CLASS } from "../lib/add-class";
import PanelTypeRows from "./PanelTypeRows.vue";

const props = defineProps<{
  module: HostViewState["modules"][number];
  /** The test id of Add (one panel) or Add all (several). */
  testid: string;
  /** The test id of the chevron. */
  toggleTestid: string;
  size?: ButtonVariants["size"];
  popover?: boolean;
  /** Whether the card's dropped list shows, and its element's id. */
  expanded?: boolean;
  controls?: string;
  /** Why nothing can be added here, or null. */
  blocked?: string | null;
}>();
const emit = defineEmits<{ add: [panelTypes: string[]]; addPanel: [panelType: string]; toggle: [] }>();

const several = computed(() => props.module.panels.length > 1);
const open = computed(() => state.value?.panels.some((panel) => panel.moduleId === props.module.id) ?? false);
const addAll = () => emit("add", props.module.panels.map((type) => type.id));
</script>

<template>
  <ButtonGroup v-if="several" class="shrink-0">
    <Button :size="size" variant="outline" :class="ADD_CLASS" :disabled="!!blocked" :disabled-reason="blocked ?? undefined"
      :data-testid="testid" :aria-label="t('addModule.addAllLabel', { name: module.name })" @click="addAll"
    >{{ t("addModule.addAll") }}</Button>
    <Popover v-if="popover">
      <PopoverTrigger as-child>
        <Button :size="size" variant="outline" :class="cn(ADD_CLASS, 'px-2 data-[state=open]:[&>svg]:rotate-180')" :disabled="!!blocked" :disabled-reason="blocked ?? undefined"
          :data-testid="toggleTestid" :aria-label="t('addModule.showPanels', { name: module.name })"
        ><ChevronDown class="size-4 transition-transform motion-reduce:transition-none" /></Button>
      </PopoverTrigger>
      <PopoverContent align="end" class="w-72 p-3">
        <PanelTypeRows :module="module" @add="emit('addPanel', $event)" />
      </PopoverContent>
    </Popover>
    <Button v-else :size="size" variant="outline" :class="cn(ADD_CLASS, 'px-2')" :disabled="!!blocked" :disabled-reason="blocked ?? undefined"
      :data-testid="toggleTestid" :aria-label="t('addModule.showPanels', { name: module.name })" :aria-expanded="expanded" :aria-controls="controls" @click="emit('toggle')"
    ><ChevronDown :class="cn('size-4 transition-transform motion-reduce:transition-none', expanded && 'rotate-180')" /></Button>
  </ButtonGroup>
  <Button v-else :size="size" variant="outline" :class="ADD_CLASS" :disabled="!!blocked" :disabled-reason="blocked ?? undefined"
    :data-testid="testid" :aria-label="t('addModule.addLabel', { name: module.name })" @click="addAll"
  >{{ open ? t("addModule.addAnother") : t("common.add") }}</Button>
</template>
