<script setup lang="ts">
// One row of the Sources panel: the name with a quiet word or the linked-group mark after it. A row of the list ends in a
// + or, once it is in the setup, a check; a row under "In this overlay" takes its buttons from the caller.
import { Check, Link, Plus } from "@lucide/vue";
import { computed } from "vue";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { cn } from "@tavora/official-ui/lib/utils";
import { t } from "../../i18n";
import ModuleIcon from "../ModuleIcon.vue";
import type { SourceRow } from "./source-list";

const props = defineProps<{
  row: SourceRow;
  selected: boolean;
  /** A quiet word after the name: "Panel", or the panel a thing is from. */
  tag?: string | null;
  /** The second line, where no heading says where it is from. */
  where?: string | null;
  /** Without the module's icon: the line above already shows it. */
  bare?: boolean;
  /** A row of the list, with the + or the check. */
  listed?: boolean;
}>();
const emit = defineEmits<{ press: [event: MouseEvent] }>();

/** What a screen reader hears after the name. A row with a name of its own ("Add …") doesn't read what is in it. */
const said = computed(() =>
  [
    props.row.add ? (props.where ?? props.tag) : null,
    props.row.group ? t("overlays.layout.group") : null,
    props.listed && props.row.item ? t("overlays.layout.inOverlay") : null,
  ]
    .filter(Boolean)
    .join(", "),
);
</script>

<template>
  <div :class="cn('flex items-center gap-1 rounded-md border', selected ? 'border-primary bg-primary/5' : 'hover:bg-accent border-transparent')">
    <ListRow
      class="min-w-0 flex-1 py-1.5"
      :aria-pressed="row.item ? selected : undefined"
      :aria-label="row.add ? t('overlays.layout.addSource', { name: row.name }) : undefined"
      :aria-description="said || undefined"
      @click="emit('press', $event)"
    >
      <template v-if="!bare" #leading><ModuleIcon :module-id="row.moduleId" /></template>
      <span class="flex min-w-0 items-center gap-1.5">
        <span class="truncate font-medium">{{ row.name }}</span>
        <span v-if="row.group" class="text-muted-foreground flex-none" :title="t('overlays.layout.group')" data-testid="layout-linked"><Link class="size-3.5" aria-hidden="true" /></span>
        <span v-if="tag" class="text-muted-foreground min-w-0 truncate text-xs">{{ tag }}</span>
      </span>
      <template v-if="where" #description>{{ where }}</template>
      <template v-if="listed" #trailing>
        <Check v-if="row.item" class="text-primary size-4" aria-hidden="true" />
        <Plus v-else class="size-4" aria-hidden="true" />
      </template>
    </ListRow>
    <slot />
  </div>
</template>
