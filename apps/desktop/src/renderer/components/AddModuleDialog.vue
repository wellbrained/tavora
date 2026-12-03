<script setup lang="ts">
// The module library: every installed module, to open in the current workspace. The menu on the left
// works like Settings' (plates in groups, the search on top, Module settings at its foot) and picks what
// is shown: For this game (in a game workspace with modules made for its game: the installed ones, then the
// catalog's not installed yet; the library then opens on it), all modules (in sections by kind), the ones
// already in this workspace, updates, Tavora's
// catalog (CatalogBrowse.vue), and for developers their own. Outside For this game, cards name the games a module
// is made for (ModuleGames.vue); the search finds a module by its games too. Each module is a card with its Add; a module with panel types lists
// them in a list that drops over the card below, each with its own Add (the decision log, named
// panels round 1), next to an Add all that opens one of each; adding one of those panels keeps the
// library open for the next. A module
// made for other games (its manifest's `games`) is not listed at all. A card's icon or name opens the
// module's page (CatalogModuleDialog.vue), from the catalog or, without it, from the module's own files.
import { computed, ref, shallowRef, watch } from "vue";
import { useEventListener } from "@vueuse/core";
import { account, addModule, dialog, makesModules, openSettings, publishModule, saveModuleZip, state, type AddModuleRequest, type MenuItem } from "../host";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import { CountTo } from "@tavora/official-ui/components/ui/count-to";
import { Button } from "@tavora/official-ui/components/ui/button";
import { NavList, type NavGroup } from "@tavora/official-ui/components/ui/nav-list";
import { SearchInput } from "@tavora/official-ui/components/ui/search-input";
import { cn } from "@tavora/official-ui/lib/utils";
import { t } from "../i18n";
import { Activity, Blocks, CloudDownload, Code, FileArchive, Gamepad2, Globe, LayoutGrid, NotebookPen, Settings2, Upload, X } from "@lucide/vue";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@tavora/official-ui/components/ui/dialog";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { TextLink } from "@tavora/official-ui/components/ui/text-link";
import ModuleGames from "./ModuleGames.vue";
import ModuleIcon from "./ModuleIcon.vue";
import AskForModule from "./AskForModule.vue";
import CatalogBrowse from "./CatalogBrowse.vue";
import CatalogModuleDialog from "./CatalogModuleDialog.vue";
import { pageModule } from "../module-page";
import ModuleUpdates from "./ModuleUpdates.vue";
import MenuButton from "./menus/MenuButton.vue";
import AddPanelsButtons from "./AddPanelsButtons.vue";
import PanelDropdown from "./PanelDropdown.vue";
import { installedForGame, matchesListing, notInstalled, startView } from "../lib/for-this-game";
import { madeForWorkspace } from "../lib/game-picker";
import { matchesModule } from "../lib/module-games";
import { needsNewerUpdates } from "../../shared/module-updates";
import { askedGameOf } from "../lib/use-ask-module";
import { rememberedForGame, useCatalogList } from "../lib/use-catalog-list";
import { MODULE_TAG_TEXT, moduleTag, type TaggedModule } from "../../shared/module-tag";

type ModuleView = NonNullable<typeof state.value>["modules"][number];
type Kind = "official" | "local" | "development";
/**
 * What the library shows: the modules for this game, installed modules (all, the ones in this workspace, or the
 * developer's own), updates, or the catalog.
 */
type View = "game" | "all" | "inWorkspace" | "development" | "catalog" | "updates";

const KINDS: Kind[] = ["official", "local", "development"];
const VIEW_ICONS = { game: Gamepad2, all: Blocks, inWorkspace: LayoutGrid, development: Code } as const;

/** Who publishes a module: Tavora itself, or a package found on this computer. */
/** Where this copy of a module came from: Official, Catalog, From file, Local, Release or Example (shared/module-tag.ts). */
const provenanceLabel = (module: TaggedModule) => t(MODULE_TAG_TEXT[moduleTag(module)]);

/** The one kind a module is listed under; playgrounds and examples go to Development. */
function kindOf(module: ModuleView): Kind {
  return module.development ? "development" : module.provenance;
}

