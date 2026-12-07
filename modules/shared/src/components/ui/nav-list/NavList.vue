<script setup lang="ts">
// A vertical list of sections for a side navigation, such as the categories in Settings. Up and
// down arrows, Home and End move between entries; Tab enters and leaves the list in one stop. Each group sits in a box
// of its own: plain by default, `groupClass` (and a group's own `class`) can turn it into a plate. When the focused entry
// goes (a module removed, say), the focus moves to the next entry, else the one before (useFocusRecovery).
import { computed, ref, type HTMLAttributes } from "vue";
import { useFocusRecovery } from "../../../focus-recovery";
import { cn } from "../../../lib/utils";
import type { NavGroup } from "./types";

const props = defineProps<{ groups: NavGroup[]; label: string; modelValue?: string | null; class?: HTMLAttributes["class"]; headingClass?: HTMLAttributes["class"]; iconClass?: HTMLAttributes["class"]; groupClass?: HTMLAttributes["class"] }>();
const emit = defineEmits<{
  "update:modelValue": [id: string];
  /** Every press, also on the entry that is already selected. */
  select: [id: string];
}>();

const list = ref<HTMLElement | null>(null);
useFocusRecovery(list);
const all = computed(() => props.groups.flatMap((group) => group.items));
/** The entry Tab lands on: the selected one, or else the first. */
const tabStop = computed(() => (all.value.some((item) => item.id === props.modelValue) ? props.modelValue : all.value[0]?.id));

function pick(id: string) {
  emit("update:modelValue", id);
  emit("select", id);
}

function onKey(event: KeyboardEvent) {
  const steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 };
  const buttons = [...(list.value?.querySelectorAll<HTMLButtonElement>("button[data-nav-item]") ?? [])];
  const at = buttons.indexOf(event.target as HTMLButtonElement);
  if (at < 0) return;
  let next: number;
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = buttons.length - 1;
  else if (event.key in steps) next = (at + steps[event.key]! + buttons.length) % buttons.length;
  else return;
  event.preventDefault();
  buttons[next]?.focus();
}
</script>

<template>
  <nav ref="list" data-slot="nav-list" :aria-label="label" :class="cn('flex flex-col gap-0.5', props.class)" @keydown="onKey">
    <div v-for="(group, index) in groups" :key="group.heading ?? index" data-slot="nav-group" :class="cn('flex flex-col gap-0.5', props.groupClass, group.class)">
      <div v-if="group.heading && group.divider" :class="cn('flex items-center gap-2 px-3 pb-1', index > 0 ? 'pt-6' : 'pt-1', props.headingClass)" data-slot="nav-divider">
        <span class="bg-border h-px flex-1" aria-hidden="true" />
        <h3 class="text-muted-foreground flex items-center gap-1.5 text-xs font-semibold tracking-wider uppercase">
          <component :is="group.icon" v-if="group.icon" class="size-3.5 flex-none" aria-hidden="true" />
          {{ group.heading }}
        </h3>
        <span class="bg-border h-px flex-1" aria-hidden="true" />
      </div>
      <h3 v-else-if="group.heading" :class="cn('text-muted-foreground flex items-center gap-1.5 px-3 pb-1 text-xs font-semibold tracking-wider uppercase', index > 0 && 'pt-4', props.headingClass)">
        <component :is="group.icon" v-if="group.icon" class="size-3.5 flex-none" aria-hidden="true" />
        {{ group.heading }}
      </h3>
      <button
        v-for="item in group.items"
        :key="item.id"
        type="button"
        data-nav-item
        :data-focus-row="item.id"
        :tabindex="item.id === tabStop ? 0 : -1"
        :aria-current="item.id === modelValue ? 'page' : undefined"
        :title="item.title"
        :data-testid="item.testid"
        :style="item.level ? { paddingLeft: `calc(0.75rem + ${item.level} * 1rem)` } : undefined"
        :class="
          cn(
            'text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-ring group flex h-[var(--style-control-height,32px)] shrink-0 items-center gap-3 rounded-lg px-3 text-left font-medium whitespace-nowrap transition-colors duration-(--duration-press) ease-(--ease-out-strong) outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2',
            item.id === modelValue && 'bg-primary/10 text-foreground hover:bg-primary/15',
          )
        "
        @click="pick(item.id)"
      >
        <component :is="item.icon" v-if="item.icon" :class="cn('size-4 flex-none transition-colors duration-(--duration-press) ease-(--ease-out-strong)', item.id === modelValue ? 'text-primary' : 'group-hover:text-primary/80', props.iconClass)" aria-hidden="true" />
        <span data-nav-label class="min-w-0 flex-1 truncate">{{ item.label }}</span>
        <span
          v-if="item.status"
          role="img"
          :aria-label="item.statusLabel"
          :data-status="item.status"
          :class="cn('size-[7px] flex-none rounded-full', item.status === 'on' ? 'bg-success' : 'shadow-[inset_0_0_0_1.5px_var(--input)]')"
        />
        <!-- rules-allow: palette white on the red fill, as on the destructive Button -->
        <span v-if="item.badge !== undefined" :data-testid="item.badgeTestid" :class="cn('text-xs tabular-nums', (item.badgeTone === 'destructive' || item.badgeAccent) && 'inline-flex h-5 min-w-5 items-center justify-center rounded-sm px-1.5', item.badgeTone === 'destructive' ? 'bg-destructive text-white dark:bg-destructive/80' : item.badgeAccent ? 'bg-primary-fill text-primary-fill-foreground' : item.id === modelValue ? 'text-primary' : 'text-muted-foreground')">{{ item.badge }}</span>
      </button>
    </div>
  </nav>
</template>
