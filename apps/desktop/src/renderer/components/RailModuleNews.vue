<script setup lang="ts">
// In the rail above the profile, only while there is something new for the user's modules: catalog modules new for
// their games (main/new-modules.ts) and module updates waiting. Its menu has a part for each: the new modules with Mark
// as seen (each opens its page in the catalog, which counts as seen too), and the updates with Update all (each opens
// the module library's Updates view, as this tile did before). The app's own update has its marker (UpdateMarker.vue).
import { Blocks, Check, CloudDownload, Puzzle } from "@lucide/vue";
import { computed } from "vue";
import { cn } from "@tavora/official-ui/lib/utils";
import { Button } from "@tavora/official-ui/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@tavora/official-ui/components/ui/dropdown-menu";
import type { NewModuleView } from "../../shared/host-api";
import { waitingUpdates } from "../../shared/module-updates";
import { act, dialog, state } from "../host";
import { language, t } from "../i18n";
import ModuleIcon from "./ModuleIcon.vue";
import RailFooterTile from "./RailFooterTile.vue";
import RailTooltip from "./RailTooltip.vue";
import WorkspaceIcon from "./WorkspaceIcon.vue";

defineProps<{ expanded: boolean }>();

const news = computed(() => state.value!.newModules ?? []);
const updates = computed(() => waitingUpdates(state.value!.modules.filter((module) => module.update)));
const count = computed(() => news.value.length + updates.value.length);

const label = computed(() => {
  if (!news.value.length) return t("workspace.updates", { count: count.value });
  return updates.value.length ? t("rail.news", { count: count.value }) : t("rail.newModules", { count: count.value });
});
/** The games the new modules are for, or what waits; the menu says the rest. */
const hint = computed(() => {
  if (!news.value.length) return t("workspace.updates.title");
  const games = new Intl.ListFormat(language.value, { type: "conjunction" }).format([...new Set(news.value.map((module) => module.game))]);
  return updates.value.length ? t("rail.news.hint", { games }) : t("rail.newModules.hint", { games });
});

/**
 * The game's own icon when the user has a workspace of it (the rail's dot sits on it), else a puzzle piece. Never the
 * module's catalog icon: fetching it for the modules of the user's games would tell the service which games they have.
 */
const gameWorkspace = (module: NewModuleView) => module.workspaceIds.map((id) => state.value!.library.workspaces[id]).find((workspace) => workspace !== undefined) ?? null;

function markAllSeen() {
  void act({ type: "see-new-modules", moduleIds: news.value.map((module) => module.id) });
}

function openModule(module: NewModuleView) {
  void act({ type: "see-new-modules", moduleIds: [module.id] }, { quiet: true });
  dialog.value = { kind: "add-module", browse: module.id };
}
</script>

<template>
  <DropdownMenu v-if="count">
    <RailTooltip :text="label" :hint="hint" :disabled="expanded">
      <DropdownMenuTrigger as-child>
        <Button
          variant="bare"
          :class="cn('group text-muted-foreground hover:text-foreground mx-2 flex items-center gap-2.5 rounded-lg px-1 group-data-[expanded=true]/rail:px-2 group-data-[expanded=true]/rail:py-[5px] transition-colors focus-visible:-outline-offset-2', expanded && 'hover:bg-rail-hover')"
          data-rail-item
          data-testid="module-news-button"
          :aria-label="label"
        >
          <RailFooterTile dot="primary">
            <Blocks v-if="news.length" class="size-5" aria-hidden="true" />
            <CloudDownload v-else class="size-5" aria-hidden="true" />
          </RailFooterTile>
          <span v-if="expanded" class="truncate text-sm font-medium">{{ label }}</span>
        </Button>
      </DropdownMenuTrigger>
    </RailTooltip>
    <DropdownMenuContent side="right" align="end" :side-offset="8" class="w-80" :aria-label="t('rail.news.title')" data-testid="module-news-menu">
      <DropdownMenuGroup v-if="news.length" aria-labelledby="module-news-new-title" data-testid="module-news-new">
        <div class="flex items-center gap-2 pt-1 pb-0.5 pl-2">
          <p id="module-news-new-title" class="text-muted-foreground min-w-0 flex-1 truncate text-xs font-medium">{{ t("rail.newModules.title") }}</p>
          <DropdownMenuItem class="h-6 flex-none gap-1 px-2 py-0 text-xs font-semibold [&_svg]:size-3.5" data-testid="module-news-seen" @select="markAllSeen">
            <Check aria-hidden="true" />{{ t("rail.newModules.seen") }}
          </DropdownMenuItem>
        </div>
        <DropdownMenuItem v-for="module in news" :key="module.id" :data-testid="`module-news-new-${module.id}`" @select="openModule(module)">
          <span class="flex flex-none" aria-hidden="true" data-testid="module-news-game-icon">
            <WorkspaceIcon v-if="gameWorkspace(module)" :workspace="gameWorkspace(module)!" :size="20" />
            <Puzzle v-else class="size-5" />
          </span>
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate">{{ module.name }}</span>
            <span class="text-muted-foreground truncate text-xs">{{ module.game }}</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuGroup>
      <DropdownMenuSeparator v-if="news.length && updates.length" />
      <DropdownMenuGroup v-if="updates.length" aria-labelledby="module-news-updates-title" data-testid="module-news-updates">
        <div class="flex items-center gap-2 pt-1 pb-0.5 pl-2">
          <p id="module-news-updates-title" class="text-muted-foreground min-w-0 flex-1 truncate text-xs font-medium">{{ t("rail.updates.title") }}</p>
          <DropdownMenuItem
            class="h-6 flex-none gap-1 px-2 py-0 text-xs font-semibold [&_svg]:size-3.5"
            data-testid="module-news-update-all"
            @select="dialog = { kind: 'add-module', view: 'updates', updateAll: true }"
          >
            <CloudDownload aria-hidden="true" />{{ t("addModule.updates.all") }}
          </DropdownMenuItem>
        </div>
        <DropdownMenuItem v-for="module in updates" :key="module.id" :data-testid="`module-news-update-${module.id}`" @select="dialog = { kind: 'add-module', view: 'updates' }">
          <span class="flex flex-none" aria-hidden="true"><ModuleIcon :module-id="module.id" size="size-5" /></span>
          <span class="flex min-w-0 flex-1 flex-col">
            <span class="truncate">{{ module.name }}</span>
            <span class="text-muted-foreground truncate text-xs tabular-nums">{{ module.version }} → {{ module.update!.version }}</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuGroup>
    </DropdownMenuContent>
  </DropdownMenu>
</template>