/** The open workspace when it is a game workspace; a personal one has no game. */
const gameWorkspace = computed(() => {
  const id = state.value?.currentWorkspaceId;
  const workspace = id ? state.value?.library.workspaces[id] : undefined;
  return workspace?.kind === "game" ? workspace : null;
});
/** The catalog's list, for the modules made for this game. */
const gameList = useCatalogList();
const remembered = () => (gameWorkspace.value && state.value?.library.onlineSearch ? rememberedForGame(gameWorkspace.value.id) : []);
/** The catalog's modules for this game: as listed, as last listed while the list loads, none when it can't be had. */
const listedForGame = computed(() => {
  const result = gameList.result.value;
  if (result?.status === "ok") return madeForWorkspace(result.modules);
  return !result && !gameList.problem.value ? remembered() : [];
});
const gameInstalled = computed(() => (gameWorkspace.value ? installedForGame(state.value!.modules, listedForGame.value) : []));
const gameInstalledIds = computed(() => new Set(gameInstalled.value.map((module) => module.id)));
const gameNew = computed(() => (gameWorkspace.value ? notInstalled(listedForGame.value, state.value!.modules) : []));
const hasGameModules = computed(() => gameInstalled.value.length + gameNew.value.length > 0);
/**
 * What the library was opened for. A new request while it is open (Browse after a Publish, Updates from the rail)
 * takes its place: the library moves to that view.
 */
const request = shallowRef(dialog.value as AddModuleRequest);
const browse = computed(() => request.value.browse);
// Decided once, from what is known now: nothing switches the view under the user later.
const view = ref<View>(startView(request.value, hasGameModules.value));
watch(
  () => gameWorkspace.value?.id,
  (id) => {
    if (id) void gameList.load();
    else if (view.value === "game") view.value = "all";
  },
  { immediate: true },
);
/** Raised by each new module page to open, so the catalog opens it again, the same one too. */
const browsed = ref(0);
watch(dialog, (next) => {
  if (next?.kind !== "add-module" || next === request.value) return;
  request.value = next;
  if (next.browse || next.view) view.value = startView(next, false);
  if (next.browse) browsed.value++;
});
/** How many modules have an update waiting. The Updates entry is listed while there are some (and while it is open, so it can say all is done). */
const updateCount = computed(() => state.value!.modules.filter((module) => module.update).length);
/** Newer versions that need a newer Tavora: listed in Updates, but not counted (nothing to press). */
const needsNewerCount = computed(() => needsNewerUpdates(state.value!.modules).length);
const query = ref("");
/** The search opens focused; it shows its focus ring only once the user uses it. */
const searchUsed = ref(false);
/** How many modules the catalog lists for the search, once it has loaded. */
const catalogCount = ref<number | null>(null);

// Count modules, not panels: a module can have several panels in this workspace.
const panelCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const panel of state.value!.panels) counts.set(panel.moduleId, (counts.get(panel.moduleId) ?? 0) + 1);
  return counts;
});
const searched = computed(() =>
  state.value!.modules.filter(
    (module) => module.available && matchesModule([module.name, module.description, module.id, ...module.panels.map((type) => type.name)], module.games ?? [], query.value),
  ),
);

function inView(module: ModuleView, id: View): boolean {
  if (id === "all") return true;
  if (id === "game") return gameInstalledIds.value.has(module.id);
  if (id === "inWorkspace") return openCount(module.id) > 0;
  return kindOf(module) === id;
}

/** The catalog's modules for this game that are not installed and match the search. */
const gameNewShown = computed(() => gameNew.value.filter((module) => matchesListing(module, query.value)));

function count(id: View): number {
  return searched.value.filter((module) => inView(module, id)).length + (id === "game" ? gameNewShown.value.length : 0);
}

const gameTitle = computed(() => t("addModule.forGame", { game: gameWorkspace.value?.name ?? "" }));

function viewItem(id: "game" | "all" | "inWorkspace" | "development") {
  return { id, label: id === "game" ? gameTitle.value : t(`addModule.category.${id}`), icon: VIEW_ICONS[id], badge: count(id), title: id === "game" ? gameTitle.value : t(`addModule.about.${id}`), testid: `module-category-${id}` };
}

/**
 * The menu on the left: one short, plain list of your modules (Updates while there are some; Development only for
 * people who make modules, as Settings' developer pages, since the bundled examples alone don't make a developer).
 * Community modules is a tile of its own below it, the way out to the shop.
 */
