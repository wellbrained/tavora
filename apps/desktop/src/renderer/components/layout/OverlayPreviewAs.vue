<script setup lang="ts">
// "Preview as" on the Overlay page's toolbar: the shape the canvas is shown in. One Select with groups: the setup's own
// shape first, then the usual screen shapes, then the connected monitors, each drawn small in front (the kit's ScreenLayout)
// with its model, place and size under its name. The page keeps its live panels paused while the list is open.
import { computed, ref } from "vue";
import { ScreenLayout } from "@tavora/official-ui/components/ui/screen-layout";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from "@tavora/official-ui/components/ui/select";
import type { LayoutPreviewOption } from "../../../shared/layout-view";
import { t } from "../../i18n";
import { selectLook } from "./select-look";

const props = defineProps<{ options: LayoutPreviewOption[] }>();
const choice = defineModel<string>({ required: true });

const groups = computed(() =>
  [
    { id: "current", title: null, options: props.options.filter((item) => item.group === "current") },
    { id: "shapes", title: t("overlays.layout.previewShapes"), options: props.options.filter((item) => item.group === "shapes") },
    { id: "monitors", title: t("overlays.layout.previewMonitors"), options: props.options.filter((item) => item.group === "monitors") },
  ].filter((group) => group.options.length > 0),
);

/** A press on the words "Preview as" opens the list, as for "Overlay for": a Select on its own would only take the focus. */
const open = ref(false);
</script>

<template>
  <label class="flex items-center gap-2 text-sm">
    <span class="text-muted-foreground" @click.prevent="open = true">{{ t("overlays.layout.previewAs") }}</span>
    <Select v-model="choice" v-model:open="open">
      <SelectTrigger :class="selectLook" :aria-label="t('overlays.layout.previewAs')" data-testid="layout-preview">
        <!-- Every name sits in the same cell, hidden but for the picked one, so the button keeps one width. -->
        <template #value>
          <span class="grid min-w-0">
            <span v-for="item in options" :key="item.id" class="invisible col-start-1 row-start-1 truncate" aria-hidden="true">{{ item.label }}</span>
            <SelectValue class="col-start-1 row-start-1" />
          </span>
        </template>
      </SelectTrigger>
      <SelectContent align="start" :side-offset="2" :collision-padding="8" class="shadow-elevation-3 max-w-96 min-w-80 rounded-lg" data-testid="layout-preview-menu">
        <template v-for="(group, index) in groups" :key="group.id">
          <SelectSeparator v-if="index > 0" />
          <SelectGroup>
            <SelectLabel v-if="group.title">{{ group.title }}</SelectLabel>
            <SelectItem
              v-for="item in group.options"
              :key="item.id"
              :value="item.id"
              :description="item.description"
              class="items-center [&>span]:min-w-0"
              :data-testid="`layout-preview-option-${item.id}`"
            >
              <template #thumb><ScreenLayout :screens="item.screens" :active="item.active" /></template>
              <span class="block truncate">{{ item.label }}</span>
            </SelectItem>
          </SelectGroup>
        </template>
      </SelectContent>
    </Select>
  </label>
</template>
