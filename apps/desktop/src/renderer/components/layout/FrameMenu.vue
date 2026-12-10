<script setup lang="ts">
// A frame's menu: the right-click menu of a frame on the canvas (the kit's ContextMenu around the frame opens it next to
// the frame, never at the pointer; LayoutCanvas.vue also opens it from the keyboard) and the ··· menu of a row under "In
// this overlay" (OverlaySources.vue), which reaches frames hidden on the canvas too. With several frames selected it holds
// what works on all of them, like the toolbar. Rows hold an icon, a label and, at the end, a shortcut, the current value
// or the arrow of a submenu. Show and Opacity say what the frames have; when they differ, Mixed, and no choice is picked.
// Each change goes through the Overlay page, so it is one undo step for all. What the toolbar shows is picked in Customize
// toolbar (ToolbarCustomize.vue), only on the canvas, where the toolbar is.
import { Blend, Copy, Keyboard, Monitor, SlidersHorizontal, SquareArrowRight } from "@lucide/vue";
import { computed } from "vue";
import {
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@tavora/official-ui/components/ui/context-menu";
import { Kbd } from "@tavora/official-ui/components/ui/kbd";
import { Tooltip, isTruncated, useTooltip } from "@tavora/official-ui/components/tooltip";
import { cn } from "@tavora/official-ui/lib/utils";
import { hotkeyKeys } from "../../../shared/hotkey-keys";
import type { LayoutItemChange, LayoutItemView } from "../../../shared/layout-view";
import { offered, selectionOf, type FrameActionId } from "../../../shared/layout-toolbar";
import { t } from "../../i18n";
import { frameActions, type FrameAction } from "./frame-actions";
import { send, view } from "./layout-state";
import { MAC } from "../../shortcuts";

const props = withDefaults(
  defineProps<{
    /** The frames the menu is for (the selected ones, or the one it was opened on). */
    items: LayoutItemView[];
    /** Where it opens: on the canvas, or from the list, which has no toolbar to show or customize. */
    place?: "canvas" | "list";
    /**
     * The side it opens on. Reka opens submenus toward the end of the text direction, so a menu that opens left gets
     * `dir="rtl"` on its ContextMenu (its submenus then open left too) and its rows are written left to right again here.
     */
    side?: "left" | "right";
  }>(),
  { place: "canvas", side: "right" },
);
const emit = defineEmits<{ closed: []; customize: [] }>();

const actions = computed(() => frameActions(props.items));
const selection = computed(() => selectionOf(props.items));
const toolbar = computed(() => view.value?.toolbar ?? { show: true, buttons: [] });
const copyTargets = computed(() => view.value?.copyTargets ?? []);

const row = (id: FrameActionId): FrameAction => actions.value[id];
const shown = (id: FrameActionId) => offered(id, selection.value);
/** Rows written left to right in a menu that opens left (see `side`). */
const flow = computed(() => (props.side === "left" ? "[direction:ltr]" : ""));
/** Their submenus open left too, so the arrows on the rows that open them point left. */
const toward = computed(() => (props.side === "left" ? "[&>svg:last-child]:-scale-x-100" : ""));

/** A game's or setup's name cut short in Copy to or Move to shows whole in a tooltip, above its row (beside it are the submenus). */
const nameTip = useTooltip<string>({ side: "top" });
const cut = (row: Element) => {
  const name = row.querySelector("[data-name]");
  return name !== null && isTruncated(name);
};

/** Copy to… games with frames of their own ask what to do: both ways are rows, Replace is the one to be careful with. */
// Only the frames the menu is for go; Copy to above the canvas copies the whole setup.
const copy = (to: string, mode: "replace" | "add") => send({ type: "copy-setup", to, mode, ids: props.items.map((item) => item.id) });

/** The one frame the menu is for, for what only one can have (its key, Move to); null with several. */
const one = computed(() => (props.items.length === 1 ? props.items[0]! : null));

/** The value all the frames share, or null when they differ (Mixed). */
function shared<T>(pick: (item: LayoutItemView) => T): T | null {
  const values = new Set(props.items.map(pick));
  return values.size === 1 ? [...values][0]! : null;
}
const mode = computed(() => shared((item) => item.mode));
const opacity = computed(() => shared((item) => item.opacity));
const modeText = computed(() => (mode.value === null ? t("overlays.layout.mixed") : t(mode.value === "toggle" ? "overlays.mode.toggle" : "overlays.mode.always")));
const opacityText = computed(() => (opacity.value === null ? t("overlays.layout.mixed") : `${opacity.value}%`));
const MODES = ["always", "toggle"] as const;
const OPACITIES = [100, 75, 50, 25] as const;

const set = (change: LayoutItemChange) => send({ type: "set", ids: props.items.map((item) => item.id), change });
function pickMode(value: unknown) {
  if (value === "always" || value === "toggle") set({ mode: value });
}
function pickOpacity(value: unknown) {
  const picked = OPACITIES.find((level) => String(level) === value);
  if (picked) set({ opacity: picked });
}
</script>

<template>
  <ContextMenuContent
    :side="side"
    align="start"
    :class="cn('min-w-56', flow)"
    :aria-label="items.length > 1 ? t('overlays.layout.manyTools') : t('overlays.layout.itemTools')"
    data-testid="layout-frame-menu"
    @close-auto-focus="(event: Event) => (event.preventDefault(), emit('closed'))"
  >
    <ContextMenuItem v-if="shown('settings')" :disabled="row('settings').disabled" data-testid="layout-menu-settings" @select="row('settings').run()">
      <component :is="row('settings').icon" />
      <span class="min-w-0 flex-1 truncate">{{ row("settings").label }}</span>
    </ContextMenuItem>

    <!-- Show: when it is on screen in game, each choice with its hint, and the key of the one frame that shows on a key. -->
    <ContextMenuSub>
      <ContextMenuSubTrigger :class="toward" data-testid="layout-menu-show">
        <Monitor />
        <span class="min-w-0 flex-1 truncate">{{ t("overlays.mode.label") }}</span>
        <span class="text-muted-foreground max-w-28 flex-none truncate text-xs" data-testid="layout-menu-show-value">{{ modeText }}</span>
      </ContextMenuSubTrigger>
      <ContextMenuSubContent :class="cn('w-72', flow)" data-testid="layout-menu-show-list">
        <!-- Mixed: no choice is picked until one is. The menu stays open on a pick, so the key can be set next. -->
        <ContextMenuRadioGroup :model-value="mode ?? ''" @update:model-value="pickMode">
          <ContextMenuRadioItem v-for="choice in MODES" :key="choice" :value="choice" class="items-start pl-2" :data-testid="`layout-menu-show-${choice}`" @select.prevent>
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="truncate">{{ t(choice === "toggle" ? "overlays.mode.toggle" : "overlays.mode.always") }}</span>
              <span class="text-muted-foreground text-xs font-normal">{{ t(choice === "toggle" ? "overlays.mode.toggleHint" : "overlays.mode.alwaysHint") }}</span>
            </span>
          </ContextMenuRadioItem>
        </ContextMenuRadioGroup>
        <template v-if="one && one.mode === 'toggle'">
          <ContextMenuSeparator />
          <!-- The key dialog is the main window's: the layer asks for it through the Overlay page (a "key" message). -->
          <ContextMenuItem class="items-start" data-testid="layout-menu-key" @select="send({ type: 'key', id: one.id })">
            <Keyboard class="mt-0.5" />
            <span class="flex min-w-0 flex-1 flex-col gap-0.5">
              <span class="flex min-w-0 items-center gap-2">
                <span class="min-w-0 flex-1 truncate">{{ one.hotkey ? t("overlays.key.label") : t("overlays.key.set") }}</span>
                <span v-if="one.hotkey" class="flex flex-none items-center gap-1"><Kbd v-for="key in hotkeyKeys(one.hotkey.accelerator, MAC)" :key="key">{{ key }}</Kbd></span>
              </span>
              <span v-if="one.hotkey?.taken" class="text-destructive truncate text-xs" data-testid="layout-menu-key-taken">{{ t("overlays.key.taken") }}</span>
            </span>
          </ContextMenuItem>
        </template>
      </ContextMenuSubContent>
    </ContextMenuSub>

    <ContextMenuSub>
      <ContextMenuSubTrigger :class="toward" data-testid="layout-menu-opacity">
        <Blend />
        <span class="min-w-0 flex-1 truncate">{{ t("overlays.opacity.label") }}</span>
        <span class="text-muted-foreground flex-none text-xs" data-testid="layout-menu-opacity-value">{{ opacityText }}</span>
      </ContextMenuSubTrigger>
      <ContextMenuSubContent :class="cn('min-w-36', flow)" data-testid="layout-menu-opacity-list">
        <ContextMenuRadioGroup :model-value="opacity === null ? '' : String(opacity)" @update:model-value="pickOpacity">
          <ContextMenuRadioItem v-for="value in OPACITIES" :key="value" :value="String(value)" class="pl-2" :data-testid="`layout-menu-opacity-${value}`">{{ value }}%</ContextMenuRadioItem>
        </ContextMenuRadioGroup>
      </ContextMenuSubContent>
    </ContextMenuSub>
    <ContextMenuSeparator />

    <ContextMenuSub>
      <ContextMenuSubTrigger :class="toward" :disabled="copyTargets.length === 0" data-testid="layout-menu-copy">
        <Copy />
        <span class="min-w-0 flex-1 truncate">{{ t("overlays.copy.button") }}</span>
      </ContextMenuSubTrigger>
      <ContextMenuSubContent :class="cn('max-h-[min(20rem,var(--reka-context-menu-content-available-height))] max-w-72 min-w-52', flow)" data-testid="layout-menu-copy-list">
        <template v-for="game in copyTargets" :key="game.id">
          <!-- A game without frames takes the copy at once; one with frames asks how, in a submenu. -->
          <ContextMenuItem v-if="game.frames === 0" v-bind="nameTip.on(game.name, { when: cut })" :data-testid="`layout-menu-copy-${game.id}`" @select="copy(game.id, 'replace')">
            <span class="min-w-0 flex-1 truncate" data-name>{{ game.name }}</span>
            <span class="text-muted-foreground flex-none text-xs">{{ t("overlays.copy.noFrames") }}</span>
          </ContextMenuItem>
          <ContextMenuSub v-else>
            <ContextMenuSubTrigger :class="toward" v-bind="nameTip.on(game.name, { when: cut })" :data-testid="`layout-menu-copy-${game.id}`">
              <span class="min-w-0 flex-1 truncate" data-name>{{ game.name }}</span>
              <span class="text-muted-foreground flex-none text-xs">{{ t("overlays.copy.frames", { count: game.frames }) }}</span>
            </ContextMenuSubTrigger>
            <ContextMenuSubContent :class="flow">
              <ContextMenuItem @select="copy(game.id, 'add')">{{ t("overlays.copy.add") }}</ContextMenuItem>
              <ContextMenuItem variant="destructive" @select="copy(game.id, 'replace')">{{ t("overlays.copy.replace") }}</ContextMenuItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
        </template>
      </ContextMenuSubContent>
    </ContextMenuSub>
    <!-- Move to: one frame, to another setup its workspace may be in. -->
    <ContextMenuSub v-if="one && one.moveTargets.length">
      <ContextMenuSubTrigger :class="toward" data-testid="layout-menu-move">
        <SquareArrowRight />
        <span class="min-w-0 flex-1 truncate">{{ t("overlays.layout.moveTo") }}</span>
      </ContextMenuSubTrigger>
      <ContextMenuSubContent :class="cn('max-h-[min(20rem,var(--reka-context-menu-content-available-height))] max-w-72 min-w-48', flow)" data-testid="layout-menu-move-list">
        <ContextMenuItem
          v-for="target in one.moveTargets"
          :key="target.id"
          v-bind="nameTip.on(target.name, { when: cut })"
          :data-testid="`layout-menu-move-to-${target.id}`"
          @select="send({ type: 'move', id: one.id, to: target.id })"
        >
          <span class="min-w-0 flex-1 truncate" data-name>{{ target.name }}</span>
        </ContextMenuItem>
      </ContextMenuSubContent>
    </ContextMenuSub>
    <ContextMenuSeparator />

    <template v-for="group in ['arrange', 'align'] as const" :key="group">
      <ContextMenuSub>
        <ContextMenuSubTrigger :class="toward" :disabled="row(group).disabled" :data-testid="`layout-menu-${group}`">
          <component :is="row(group).icon" />
          <span class="min-w-0 flex-1 truncate">{{ row(group).label }}</span>
        </ContextMenuSubTrigger>
        <ContextMenuSubContent :class="cn('min-w-52', flow)">
          <ContextMenuItem v-for="id in row(group).children" :key="id" :disabled="row(id).disabled" :data-testid="`layout-menu-${id}`" @select="row(id).run()">
            <component :is="row(id).icon" />
            <span class="min-w-0 flex-1 truncate">{{ row(id).label }}</span>
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
    </template>
    <ContextMenuItem data-testid="layout-menu-lock" @select="row('lock').run()">
      <component :is="row('lock').icon" />
      <span class="min-w-0 flex-1 truncate">{{ row("lock").label }}</span>
    </ContextMenuItem>
    <ContextMenuSeparator />

    <ContextMenuItem v-for="id in ['hide', 'reset', 'reset-size'] as const" :key="id" :disabled="row(id).disabled" :data-testid="`layout-menu-${id}`" @select="row(id).run()">
      <component :is="row(id).icon" />
      <span class="min-w-0 flex-1 truncate">{{ row(id).label }}</span>
    </ContextMenuItem>
    <ContextMenuSeparator />

    <!-- The toolbar group: turn it off, or pick what is in it. Only on the canvas, where the toolbar is. -->
    <template v-if="place === 'canvas'">
      <ContextMenuCheckboxItem :model-value="toolbar.show" data-testid="layout-menu-toolbar" @select="send({ type: 'toolbar', show: !toolbar.show })">
        {{ t("overlays.layout.showToolbar") }}
      </ContextMenuCheckboxItem>
      <ContextMenuItem data-testid="layout-menu-customize" @select="emit('customize')">
        <SlidersHorizontal />
        <span class="min-w-0 flex-1 truncate">{{ t("overlays.layout.customizeToolbar") }}</span>
      </ContextMenuItem>
      <ContextMenuSeparator />
    </template>

    <ContextMenuItem variant="destructive" data-testid="layout-menu-remove" @select="row('remove').run()">
      <component :is="row('remove').icon" />
      <span class="min-w-0 flex-1 truncate">{{ row("remove").label }}</span>
      <ContextMenuShortcut>{{ t("common.deleteKey") }}</ContextMenuShortcut>
    </ContextMenuItem>
    <Tooltip v-bind="nameTip.props" compact :description="nameTip.content ?? undefined" />
  </ContextMenuContent>
</template>
