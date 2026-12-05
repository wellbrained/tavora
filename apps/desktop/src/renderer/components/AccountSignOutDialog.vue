<script setup lang="ts">
// Tavora's question before a module signs out of one of its accounts (accounts.signOut, docs/features/connected-accounts.md
// Q16, picture 3): the same words Settings asks with, drawn by Tavora so the module can't change them. The main process
// holds the question (`connectedAccounts.signOut`, main/connected-accounts.ts) and the module hears the answer; the
// dialog closes itself once the question is gone (answered, or its module removed).
import { TriangleAlert } from "@lucide/vue";
import { computed, watch } from "vue";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { useTask } from "@tavora/official-ui/use-task";
import { act, closeDialog, connectedAccounts, submitAction } from "../host";
import { language, t } from "../i18n";
import { signOutQuestion } from "./account-words";
import ModalDialog from "./ModalDialog.vue";

const props = defineProps<{ request: { kind: "account-sign-out"; id: string } }>();

const view = computed(() => (connectedAccounts.value?.signOut?.id === props.request.id ? connectedAccounts.value.signOut : null));
watch(
  view,
  (now) => {
    if (!now) closeDialog(props.request);
  },
  { immediate: true },
);
const question = computed(() => (view.value ? signOutQuestion(view.value, t, language.value) : null));
const task = useTask({ describe: () => t("error.generic") });

/** Cancel, the close button or Escape: the module hears no. */
function cancel() {
  void act({ type: "connected-account-sign-out-answer", signOutId: props.request.id, yes: false }, { quiet: true });
  closeDialog(props.request);
}

async function signOut() {
  const error = await task.run(() => submitAction({ type: "connected-account-sign-out-answer", signOutId: props.request.id, yes: true }));
  if (error) task.fail(error);
}
</script>

<template>
  <ModalDialog v-if="question" :title="question.title" :description="question.message" :icon="TriangleAlert" testid="account-sign-out" :status="task.state.value.status" @close="cancel">
    <p v-if="question.note" class="text-muted-foreground text-sm" data-testid="account-sign-out-note">{{ question.note }}</p>
    <p v-if="task.error.value" class="text-destructive text-sm" role="alert">{{ task.error.value }}</p>
    <DialogFooter>
      <DialogButton type="button" close autofocus @click="cancel">{{ t("common.cancel") }}</DialogButton>
      <DialogButton type="button" variant="destructive" :busy="task.busy.value" :disabled="task.busy.value" data-testid="account-sign-out-submit" @click="signOut">
        {{ question.confirm }}
      </DialogButton>
    </DialogFooter>
  </ModalDialog>
</template>
