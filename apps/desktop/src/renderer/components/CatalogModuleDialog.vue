<script setup lang="ts">
// A catalog module's page, opened from its card in the Catalog view, laid out like a store page: icon,
// name and Install, screenshots, the readme, what's new, details and what it can reach. Every text is
// plain text (C10): the main process asks for the listing again, turns the readme into plain text
// blocks, fetches each screenshot by its hash and checks it is a PNG or WebP before it gets here, and
// opens the homepage like a module link. Ratings and reviews have their own section (CatalogReviews.vue).
// The library also opens it for an installed module (`local`): a catalog one shows its catalog page; any other,
// and a catalog one the catalog can't give right now, shows the same page built from the module's own files
// (module-page.ts): readme, screenshots and what it can reach, without reviews, ratings, installs or Report.
import { computed, nextTick, onMounted, ref } from "vue";
import type { CatalogModuleView, CatalogPageResult } from "../../shared/host-api";
import type { InstalledModule } from "../module-page";
import { formatSize } from "../catalog-size";
import { PLACEHOLDER_README } from "../catalog-placeholder";
import { act, api, closeDialog, dialog, state } from "../host";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import { Button } from "@tavora/official-ui/components/ui/button";
import { TextLink } from "@tavora/official-ui/components/ui/text-link";
import { useTask } from "@tavora/official-ui/use-task";
import { FadeImage } from "@tavora/official-ui/components/ui/fade-image";
import { Skeleton } from "@tavora/official-ui/components/ui/skeleton";
import { ProgressButton, type ProgressButtonStatus } from "@tavora/official-ui/components/ui/progress-button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@tavora/official-ui/components/ui/dialog";
import { Toggle } from "@tavora/official-ui/components/ui/toggle";
import { formatDate, t } from "../i18n";
import { folderLabel, folderPathLabel, foldersOf } from "../folder-label";
import { organizeEntries, organizeText } from "../../shared/organize-type";
import { openGameFirst } from "../lib/module-games";
import { ArrowUpRight, X } from "@lucide/vue";
import AddPanelsButtons from "./AddPanelsButtons.vue";
import CatalogIcon from "./CatalogIcon.vue";
import CatalogReviews from "./CatalogReviews.vue";
import ModuleGames from "./ModuleGames.vue";
import ModuleIcon from "./ModuleIcon.vue";
import ModuleDescription from "./ModuleDescription.vue";
import ModuleVersions from "./ModuleVersions.vue";
import ContactDeveloperDialog from "./messages/ContactDeveloperDialog.vue";
import ReportModuleDialog from "./messages/ReportModuleDialog.vue";
import { compareModuleVersions } from "../../shared/module-version";

/** `own`: the developer's own module, opened from Settings > Developer: no Install, Add, Contact or Report. */
const props = withDefaults(defineProps<{ module: CatalogModuleView; installed: boolean; status?: ProgressButtonStatus; progress?: number | null; size?: string; error?: string; atReviews?: boolean; local?: InstalledModule; own?: boolean }>(), { status: "idle", progress: null });
/** `add`: Add or Add all, with the panel types to open; `addPanel`: one from the list of them. */
const emit = defineEmits<{ close: []; install: []; add: [panelTypes: string[]]; addPanel: [panelType: string] }>();
/** The installed module, whose panel types its Add offers. */
const here = computed(() => (props.installed ? state.value?.modules.find((item) => item.id === props.module.id) : undefined));
/** The two ways to reach out: Contact the developer (a conversation) and Report to Tavora (the admin queue). */
const contacting = ref(false);
const reporting = ref(false);
const reported = ref(false);

const page = ref<CatalogPageResult | null>(null);
const shown = ref(0);
// Opening the support or home page link: one at a time, and it always ends (a throw shows as an error).
const opener = useTask({ describe: () => t("error.generic") });
const opening = opener.busy;
const homepageError = opener.error;

