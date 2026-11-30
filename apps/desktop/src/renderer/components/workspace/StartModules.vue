<script setup lang="ts">
// The modules a workspace's empty page offers, one click each: in a game workspace the catalog's modules made for the
// game first (an installed one opens, another installs, then opens), then Browser, Notes and To-Dos, at most
// MAX_TILES; the last tile opens the library ("+3 more for <game>" when the game has more than fit). A game the catalog
// has none for gets a box under the tiles, as wide as their row: Ask for a module (one anonymous vote) and Tavora's
// Discord. Offline, or with online features off, only the built-in ones show.
import { ArrowUpRight, Lightbulb, MessageSquarePlus } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import type { CatalogModuleView, WorkspaceView } from "../../../shared/host-api";
import { askKey, type AskedGame } from "../../../shared/module-request";
import { ActionTile } from "@tavora/official-ui/components/ui/action-tile";
import { Button } from "@tavora/official-ui/components/ui/button";
import { EmptyState } from "@tavora/official-ui/components/ui/empty-state";
import { Notice } from "@tavora/official-ui/components/ui/notice";
import { Skeleton } from "@tavora/official-ui/components/ui/skeleton";
import { useTask } from "@tavora/official-ui/use-task";
import { useActionStatus } from "../../action-status";
import { act, addModule, api, dialog, installProgress, openPanels, state } from "../../host";
import { t } from "../../i18n";
import { madeForWorkspace } from "../../lib/game-picker";
import { rememberCatalog } from "../../lib/use-catalog-list";
import CatalogIcon from "../CatalogIcon.vue";
import DiscordLogo from "../DiscordLogo.vue";
import ModuleIcon from "../ModuleIcon.vue";

const props = defineProps<{ workspace: WorkspaceView }>();

/** Tiles before the last one, which opens the library. */
const MAX_TILES = 9;
/** Tavora's own modules every workspace is offered, in this order, when they are there. */
const GENERAL = ["tavora.browser", "tavora.notes", "tavora.todos"];

const isGame = computed(() => props.workspace.kind === "game");

/** The catalog's modules made for this game, or null while they load (`loader` busy) and when the catalog can't be asked. */
const made = ref<CatalogModuleView[] | null>(null);
const loader = useTask({ mode: "latest" });
// Plain values, compared one by one: main sends a fresh workspace object after every action, which must not ask again.
watch(
  [() => props.workspace.id, isGame],
  async ([workspaceId, game]) => {
    made.value = null;
    // Always one run, so moving on (to a personal workspace, too) drops an answer still on its way.
    const listed = await loader.run(async () => (game ? api.browseCatalog({ workspaceId }) : null));
    if (listed) rememberCatalog(workspaceId, listed);
    if (listed?.status === "ok" && props.workspace.id === workspaceId) made.value = madeForWorkspace(listed.modules);
  },
  { immediate: true },
);

const installed = (id: string) => state.value?.modules.some((module) => module.id === id && module.available) ?? false;
const general = computed(() => GENERAL.filter(installed));
const gameShown = computed(() => (made.value ?? []).slice(0, Math.max(0, MAX_TILES - general.value.length)));
const more = computed(() => (made.value?.length ?? 0) - gameShown.value.length);

// ── Adding one ─────────────────────────────────────────────────────────

const { statusOf, run, working } = useActionStatus();
const errors = ref<Record<string, string>>({});

/** An installed one opens; one from the catalog installs first. */
async function addGameModule(module: CatalogModuleView) {
  if (installed(module.id)) return addModule(module.id);
  const { [module.id]: _, ...rest } = errors.value;
  errors.value = rest;
  await run(module.id, async () => {
    const outcome = await act({ type: "install-catalog-module", moduleId: module.id }, { quiet: true });
    if (!outcome.ok) {
      errors.value = { ...errors.value, [module.id]: outcome.error };
      return false;
    }
    await openPanels(module.id, null, []);
    return true;
  });
}

function openLibrary() {
  dialog.value = more.value > 0 ? { kind: "add-module", view: "catalog" } : { kind: "add-module" };
}

const moduleName = (id: string) => state.value?.modules.find((module) => module.id === id)?.name ?? id;
const failed = computed(() => (made.value ?? []).filter((module) => errors.value[module.id]));

// ── None made yet ──────────────────────────────────────────────────────

