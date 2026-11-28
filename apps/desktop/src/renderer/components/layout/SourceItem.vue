<script setup lang="ts">
// One row of the Sources panel: the name with a quiet word or the linked-group mark after it, and what a caller puts at the end.
import { Link } from "@lucide/vue";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { cn } from "@tavora/official-ui/lib/utils";
import { t } from "../../i18n";
import ModuleIcon from "../ModuleIcon.vue";
import type { SourceRow } from "./source-list";

defineProps<{
  row: SourceRow;
  selected: boolean;
  /** A quiet word after the name: "Panel", or the panel a thing is from. */
  tag?: string | null;
  /** The second line, where no heading says where it is from. */
  where?: string | null;
  /** Without the module's icon: the line above already shows it. */
  bare?: boolean;
}>();
const emit = defineEmits<{ press: [event: MouseEvent] }>();
</script>

<template>
  <div :class="cn('flex items-center gap-1 rounded-md border', selected ? 'border-primary bg-primary/5' : 'hover:bg-accent border-transparent')">
    <ListRow
      class="min-w-0 flex-1 py-1.5"
      :aria-pressed="row.item ? selected : undefined"
      :aria-label="row.add ? t('overlays.layout.addSource', { name: row.name }) : undefined"
      :aria-description="[where ?? tag, row.group ? t('overlays.layout.group') : null].filter(Boolean).join(', ') || undefined"
      @click="emit('press', $event)"
    >
      <template v-if="!bare" #leading><ModuleIcon :module-id="row.moduleId" /></template>
      <span class="flex min-w-0 items-center gap-1.5">
        <span class="truncate font-medium">{{ row.name }}</span>
        <span v-if="row.group" class="text-muted-foreground flex-none" :title="t('overlays.layout.group')" data-testid="layout-linked"><Link class="size-3.5" aria-hidden="true" /></span>
        <span v-if="tag" class="text-muted-foreground min-w-0 truncate text-xs">{{ tag }}</span>
      </span>
      <template v-if="where" #description>{{ where }}</template>
      <template v-if="$slots.trailing" #trailing><slot name="trailing" /></template>
    </ListRow>
    <slot />
  </div>
</template>
