<script setup lang="ts">
// Settings > Connections, Saved files: the saves Tavora did for modules after the user's yes (folders.save), newest
// first, each with Undo while its old files are kept. Undo puts back only files still as Tavora wrote them.
import { Undo2 } from "@lucide/vue";
import { computed } from "vue";
import { AnimatedList } from "@tavora/official-ui/components/ui/animated-list";
import { Button } from "@tavora/official-ui/components/ui/button";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { state, undoFolderSave } from "../../host";
import { language, t } from "../../i18n";
import ModuleIcon from "../ModuleIcon.vue";

/** Every save Tavora keeps, of every module, installed or not (then named by its id), newest first. */
const rows = computed(() =>
  (state.value?.folderSaves ?? [])
    .flatMap((group) => {
      const name = state.value?.modules.find((module) => module.id === group.moduleId && module.owner === group.owner)?.name ?? group.moduleId;
      return group.saves.map((save) => ({ module: { id: group.moduleId, owner: group.owner, name }, save }));
    })
    .sort((a, b) => b.save.at - a.save.at),
);

const when = (at: number) => new Intl.DateTimeFormat(language.value, { dateStyle: "medium", timeStyle: "short" }).format(at);
function counts(replaced: number, created: number): string {
  const old = t("folderSave.replacedCount", { count: replaced });
  const made = t("folderSave.createdCount", { count: created });
  return replaced && created ? t("folderSave.both", { replaced: old, created: made }) : replaced ? old : made;
}
</script>

<template>
  <div class="py-2">
    <p v-if="!rows.length" class="text-muted-foreground py-1 text-sm" data-testid="saved-files-none">{{ t("folderSave.none") }}</p>
    <AnimatedList v-else tag="ul" class="flex flex-col" data-testid="saved-files">
      <li v-for="{ module, save } in rows" :key="`${module.id}|${save.id}`" class="border-b border-dashed last:border-b-0" data-testid="saved-files-row">
        <ListRow as="div" wrap class="h-auto gap-3 rounded-none px-0 py-2 font-medium">
          <template #leading>
            <span class="module-tile size-8" aria-hidden="true"><ModuleIcon :module-id="module.id" size="size-4" /></span>
          </template>
          <span class="wrap-anywhere">{{ save.title ?? t("folderSave.untitled") }}</span>
          <template #description>{{ t("folderSave.entry", { module: module.name, when: when(save.at), files: counts(save.replaced, save.created) }) }}</template>
          <template #trailing>
            <span v-if="save.state === 'undone'" class="text-muted-foreground text-sm" data-testid="saved-files-undone">{{ t("folderSave.undone") }}</span>
            <Button
              v-else
              variant="secondary"
              size="sm"
              :aria-label="t('folderSave.undoLabel', { title: save.title ?? t('folderSave.untitled') })"
              data-testid="saved-files-undo"
              :action="() => undoFolderSave(module.owner, module.id, save.id)"
            >
              <Undo2 />{{ t("folderSave.undo") }}
            </Button>
          </template>
        </ListRow>
      </li>
    </AnimatedList>
    <p class="text-muted-foreground pt-2 pb-1 text-xs">{{ t("folderSave.kept") }}</p>
  </div>
</template>