/** The game as Ask for a module names it: its Steam app id and Tavora's id (a game added by name has none). */
const askedGame = computed<AskedGame>(() => ({
  name: props.workspace.name,
  steamAppId: props.workspace.steamAppId,
  gameId: props.workspace.id.startsWith("local-") ? null : props.workspace.id,
}));
const asked = computed(() => (state.value?.library.askedModules ?? []).includes(askKey(askedGame.value)));
/** One anonymous vote; a failure says so and the link stays. */
const asker = useTask({ describe: () => t("error.generic") });

async function ask() {
  const result = await asker.run(() => act({ type: "ask-module", ...askedGame.value }, { quiet: true }));
  if (result && !result.ok) asker.fail(result.error);
}
</script>

<template>
  <section class="flex w-full flex-col items-center gap-2" :aria-labelledby="`start-modules-${workspace.id}`" data-testid="start-modules">
    <p :id="`start-modules-${workspace.id}`" class="text-sm font-semibold">{{ t("workspace.addModule") }}</p>
    <!-- As wide as the tiles' row: the box below takes that width and adds none of its own (contain). -->
    <div class="flex w-fit max-w-124 flex-col items-stretch gap-2">
    <div class="flex flex-wrap justify-center gap-2">
      <!-- While the catalog is asked: one made-up tile where the game's own will be. -->
      <Skeleton v-if="loader.busy.value" :loading="true" data-testid="made-for-loading">
        <ActionTile label="A module" featured><template #icon><span class="bg-muted block size-9 rounded-md" /></template></ActionTile>
      </Skeleton>
      <ActionTile
        v-for="module in gameShown"
        :key="module.id"
        featured
        :label="module.name"
        :status="statusOf(module.id)"
        :progress="installProgress[module.id] ?? null"
        :busy-label="t('catalog.installing')"
        :done-label="t('catalog.installed')"
        :failed-label="t('catalog.installFailed')"
        :disabled="working && statusOf(module.id) === 'idle'"
        :disabled-reason="t('workspace.madeForWait')"
        :title="module.description ?? undefined"
        :aria-label="t('addModule.addLabel', { name: module.name })"
        :data-testid="`made-for-add-${module.id}`"
        @click="addGameModule(module)"
      >
        <template #icon><CatalogIcon :module-id="module.id" :has="module.icon" size="size-9" /></template>
      </ActionTile>
      <ActionTile
        v-for="id in general"
        :key="id"
        :label="moduleName(id)"
        :aria-label="t('addModule.addLabel', { name: moduleName(id) })"
        :data-testid="`start-add-${id}`"
        @click="addModule(id)"
      >
        <template #icon><ModuleIcon :module-id="id" size="size-9" /></template>
      </ActionTile>
      <ActionTile
        kind="more"
        :label="more > 0 ? t('workspace.moreForGame', { count: more, game: workspace.name }) : t('workspace.allModules')"
        aria-haspopup="dialog"
        data-testid="empty-add-module"
        @click="openLibrary"
      />
    </div>
    <EmptyState
      v-if="isGame && made && !made.length"
      :title="t('workspace.noneForGame', { game: workspace.name })"
      :description="asked ? undefined : t('workspace.askText')"
      class="bg-card/40 py-6 [contain:inline-size]"
      data-testid="ask-module-box"
    >
      <template #icon><Lightbulb /></template>
      <template #action>
        <div class="flex flex-col items-center gap-3">
          <p v-if="asked" class="text-muted-foreground -mt-2 text-sm" role="status" data-testid="ask-module-thanks">{{ t("workspace.askThanks") }}</p>
          <div class="flex flex-wrap justify-center gap-2">
            <Button v-if="!asked" variant="secondary" :disabled="asker.busy.value" data-testid="ask-module" @click="ask"><MessageSquarePlus />{{ t("workspace.askModule") }}</Button>
            <Button variant="ghost" data-testid="ask-module-discord" @click="act({ type: 'open-community', via: 'discord' })"><DiscordLogo />{{ t("askModule.discordShort") }}<ArrowUpRight data-icon="end" /></Button>
          </div>
          <Notice v-if="asker.error.value" variant="destructive" class="w-full text-left" data-testid="ask-module-error">{{ asker.error.value }}</Notice>
        </div>
      </template>
    </EmptyState>
    </div>
    <Notice v-for="module in failed" :key="module.id" variant="destructive" class="w-full max-w-124" :data-testid="`made-for-error-${module.id}`">{{ errors[module.id] }}</Notice>
  </section>
</template>
