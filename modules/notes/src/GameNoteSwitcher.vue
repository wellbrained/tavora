<script setup lang="ts">
// Over the game, the note shown is picked here: a small menu in the editor's toolbar with the scratchpad, the pinned
// notes and the rest, as the list has them.
import { ChevronDown, NotebookPen, Pin } from "@lucide/vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@tavora/official-ui/components/ui/dropdown-menu";
import { computed } from "vue";
import { t } from "./i18n";
import { SCRATCHPAD_ID, sections, UNTITLED, type NoteEntry } from "./notes";

const props = defineProps<{ entries: Map<string, NoteEntry>; order: string[]; selectedId: string }>();
const emit = defineEmits<{ select: [id: string] }>();

const grouped = computed(() => sections(props.entries.values(), props.order));
const titleOf = (entry: NoteEntry) => (entry.id === SCRATCHPAD_ID ? t("scratchpad") : entry.title === UNTITLED ? t("untitled") : entry.title);
const shown = computed(() => props.entries.get(props.selectedId) ?? grouped.value.scratchpad);
</script>

<template>
  <DropdownMenu :modal="false">
    <DropdownMenuTrigger as-child>
      <Button variant="ghost" size="sm" class="max-w-56 min-w-0 flex-none gap-1.5" data-testid="game-note-switch" :aria-label="`${t('game.switch')}: ${titleOf(shown)}`">
        <NotebookPen v-if="shown.id === SCRATCHPAD_ID" class="text-muted-foreground" />
        <Pin v-else-if="shown.pinned" class="text-muted-foreground" />
        <span class="truncate font-medium">{{ titleOf(shown) }}</span>
        <ChevronDown class="text-muted-foreground" />
      </Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" class="w-64">
      <DropdownMenuRadioGroup :model-value="selectedId">
        <DropdownMenuRadioItem :value="SCRATCHPAD_ID" data-testid="game-note-scratchpad" @select="emit('select', SCRATCHPAD_ID)">
          <NotebookPen class="text-muted-foreground" />{{ t("scratchpad") }}
        </DropdownMenuRadioItem>
        <template v-if="grouped.pinned.length">
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{{ t("list.pinned") }}</DropdownMenuLabel>
          <DropdownMenuRadioItem v-for="entry in grouped.pinned" :key="entry.id" :value="entry.id" :data-testid="`game-note-${entry.id}`" @select="emit('select', entry.id)">
            <Pin class="text-muted-foreground" /><span class="truncate">{{ titleOf(entry) }}</span>
          </DropdownMenuRadioItem>
        </template>
        <template v-if="grouped.others.length">
          <DropdownMenuSeparator />
          <DropdownMenuLabel>{{ t("list.label") }}</DropdownMenuLabel>
          <DropdownMenuRadioItem v-for="entry in grouped.others" :key="entry.id" :value="entry.id" :data-testid="`game-note-${entry.id}`" @select="emit('select', entry.id)">
            <span class="truncate">{{ titleOf(entry) }}</span>
          </DropdownMenuRadioItem>
        </template>
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
