<script setup lang="ts">
// Take back this version, from a published module's menu on Your modules: the version the catalog lists now goes off it
// for good, and players get the version before it again. An optional short reason shows to players. The main process reads
// the listing again and takes the version back only while it is still the one shown here; the catalog's refusals (a link
// in the reason, the last version players have) show in the dialog.
import { TriangleAlert } from "@lucide/vue";
import { computed, ref } from "vue";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { Label } from "@tavora/official-ui/components/ui/label";
import { Textarea } from "@tavora/official-ui/components/ui/textarea";
import { useTask } from "@tavora/official-ui/use-task";
import { act, refreshReleaseStatuses, showToast } from "../../host";
import { t } from "../../i18n";
import ModalDialog from "../ModalDialog.vue";

/** Most characters of the reason: the catalog's limit. */
const MAX_REASON = 200;

/** `previous`: the version players get again, when the module's page could say. */
const props = defineProps<{ moduleId: string; version: string; previous: string | null }>();
const emit = defineEmits<{ close: [] }>();

const reason = ref("");
/** The work behind the button: it always ends (a throw shows as an error), so the button is usable again. */
const task = useTask({ describe: () => t("error.generic") });
const busy = task.busy;
/** The catalog's own answer when it did not take the version back; a request that threw is the task's error. */
const answered = ref<string | null>(null);
const error = computed(() => answered.value ?? task.error.value);
const length = computed(() => [...reason.value.trim()].length);
const tooLong = computed(() => length.value > MAX_REASON);
const message = computed(() => (props.previous ? t("takeBack.message", { previous: props.previous, version: props.version }) : t("takeBack.messageNoPrevious", { version: props.version })));

async function takeBack() {
  if (busy.value || tooLong.value) return;
  answered.value = null;
  const result = await task.run(() => act({ type: "take-back-catalog-version", moduleId: props.moduleId, version: props.version, reason: reason.value.trim() || null }, { quiet: true }));
  if (!result) return;
  if (!result.ok) {
    answered.value = result.error;
    return;
  }
  showToast(t("takeBack.done", { version: props.version }));
  void refreshReleaseStatuses();
  emit("close");
}
</script>

<template>
  <ModalDialog :title="t('takeBack.title', { version })" :description="message" :icon="TriangleAlert" testid="take-back-dialog" :status="task.state.value.status" :busy="busy" @close="emit('close')">
    <form class="contents" @submit.prevent="takeBack">
      <div class="grid gap-4">
        <div class="grid gap-1.5">
          <Label for="take-back-reason" class="font-normal">{{ t("takeBack.why") }}</Label>
          <Textarea id="take-back-reason" v-model="reason" class="min-h-20 text-sm" :placeholder="t('takeBack.whyPlaceholder')" :disabled="busy" data-testid="take-back-reason" />
          <p class="text-muted-foreground text-right text-xs" :class="tooLong && 'text-destructive'">{{ length }} / {{ MAX_REASON }}</p>
        </div>
        <p class="text-muted-foreground text-sm">{{ t("takeBack.hint", { version }) }}</p>
        <p v-if="error" class="text-destructive text-sm" role="alert" data-testid="take-back-error">{{ error }}</p>
      </div>
      <DialogFooter>
        <DialogButton type="button" close @click="emit('close')">{{ t("common.cancel") }}</DialogButton>
        <DialogButton type="submit" variant="destructive" :busy="busy" :disabled="busy || tooLong" data-testid="take-back-submit">{{ t("takeBack.confirm", { version }) }}</DialogButton>
      </DialogFooter>
    </form>
  </ModalDialog>
</template>