const navGroups = computed<NavGroup[]>(() => [
  {
    items: [
      ...(gameWorkspace.value && (hasGameModules.value || view.value === "game") ? [viewItem("game")] : []),
      viewItem("all"),
      viewItem("inWorkspace"),
      ...(updateCount.value || needsNewerCount.value || view.value === "updates"
        ? [{ id: "updates", label: t("addModule.category.updates"), icon: CloudDownload, badge: updateCount.value === 0 && needsNewerCount.value > 0 ? undefined : updateCount.value, badgeAccent: true, badgeTestid: "module-updates-count", title: t("addModule.about.updates"), testid: "module-category-updates" }]
        : []),
      ...(makesModules.value || view.value === "development" ? [viewItem("development")] : []),
    ],
  },
]);

/** The Community modules entry's three fanned icons: plain line icons, back to front, the last one on top. */
const TILE_ICONS = [Globe, Activity, NotebookPen];

/**
 * The modules shown, by kind (For this game: the installed ones together); a group with nothing shown is left out. A
 * search lists the ones for the workspace's game first in each group.
 */
const groups = computed(() => {
  const first = (module: ModuleView) => Number(query.value.trim() !== "" && gameInstalledIds.value.has(module.id));
  const shown = searched.value.filter((module) => inView(module, view.value)).sort((a, b) => first(b) - first(a) || a.name.localeCompare(b.name));
  const sections =
    view.value === "game"
      ? [{ id: "game", label: t("addModule.forGame.installed"), items: shown }]
      : KINDS.map((id) => ({ id, label: t(`addModule.category.${id}`), items: shown.filter((module) => kindOf(module) === id) }));
  return sections.filter((group) => group.items.length);
});
const resultCount = computed(() => groups.value.reduce((total, group) => total + group.items.length, 0) + (view.value === "game" ? gameNewShown.value.length : 0));
/** Headings only where the list mixes kinds, or installed and not. */
const showHeadings = computed(() => view.value === "game" || view.value === "all" || view.value === "inWorkspace");
/** Nothing to list. For this game says so only once the catalog has answered; its own notice covers a failed one. */
const nothingShown = computed(() => !resultCount.value && (view.value !== "game" || gameList.result.value?.status === "ok"));
/** Missing a module? closes the lists people look for one in: all of them, and the game's once its catalog part is in. */
const askAtEnd = computed(() => !nothingShown.value && (view.value === "all" || (view.value === "game" && gameList.result.value !== null)));

const title = computed(() => (view.value === "game" ? gameTitle.value : view.value === "catalog" ? t("addModule.tab.browse") : t(`addModule.category.${view.value}`)));
const shownCount = computed(() => (view.value === "catalog" ? catalogCount.value : view.value === "updates" ? updateCount.value + needsNewerCount.value : resultCount.value));

/** How many panels of a module (of one of its panel types, if given) are already open in this workspace. */
function openCount(moduleId: string, panelType?: string): number {
  if (panelType === undefined) return panelCounts.value.get(moduleId) ?? 0;
  return state.value!.panels.filter((panel) => panel.moduleId === moduleId && panel.panelType === panelType).length;
}

/**
 * Adds it, or asks for what it needs first (the consent dialog takes this dialog's place). A module
 * with panel types keeps the library open, so the user can add several of its panels in a row.
 */
function add(moduleId: string, panelTypes: string[] = []) {
  addModule(moduleId, request.value.slot ?? null, panelTypes, { stay: panelTypes.length > 0 });
}

/** The module whose page is open. */
const info = ref<ModuleView | null>(null);
const infoError = ref<string | undefined>();

function openInfo(module: ModuleView) {
  infoError.value = undefined;
  info.value = module;
}

/** Add or Add all on the page does what the card's does, then the page closes; one panel from its list keeps it open. */
function addFromInfo(module: ModuleView, panelTypes: string[]) {
  add(module.id, panelTypes);
  info.value = null;
}


function manage() {
  dialog.value = null;
  openSettings({ section: "modules" });
}

function reset() {
  query.value = "";
  view.value = "all";
}

/** Enter opens the first module listed. */
function submit() {
  if (view.value === "catalog" || view.value === "updates") return;
  const first = groups.value[0]?.items[0];
  if (first) add(first.id);
}

