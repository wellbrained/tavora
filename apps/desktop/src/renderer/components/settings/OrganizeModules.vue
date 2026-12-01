<script setup lang="ts">
// Settings > Connections, Organize files: the modules Tavora organizes files for, one row per folder, with Automatic,
// the history with Undo, and Take back. Taking it back stops only that: the module goes on reading, the row stays to
// allow it again, and what was done can still be undone.
import { computed, ref } from "vue";
import { AnimatedList } from "@tavora/official-ui/components/ui/animated-list";
import { Button } from "@tavora/official-ui/components/ui/button";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { SwitchField } from "@tavora/official-ui/components/ui/switch";
import { act, confirmAction, state, submitAction } from "../../host";
import { t } from "../../i18n";
import { folderPathLabel } from "../../folder-label";
import { organizeEntries, organizeExtensions, type OrganizeEntry } from "../../../shared/organize-type";
import ModuleIcon from "../ModuleIcon.vue";
import type { ModuleView } from "./grants";
import OrganizeHistoryDialog from "./OrganizeHistoryDialog.vue";

/** Every folder of a module that asks for it, once the user answered: allowed, or taken back. */
const rows = computed(() =>
  (state.value?.modules ?? []).flatMap((module) =>
    organizeEntries(module.permissions.asks.organize)
      .filter((entry) => !module.permissions.missing.organize?.includes(entry.key))
      .map((entry) => ({
        module,
        entry,
        allowed: module.permissions.granted.organize?.includes(entry.key) === true,
        // Without the folder itself there is nothing to allow again.
        readable: organizeFolderReadable(module, entry),
        history: (module.organize?.undo ?? []).filter((batch) => batch.folder === entry.path),
      })),
  ),
);

function organizeFolderReadable(module: ModuleView, entry: OrganizeEntry): boolean {
  return module.permissions.granted.folders.some((key) => key.startsWith(`${entry.path}|`));
}

/** The module and folder whose history is shown. */
const shown = ref<{ id: string; path: string } | null>(null);
const history = computed(() => rows.value.find((row) => row.module.id === shown.value?.id && row.entry.path === shown.value.path) ?? null);

const target = (module: ModuleView, entry: OrganizeEntry) => ({ owner: module.owner, moduleId: module.id, key: entry.key });

function takeBack(module: ModuleView, entry: OrganizeEntry) {
  confirmAction({
    title: t("organize.takeBackTitle", { name: module.name }),
    message: t("organize.takeBackText"),
    confirm: t("integrations.grants.revoke"),
    danger: true,
    run: () => submitAction({ type: "revoke-organize", ...target(module, entry) }),
  });
}
</script>

<template>
  <div class="py-2">
    <p v-if="!rows.length" class="text-muted-foreground py-1 text-sm" data-testid="organize-users-none">{{ t("organize.none") }}</p>
    <AnimatedList v-else tag="ul" class="flex flex-col" data-testid="organize-users">
      <li v-for="{ module, entry, allowed, readable, history: batches } in rows" :key="`${module.id}|${entry.key}`" class="border-b border-dashed last:border-b-0" :data-testid="`organize-user-${module.id}`">
        <ListRow as="div" wrap class="h-auto gap-3 rounded-none px-0 py-2 font-medium">
          <template #leading>
            <span class="module-tile size-8" aria-hidden="true">
              <ModuleIcon :module-id="module.id" size="size-4" />
            </span>
          </template>
          {{ module.name }}
          <template #description>
            <span class="flex flex-wrap items-center gap-2 pt-1">
              <code class="bg-muted text-foreground rounded px-1.5 py-0.5 text-xs break-all">{{ folderPathLabel(entry.path) }}</code>
              {{ organizeExtensions(entry.types) }}
            </span>
          </template>
          <template #trailing>
            <SwitchField
              v-if="allowed"
              :model-value="module.organize?.automatic.includes(entry.key) === true"
              :label="t('organize.automatic')"
              :disabled="!module.organize"
              :switch-attrs="{ 'data-testid': `organize-automatic-${module.id}` }"
              @update:model-value="(on: boolean) => act({ type: 'set-organize-automatic', ...target(module, entry), on })"
            />
            <Button v-if="batches.length" variant="ghost" size="sm" :aria-label="t('organize.historyOf', { name: module.name })" :data-testid="`organize-history-${module.id}`" @click="shown = { id: module.id, path: entry.path }">
              {{ t("organize.history") }}
            </Button>
            <Button v-if="allowed" variant="danger" size="sm" :aria-label="t('organize.takeBackLabel', { name: module.name })" :data-testid="`organize-revoke-${module.id}`" @click="takeBack(module, entry)">
              {{ t("integrations.grants.revoke") }}
            </Button>
            <Button
              v-else-if="readable"
              variant="secondary"
              size="sm"
              :aria-label="t('organize.allowLabel', { name: module.name })"
              :data-testid="`organize-allow-${module.id}`"
              @click="act({ type: 'allow-organize', ...target(module, entry) })"
            >
              {{ t("grant.allow") }}
            </Button>
          </template>
        </ListRow>
      </li>
    </AnimatedList>
    <OrganizeHistoryDialog v-if="history && shown" :module="history.module" :types="history.entry.types" :batches="history.history" @close="shown = null" />
  </div>
</template>
