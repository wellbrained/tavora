<script setup lang="ts">
// The Overlay page's Sources panel. On top, what the setup holds ("In this overlay"), each with a ··· (the frame's menu,
// FrameMenu.vue, as on the canvas: also for frames hidden there) and an eye (hide on the canvas only). Under it,
// everything from every workspace that can go in, one section per workspace: a panel added as a whole is one row, and what a panel lists itself (overlay.setSources: Clock & Counter's
// clocks, counters and groups) folds under its module's name, tied to it by tree lines (which ones are open: source-folds.ts). A row that is in the
// setup shows a check instead of the +. Panels that can't go in aren't listed. The list keeps its order, and adding from
// it doesn't move the rows under the pointer. A search shows its matches from all workspaces in one list; when it finds
// nothing but names a panel that can't be used, one quiet line says why. What is listed is worked out in source-list.ts.
// Beside the heading, the Samples switch: whether frames with nothing live show their module's sample (one setting for all).
import { Ellipsis, Eye, EyeOff } from "@lucide/vue";
import { computed, ref, useTemplateRef, watch, nextTick } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@tavora/official-ui/components/ui/collapsible";
import { ContextMenu, ContextMenuTrigger } from "@tavora/official-ui/components/ui/context-menu";
import { CountTo } from "@tavora/official-ui/components/ui/count-to";
import { SearchInput } from "@tavora/official-ui/components/ui/search-input";
import { SwitchField } from "@tavora/official-ui/components/ui/switch";
import type { SourceBlock } from "../../../shared/layout-view";
import { state } from "../../host";
import { t } from "../../i18n";
import { normalize } from "../../lib/search";
import ModuleIcon from "../ModuleIcon.vue";
import FrameMenu from "./FrameMenu.vue";
import { selectedItems, send, view } from "./layout-state";
import { useSourceFolds } from "./source-folds";
import SourceItem from "./SourceItem.vue";
import { addedRows, searchRows, sourceRows, sourceSections, whereLine, type SourceRow } from "./source-list";

const query = ref("");
const searching = computed(() => query.value.trim() !== "");

const current = computed(() => view.value);
const moduleName = (id: string) => state.value?.modules.find((module) => module.id === id)?.name;
const rows = computed(() => (current.value ? sourceRows(current.value, moduleName) : []));
const added = computed(() => (current.value ? addedRows(current.value, rows.value, moduleName) : []));
const sections = computed(() => sourceSections(rows.value));
const folds = useSourceFolds(() => current.value?.gameId ?? "", () => sections.value);
const matches = (list: SourceRow[]) => (searching.value ? searchRows(list, query.value, t("overlays.layout.group")) : list);
const addedShown = computed(() => matches(added.value));
const results = computed(() => (searching.value ? matches(rows.value) : []));
const nothing = computed(() => (searching.value ? !results.value.length && !addedShown.value.length : !rows.value.length && !added.value.length));

/** One quiet line when the search finds nothing but names a panel that can't be used here, with why. */
const blockedLine = computed<string | null>(() => {
  const text = normalize(query.value.trim());
  const shown = current.value;
  if (!text || !shown || !nothing.value) return null;
  for (const source of shown.sources) {
    if (!normalize(`${source.name} ${source.from}`).includes(text)) continue;
    const block: SourceBlock | null = source.block;
    if (block === null || block === "in-setup") continue;
    return t("overlays.layout.blockedLine", { name: source.name, reason: t(`overlays.layout.block.${block}`, { game: source.game ?? "" }) });
  }
  return null;
});

const selected = (row: SourceRow) => row.item !== null && (current.value?.selected.includes(row.item) ?? false);
const hidden = (row: SourceRow) => current.value?.items.find((item) => item.id === row.item)?.hiddenOnCanvas ?? false;

// ── The frame's menu on a row of "In this overlay" ─────────────────
// The ···, a right-click, the menu key and Shift+F10 open it next to the row (the kit's trigger anchors it there), on the
// side of the canvas, so it and its submenus never cover the list. It is the canvas's menu without the toolbar's rows.

/** The frame the menu was opened on; the menu is for the selected frames when it is one of them, else for it alone. */
const menuId = ref<string | null>(null);
const menuItems = computed(() => {
  const selected = selectedItems(current.value);
  return selected.some((item) => item.id === menuId.value) ? selected : (current.value?.items ?? []).filter((item) => item.id === menuId.value);
});
/** Toward the canvas: away from the side the Sources are on (Settings > Overlays puts them left or right). */
const menuSide = computed(() => (state.value?.gameOverlays.sidebar === "left" ? "right" : "left"));
/** What opened the menu, which gets the focus back when it closes. */
let opener: HTMLElement | null = null;
/** When the keyboard last opened it: the browser may send its own contextmenu for the same key press, which is let go. */
let keyOpened = -Infinity;

