<script setup lang="ts">
// A module's panel types, each with how many are open here and its own Add: the library's and the catalog's
// dropped list (PanelDropdown.vue) and the module window's popover (AddPanelsButtons.vue).
import { Button } from "@tavora/official-ui/components/ui/button";
import { cn } from "@tavora/official-ui/lib/utils";
import type { HostViewState } from "../../shared/host-api";
import { state } from "../host";
import { t } from "../i18n";
import { ADD_CLASS } from "../lib/add-class";
import ModuleIcon from "./ModuleIcon.vue";

const props = defineProps<{ module: HostViewState["modules"][number] }>();
const emit = defineEmits<{ add: [panelType: string] }>();

const openCount = (panelType: string) => state.value?.panels.filter((panel) => panel.moduleId === props.module.id && panel.panelType === panelType).length ?? 0;
</script>

<template>
  <ul class="flex flex-col gap-1" :aria-label="t('addModule.panels', { name: module.name })" :data-testid="`panel-types-${module.id}`">
    <li v-for="type in module.panels" :key="type.id" class="flex items-center gap-2">
      <ModuleIcon :module-id="module.id" :panel-type="type.id" />
      <span class="min-w-0 flex-1 truncate text-sm">{{ type.name }}</span>
      <span v-if="openCount(type.id)" class="text-primary text-xs">{{ t("addModule.open", { count: openCount(type.id) }) }}</span>
      <Button
        size="sm"
        variant="outline"
        :class="cn(ADD_CLASS, 'h-7')"
        :data-testid="`open-${module.id}-${type.id}`"
        :aria-label="t('addModule.addLabel', { name: `${module.name}: ${type.name}` })"
        @click="emit('add', type.id)"
        >{{ openCount(type.id) ? t("addModule.addAnother") : t("common.add") }}</Button
      >
    </li>
  </ul>
</template>
