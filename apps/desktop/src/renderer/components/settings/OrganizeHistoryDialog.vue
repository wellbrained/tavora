<script setup lang="ts">
// What Tavora organized for a module in the last 7 days, over Settings > Connections, each entry with Undo. An entry
// goes once all of its files are back; one that stays can be tried again.
import { History } from "@lucide/vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { act } from "../../host";
import { formatDate, t } from "../../i18n";
import { organizeText } from "../../../shared/organize-type";
import ModalDialog from "../ModalDialog.vue";
import type { ModuleView } from "./grants";

const props = defineProps<{ module: ModuleView; types: string[]; batches: NonNullable<ModuleView["organize"]>["undo"] }>();
const emit = defineEmits<{ close: [] }>();
const text = organizeText(props.types);
const when = (at: number) => formatDate(new Date(at), { dateStyle: "medium", timeStyle: "short" });
</script>

<template>
  <ModalDialog :title="t(`organize.${text}.historyTitle`)" :description="t('organize.historyText')" :icon="History" testid="organize-history" @close="emit('close')">
    <div class="-mx-2 flex max-h-[min(420px,55vh)] flex-col overflow-y-auto">
      <p v-if="!batches.length" class="text-muted-foreground px-2 text-sm" role="status" data-testid="organize-history-none">{{ t("organize.historyNone") }}</p>
      <ListRow v-for="batch in batches" :key="batch.id" as="div" :data-testid="`organize-batch-${batch.id}`">
        {{ when(batch.at) }}
        <template #description>{{ t(`organize.${text}.count`, { count: batch.files }) }}{{ batch.automatic ? ` · ${t("organize.automatic")}` : "" }}</template>
        <template #trailing>
          <Button
            variant="ghost"
            size="sm"
            :action="() => act({ type: 'undo-organize', owner: module.owner, moduleId: module.id, batch: batch.id })"
            :aria-label="t('organize.undoLabel', { when: when(batch.at) })"
            data-testid="organize-undo"
          >
            {{ t("organize.undo") }}
          </Button>
        </template>
      </ListRow>
    </div>
    <DialogFooter><DialogButton type="button" close autofocus @click="emit('close')">{{ t("common.close") }}</DialogButton></DialogFooter>
  </ModalDialog>
</template>
