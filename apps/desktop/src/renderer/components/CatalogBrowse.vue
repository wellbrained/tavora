<script setup lang="ts">
// The Catalog view of the module library: every module in Tavora's catalog, each with the games it is for, those for
// this workspace first, the rest with Install greyed out. In a game workspace a search groups what it finds: for this
// game, for any game, for other games. Cards like the installed
// ones; the main process fetches and checks the list and does the install (catalog-client.ts);
// every text here is shown as plain text, and "by <name>" is only the developer name the service gave.
// Report is on the module's page: it asks once more, then sends only the module id, its key and its zip's hash (C12).
// A card's icon or name opens the module's page with its readme, screenshots, homepage and reviews (CatalogModuleDialog.vue).
// Each card shows its rating (CatalogRating.vue); the list sorts by name, rating or newest. While the list loads, the
// same cards are drawn with made-up modules as muted bars (Skeleton), so the list does not jump when it arrives.
// An installed module's card has the library's Add: with several panel types, Add all and the list of them.
// `forGame` is the lower half of the library's For this game: only the modules made for this game that are not
// installed, under their own heading, from the list the library loaded; installed, a card moves up.
import { computed, onMounted, ref, watch } from "vue";
import type { CatalogModuleView } from "../../shared/host-api";
import { act, addModule, dialog, installProgress, openSettings, state, type AddModuleRequest } from "../host";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import { Button } from "@tavora/official-ui/components/ui/button";
import { ProgressButton } from "@tavora/official-ui/components/ui/progress-button";
import { useActionStatus } from "../action-status";
import { EmptyState } from "@tavora/official-ui/components/ui/empty-state";
import { Skeleton } from "@tavora/official-ui/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@tavora/official-ui/components/ui/select";
import { TextLink } from "@tavora/official-ui/components/ui/text-link";
import { t } from "../i18n";
import { formatSize } from "../catalog-size";
import { PLACEHOLDER_MODULES } from "../catalog-placeholder";
import { cn } from "@tavora/official-ui/lib/utils";
import { CircleCheck, Gamepad2, ShieldCheck, WifiOff } from "@lucide/vue";
import CatalogIcon from "./CatalogIcon.vue";
import CatalogModuleDialog from "./CatalogModuleDialog.vue";
import CatalogRating from "./CatalogRating.vue";
import AddPanelsButtons from "./AddPanelsButtons.vue";
import AskForModule from "./AskForModule.vue";
import ModuleGames from "./ModuleGames.vue";
import PanelDropdown from "./PanelDropdown.vue";
import { matchesListing, notInstalled } from "../lib/for-this-game";
import { madeForWorkspace } from "../lib/game-picker";
import { byGameGroup, gameGroup } from "../lib/module-games";
import { useCatalogList, type CatalogList } from "../lib/use-catalog-list";
import { MIN_RATINGS_SHOWN } from "../../shared/host-api";

/** `open`: a module whose page opens once the list is in, such as one just published. */
const props = defineProps<{ query: string; open?: string | undefined; forGame?: boolean; list?: CatalogList }>();
/** The module whose panel list is open: the library closes it on a click beside its card, or Escape. */
const expanded = defineModel<string | null>("expanded", { default: null });
/** How many modules are listed for the search, or null while there is no list. */
const emit = defineEmits<{ count: [number | null] }>();

const own = props.list ? null : useCatalogList();
const { result, loader, problem, load } = props.list ?? own!;
/** The installs working or just done, by module id; the host tells how far a download is (`installProgress`). */
const { statusOf, run, working } = useActionStatus();
const errors = ref<Record<string, string>>({});
/** The module whose info is open, and whether it opened at its reviews. */
const info = ref<CatalogModuleView | null>(null);
const infoAtReviews = ref(false);
type Sort = "name" | "rating" | "newest";
const sort = ref<Sort>("name");

function open(module: CatalogModuleView, atReviews = false) {
  infoAtReviews.value = atReviews;
  info.value = module;
}

/** A shown rating's average, or -1 for New, so New modules come after the rated ones. */
const ratingOf = (module: CatalogModuleView) => (module.rating && module.rating.count >= MIN_RATINGS_SHOWN ? module.rating.average : -1);
const sorters: Record<Sort, (a: CatalogModuleView, b: CatalogModuleView) => number> = {
  name: () => 0,
  rating: (a, b) => ratingOf(b) - ratingOf(a) || (b.rating?.count ?? 0) - (a.rating?.count ?? 0),
  newest: (a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0),
};

