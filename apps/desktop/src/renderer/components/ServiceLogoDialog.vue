<script setup lang="ts">
// Change icon > Service logo (rail menu of a personal workspace): the logos of popular services to put on it. Save sets
// the logo, Use letters takes it off. Work it waits for closes it only through `closeDialog(request)`.
// It grows with the window from 560 px up to the size of Settings (1304 × 880, SettingsDialog.vue), and only the list
// of logos scrolls, so Save stays in view.
import { Image } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { useTask } from "@tavora/official-ui/use-task";
import { act, closeDialog, dialog, state, type ServiceLogoRequest } from "../host";
import { t } from "../i18n";
import ModalDialog from "./ModalDialog.vue";
import ServiceLogoGrid from "./ServiceLogoGrid.vue";

const props = defineProps<{ request: ServiceLogoRequest }>();

const workspace = computed(() => state.value!.library.workspaces[props.request.workspaceId]);
// The workspace went to Trash (or was deleted) while the dialog was open: there is nothing to change.
watch(
  () => workspace.value === undefined,
  (gone) => {
    if (gone) closeDialog(props.request);
  },
  { immediate: true },
);

const selected = ref<string | null>(workspace.value?.serviceIcon ?? null);
/** Setting the logo: it always ends, a failure is said in the dialog and the buttons work again. */
const saver = useTask({ describe: () => t("error.generic") });

function set(service: string | null) {
  return saver.run(async () => {
    const result = await act({ type: "set-workspace-service", workspaceId: props.request.workspaceId, service });
    if (result.ok) closeDialog(props.request);
  });
}
</script>

<template>
  <ModalDialog
    :title="t('serviceLogo.title', { name: workspace?.name ?? '' })"
    :description="t('serviceLogo.text')"
    :icon="Image"
    testid="service-logo-dialog"
    :status="saver.state.value.status"
    :busy="saver.busy.value"
    class="max-h-[min(880px,calc(100%-12vh-1rem))] w-[min(1304px,calc(100vw-48px))] max-w-none min-w-[min(560px,calc(100vw-2rem))]"
    content-scrolls
    @close="dialog = null"
  >
    <ServiceLogoGrid v-model="selected" scrolls />
    <DialogFooter>
      <DialogButton v-if="workspace?.serviceIcon" type="button" variant="ghost" class="mr-auto" :disabled="saver.busy.value" data-testid="service-logo-none" @click="set(null)">{{ t("serviceLogo.none") }}</DialogButton>
      <DialogButton type="button" close variant="secondary" @click="dialog = null">{{ t("common.cancel") }}</DialogButton>
      <DialogButton type="button" variant="default" :busy="saver.busy.value" :disabled="!selected || saver.busy.value" data-testid="service-logo-save" @click="set(selected)">{{ t("common.save") }}</DialogButton>
    </DialogFooter>
  </ModalDialog>
</template>