/** Opening it for a frame that isn't selected selects it first, as a right-click on the canvas does. */
function aim(id: string) {
  menuId.value = id;
  if (!(current.value?.selected ?? []).includes(id)) send({ type: "select", id });
}

/** Opens the menu of a row from its ··· or the keyboard, by the same event a right-click gives its trigger. */
function openMenu(item: string, from: HTMLElement) {
  const row = from.closest("li")?.querySelector<HTMLElement>("[data-menu-row]");
  if (!row) return;
  opener = from;
  aim(item);
  row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
}

/** A right-click on the row (or the browser's own event for the menu key): the row's button gets the focus back. */
function rowContextMenu(event: MouseEvent, item: string) {
  if (!event.isTrusted) return;
  if (performance.now() - keyOpened < 1000) {
    // The same key press, already handled: the menu is open. Only this one is let go; a right-click after it opens as usual.
    keyOpened = -Infinity;
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  opener = (event.currentTarget as Element).querySelector<HTMLElement>("[data-slot=list-row]");
  aim(item);
}

function rowKey(event: KeyboardEvent, item: string) {
  if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
  event.preventDefault();
  keyOpened = performance.now();
  openMenu(item, document.activeElement instanceof HTMLElement ? document.activeElement : (event.currentTarget as HTMLElement));
}

function menuClosed() {
  const back = opener;
  opener = null;
  if (back?.isConnected) back.focus();
}

// Adding puts a row into "In this overlay", above the list: the row that was clicked stays where it was.
const scroller = useTemplateRef<HTMLElement>("scroller");
/** Room under the list, for when it is too short to scroll by what was added above it. */
const room = ref(0);
let anchor: { key: string; top: number; setup: string; until: number } | null = null;
const rowElement = (key: string) => scroller.value?.querySelector(`[data-row="${CSS.escape(key)}"]`);

function press(row: SourceRow, event: MouseEvent) {
  anchor = null;
  if (row.item) send({ type: "select", id: current.value?.selection === row.item ? null : row.item });
  else if (row.add && current.value) {
    const element = (event.currentTarget as Element).closest("[data-row]");
    if (element) anchor = { key: row.key, top: element.getBoundingClientRect().top, setup: current.value.gameId, until: performance.now() + 2000 };
    send({ type: "add-source", ...row.add });
  }
}

watch(
  current,
  async () => {
    const held = anchor;
    if (!held) return;
    if (current.value?.gameId !== held.setup || performance.now() > held.until) {
      anchor = null;
      return;
    }
    // Not added yet: another change of the page came first.
    if (!rows.value.find((row) => row.key === held.key)?.item) return;
    anchor = null;
    const moved = () => (rowElement(held.key)?.getBoundingClientRect().top ?? held.top) - held.top;
    if (scroller.value) scroller.value.scrollTop += moved();
    const short = moved();
    const list = scroller.value;
    if (!list || short < 1) return;
    // A list that doesn't fill its box has that space to make up first, or it still can't scroll.
    const free = list.getBoundingClientRect().bottom - (list.lastElementChild?.getBoundingClientRect().bottom ?? 0);
    room.value += short + Math.max(0, free);
    await nextTick();
    if (scroller.value) scroller.value.scrollTop += short;
  },
  { flush: "post" },
);
watch([query, () => current.value?.gameId], () => {
  room.value = 0;
  anchor = null;
});
</script>

<template>
  <section class="bg-card flex min-h-0 flex-1 flex-col gap-2 overflow-hidden rounded-lg border py-3 pr-3 pl-3" :aria-label="t('overlays.layout.sources')" data-testid="layout-sources">
    <div class="flex items-center justify-between gap-2 px-1">
      <!-- rules-allow: all-caps a small label naming a group, as the owner picked -->
      <h2 class="text-muted-foreground min-w-0 truncate text-xs font-medium tracking-wide uppercase">{{ t("overlays.layout.sources") }}</h2>
      <SwitchField class="flex-none items-center gap-2" :label="t('overlays.layout.samples')" :model-value="current?.samples ?? true" data-testid="layout-samples" @update:model-value="(show: boolean) => send({ type: 'samples', show })" />
    </div>
    <SearchInput v-model="query" :placeholder="t('overlays.layout.search')" :aria-label="t('overlays.layout.search')" data-testid="layout-search" />
    <div ref="scroller" class="-mr-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1 [scrollbar-gutter:stable]" data-testid="layout-sources-list">
      <div v-if="!searching || addedShown.length" class="flex flex-col gap-1">
        <!-- rules-allow: all-caps a small label naming a group, as the owner picked -->
        <h3 class="text-muted-foreground px-2 text-xs font-medium tracking-wide uppercase">
          {{ t("overlays.layout.inOverlay") }} ·
          <span data-testid="layout-count"><CountTo :value="current?.items.length ?? 0" :format="(shown) => t('overlays.layout.count', { count: shown, max: current?.limit ?? 0 })" /></span>
        </h3>
        <ul v-if="addedShown.length" class="flex flex-col gap-1">
          <li v-for="row in addedShown" :key="row.item!" :data-testid="`layout-added-${row.item}`" @contextmenu.capture="rowContextMenu($event, row.item!)" @keydown="rowKey($event, row.item!)">
            <ContextMenu :dir="menuSide === 'left' ? 'rtl' : 'ltr'">
              <ContextMenuTrigger as-child>
                <SourceItem :row="row" :selected="selected(row)" :where="whereLine(row)" data-menu-row @press="press(row, $event)">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-haspopup="menu"
                    :aria-label="t('overlays.layout.itemToolsNamed', { name: row.name })"
                    :title="t('overlays.layout.itemToolsNamed', { name: row.name })"
                    :data-testid="`layout-more-${row.item}`"
                    @click="openMenu(row.item!, $event.currentTarget as HTMLElement)"
                  >
                    <Ellipsis />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    :aria-label="hidden(row) ? t('overlays.layout.showOnCanvas') : t('overlays.layout.hideOnCanvas')"
                    :title="hidden(row) ? t('overlays.layout.showOnCanvas') : t('overlays.layout.hideOnCanvas')"
                    :data-testid="`layout-eye-${row.item}`"
                    @click="send({ type: 'canvas-hidden', id: row.item!, hidden: !hidden(row) })"
                  >
                    <EyeOff v-if="hidden(row)" />
                    <Eye v-else />
                  </Button>
                </SourceItem>
              </ContextMenuTrigger>
              <FrameMenu v-if="menuId === row.item" :items="menuItems" place="list" :side="menuSide" @closed="menuClosed" />
            </ContextMenu>
          </li>
        </ul>
      </div>

      <p v-if="nothing" class="text-muted-foreground px-2 py-2 text-sm" :data-testid="blockedLine ? 'layout-blocked' : 'layout-empty'">{{ blockedLine ?? (searching ? t("overlays.layout.noSources") : t("overlays.layout.nothing")) }}</p>

      <ul v-if="results.length" :class="['flex flex-col gap-1', addedShown.length && 'border-t pt-3']">
        <li v-for="row in results" :key="row.key" :data-row="row.key" :data-testid="`layout-source-${row.key}`">
          <SourceItem :row="row" :selected="selected(row)" :where="whereLine(row)" listed @press="press(row, $event)" />
        </li>
      </ul>

      <template v-if="!searching">
        <div v-for="section in sections" :key="section.id" class="flex flex-col gap-1 border-t pt-3" :data-testid="`layout-section-${section.id}`">
          <!-- rules-allow: all-caps a small label naming a group, as the owner picked -->
          <h3 class="text-muted-foreground truncate px-2 text-xs font-medium tracking-wide uppercase">{{ section.name }}</h3>
          <ul class="flex flex-col gap-1">
            <template v-for="entry in section.entries" :key="entry.key">
              <li v-if="entry.module === null" :data-row="entry.row.key" :data-testid="`layout-source-${entry.row.key}`">
                <SourceItem :row="entry.row" :selected="selected(entry.row)" gutter listed @press="press(entry.row, $event)" />
              </li>
              <li v-else :data-testid="`layout-module-${entry.key}`">
                <!-- Keyed by the overlay: switching to another one shows its folds at once, without motion. -->
                <Collapsible :key="current?.gameId" :open="folds.isOpen(entry.key)" @update:open="(open: boolean) => folds.set(entry.key, open)">
                  <CollapsibleTrigger class="hover:bg-accent min-h-8 cursor-pointer px-2.25 py-1.5">
                    <span class="inline-flex min-w-5 flex-none justify-center"><ModuleIcon :module-id="entry.moduleId" /></span>
                    <span :id="`layout-module-name-${entry.key}`" class="truncate">{{ entry.module }}</span>
                  </CollapsibleTrigger>
                  <CollapsibleContent class="pt-1 pl-7">
                    <ul class="flex flex-col gap-1" :aria-labelledby="`layout-module-name-${entry.key}`">
                      <li v-for="(row, index) in entry.rows" :key="row.key" class="relative" :data-row="row.key" :data-testid="`layout-source-${row.key}`">
                        <!-- Tree lines under the module's chevron: down to each row and across to it, ending at the last. They reach over the gap above. -->
                        <span :class="['bg-border absolute -top-1 -left-[11px] w-px', index === entry.rows.length - 1 ? 'h-[calc(50%+4px)]' : 'bottom-0']" aria-hidden="true" />
                        <span class="bg-border absolute top-1/2 -left-[11px] h-px w-[9px]" aria-hidden="true" />
                        <SourceItem :row="row" :selected="selected(row)" :tag="row.tag" bare listed @press="press(row, $event)" />
                      </li>
                    </ul>
                  </CollapsibleContent>
                </Collapsible>
              </li>
            </template>
          </ul>
        </div>
      </template>
      <div v-if="room" class="flex-none" :style="{ height: `${room}px` }" aria-hidden="true" />
    </div>
  </section>
</template>