watch(result, (next) => {
  if (props.open && next?.status === "ok") info.value = next.modules.find((module) => module.id === props.open) ?? null;
});
onMounted(() => void own?.load());

const installed = computed(() => new Map(state.value!.modules.map((module) => [module.id, module])));
const shown = computed(() => {
  if (result.value?.status !== "ok") return [];
  const listed = props.forGame ? notInstalled(madeForWorkspace(result.value.modules), state.value!.modules) : result.value.modules;
  const matching = listed.filter((module) => matchesListing(module, props.query));
  // The list comes sorted by name, which a stable sort keeps among equals.
  if (props.forGame) return matching;
  const sorted = matching.sort(sorters[sort.value]);
  return grouped.value ? byGameGroup(sorted) : sorted;
});

/** The open game workspace's name while a search groups what it finds; null when nothing is grouped. */
const grouped = computed(() => {
  const workspace = state.value!.library.workspaces[state.value!.currentWorkspaceId ?? ""];
  return !props.forGame && props.query.trim() && workspace?.kind === "game" ? workspace.name : null;
});
/** The heading above each group's first card, by that card's module. One list for all groups, so cards move instead of being drawn anew. */
const headings = computed(() => {
  const above = new Map<string, string>();
  const game = grouped.value;
  if (game === null) return above;
  const labels = { here: t("addModule.forGame", { game }), any: t("catalog.group.anyGame"), other: t("catalog.group.otherGames") };
  shown.value.forEach((module, at) => {
    const group = gameGroup(module);
    const before = shown.value[at - 1];
    if (!before || gameGroup(before) !== group) above.set(module.id, labels[group]);
  });
  return above;
});

/** The cards: the modules, or while the list loads made-up ones that the Skeleton draws as bars. */
const cards = computed(() => (result.value ? shown.value : props.forGame ? PLACEHOLDER_MODULES.slice(0, 2) : PLACEHOLDER_MODULES));

watch(
  () => (result.value?.status === "ok" ? shown.value.length : null),
  (count) => emit("count", count),
  { immediate: true },
);

/** Why a module that doesn't fit here can't be installed or added, or null when it fits. */
function whereFits(module: CatalogModuleView): string | null {
  if (module.fits) return null;
  return module.games.length ? t("catalog.onlyFor", { games: module.games.map((game) => game.name).join(", ") }) : t("catalog.notInPersonal");
}

/** Whether it works here. A module for other games says nothing: its card names them. */
function fitLabel(module: CatalogModuleView): string | null {
  if (props.forGame || (!module.fits && module.games.length)) return null;
  return module.fits ? t("catalog.fits") : t("catalog.notForPersonal");
}

/** New for two weeks after it was published; a badge on every card would say nothing. */
const NEW_DAYS = 14;
const isNew = (module: CatalogModuleView) => Date.now() - (Date.parse(module.publishedAt) || 0) < NEW_DAYS * 24 * 60 * 60 * 1000;
/** A count this small works against a module rather than for it, so the card leaves it out. */
const MIN_INSTALLS_SHOWN = 10;
/** A pre-release version (1.2.0-alpha.3) reads as Preview; the exact version stays in the tooltip. */
const isPreview = (module: CatalogModuleView) => module.version.includes("-");

async function install(module: CatalogModuleView) {
  const { [module.id]: _, ...rest } = errors.value;
  errors.value = rest;
  await run(module.id, async () => {
    const outcome = await act({ type: "install-catalog-module", moduleId: module.id }, { quiet: true });
    if (!outcome.ok) errors.value = { ...errors.value, [module.id]: outcome.error };
    return outcome.ok;
  });
}

/** As the library adds: a module with panel types keeps it open, so more of its panels can follow. */
function add(moduleId: string, panelTypes: string[]) {
  addModule(moduleId, (dialog.value as AddModuleRequest).slot ?? null, panelTypes, { stay: panelTypes.length > 0 });
}

/** Add or Add all on the module's page, then the page closes. */
function addFromInfo(moduleId: string, panelTypes: string[]) {
  add(moduleId, panelTypes);
  info.value = null;
}

