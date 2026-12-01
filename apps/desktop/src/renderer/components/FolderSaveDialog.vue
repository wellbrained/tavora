<script setup lang="ts">
// Tavora's question before it saves files for a module (HostViewState.pendingFolderSave): every file, new or replacing
// one, on the left; what changes in the chosen one on the right. Tavora works the changes out itself, from the file on
// the drive; the module only sent the new files, and the kit's DiffView draws them. Values of secret-looking settings
// stay hidden until Show. The module's
// title and labels are its own words: shown muted, as plain text, under the real place of each file. Nothing is saved
// before the yes, and Save waits a moment after the dialog shows, so a click meant for something else never says yes.
import { Save } from "@lucide/vue";
import { computed, onBeforeUnmount, ref } from "vue";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { DiffView } from "@tavora/official-ui/components/ui/diff-view";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { formatSize } from "../catalog-size";
import { folderPathLabel } from "../folder-label";
import { act, closeDialog, dialog, state, type FolderSaveRequest } from "../host";
import { t } from "../i18n";
import ModalDialog from "./ModalDialog.vue";
import ModuleIcon from "./ModuleIcon.vue";

const props = defineProps<{ request: FolderSaveRequest }>();
/** The question shown: kept as it was asked, so an answer is only ever for what the user saw. */
const question = props.request.question;
const name = computed(() => state.value?.modules.find((module) => module.id === question.moduleId)?.name ?? question.moduleId);
const chosen = ref(0);
const file = computed(() => question.files[chosen.value]!);

/** A path as Windows writes it. */
const windows = (path: string) => path.split("/").join("\\");
const fileName = (path: string) => path.split("/").at(-1)!;
const folderOf = (path: string) => (path.includes("/") ? windows(path.split("/").slice(0, -1).join("/")) : t("folderSave.folderItself"));

const lines = computed(() => (file.value.diff.kind === "lines" ? file.value.diff.lines : []));
const hasSecret = computed(() => lines.value.some((line) => "text" in line && line.secrets?.length));

/** Save is pressed only once the dialog has shown for a moment. */
const ready = ref(false);
const wait = setTimeout(() => (ready.value = true), 600);
onBeforeUnmount(() => clearTimeout(wait));

/** Once: Cancel is both a button and the dialog closing. */
function answer(yes: boolean) {
  if (dialog.value !== props.request) return;
  closeDialog(props.request);
  return act({ type: "folder-save-answer", id: question.id, yes }, { quiet: true });
}
</script>

<template>
  <ModalDialog
    :title="t('folderSave.title', { count: question.files.length, name })"
    :description="t('folderSave.text', { folder: folderPathLabel(question.folder) })"
    :icon="Save"
    size="xl"
    testid="folder-save-dialog"
    @close="answer(false)"
  >
    <div v-if="question.title" class="flex items-center gap-3" data-testid="folder-save-title">
      <span class="module-tile size-8" aria-hidden="true"><ModuleIcon :module-id="question.moduleId" size="size-4" /></span>
      <span class="text-muted-foreground min-w-0 text-sm wrap-anywhere">{{ t("folderSave.says", { name, title: question.title }) }}</span>
    </div>
    <div class="grid min-h-[260px] grid-cols-[minmax(0,220px)_minmax(0,1fr)] overflow-hidden rounded-md border max-sm:grid-cols-1">
      <div class="thin-scroll flex max-h-[min(440px,50vh)] flex-col gap-0.5 overflow-y-auto border-r p-1 max-sm:border-r-0 max-sm:border-b" role="group" :aria-label="t('folderSave.list')" data-testid="folder-save-files">
        <ListRow
          v-for="(item, index) in question.files"
          :key="item.path"
          wrap
          :selected="index === chosen"
          class="h-auto items-start py-1.5"
          data-testid="folder-save-file"
          @click="chosen = index"
        >
          <span class="font-medium wrap-anywhere">{{ fileName(item.path) }}</span>
          <template #description>
            <span class="flex flex-col wrap-anywhere">
              <span>{{ folderOf(item.path) }}</span>
              <span v-if="item.label">{{ item.label }}</span>
            </span>
          </template>
          <template #trailing>
            <Badge :variant="item.replaced ? 'warning' : 'info'" size="sm">{{ item.replaced ? t("folderSave.replaces") : t("folderSave.new") }}</Badge>
          </template>
        </ListRow>
      </div>
      <div class="bg-muted/60 flex min-w-0 flex-col" data-testid="folder-save-changes">
        <p class="text-muted-foreground border-b px-3 py-1.5 font-mono text-xs break-all">{{ file.label ? t("folderSave.pathLabel", { path: windows(file.path), label: file.label }) : windows(file.path) }}</p>
        <!-- Keyed by the file, so a value shown in one is hidden again in the next. -->
        <DiffView v-if="file.diff.kind === 'lines'" :key="chosen" :rows="file.diff.lines" :more="file.diff.more" :label="windows(file.path)" class="max-h-[min(400px,46vh)]" />
        <div v-else class="text-muted-foreground flex flex-col gap-1 px-3 py-3 text-sm" data-testid="folder-save-no-lines">
          <p>{{ t(file.diff.kind === "binary" ? "folderSave.binary" : file.diff.kind === "too-big" ? "folderSave.tooBig" : file.diff.kind === "many" ? "folderSave.many" : file.diff.kind === "format" ? "folderSave.format" : "folderSave.same") }}</p>
          <p class="tabular-nums">{{ file.sizeBefore === null ? formatSize(file.sizeAfter) : `${formatSize(file.sizeBefore)} → ${formatSize(file.sizeAfter)}` }}</p>
        </div>
      </div>
    </div>
    <p v-if="hasSecret" class="text-muted-foreground text-xs">{{ t("folderSave.secretNote") }}</p>
    <DialogFooter>
      <DialogButton type="button" close autofocus data-testid="folder-save-cancel" @click="answer(false)">{{ t("common.cancel") }}</DialogButton>
      <DialogButton type="button" :disabled="!ready" data-testid="folder-save-yes" @click="answer(true)">{{ t("folderSave.yes", { count: question.files.length }) }}</DialogButton>
    </DialogFooter>
  </ModalDialog>
</template>