/** The module whose panel list is open, if any (a card here or in the catalog). */
const expanded = ref<string | null>(null);
watch(view, () => (expanded.value = null));

function toggle(moduleId: string) {
  expanded.value = expanded.value === moduleId ? null : moduleId;
}

// A click outside its card closes the panel list.
useEventListener(document, "pointerdown", (event) => {
  if (expanded.value && !(event.target as Element | null)?.closest(`[data-panel-menu="${CSS.escape(expanded.value)}"]`)) expanded.value = null;
});

/** Escape closes an open panel list before the library itself. */
function closeMenuFirst(event: KeyboardEvent) {
  if (!expanded.value) return;
  event.preventDefault();
  expanded.value = null;
}

/** A module from a project folder can be published or saved as a zip from its menu (with accounts on). */
function projectMenu(module: ModuleView): MenuItem[] {
  return [
    { label: t("publish.button"), testid: `menu-publish-${module.id}`, glyph: Upload, run: () => publishModule(module.id) },
    { label: t("publish.saveZip"), testid: `menu-save-zip-${module.id}`, glyph: FileArchive, run: () => saveModuleZip(module.id) },
  ];
}
const accounts = computed(() => account.value?.enabled === true);
</script>

<template>
  <Dialog :open="true" @update:open="(open: boolean) => !open && (dialog = null)">
    <DialogContent
      class="bg-card flex h-[min(880px,calc(100vh-48px))] w-[min(1304px,calc(100vw-48px))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none sm:flex-row"
      data-testid="add-module-dialog"
      :show-close-button="false"
      :aria-describedby="undefined"
      @escape-key-down="closeMenuFirst"
    >
      <aside class="thin-scroll module-menu bg-background flex shrink-0 flex-col gap-3 border-b px-4 pb-4 sm:w-56 sm:overflow-y-auto sm:border-r sm:border-b-0 lg:w-64 xl:w-80">
        <form class="relative flex h-16 flex-none items-center" @submit.prevent="submit">
          <label class="sr-only" for="module-search">{{ t("addModule.search") }}</label>
          <!-- Opens focused, so typing searches; the focus ring shows only once the search is used, as in Settings. -->
          <SearchInput
            id="module-search"
            v-model="query"
            size="lg"
            :class="cn('w-full', !searchUsed && '[&_input:focus-visible]:border-input [&_input:focus-visible]:ring-0')"
            :placeholder="t('addModule.search')"
            autocomplete="off"
            data-testid="module-search"
            autofocus
            @pointerdown="searchUsed = true"
            @input="searchUsed = true"
            @blur="searchUsed = true"
          />
        </form>
        <NavList
          v-model="view"
          class="flex-row overflow-x-auto sm:flex-col sm:overflow-visible"
          icon-class="hidden sm:block"
          :label="t('addModule.categories')"
          :groups="navGroups"
        />
        <!-- Community modules: the way out to the shop, right under your modules and set off by a line. A menu entry
             like the ones above (same hover, lit the same while its page is open), with three module icons fanned out. -->
        <div class="border-t pt-3 sm:mt-1">
          <ListRow
            navigation
            :selected="view === 'catalog'"
            :class="cn('text-muted-foreground hover:text-foreground h-auto gap-3 rounded-lg px-3 py-2 max-sm:h-9 max-sm:[&_[data-slot=list-row-description]]:hidden', view === 'catalog' && 'text-foreground')"
            :title="t('addModule.about.catalog')"
            data-testid="module-tab-browse"
            @click="view = 'catalog'"
          >
            <template #leading>
            <span class="relative hidden h-8 w-12 flex-none sm:block" aria-hidden="true" data-testid="community-tile-icons">
              <span
                v-for="(icon, index) in TILE_ICONS"
                :key="index"
                :class="
                  cn(
                    'bg-background absolute top-2 grid size-6 place-items-center rounded-md border shadow-elevation-1',
                    index === 0 && 'left-0 -rotate-12',
                    index === 1 && 'left-6 rotate-12',
                    index === 2 && 'top-0.5 left-3 z-(--layer-lift) transition-colors',
                    index === 2 && (view === 'catalog' ? 'border-primary/60 text-primary' : 'group-hover/list-row:border-primary/40 group-hover/list-row:text-primary/80'),
                  )
                "
              >
                <component :is="icon" class="size-3.5" />
              </span>
            </span>
            </template>
            <span class="font-medium">{{ t("addModule.tab.browse") }}</span>
            <template #description>{{ t("addModule.catalogTile") }}</template>
          </ListRow>
        </div>
        <!-- Module settings, as Settings' Updates & About: rarely needed, so it sits at the foot. -->
        <ListRow class="text-muted-foreground hover:text-foreground h-9 flex-none gap-3 rounded-lg px-3 sm:mt-auto" data-testid="manage-modules" @click="manage">
          <template #leading><Settings2 class="size-4 flex-none" aria-hidden="true" /></template>
          {{ t("addModule.manage") }}
        </ListRow>
      </aside>

      <div class="flex min-h-0 min-w-0 flex-1 flex-col">
        <!-- Where you are, as in Settings: Modules / the view, with how many it shows. -->
        <header class="flex h-16 shrink-0 items-center gap-4 border-b px-6 lg:px-10">
          <div class="flex min-w-0 flex-1 items-center gap-2.5 text-base">
            <DialogTitle class="text-muted-foreground flex-none text-base font-medium">{{ t("addModule.title") }}</DialogTitle>
            <span class="text-muted-foreground/60 flex-none" aria-hidden="true">/</span>
            <h2 class="truncate font-semibold" :title="t(`addModule.about.${view}`)" data-testid="module-view-title">{{ title }}</h2>
            <span v-if="shownCount !== null" class="text-muted-foreground flex-none pl-1 text-sm tabular-nums" role="status" data-testid="module-result-count">{{
              t("addModule.results", { count: shownCount })
            }}</span>
          </div>
          <DialogClose as-child>
            <Button variant="ghost" size="icon" class="flex-none" :aria-label="t('common.close')" :title="t('common.close')"><X /></Button>
          </DialogClose>
        </header>

        <CatalogBrowse v-if="view === 'catalog'" :key="browsed" v-model:expanded="expanded" :query="query" :open="browse" @count="catalogCount = $event" />
        <ModuleUpdates v-else-if="view === 'updates'" :query="query" />
        <div v-else class="thin-scroll min-h-0 flex-1 overflow-y-auto px-6 pb-8 [scrollbar-gutter:stable] lg:px-10" data-testid="module-results">
          <section v-for="group in groups" :key="group.id" :aria-label="group.label" class="pt-6">
            <h3 v-if="showHeadings" class="text-muted-foreground flex items-center gap-2 pb-3 text-xs font-semibold tracking-wider uppercase">
              {{ group.label }} <span class="text-muted-foreground/70 font-normal tabular-nums">{{ group.items.length }}</span>
            </h3>
            <ul class="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3">
              <li
                v-for="module in group.items"
                :key="module.id"
                :class="
                  cn(
                    'bg-background/40 hover:border-primary/40 relative flex flex-col gap-3 rounded-xl border p-4 transition-colors',
                    openCount(module.id) && 'border-primary/30 bg-primary/5',
                    expanded === module.id && 'border-primary/40 z-(--layer-sticky) rounded-b-none',
                  )
                "
                :data-testid="`module-${module.id}`"
                :data-panel-menu="module.id"
              >
                <div class="flex items-start gap-3">
                  <Button variant="bare" class="module-tile size-10" tabindex="-1" aria-hidden="true" @click="openInfo(module)">
                    <ModuleIcon :module-id="module.id" size="size-[34px]" />
                  </Button>
                  <div class="min-w-0 flex-1">
                    <div class="flex min-w-0 items-center gap-2">
                      <TextLink class="font-medium" :title="module.name"
                        :aria-label="t('catalog.infoLabel', { name: module.name })" :data-testid="`module-name-${module.id}`" @click="openInfo(module)"
                      >{{ module.name }}</TextLink>
                      <!-- Where a copy came from, for your own modules (Catalog, From file, Local…). Official ones always sit in their own Official group, so the tag would only repeat it. -->
                      <Badge
                        v-if="group.id !== 'official'"
                        variant="outline"
                        :class="cn('py-0 font-normal', module.provenance === 'official' ? 'border-primary/40 text-primary' : 'text-muted-foreground')"
                        :data-testid="`provenance-${module.id}`"
                        >{{ provenanceLabel(module) }}</Badge
                      >
                      <MenuButton
                        v-if="module.project && accounts"
                        :items="() => projectMenu(module)"
                        :title="module.name"
                        :label="t('publish.more', { name: module.name })"
                        :testid="`module-menu-${module.id}`"
                        side="bottom"
                        align="end"
                        class="-my-1 ml-auto"
                      />
                    </div>
                    <ModuleGames v-if="view !== 'game'" :games="module.games" :on-tint="openCount(module.id) > 0" class="pt-2 pb-2.5" />
                    <p v-if="module.description" class="text-muted-foreground mt-0.5 line-clamp-2 text-sm" :title="module.description">{{ module.description }}</p>
                  </div>
                </div>
                <div class="mt-auto flex items-center gap-2 pl-13">
                  <TextLink
                    v-if="module.panels.length > 1"
                    class="text-muted-foreground hover:text-foreground flex-1 text-xs"
                    :aria-expanded="expanded === module.id"
                    :aria-controls="`panel-menu-${module.id}`"
                    :data-testid="`panel-count-${module.id}`"
                    @click="toggle(module.id)"
                  >
                    {{ t("addModule.panelCount", { count: module.panels.length }) }}
                    <template v-if="openCount(module.id)">
                      · <span class="text-primary" :data-testid="`in-workspace-${module.id}`"><CountTo :value="openCount(module.id)" :format="(shown) => t('addModule.inWorkspace', { count: shown })" /></span>
                    </template>
                  </TextLink>
                  <span v-else-if="openCount(module.id)" class="text-primary text-xs" :data-testid="`in-workspace-${module.id}`"><CountTo :value="openCount(module.id)" :format="(shown) => t('addModule.inWorkspace', { count: shown })" /></span>
                  <AddPanelsButtons
                    :module="module"
                    size="sm"
                    :class="module.panels.length > 1 ? '' : 'ml-auto'"
                    :testid="module.panels.length > 1 ? `open-all-${module.id}` : `open-${module.id}`"
                    :toggle-testid="`panel-menu-toggle-${module.id}`"
                    :expanded="expanded === module.id"
                    :controls="`panel-menu-${module.id}`"
                    @add="add(module.id, $event)"
                    @toggle="toggle(module.id)"
                  />
                </div>
                <PanelDropdown v-if="expanded === module.id" :id="`panel-menu-${module.id}`" :module="module" :tinted="openCount(module.id) > 0" @add="add(module.id, [$event])" />
              </li>
            </ul>
          </section>
          <!-- For this game: after the installed ones, the catalog's not installed yet. It stays while the view does, so a module page open from it survives the install. -->
          <CatalogBrowse v-if="view === 'game'" v-model:expanded="expanded" for-game :list="gameList" :query="query" />
          <!-- For this game ends with the one-click vote for a module for it, as the empty workspace offers. -->
          <AskForModule v-if="askAtEnd" class="mt-6 py-8" :game="view === 'game' && gameWorkspace ? askedGameOf(gameWorkspace) : null" />
          <!-- A search that finds nothing: the module wished for is missing, so asking for it is right here. -->
          <AskForModule v-if="nothingShown && query.trim()" bare :title="t('addModule.none', { query: query.trim() })" class="py-16" data-testid="module-search-empty">
            <template #action><Button variant="ghost" @click="reset">{{ t("addModule.reset") }}</Button></template>
          </AskForModule>
          <div v-else-if="nothingShown" class="text-muted-foreground py-16 text-center" data-testid="module-search-empty">
            <p>{{ t("addModule.emptyFilter") }}</p>
            <Button variant="ghost" class="mt-3" @click="reset">{{ t("addModule.reset") }}</Button>
          </div>
        </div>
      </div>
      <CatalogModuleDialog v-if="info" :module="pageModule(info)" :local="info" installed :error="infoError"
        @close="info = null" @add="addFromInfo(info, $event)" @add-panel="add(info.id, [$event])"
      />
    </DialogContent>
  </Dialog>
</template>

<style scoped>
/* The menu fits a normal window; there it scrolls by wheel or keys without a bar beside it. */
@media (min-height: 640px) {
  .module-menu::-webkit-scrollbar {
    width: 0;
  }
}
</style>