function settings() {
  dialog.value = null;
  openSettings({ section: "games", setting: "online-search" });
}
</script>

<template>
  <div :class="forGame ? '' : 'min-h-0 flex-1 thin-scroll overflow-y-auto px-6 pb-8 [scrollbar-gutter:stable] lg:px-10'" :data-testid="forGame ? 'catalog-for-game' : 'catalog-results'" :data-status="loader.state.value.status">
    <p v-if="!result && !problem" class="sr-only" role="status" data-testid="catalog-loading">{{ t("catalog.loading") }}</p>
    <EmptyState v-if="problem" class="mt-8" role="status" :title="t(`catalog.problem.${problem}.title`)" :description="t(`catalog.problem.${problem}.text`)" :data-testid="`catalog-${problem}`">
      <template #icon><WifiOff /></template>
      <template #action>
        <Button v-if="problem === 'off'" variant="secondary" data-testid="catalog-settings" @click="settings">{{ t("catalog.openSettings") }}</Button>
        <Button v-else variant="secondary" data-testid="catalog-retry" @click="load">{{ t("catalog.retry") }}</Button>
      </template>
    </EmptyState>
    <template v-else>
      <!-- rules-allow: all-caps the same small label as the library's group headings, as in the approved previews -->
      <h3 v-if="forGame && (!result || shown.length)" class="text-muted-foreground flex items-center gap-2 pt-6 pb-3 text-xs font-semibold tracking-wider uppercase">
        {{ t("addModule.forGame.notInstalled") }} <span v-if="result" class="text-muted-foreground/70 font-normal tabular-nums">{{ shown.length }}</span>
      </h3>
      <div v-if="!forGame" class="flex flex-wrap items-center gap-3 pt-6 pb-3">
        <p class="text-muted-foreground flex min-w-0 flex-1 items-center gap-2 text-sm"><ShieldCheck class="size-4 flex-none" /> {{ t("catalog.hint") }}</p>
        <Select v-model="sort">
          <SelectTrigger size="sm" class="w-44" :aria-label="t('catalog.sort.label')" data-testid="catalog-sort">
            <span class="truncate">{{ t("catalog.sort.current", { by: t(`catalog.sort.${sort}`) }) }}</span>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="name">{{ t("catalog.sort.name") }}</SelectItem>
            <SelectItem value="rating">{{ t("catalog.sort.rating") }}</SelectItem>
            <SelectItem value="newest">{{ t("catalog.sort.newest") }}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <Skeleton :loading="!result">
      <ul class="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
        <template v-for="module in cards" :key="module.id">
        <li v-if="headings.has(module.id)" class="col-span-full pt-3" data-testid="catalog-group">
          <!-- rules-allow: all-caps the same small label as the library's group headings, as in the approved previews -->
          <h3 class="text-muted-foreground text-xs font-semibold tracking-wider uppercase">{{ headings.get(module.id) }}</h3>
        </li>
        <li :class="cn('bg-background/40 hover:border-primary/40 relative flex flex-col gap-3 rounded-xl border p-4 transition-colors', expanded === module.id && 'border-primary/40 z-(--layer-sticky) rounded-b-none')" :data-testid="`catalog-${module.id}`" :data-panel-menu="module.id">
          <div class="flex min-w-0 gap-3">
            <Button variant="bare" class="flex-none rounded-xl" tabindex="-1" aria-hidden="true" @click="open(module)">
              <CatalogIcon :module-id="module.id" :has="module.icon" />
            </Button>
            <div class="min-w-0">
              <div class="flex min-w-0 items-baseline gap-2">
                <TextLink class="font-medium" :title="module.name"
                  :aria-label="t('catalog.infoLabel', { name: module.name })" data-testid="catalog-name" :data-module="module.id" @click="open(module)"
                >{{ module.name }}</TextLink>
                <span class="text-muted-foreground shrink-0 text-xs tabular-nums" :title="isPreview(module) ? t('catalog.previewHint', { version: module.version }) : undefined" :data-testid="`catalog-version-${module.id}`">{{
                  isPreview(module) ? t("catalog.preview") : module.version
                }}</span>
                <Badge v-if="isNew(module)" variant="info" class="self-center" :title="t('catalog.newHint')" :data-testid="`catalog-new-${module.id}`">{{ t("catalog.rating.new") }}</Badge>
              </div>
              <p class="text-muted-foreground truncate text-xs" :title="module.owner" data-testid="catalog-publisher">{{ module.publisher ? t("catalog.by", { name: module.publisher }) : t("catalog.byKey", { key: module.owner.slice(0, 8) }) }}</p>
              <ModuleGames v-if="!forGame" :games="module.games" class="pt-2 pb-1.5" />
              <p v-if="module.description" class="text-muted-foreground mt-1.5 line-clamp-2 text-sm" :title="module.description" data-testid="catalog-description">{{ module.description }}</p>
            </div>
          </div>
          <p v-if="errors[module.id]" class="text-destructive text-sm" role="alert" :data-testid="`catalog-error-${module.id}`">{{ errors[module.id] }}</p>
          <div class="mt-auto flex flex-col gap-2">
            <CatalogRating :rating="module.rating" :name="module.name" @reviews="open(module, true)" />
            <div class="flex items-center gap-2">
              <span class="text-muted-foreground flex min-w-0 flex-1 items-center gap-1.5 text-xs">
                <span v-if="fitLabel(module)" :class="cn('flex min-w-0 items-center gap-1', module.fits && 'text-primary')" :title="whereFits(module) ?? undefined" :data-testid="`catalog-fits-${module.id}`">
                  <component :is="module.fits ? CircleCheck : Gamepad2" class="size-3.5 flex-none" />
                  <span class="truncate">{{ fitLabel(module) }}</span>
                </span>
                <template v-if="module.installs >= MIN_INSTALLS_SHOWN">
                  <span v-if="fitLabel(module)" aria-hidden="true">·</span>
                  <span class="shrink-0 tabular-nums" :data-testid="`catalog-installs-${module.id}`">{{ t("catalog.installs", { count: module.installs }) }}</span>
                </template>
              </span>
              <Badge v-if="module.needsTavora" variant="warning" :title="t('catalog.needsTavoraHint')" :data-testid="`catalog-needs-tavora-${module.id}`">{{ t("catalog.needsTavora", { version: module.needsTavora! }) }}</Badge>
              <AddPanelsButtons v-if="installed.has(module.id) && statusOf(module.id) === 'idle'" :module="installed.get(module.id)!" size="sm" :blocked="whereFits(module)"
                :testid="`catalog-add-${module.id}`" :toggle-testid="`catalog-panel-toggle-${module.id}`" :expanded="expanded === module.id" :controls="`panel-menu-${module.id}`"
                @add="add(module.id, $event)" @toggle="expanded = expanded === module.id ? null : module.id"
              />
              <ProgressButton v-else-if="!module.needsTavora" size="sm" :disabled="(working && statusOf(module.id) === 'idle') || !module.fits" :disabled-reason="whereFits(module) ?? undefined"
                :status="statusOf(module.id)" :progress="installProgress[module.id] ?? null" :busy-label="t('catalog.installing')" :done-label="t('catalog.installed')" :failed-label="t('catalog.installFailed')"
                :data-testid="`catalog-install-${module.id}`" :aria-label="t('catalog.installLabel', { name: module.name })" @click="install(module)"
              >{{ t("catalog.install") }}</ProgressButton>
            </div>
          </div>
          <PanelDropdown v-if="expanded === module.id && installed.has(module.id)" :id="`panel-menu-${module.id}`" :module="installed.get(module.id)!" @add="add(module.id, [$event])" />
        </li>
        </template>
      </ul>
      <template v-if="!forGame && result">
        <AskForModule v-if="shown.length" class="mt-6 py-8" />
        <AskForModule v-else bare :title="query.trim() ? t('addModule.none', { query: query.trim() }) : t('catalog.empty')" class="py-16" data-testid="catalog-empty" />
      </template>
      </Skeleton>
    </template>
    <CatalogModuleDialog v-if="info" :module="info" :at-reviews="infoAtReviews" :installed="installed.has(info.id)" :status="statusOf(info.id)" :progress="installProgress[info.id] ?? null" :size="formatSize(info.size)"
      :error="errors[info.id]"
      @close="info = null" @install="install(info)" @add="addFromInfo(info.id, $event)" @add-panel="add(info.id, [$event])"
    />
  </div>
</template>
