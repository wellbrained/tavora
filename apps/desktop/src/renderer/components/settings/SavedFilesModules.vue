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

/** Every save of every module, newest first. */
const rows = computed(() =>
  (state.value?.modules ?? [])
    .flatMap((module) => (module.saves ?? []).map((save) => ({ module, save })))
    .sort((a, b) => b.save.at - a.save.at),
);

const when = (at: number) => new Intl.DateTimeFormat(language.value, { dateStyle: "medium", timeStyle: "short" }).format(at);
const counts = (replaced: number, created: number) => [replaced ? t("folderSave.replacedCount", { count: replaced }) : "", created ? t("folderSave.createdCount", { count: created }) : ""].filter(Boolean).join(", ");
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
          <template #description>{{ [module.name, when(save.at), counts(save.replaced, save.created)].filter(Boolean).join(" · ") }}</template>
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