const reviews = ref<HTMLElement | null>(null);
/** The page is built from the module's own files, so what only the catalog knows is left out. */
const fromFiles = ref(false);
/** Whether to show what only the catalog has (reviews, Report): not for a module that isn't from it. */
const catalogParts = computed(() => !fromFiles.value && !(props.local && !props.local.fromCatalog));

/** The page from the module's own folder: its readme and pictures, offline. */
async function showFiles() {
  let own: Awaited<ReturnType<typeof api.modulePage>>;
  try {
    own = await api.modulePage(props.module.id);
  } catch {
    page.value = { status: "unreachable" };
    return;
  }
  const screenshots = own.status === "ok" ? own.screenshots : [];
  fromFiles.value = true;
  page.value = { status: "ok", module: { ...props.module, support: props.local ? props.local.support : props.module.support, screenshots: screenshots.length }, screenshots, readme: own.status === "ok" ? own.readme : [], versions: [] };
}

/** The catalog page's load: it ends as `failed` when the request threw (shown like an unreachable service), and an older answer never lands over a newer one. */
const loader = useTask({ mode: "latest" });
const THREW: unique symbol = Symbol("threw");
/** Asks for the page (again, after it could not be loaded). */
async function loadPage() {
  page.value = null;
  // A request that threw is marked inside the run, so only a newer load's answer is ever dropped; it shows like an
  // unreachable service, and the load says failed.
  const answer = await loader.run(() => api.catalogPage(props.module.id).catch((): typeof THREW => THREW));
  if (answer === undefined) return;
  if (answer === THREW) loader.fail(t("catalog.pageMissing"));
  const next: CatalogPageResult = answer === THREW ? { status: "unreachable" } : answer;
  page.value = next;
  if (props.local && next.status !== "ok") await showFiles();
}

onMounted(async () => {
  // Opened from the card's rating: start at the reviews.
  if (props.atReviews) void nextTick(() => reviews.value?.scrollIntoView({ block: "start" }));
  if (props.local && !props.local.fromCatalog) return showFiles();
  await loadPage();
});

