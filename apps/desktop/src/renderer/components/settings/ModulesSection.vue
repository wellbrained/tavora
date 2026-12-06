<script setup lang="ts">
// Settings > Modules: what is installed and where it came from, updates,
// removal and permissions. Browsing and adding is the module library's job;
// the More menu keeps the rarer ways in: Install from zip checks and unpacks
// a module zip into the user's modules folder (the same way themes have
// theirs); dropping a module package into the folder and pressing Reload
// adds it too. Remove moves it to the recycle bin. A module's data stays, so
// adding it again finds it. A module installed from the catalog can be
// reported to Tavora, and its patch notes open in a dialog. The list shows the
// modules that want something from the user (an update, new patch notes, a kept
// version, data to move) until Show all lists every one. Below the list
// is where module files live, and the data removed modules left behind.
// What modules may reach is in Settings > Connections; what module
// developers use is in Settings > Developer.
import { ArrowRightLeft, ChevronDown, CircleAlert, CloudDownload, Ellipsis, FileArchive, Flag, FolderInput, FolderOpen, NotebookText, RefreshCw, Store, Trash2 } from "@lucide/vue";
import { computed, ref, shallowRef, watch, watchEffect } from "vue";
import { AnimatedList } from "@tavora/official-ui/components/ui/animated-list";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import { Button } from "@tavora/official-ui/components/ui/button";
import { ProgressButton } from "@tavora/official-ui/components/ui/progress-button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@tavora/official-ui/components/ui/dropdown-menu";
import { Switch } from "@tavora/official-ui/components/ui/switch";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { cn } from "@tavora/official-ui/lib/utils";
import { act, confirmAction, connectedAccounts, dialog, workspacesUsing, listOf, settingsOpen, showToast, state, submitAction } from "../../host";
import { problemText } from "../../../shared/module-problem";
import { asksMore } from "../../../shared/module-updates";
import { t } from "../../i18n";
import ModuleCheckButton from "../ModuleCheckButton.vue";
import ModuleNotesDialog from "./ModuleNotesDialog.vue";
import ModuleRow from "./ModuleRow.vue";
import SettingExpand from "./SettingExpand.vue";
import SettingGroup from "./SettingGroup.vue";
import SettingRow from "./SettingRow.vue";

const props = defineProps<{ highlight: string | null }>();

type ModuleView = NonNullable<typeof state.value>["modules"][number];

const modules = computed(() => state.value!.modules);
const problems = computed(() => state.value!.moduleProblems);
const leftover = computed(() => state.value!.leftoverModuleData);
const files = computed(() => state.value!.moduleFiles);
// Tavora's own modules first, then the user's; development modules are listed in Settings > Development.
const sorted = computed(() => {
  const rank = (module: ModuleView) => (module.provenance === "official" ? 0 : 1);
  return modules.value.filter((module) => !module.development).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
});

/** Whether a module wants something from the user, so the list shows it before Show all. */
const wantsYou = (module: ModuleView) => Boolean(module.update || module.updateNeedsNewer || module.notes.unseen || module.keepVersion || module.localDataWaiting);
/**
 * The modules the list shows before Show all: those that want something, and those added while this page is open. One
 * stays once shown, while the page is open, so a row doesn't leave the moment its update is in or its notes are read.
 */
const there = new Set(sorted.value.map((module) => module.id));
const shown = shallowRef(new Set<string>());
watchEffect(() => {
  const more = sorted.value.filter((module) => (wantsYou(module) || !there.has(module.id)) && !shown.value.has(module.id));
  if (more.length) shown.value = new Set([...shown.value, ...more.map((module) => module.id)]);
});
const showAll = ref(false);
// Searching for the installed modules lists every one.
watch(
  () => props.highlight,
  (setting) => {
    if (setting === "installed-modules") showAll.value = true;
  },
  { immediate: true },
);
const listed = computed(() => (showAll.value ? sorted.value : sorted.value.filter((module) => shown.value.has(module.id))));

