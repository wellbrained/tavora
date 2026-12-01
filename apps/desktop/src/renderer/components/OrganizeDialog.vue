<script setup lang="ts">
// Tavora's question before it organizes files for a module (HostViewState.pendingOrganize): every file's new name and
// folder, or whether to do it automatically. Tavora draws it from what the main process checked, never the module, and
// nothing moves before the yes. Names are the module's text: shown as plain text, in full.
import { Folder, FolderPen } from "@lucide/vue";
import { computed } from "vue";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { act, closeDialog, dialog, state, type OrganizeRequest } from "../host";
import { t } from "../i18n";
import { organizeText } from "../../shared/organize-type";
import ModalDialog from "./ModalDialog.vue";

const props = defineProps<{ request: OrganizeRequest }>();
/** The question shown: kept as it was asked, so an answer is only ever for what the user saw. */
const question = props.request.question;
const name = computed(() => state.value?.modules.find((module) => module.id === question.moduleId)?.name ?? question.moduleId);
const text = organizeText([question.type]);
const files = "files" in question ? question.files : null;
const example = "example" in question ? question.example : null;

/** The files by the folder they go into, in the order the module gave them. */
const groups = computed(() => {
  const byFolder = new Map<string, { folder: string[]; files: { from: string; name: string }[] }>();
  for (const file of files ?? []) {
    const key = JSON.stringify(file.folder);
    const group = byFolder.get(key) ?? { folder: file.folder, files: [] };
    group.files.push(file);
    byFolder.set(key, group);
  }
  return [...byFolder.values()];
});
/** Where a file is now, as Windows writes it. */
const shown = (path: string) => path.split("/").join("\\");

/** Once: Cancel is both a button and the dialog closing. */
function answer(yes: boolean) {
  if (dialog.value !== props.request) return;
  closeDialog(props.request);
  return act({ type: "organize-answer", id: question.id, yes }, { quiet: true });
}
</script>

<template>
  <ModalDialog
    :title="files ? t(`organize.${text}.title`, { count: files.length }) : t(`organize.${text}.autoTitle`)"
    :description="files ? t('organize.text', { name }) : t(`organize.${text}.autoText`, { name })"
    :icon="FolderPen"
    size="lg"
    testid="organize-dialog"
    @close="answer(false)"
  >
    <!-- Focusable, so the whole list can be read with the keyboard. -->
    <p v-if="files" class="text-muted-foreground text-sm">{{ t("organize.numberNote") }}</p>
    <div v-if="files" class="focus-ring -mx-2 flex max-h-[min(520px,55vh)] flex-col overflow-y-auto rounded-md" tabindex="0" role="group" :aria-label="t('organize.list')" data-testid="organize-files">
      <section v-for="group in groups" :key="JSON.stringify(group.folder)" data-testid="organize-group">
        <h3 class="text-muted-foreground flex items-center gap-2 px-2 pt-3 pb-1 text-xs font-medium">
          <Folder class="size-4 flex-none" />
          <span class="min-w-0 flex-1 wrap-anywhere">{{ group.folder.length ? group.folder.join(" \\ ") : t("organize.sameFolder") }}</span>
          <span class="tabular-nums">{{ group.files.length }}</span>
        </h3>
        <ListRow v-for="(file, index) in group.files" :key="index" as="div" wrap data-testid="organize-file">
          {{ file.name }}
          <template #description>{{ t("organize.now", { name: shown(file.from) }) }}</template>
        </ListRow>
      </section>
    </div>
    <div v-else class="flex flex-col gap-2">
      <template v-if="example">
        <h3 class="text-sm font-medium">{{ t("organize.example") }}</h3>
        <div class="bg-muted flex flex-col gap-0.5 rounded-md px-3 py-2 text-sm wrap-anywhere" data-testid="organize-example">
          <span>{{ [...example.folder, example.name].join(" \\ ") }}</span>
          <span class="text-muted-foreground">{{ t("organize.now", { name: shown(example.from) }) }}</span>
        </div>
      </template>
      <p class="text-muted-foreground text-sm">{{ t(`organize.${text}.autoNote`) }}</p>
    </div>
    <DialogFooter>
      <DialogButton type="button" close autofocus data-testid="organize-cancel" @click="answer(false)">{{ t("common.cancel") }}</DialogButton>
      <DialogButton type="button" data-testid="organize-yes" @click="answer(true)">{{ files ? t(`organize.${text}.yes`) : t("organize.turnOn") }}</DialogButton>
    </DialogFooter>
  </ModalDialog>
</template>