/** The listing as the main process read it for this page, or the card's until then. */
const module = computed(() => (page.value?.status === "ok" ? page.value.module : props.module));
/** The version installed here: the listing may already have a newer one, which waits for the update check. */
const installedVersion = computed(() => (props.installed ? (state.value?.modules.find((item) => item.id === props.module.id)?.version ?? null) : null));
/** The listing's version, when it is newer than the installed one. */
const newest = computed(() => (installedVersion.value && compareModuleVersions(module.value.version, installedVersion.value) > 0 ? module.value.version : null));
const sizeText = computed(() => props.size ?? formatSize(module.value.size));
const loaded = computed(() => (page.value?.status === "ok" ? page.value : null));
/** How many pictures: the listing's count until the page is in (it checks them, so the page may keep fewer). */
const shotCount = computed(() => (page.value ? (loaded.value?.screenshots.length ?? 0) : module.value.screenshots));
/** The thumbnails: the pictures, or until the page is in a box for each the listing counts. */
const thumbs = computed<(string | null)[]>(() => (loaded.value ? loaded.value.screenshots : Array.from({ length: module.value.screenshots }, () => null)));
const latest = computed(() => loaded.value?.versions.find((version) => version.version === module.value.version) ?? null);
const updated = computed(() => {
  const at = latest.value?.publishedAt || module.value.publishedAt;
  return at && !Number.isNaN(Date.parse(at)) ? formatDate(at) : null;
});
const homepageText = computed(() => module.value.homepage?.replace(/^https?:\/\//, "").replace(/\/$/, "") ?? null);
const access = computed(() => [
  ...module.value.permissions.network.map((host) => (host.startsWith("localhost:") ? t("catalog.accessProgram", { port: host.slice("localhost:".length) }) : t("catalog.accessHost", { host }))),
  ...module.value.permissions.connectors.map((id) => t(`catalog.accessConnector.${id}`)),
  ...foldersOf(module.value.permissions.folders).map((folder) => t("catalog.accessFolder", { folder: folderLabel(folder) })),
  ...organizeEntries(module.value.permissions.organize).map((entry) => t(`catalog.accessOrganize.${organizeText(entry.types)}`, { folder: folderPathLabel(entry.path) })),
]);
/** Every game it is made for, the open workspace's first. */
const gameNames = computed(() => {
  const open = state.value?.library.workspaces[state.value.currentWorkspaceId ?? ""];
  return openGameFirst(module.value.games, open).map((game) => game.name).join(", ");
});
/** The Tavora this version needs when this one is older (Install is left out then), else null. */
const needsTavora = computed(() => module.value.needsTavora ?? null);
/** Why Install and Add are greyed out: the module is for another game, or not for personal workspaces. */
const notHere = computed(() => {
  if (module.value.fits) return null;
  return module.value.games.length ? t("catalog.onlyFor", { games: gameNames.value }) : t("catalog.notInPersonal");
});

/** Opens the support link after a click: the main process reads it again from the module's manifest or the listing. */
async function openSupport() {
  const library = dialog.value;
  const outcome = await opener.run(() => act({ type: "open-module-support", moduleId: module.value.id, source: fromFiles.value ? "installed" : "catalog" }, { quiet: true }));
  if (!outcome) return;
  if (!outcome.ok) opener.fail(outcome.error);
  // A web address opens in a Browser panel, so close the library; an email address opens the mail app and the page stays.
  else if (module.value.support?.startsWith("https://")) closeDialog(library);
}

async function openHomepage() {
  const library = dialog.value;
  const outcome = await opener.run(() => act({ type: "open-catalog-homepage", moduleId: module.value.id }, { quiet: true }));
  if (!outcome) return;
  if (!outcome.ok) opener.fail(outcome.error);
  // Opened in a Browser panel: close the library so the user sees it. Asking where to open replaces it already.
  else closeDialog(library);
}
</script>

<template>
  <Dialog :open="true" @update:open="(open: boolean) => !open && emit('close')">
    <DialogContent
      class="bg-card flex h-[min(640px,calc(100vh-96px))] w-[min(960px,calc(100vw-48px))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
      :data-testid="`catalog-info-${module.id}`"
      :data-status="loader.state.value.status"
      :show-close-button="false"
    >
      <header class="flex items-start gap-4 border-b p-6">
        <span v-if="local" class="bg-muted/60 grid size-16 flex-none place-items-center overflow-hidden rounded-xl" aria-hidden="true"><ModuleIcon :module-id="module.id" size="size-10" /></span>
        <CatalogIcon v-else :module-id="module.id" :has="module.icon" size="size-16" />
        <div class="min-w-0 flex-1">
          <DialogTitle class="truncate text-xl font-semibold">{{ module.name }}</DialogTitle>
          <p v-if="module.publisher || module.owner" class="text-muted-foreground truncate text-sm" :title="module.owner">{{ module.publisher ? t("catalog.by", { name: module.publisher }) : t("catalog.byKey", { key: module.owner.slice(0, 8) }) }}</p>
          <ModuleGames :games="module.games" class="py-2" />
          <DialogDescription v-if="module.description" class="text-muted-foreground mt-1 line-clamp-2 text-sm">{{ module.description }}</DialogDescription>
        </div>
        <div class="flex flex-none items-center gap-2">
          <Badge v-if="needsTavora" variant="warning" :title="t('catalog.needsTavoraHint')" data-testid="catalog-info-needs-tavora">{{ t("catalog.needsTavora", { version: needsTavora }) }}</Badge>
          <template v-if="!own">
          <AddPanelsButtons v-if="here && status === 'idle'" :module="here" popover testid="catalog-info-add" toggle-testid="catalog-info-panels" :blocked="notHere"
            @add="emit('add', $event)" @add-panel="emit('addPanel', $event)"
          />
          <ProgressButton v-else-if="!needsTavora" :disabled="!!notHere" :disabled-reason="notHere ?? undefined" :status="status" :progress="progress" :busy-label="t('catalog.installing')" :done-label="t('catalog.installed')" :failed-label="t('catalog.installFailed')" data-testid="catalog-info-install" @click="emit('install')">{{ t("catalog.install") }}</ProgressButton>
          </template>
          <Button variant="ghost" size="icon" :aria-label="t('common.close')" @click="emit('close')"><X class="size-4" /></Button>
        </div>
      </header>

      <div class="min-h-0 flex-1 overflow-y-auto p-6">
        <p v-if="error || homepageError" class="text-destructive mb-4 text-sm" role="alert">{{ error || homepageError }}</p>

        <!-- The pictures: until the page is in, the same row is drawn from the count the listing gives, as muted boxes. -->
        <section v-if="module.screenshots > 0" class="mb-6" :aria-label="t('catalog.screenshots', { name: module.name })" data-testid="catalog-info-screenshots">
          <p v-if="page && !loaded?.screenshots.length" class="text-muted-foreground bg-muted/40 grid aspect-video max-w-[560px] place-items-center rounded-lg text-sm" role="status" data-testid="catalog-info-screenshots-missing">
            {{ t("catalog.screenshotsMissing") }}
          </p>
          <template v-else>
            <p v-if="!page" class="sr-only" role="status">{{ t("catalog.screenshotsLoading") }}</p>
            <Skeleton :loading="!page" class="flex items-start gap-3">
              <FadeImage :src="loaded?.screenshots[shown] ?? null" :pending="!page" fit="contain" :alt="t('catalog.screenshot', { number: shown + 1, count: shotCount })"
                class="aspect-video min-w-0 max-w-[560px] flex-1 rounded-lg border" draggable="false" data-testid="catalog-info-screenshot"
              />
              <div v-if="shotCount > 1" class="flex flex-none flex-col gap-2">
                <Toggle v-for="(shot, index) in thumbs" :key="index" variant="ghost"
                  class="h-14 w-24 min-w-0 overflow-hidden rounded-md border-2 p-0 data-[state=on]:bg-transparent"
                  :class="index === shown ? 'border-primary data-[state=on]:border-primary' : 'border-transparent opacity-70 hover:opacity-100'"
                  :label="t('catalog.screenshot', { number: index + 1, count: shotCount })" :model-value="index === shown"
                  @update:model-value="shown = index"
                ><FadeImage :src="shot" :pending="!page" alt="" class="size-full rounded-sm" draggable="false" /></Toggle>
              </div>
            </Skeleton>
          </template>
        </section>

        <div class="grid gap-8 md:grid-cols-[minmax(0,1fr)_240px]">
          <div class="min-w-0 space-y-6">
            <!-- Until the page is in, the real description is drawn with made-up text as muted bars (Skeleton); its title is known, so it stays. -->
            <div>
              <h3 class="mb-2 font-medium">{{ t("catalog.about") }}</h3>
              <Skeleton :loading="!page">
                <ModuleDescription :blocks="page ? (loaded?.readme ?? []) : PLACEHOLDER_README" :heading="false" :fallback="module.description" :module-id="catalogParts ? module.id : undefined">
                  <div v-if="page && page.status !== 'ok'" class="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" role="status" data-testid="catalog-info-missing">
                    <p>{{ page.status === "gone" ? t("catalog.pageGone") : t("catalog.pageMissing") }}</p>
                    <Button v-if="page.status !== 'gone' && !fromFiles" size="sm" variant="secondary" data-testid="catalog-info-retry" @click="loadPage">{{ t("catalog.retry") }}</Button>
                  </div>
                </ModuleDescription>
              </Skeleton>
            </div>

            <ModuleVersions :module-id="module.id" :versions="loaded?.versions ?? []" :version="module.version" />

            <div v-if="catalogParts" ref="reviews" class="scroll-mt-6">
              <CatalogReviews :module-id="module.id" :module-name="module.name" :publisher="module.publisher" />
            </div>
          </div>

          <aside class="space-y-6 text-sm">
            <section>
              <h3 class="mb-2 font-medium">{{ t("catalog.details") }}</h3>
              <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5" data-testid="catalog-info-details">
                <dt class="text-muted-foreground">{{ t("catalog.version") }}</dt>
                <dd class="tabular-nums" data-testid="catalog-info-version">{{ installedVersion ?? module.version }}</dd>
                <template v-if="newest">
                  <dt class="text-muted-foreground">{{ t("catalog.newest") }}</dt>
                  <dd class="tabular-nums" data-testid="catalog-info-newest">{{ newest }}</dd>
                </template>
                <template v-if="gameNames">
                  <dt class="text-muted-foreground">{{ t("catalog.worksWith") }}</dt>
                  <dd class="break-words" data-testid="catalog-info-games">{{ gameNames }}</dd>
                </template>
                <template v-if="updated">
                  <dt class="text-muted-foreground">{{ t("catalog.updated") }}</dt>
                  <dd data-testid="catalog-info-updated">{{ updated }}</dd>
                </template>
                <template v-if="module.size > 0">
                  <dt class="text-muted-foreground">{{ t("catalog.size") }}</dt>
                  <dd>{{ sizeText }}</dd>
                </template>
                <template v-if="module.publisher">
                  <dt class="text-muted-foreground">{{ t("catalog.developer") }}</dt>
                  <dd class="truncate" :title="module.owner">{{ module.publisher }}</dd>
                </template>
              </dl>
              <TextLink v-if="module.homepage" class="text-primary mt-2 flex-row-reverse justify-end" :disabled="opening" :title="module.homepage"
                :aria-label="t('catalog.homepageLabel', { name: module.name })" data-testid="catalog-info-homepage" @click="openHomepage"
              ><template #icon><ArrowUpRight /></template>{{ homepageText }}</TextLink>
            </section>

            <section data-testid="catalog-info-access">
              <h3 class="mb-2 font-medium">{{ t("catalog.access") }}</h3>
              <ul v-if="access.length" class="space-y-1">
                <li v-for="(line, index) in access" :key="index" class="break-words">{{ line }}</li>
              </ul>
              <p v-else>{{ t("catalog.accessNone") }}</p>
            </section>

            <section v-if="module.support" data-testid="catalog-info-support">
              <Button size="sm" variant="outline" :disabled="opening" :aria-label="t('catalog.supportLabel', { name: module.name })" data-testid="catalog-info-support-button" @click="openSupport">{{ t("catalog.support") }}<ArrowUpRight data-icon="end" /></Button>
              <p class="text-muted-foreground mt-1.5">{{ t("catalog.supportHint") }}</p>
            </section>

            <section v-if="catalogParts && !own" data-testid="catalog-info-contact">
              <Button size="sm" variant="outline" :aria-label="t('contact.label', { name: module.name })" :data-testid="`catalog-contact-${module.id}`" @click="contacting = true">{{ t("contact.button") }}</Button>
              <p class="text-muted-foreground mt-1.5">{{ t("contact.hint") }}</p>
            </section>

            <section v-if="catalogParts && !own" data-testid="catalog-info-report">
              <p v-if="reported" class="text-muted-foreground" role="status" :data-testid="`catalog-reported-${module.id}`">{{ t("catalog.reported") }}</p>
              <Button v-else size="sm" variant="ghost" class="text-muted-foreground -ml-2" :data-testid="`catalog-report-${module.id}`"
                :aria-label="t('catalog.reportLabel', { name: module.name })" @click="reporting = true"
              >{{ t("catalog.report") }}</Button>
              <p v-if="!reported" class="text-muted-foreground mt-0.5">{{ t("catalog.reportHint") }}</p>
            </section>
          </aside>
        </div>
      </div>
    </DialogContent>
    <ContactDeveloperDialog v-if="contacting" :module-id="module.id" :module-name="module.name" @close="contacting = false" />
    <ReportModuleDialog v-if="reporting" :module-id="module.id" :module-name="module.name" @close="reporting = false" @reported="reported = true" />
  </Dialog>
</template>
