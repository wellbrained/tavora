<script setup lang="ts">
// A catalog module's patch notes: What's new (the newest version) stays open, and every version with its
// date follows under All versions. When the module is installed and two or more versions behind, the
// versions newer than the installed one are marked New for you. Every text is plain text (C10).
// For a module installed from the catalog the list also says which version is installed, offers Install this version on
// an older one the catalog still hands out (after a confirm), and marks a version its developer took back, with their
// reason. When that is the installed one, a notice on top offers the version the catalog serves now as an update.
import { computed, ref } from "vue";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import { Button } from "@tavora/official-ui/components/ui/button";
import { Expandable } from "@tavora/official-ui/components/ui/expandable";
import { Notice } from "@tavora/official-ui/components/ui/notice";
import { useTask } from "@tavora/official-ui/use-task";
import type { CatalogVersionView } from "../../shared/host-api";
import { takenBackNotice, versionRows, type VersionRow } from "../../shared/catalog-versions";
import { act, dialog, followDialog, state, updateModuleNow, type ConfirmRequest } from "../host";
import { formatDate, t } from "../i18n";
import { compareModuleVersions } from "../../shared/module-version";
import ConfirmDialog from "./ConfirmDialog.vue";

const props = defineProps<{ moduleId: string; versions: readonly CatalogVersionView[]; version: string }>();

const latest = computed(() => props.versions.find((item) => item.version === props.version) ?? null);
const here = computed(() => state.value?.modules.find((module) => module.id === props.moduleId) ?? null);
const installed = computed(() => here.value?.version ?? null);
/** Only a copy installed from the catalog goes back: never Tavora's own, a development folder or a zip installed by hand. */
const goesBack = computed(() => here.value !== null && here.value.fromCatalog && here.value.provenance !== "official" && !here.value.development);
const rows = computed(() => versionRows(props.versions, installed.value, goesBack.value));
/** The versions newer than the installed one, marked when it is more than one behind. */
const fresh = computed(() => {
  const have = installed.value;
  if (!have) return new Set<string>();
  const newer = props.versions.filter((item) => !item.takenBack && compareModuleVersions(item.version, have) > 0);
  return newer.length > 1 ? new Set(newer.map((item) => item.version)) : new Set<string>();
});
/** The installed version was taken back: the version the catalog serves now is its update. */
const notice = computed(() => (goesBack.value ? takenBackNotice(props.versions, installed.value, props.version) : null));
const date = (at: string) => (at && !Number.isNaN(Date.parse(at)) ? formatDate(at) : null);

// The notice's Update: one at a time, and it always ends (a throw shows as an error).
const updating = useTask({ describe: () => t("error.generic") });
async function update() {
  const from = dialog.value;
  const error = await updating.run(() => updateModuleNow(props.moduleId, from));
  if (error) updating.fail(error);
}

/** Install this version's question, over the module's page. */
const confirming = ref<ConfirmRequest | null>(null);
function goBack(row: VersionRow) {
  const from = installed.value;
  if (!from) return;
  const library = dialog.value;
  confirming.value = {
    kind: "confirm",
    title: t("catalog.goBackTitle", { version: row.version }),
    message: t("catalog.goBackMessage", { installed: from }),
    confirm: t("catalog.goBackConfirm", { version: row.version }),
    danger: false,
    run: async () => {
      const result = await act({ type: "install-catalog-version", moduleId: props.moduleId, version: row.version }, { quiet: true });
      if (!result.ok) return result.error;
      // It asks for more than the installed version: the consent dialog asks first, like an update that does.
      if (result.asks) followDialog(library, { kind: "grant", moduleId: props.moduleId, slot: null, review: true, update: true, goingBack: true, ...(library?.kind === "add-module" ? { backToLibrary: true } : {}) });
      return null;
    },
  };
}
</script>

<template>
  <div class="space-y-6">
    <Notice v-if="notice" variant="info" :title="t('catalog.takenBackTitle')" data-testid="catalog-info-taken-back">
      <template v-if="notice.reason">{{ t("catalog.takenBackFixes", { reason: notice.reason }) }}</template>
      <p v-if="updating.error.value" class="text-destructive mt-1" role="alert">{{ updating.error.value }}</p>
      <template #action>
        <Button size="sm" :disabled="updating.busy.value" data-testid="catalog-info-taken-back-update" @click="update">{{ t("catalog.takenBackUpdate") }}</Button>
      </template>
    </Notice>

    <section v-if="latest?.notes.length" data-testid="catalog-info-notes">
      <h3 class="mb-2 font-medium">{{ t("catalog.whatsNew") }}</h3>
      <Expandable :max-height="96">
        <ul class="list-disc space-y-1 pl-5 text-sm">
          <li v-for="(note, index) in latest.notes" :key="index">{{ note }}</li>
        </ul>
      </Expandable>
    </section>

    <section v-if="versions.length > 1" data-testid="catalog-info-versions">
      <h3 class="mb-2 font-medium">{{ t("catalog.allVersions") }}</h3>
      <Expandable :max-height="120">
        <ol class="space-y-4 text-sm">
          <li v-for="item in rows" :key="item.version" :data-testid="`catalog-info-version-${item.version}`" :data-status="item.takenBack ? 'taken-back' : item.installed ? 'installed' : undefined">
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-medium tabular-nums">{{ item.version }}</span>
              <span v-if="date(item.publishedAt)" class="text-muted-foreground">{{ date(item.publishedAt) }}</span>
              <Badge v-if="item.installed" variant="secondary" data-testid="catalog-info-version-installed">{{ t("catalog.versionInstalled") }}</Badge>
              <Badge v-if="item.takenBack" variant="warning" data-testid="catalog-info-version-taken-back">{{ t("catalog.versionTakenBack") }}</Badge>
              <Badge v-if="fresh.has(item.version)" data-testid="catalog-info-version-new">{{ t("catalog.newForYou") }}</Badge>
              <Button v-if="item.canInstall" variant="link" size="sm" class="ml-auto h-auto p-0" :aria-label="t('catalog.installVersionLabel', { version: item.version })" :data-testid="`catalog-info-install-version-${item.version}`" @click="goBack(item)">{{ t("catalog.installVersion") }}</Button>
            </div>
            <p v-if="item.takenBack?.reason" class="text-muted-foreground mt-1">{{ t("catalog.versionWhy", { reason: item.takenBack.reason }) }}</p>
            <ul v-if="item.notes.length" class="mt-1 list-disc space-y-1 pl-5">
              <li v-for="(note, index) in item.notes" :key="index">{{ note }}</li>
            </ul>
          </li>
        </ol>
      </Expandable>
    </section>
    <ConfirmDialog v-if="confirming" nested :request="confirming" @close="confirming = null" />
  </div>
</template>