/** The module whose patch notes dialog is open, if any. */
const notesOpen = ref<string | null>(null);
const notesModule = computed(() => modules.value.find((module) => module.id === notesOpen.value) ?? null);

/** Leaves Settings for the module library, on Tavora's catalog. */
function openLibrary() {
  settingsOpen.value = false;
  dialog.value = { kind: "add-module", view: "catalog" };
}

/** Panels of a module that are open in the current workspace, so Remove can say what closes. */
function openCount(moduleId: string): number {
  return state.value!.panels.filter((panel) => panel.moduleId === moduleId).length;
}

/** Report is for modules from the catalog, and only while online search is on. */
const canReport = (module: ModuleView) => module.fromCatalog && state.value!.library.onlineSearch;
/** Keep this version is for modules the catalog keeps up to date, not Tavora's own. */
const canKeep = (module: ModuleView) => module.fromCatalog && module.provenance !== "official";
/** Whether a module has anything for its ⋯ menu. */
const hasMore = (module: ModuleView) => canKeep(module) || module.localDataWaiting || canReport(module) || module.removable;
/** Whether anything follows Keep this version in the menu, so a line parts them. */
const moreAfterKeep = (module: ModuleView) => module.localDataWaiting || canReport(module) || module.removable;

/** Keep this version: while on, its updates wait for the user, also with Update modules automatically on. */
const keepVersion = (module: ModuleView, on: boolean) => act({ type: "keep-module-version", moduleId: module.id, on });

async function install() {
  const result = await act({ type: "install-module" });
  if (!result.ok || !result.id) return;
  const module = modules.value.find((item) => item.id === result.id);
  if (!module) return;
  showToast(
    module.publisherName
      ? t("settings.modules.installedBy", { name: module.name, version: module.version, publisher: module.publisherName })
      : t("settings.modules.installed", { name: module.name, version: module.version }),
  );
}

const autoUpdateModules = computed({
  get: () => state.value!.library.autoUpdateModules,
  set: (enabled: boolean) => void act({ type: "set-auto-update-modules", enabled }),
});
const newModules = computed({
  get: () => state.value!.library.newModules,
  set: (enabled: boolean) => void act({ type: "set-new-modules", enabled }),
});

/**
 * Installs a waiting update. Only one that asks for new access goes through the consent dialog,
 * which closes itself when there is nothing to ask (GrantDialog.vue).
 */
const updating = ref<string | null>(null);
async function updateModule(module: ModuleView) {
  if (!module.update || updating.value) return;
  if (asksMore(module.update)) {
    dialog.value = { kind: "grant", moduleId: module.id, slot: null, review: true, update: true };
    return;
  }
  updating.value = module.id;
  try {
    await act({ type: "apply-module-update", moduleId: module.id, version: module.update.version });
  } catch {
    showToast(t("error.generic"));
  } finally {
    updating.value = null;
  }
}

function moveLocal(module: ModuleView) {
  confirmAction({
    title: t("settings.modules.moveLocalTitle", { name: module.name }),
    message: t("settings.modules.moveLocalMessage", { name: module.name }),
    confirm: t("settings.modules.moveLocalConfirm"),
    run: () => submitAction({ type: "move-local-data", moduleId: module.id }),
  });
}

function deleteData(entry: { owner: string; moduleId: string }) {
  confirmAction({
    title: t("settings.modules.deleteDataTitle", { id: entry.moduleId }),
    message: t("settings.modules.deleteDataMessage"),
    confirm: t("settings.modules.deleteData"),
    danger: true,
    run: () => submitAction({ type: "delete-module-data", owner: entry.owner, moduleId: entry.moduleId }),
  });
}

function report(module: ModuleView) {
  dialog.value = { kind: "report-module", moduleId: module.id, name: module.name };
}

