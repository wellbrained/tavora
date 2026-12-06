<script setup lang="ts">
// Check for updates (Settings > Modules, and the module library's Updates view): asks the catalog now, and then says
// what it found on the button itself until the view closes: updates found, updated, needs a newer Tavora, or up to
// date. What waits is read from the modules, so the button follows an Update all. A failure says Couldn't check, and
// its reason comes as a toast. `updateAll` puts Update all beside it while updates wait. A view where the button can
// move (the Updates view's empty text turning into its list) keeps the result with `v-model:check`.
import { Check, CircleAlert, CloudDownload, TriangleAlert } from "@lucide/vue";
import { computed } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { checkSummary, type CheckState } from "../../shared/module-updates";
import { act, dialog, settingsOpen, showToast, state } from "../host";
import { t } from "../i18n";

const props = defineProps<{ updateAll?: boolean }>();

const check = defineModel<CheckState>("check", { default: () => ({ status: "idle" }) });

async function run(): Promise<void> {
  try {
    const result = await act({ type: "check-module-updates", quiet: true });
    // act shows why it failed.
    check.value = result.ok ? { status: "done", updated: result.updated ?? 0 } : { status: "failed" };
  } catch {
    check.value = { status: "failed" };
    showToast(t("error.generic"));
  }
}

const summary = computed(() => (check.value.status === "done" ? checkSummary(check.value.updated, state.value!.modules) : null));

const label = computed(() => {
  if (check.value.status === "failed") return t("settings.modules.checkFailed");
  const found = summary.value;
  if (!found) return t("settings.modules.checkUpdates");
  if (found.kind === "found") return t("settings.modules.checkFound", { count: found.count });
  if (found.kind === "updated") return t("settings.modules.checkUpdated", { count: found.count });
  if (found.kind === "needs-newer") return found.needs ? t("settings.modules.checkNeeds", { count: found.count, version: found.needs }) : t("settings.modules.checkNeedsNewer", { count: found.count });
  return t("settings.modules.checkCurrent");
});

/** Update all from Settings: the module library's Updates view, where its progress and questions show. */
function openUpdateAll() {
  settingsOpen.value = false;
  dialog.value = { kind: "add-module", view: "updates", updateAll: true };
}
</script>

<template>
  <Button variant="secondary" :action="run" :data-status="check.status === 'done' ? summary!.kind : check.status" data-testid="check-module-updates">
    <CircleAlert v-if="check.status === 'failed'" class="text-destructive" />
    <TriangleAlert v-else-if="summary?.kind === 'needs-newer'" class="text-warning" />
    <Check v-else-if="summary?.kind === 'updated' || summary?.kind === 'current'" class="text-success" />
    <CloudDownload v-else />
    {{ label }}
  </Button>
  <Button v-if="props.updateAll && summary?.kind === 'found'" data-testid="check-update-all" @click="openUpdateAll">
    <CloudDownload /> {{ t("addModule.updates.all") }}
  </Button>
</template>
