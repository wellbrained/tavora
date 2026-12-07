<script setup lang="ts">
// Where the popover points, when something other than the trigger should carry it.
import type { PopoverAnchorProps } from "reka-ui";
import { unrefElement } from "@vueuse/core";
import { PopoverAnchor } from "reka-ui";
import { onBeforeUnmount, useTemplateRef } from "vue";
import { injectPopupAnchor } from "../../../lib/edge-align";

const props = defineProps<PopoverAnchorProps>();
const element = useTemplateRef<InstanceType<typeof PopoverAnchor>>("element");
const anchor = injectPopupAnchor();
const own = () => props.reference ?? (unrefElement(element) as Element | undefined) ?? null;
if (anchor) anchor.value = own;
// Gone, the panel hangs on the trigger again.
onBeforeUnmount(() => anchor?.value === own && (anchor.value = null));
</script>

<template>
  <PopoverAnchor ref="element" data-slot="popover-anchor" v-bind="props">
    <slot />
  </PopoverAnchor>
</template>
