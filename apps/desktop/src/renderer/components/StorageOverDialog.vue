<script setup lang="ts">
// A module's own browser storage went over the limit (HostViewState.pendingStorageOver): Tavora stopped its panels in
// that workspace and asks before it deletes anything. Clear storage empties it and starts them again; Leave it stopped,
// and closing the dialog, keep everything and leave them stopped.
import { HardDrive } from "@lucide/vue";
import { computed } from "vue";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { act, closeDialog, dialog, state, type StorageOverRequest } from "../host";
import { t } from "../i18n";
import ModalDialog from "./ModalDialog.vue";

const props = defineProps<{ request: StorageOverRequest }>();
/** The question shown: kept as it was asked, so an answer is only ever for what the user saw. */
const question = props.request.question;
const name = computed(() => state.value?.modules.find((module) => module.id === question.moduleId)?.name ?? question.moduleId);

/** Once: Leave it stopped is both a button and the dialog closing. */
function answer(clear: boolean) {
  if (dialog.value !== props.request) return;
  closeDialog(props.request);
  return act({ type: "storage-over-answer", id: question.id, clear }, { quiet: true });
}
</script>

<template>
  <ModalDialog :title="t('storageOver.title', { name })" :description="t('storageOver.text')" :icon="HardDrive" testid="storage-over" @close="answer(false)">
    <DialogFooter>
      <DialogButton type="button" close autofocus data-testid="storage-over-leave" @click="answer(false)">{{ t("storageOver.leave") }}</DialogButton>
      <DialogButton type="button" variant="destructive" data-testid="storage-over-clear" @click="answer(true)">{{ t("storageOver.clear") }}</DialogButton>
    </DialogFooter>
  </ModalDialog>
</template>
