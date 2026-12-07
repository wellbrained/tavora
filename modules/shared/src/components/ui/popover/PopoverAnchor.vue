<script setup lang="ts">
// Where the popover points, when something other than the trigger should carry it.
import type { PopoverAnchorProps } from "reka-ui";
import { unrefElement } from "@vueuse/core";
import { PopoverAnchor } from "reka-ui";
import { useTemplateRef } from "vue";
import { registerPopupAnchor } from "../../../lib/edge-align";

const props = defineProps<PopoverAnchorProps>();
const element = useTemplateRef<InstanceType<typeof PopoverAnchor>>("element");
registerPopupAnchor(() => props.reference ?? unrefElement(element));
</script>

<template>
  <PopoverAnchor ref="element" data-slot="popover-anchor" v-bind="props">
    <slot />
  </PopoverAnchor>
</template>