function remove(module: ModuleView) {
  const workspaces = workspacesUsing(module);
  // Removing it signs out of its accounts too (connected accounts, Q18).
  const services = [...new Set((connectedAccounts.value?.accounts ?? []).filter((line) => line.owner === module.owner && line.moduleId === module.id).map((line) => line.service))];
  confirmAction({
    title: t("settings.modules.removeTitle", { name: module.name }),
    message: workspaces.length ? t("settings.modules.removeMessageUsed", { workspaces: listOf(workspaces) }) : t("settings.modules.removeMessage"),
    ...(services.length ? { note: t("settings.modules.removeAccounts", { services: listOf(services) }) } : {}),
    confirm: t("common.remove"),
    danger: true,
    run: () => submitAction({ type: "remove-module", moduleId: module.id }),
  });
}
</script>

<template>
  <SettingGroup v-if="problems.length" :title="t('settings.modules.problems')">
    <ul class="flex flex-col" :aria-label="t('settings.modules.problems')" aria-live="polite" data-testid="module-problems">
      <li v-for="problem in problems" :key="problem.path" class="flex flex-wrap items-start gap-x-4 gap-y-3 border-b py-4 last:border-b-0">
        <div class="flex min-w-0 flex-1 basis-56 items-start gap-4">
          <CircleAlert class="text-warning mt-0.5 size-4 flex-none" aria-hidden="true" />
          <div class="flex min-w-0 flex-1 flex-col gap-2">
            <p class="text-sm leading-relaxed [overflow-wrap:anywhere]">
              <span class="font-medium">{{ problem.folder }}</span>{{ " " }}
              <span class="text-muted-foreground">{{ problemText(t, "modules", problem.kind, problem.values) }}</span>
            </p>
            <p class="text-muted-foreground text-xs [overflow-wrap:anywhere]" data-testid="module-problem-path">{{ problem.path }}</p>
          </div>
        </div>
        <Button
          variant="secondary"
          class="flex-none"
          :aria-label="[t('common.openFolder'), problem.folder].join(': ')"
          :data-testid="`open-module-problem-${problem.folder}`"
          @click="act({ type: 'open-module-problem-folder', path: problem.path })"
        >
          <FolderOpen /> {{ t("common.openFolder") }}
        </Button>
      </li>
    </ul>
  </SettingGroup>

  <SettingGroup :title="t('settings.own-modules.label')">
    <SettingRow
      :label="t('settings.own-modules.label')"
      :description="t('settings.own-modules.description')"
      setting="own-modules"
      :highlighted="highlight === 'own-modules'"
    >
      <span class="flex max-w-full flex-none flex-wrap items-center justify-end gap-2">
        <ModuleCheckButton v-if="state!.library.onlineSearch" update-all />
        <!-- Browsing and adding live in the module library; the rarer ways in sit behind More. -->
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="secondary" :aria-label="t('settings.modules.moreLabel')" data-testid="modules-more">
              {{ t("common.more") }} <ChevronDown data-icon="end" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem data-testid="open-module-library" @select="openLibrary">
              <Store aria-hidden="true" /> {{ t("settings.modules.library") }}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem data-testid="install-module" @select="install">
              <FileArchive aria-hidden="true" /> {{ t("settings.modules.install") }}
            </DropdownMenuItem>
            <DropdownMenuItem data-testid="open-modules-folder" @select="act({ type: 'open-modules-folder' })">
              <FolderOpen aria-hidden="true" /> {{ t("common.openFolder") }}
            </DropdownMenuItem>
            <!-- Looking through every module folder takes a moment: the menu stays open until it is done. -->
            <DropdownMenuItem data-testid="reload-modules" :action="() => act({ type: 'reload-modules' })">
              <RefreshCw aria-hidden="true" /> {{ t("common.reload") }}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    </SettingRow>
    <SettingRow
      :label="t('settings.auto-update-modules.label')"
      :description="t('settings.auto-update-modules.description')"
      :details="t('settings.auto-update-modules.details')"
      setting="auto-update-modules"
      :highlighted="highlight === 'auto-update-modules'"
    >
      <Switch v-model="autoUpdateModules" :aria-label="t('settings.auto-update-modules.label')" data-testid="auto-update-modules" />
    </SettingRow>
    <SettingRow
      :label="t('settings.new-modules.label')"
      :description="t('settings.new-modules.description')"
      setting="new-modules"
      :highlighted="highlight === 'new-modules'"
    >
      <Switch v-model="newModules" :aria-label="t('settings.new-modules.label')" data-testid="new-modules-setting" />
    </SettingRow>
  </SettingGroup>

  <SettingGroup :title="t('settings.installed-modules.label')">
    <div :class="cn('-mx-5 px-5 transition-colors duration-500', highlight === 'installed-modules' && 'bg-primary/10')" data-setting="installed-modules">
      <AnimatedList tag="ul" class="flex flex-col" :aria-label="t('settings.installed-modules.label')" data-testid="module-list">
        <ModuleRow v-for="module in listed" :key="module.id" :module="module">
          <!-- Shown, never installed: there is nothing to press until Tavora itself is newer. -->
          <Badge v-if="!module.update && module.updateNeedsNewer" variant="warning" class="font-normal" :title="t('catalog.needsTavoraHint')" :data-testid="`module-needs-tavora-${module.id}`">
            {{ t("catalog.needsTavora", { version: module.updateNeedsNewer.needs }) }}
          </Badge>
          <!-- The update leaves the row once it is in, so this button never gets to say it is done. -->
          <ProgressButton
            v-if="module.update"
            variant="default"
            :status="updating === module.id ? 'busy' : 'idle'"
            :busy-label="t('addModule.updates.working')"
            :done-label="t('addModule.updates.done')" :failed-label="t('addModule.updates.failed')"
            :data-testid="`module-update-${module.id}`"
            :disabled="updating !== null && updating !== module.id"
            @click="updateModule(module)"
          >
            <CloudDownload /> {{ t("settings.modules.update", { version: module.update.version }) }}
          </ProgressButton>
          <Button
            v-if="module.notes.latest"
            variant="ghost"
            aria-haspopup="dialog"
            :data-testid="`module-notes-toggle-${module.id}`"
            @click="notesOpen = module.id"
          >
            <NotebookText /> {{ t("settings.modules.notes") }}
            <Badge v-if="module.notes.unseen" class="py-0 font-normal" :data-testid="`module-notes-new-${module.id}`">{{
              t("settings.modules.notesNew")
            }}</Badge>
          </Button>
          <DropdownMenu v-if="hasMore(module)">
            <DropdownMenuTrigger as-child>
              <Button
                variant="ghost"
                size="icon-sm"
                class="flex-none"
                :aria-label="t('common.moreActions')"
                :title="t('common.moreActions')"
                :data-testid="`module-more-${module.id}`"
              >
                <Ellipsis />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <template v-if="canKeep(module)">
                <DropdownMenuCheckboxItem :model-value="module.keepVersion === true" :data-testid="`keep-version-${module.id}`" @update:model-value="keepVersion(module, $event === true)">
                  {{ t("settings.modules.keepVersion") }}
                </DropdownMenuCheckboxItem>
                <DropdownMenuSeparator v-if="moreAfterKeep(module)" />
              </template>
              <DropdownMenuItem v-if="module.localDataWaiting" :data-testid="`move-local-data-${module.id}`" @select="moveLocal(module)">
                <ArrowRightLeft aria-hidden="true" /> {{ t("settings.modules.moveLocal") }}
              </DropdownMenuItem>
              <DropdownMenuItem
                v-if="canReport(module)"
                :aria-label="t('settings.modules.reportLabel', { name: module.name })"
                :title="t('catalog.reportHint')"
                :data-testid="`report-module-${module.id}`"
                @select="report(module)"
              >
                <Flag aria-hidden="true" /> {{ t("settings.modules.report") }}
              </DropdownMenuItem>
              <DropdownMenuItem
                v-if="module.removable"
                variant="destructive"
                :aria-label="t('settings.modules.removeLabel', { name: module.name })"
                :title="openCount(module.id) ? t('settings.modules.removeHint') : undefined"
                :data-testid="`remove-module-${module.id}`"
                @select="remove(module)"
              >
                <Trash2 aria-hidden="true" /> {{ t("common.remove") }}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </ModuleRow>
      </AnimatedList>
      <div v-if="listed.length < sorted.length" :class="cn('-mx-5 flex items-center gap-3 px-5 py-2', listed.length && 'border-t')">
        <span v-if="!listed.length" class="text-muted-foreground flex-1 text-sm" data-testid="modules-nothing-waiting">{{ t("settings.modules.nothingWaiting") }}</span>
        <Button variant="ghost" size="sm" data-testid="modules-show-all" @click="showAll = true">{{ t("settings.modules.showAll", { count: sorted.length }) }}</Button>
      </div>
    </div>
  </SettingGroup>
  <ModuleNotesDialog v-if="notesModule" :key="notesModule.id" :module="notesModule" @close="notesOpen = null" />

  <SettingGroup :title="t('settings.heading.files')">
    <SettingRow
      :label="t('settings.module-files.label')"
      :description="t('settings.module-files.description')"
      :details="t('settings.module-files.details')"
      setting="module-files"
      :highlighted="highlight === 'module-files'"
    >
      <template #below>
        <p :class="cn('mt-1 font-mono text-xs break-all', files.available ? 'text-muted-foreground' : 'text-destructive')" data-testid="module-files-path">
          {{ files.folder }}<template v-if="!files.available"> — {{ t("settings.module-files.missing") }}</template>
        </p>
      </template>
      <span class="flex max-w-full flex-none flex-wrap items-center justify-end gap-2">
        <Button variant="secondary" data-testid="change-module-files" :disabled="files.moving" @click="act({ type: 'module-files-change' })">
          <FolderInput /> {{ files.moving ? t("settings.module-files.moving") : t("settings.module-files.change") }}
        </Button>
        <Button variant="secondary" size="icon-sm" data-testid="open-module-files" :aria-label="t('common.openFolder')" :title="t('common.openFolder')" @click="act({ type: 'module-files-open' })">
          <FolderOpen />
        </Button>
        <Button v-if="files.custom" variant="ghost" data-testid="reset-module-files" :disabled="files.moving" @click="act({ type: 'module-files-reset' })">
          {{ t("settings.module-files.default") }}
        </Button>
      </span>
    </SettingRow>
    <SettingExpand
      v-if="leftover.length"
      :label="t('settings.modules.leftover')"
      :description="t('settings.modules.leftoverCount', { count: leftover.length })"
      :details="t('settings.modules.leftoverHint')"
      testid="leftover-data"
    >
      <AnimatedList tag="ul" class="flex flex-col" :aria-label="t('settings.modules.leftover')">
        <li v-for="entry in leftover" :key="`${entry.owner}/${entry.moduleId}`" class="border-b border-dashed last:border-b-0" :data-testid="`leftover-${entry.owner}-${entry.moduleId}`">
          <ListRow as="div" class="h-auto gap-4 rounded-none px-0 py-2">
            <span class="font-mono text-sm">{{ entry.moduleId }}</span>
            <Badge variant="outline" :class="cn('text-muted-foreground ml-2 py-0 font-normal', entry.publisher && 'font-mono')" :title="entry.publisher ? t('settings.modules.publisherHint', { key: entry.publisher }) : undefined">
              {{ entry.publisher ? t("settings.modules.publisher", { short: entry.publisher.slice(0, 8) }) : t(`settings.modules.leftoverOwner.${entry.owner as "local" | "official"}`) }}
            </Badge>
            <template #trailing>
              <Button variant="danger" size="sm" :aria-label="t('settings.modules.deleteDataLabel', { id: entry.moduleId })" :data-testid="`delete-data-${entry.owner}-${entry.moduleId}`" @click="deleteData(entry)">
                <Trash2 /> {{ t("settings.modules.deleteData") }}
              </Button>
            </template>
          </ListRow>
        </li>
      </AnimatedList>
    </SettingExpand>
  </SettingGroup>
</template>
