<script lang="ts">
/** The requests whose Update all has started: a view shown again for the same request doesn't start it twice. */
const startedAll = new WeakSet<object>();
</script>

<script setup lang="ts">
// The Updates view of the module library: every module with an update waiting, each with its
// versions, what is new since the installed one and its own Update button, and Update all above.
// An update that asks for new access goes through the consent dialog first (GrantDialog.vue).
// Update all installs the ones that ask for nothing new at once, then asks for each other one in turn.
// Check for updates asks the catalog now and says what it found on its button (ModuleCheckButton.vue).
import { CircleAlert, CloudDownload, ShieldQuestion } from "@lucide/vue";
import { computed, onMounted, reactive, shallowRef, watch } from "vue";
import { ProgressButton } from "@tavora/official-ui/components/ui/progress-button";
import { useActionStatus } from "../action-status";
import { act, askForUpdate, dialog, state, updateQueue } from "../host";
import { formatDate, t } from "../i18n";
import { asksMore, needsNewerUpdates, updateAllPlan, waitingUpdates, type CheckState } from "../../shared/module-updates";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import { matchesModule } from "../lib/module-games";
import ModuleCheckButton from "./ModuleCheckButton.vue";
import ModuleIcon from "./ModuleIcon.vue";

const props = defineProps<{ query: string }>();

const waiting = computed(() => waitingUpdates(state.value!.modules));
const shown = computed(() => {
  return waiting.value.filter((module) => matchesModule([module.name, module.id], module.games ?? [], props.query));
});
/** Newer versions that need a newer Tavora: listed after the others, marked, with nothing to press. */
const blocked = computed(() => needsNewerUpdates(state.value!.modules).filter((module) => matchesModule([module.name, module.id], module.games ?? [], props.query)));

/** The modules being updated right now (or just now: their button says so for a moment), and the error of one that failed. */
const { statusOf, run, working, active } = useActionStatus();
const errors = reactive<Record<string, string>>({});
/** An update that went through leaves the waiting list; the list stays as it was while the buttons say so. */
const frozen = shallowRef<(typeof shown.value)[number][] | null>(null);
const listed = computed(() => (frozen.value ? frozen.value.map((module) => waiting.value.find((item) => item.id === module.id) ?? module) : shown.value));
watch(
  active,
  (now) => {
    if (!now) frozen.value = null;
  },
  { flush: "sync" },
);

const ALL = "all";

/** What Check for updates found: kept here, as its button moves when the empty text turns into the list. */
const check = shallowRef<CheckState>({ status: "idle" });

/** Installs one update that asks for nothing new; its panels reload. */
async function install(id: string): Promise<boolean> {
  const update = state.value?.modules.find((item) => item.id === id)?.update;
  if (!update) return false;
  frozen.value ??= shown.value;
  delete errors[id];
  return run(id, async () => {
    const result = await act({ type: "apply-module-update", moduleId: id, version: update.version }, { quiet: true });
    if (!result.ok) errors[id] = result.error;
    return result.ok && !result.cancelled;
  });
}

function updateOne(id: string) {
  const module = waiting.value.find((item) => item.id === id);
  if (!module) return;
  if (asksMore(module.update!)) {
    delete errors[id];
    updateQueue.value = [];
    askForUpdate(id);
  } else void install(id);
}

async function updateAll() {
  const plan = updateAllPlan(waiting.value);
  frozen.value ??= shown.value;
  // Update all is a button of its own: it works while each module's does, and says it worked when they all did.
  await run(ALL, async () => {
    let every = true;
    for (const id of plan.now) every = (await install(id)) && every;
    // Not "Updated" while others still wait for a yes to new access.
    return every && plan.now.length > 0 && plan.ask.length === 0;
  });
  const [first, ...rest] = plan.ask;
  // The questions come only while the library still shows: the user may have closed it, or a question come up.
  if (first === undefined || dialog.value?.kind !== "add-module") return;
  updateQueue.value = rest;
  askForUpdate(first);
}

// Update all chosen in the rail's menu: it starts here, where its progress and questions show.
onMounted(() => {
  const asked = dialog.value;
  if (asked?.kind !== "add-module" || !asked.updateAll || startedAll.has(asked)) return;
  startedAll.add(asked);
  void updateAll();
});
</script>

<template>
  <div class="min-h-0 flex-1 thin-scroll overflow-y-auto px-6 pb-8 [scrollbar-gutter:stable] lg:px-10" data-testid="module-updates">
    <div v-if="!listed.length && !blocked.length" class="text-muted-foreground py-16 text-center" data-testid="module-updates-empty">
      <p>{{ t("addModule.updates.empty") }}</p>
      <div v-if="state!.library.onlineSearch" class="mt-4 flex justify-center"><ModuleCheckButton v-model:check="check" /></div>
    </div>
    <template v-else>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 pt-6">
        <ProgressButton
          v-if="listed.length" :disabled="working && statusOf(ALL) === 'idle'" :status="statusOf(ALL)" :busy-label="t('addModule.updates.working')" :done-label="t('addModule.updates.done')" :failed-label="t('addModule.updates.failed')" data-testid="update-all-modules" @click="updateAll">
          <CloudDownload /> {{ t("addModule.updates.all") }}
        </ProgressButton>
        <p v-if="listed.length" class="text-muted-foreground text-sm">{{ t("addModule.updates.reload") }}</p>
        <span v-if="state!.library.onlineSearch" class="ml-auto"><ModuleCheckButton v-model:check="check" /></span>
      </div>
      <ul class="flex flex-col gap-3 pt-4" :aria-label="t('addModule.updates.list')">
        <li v-for="module in listed" :key="module.id" class="bg-background/40 flex flex-col gap-3 rounded-xl border p-4" :data-testid="`update-${module.id}`">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span class="module-tile size-10" aria-hidden="true">
              <ModuleIcon :module-id="module.id" size="size-[34px]" />
            </span>
            <div class="min-w-0 flex-1 basis-48">
              <p class="truncate font-medium" :title="module.name">{{ module.name }}</p>
              <p class="text-muted-foreground text-sm tabular-nums" :data-testid="`update-versions-${module.id}`">{{ module.version }} → {{ module.update!.version }}</p>
            </div>
            <ProgressButton
              size="sm"
              :status="statusOf(module.id)"
              :busy-label="t('addModule.updates.working')"
              :done-label="t('addModule.updates.done')" :failed-label="t('addModule.updates.failed')"
              :aria-label="t('addModule.updates.updateLabel', { name: module.name })"
              :data-testid="`update-module-${module.id}`"
              @click="updateOne(module.id)"
            >
              {{ t("addModule.updates.update") }}
            </ProgressButton>
          </div>
          <p v-if="asksMore(module.update!)" class="text-muted-foreground flex items-center gap-2 text-sm">
            <ShieldQuestion class="size-4 flex-none" aria-hidden="true" /> {{ t("addModule.updates.askFirst") }}
          </p>
          <!-- The installed version was taken back: this one brings no notes of its own, the developer's reason says what it fixes. -->
          <p v-if="module.update!.takenBack?.reason" class="text-muted-foreground text-sm" :data-testid="`update-fixes-${module.id}`">{{ t("catalog.takenBackFixes", { reason: module.update!.takenBack.reason }) }}</p>
          <div v-if="module.update!.notes.length" class="bg-muted/40 flex max-h-48 flex-col gap-3 overflow-y-auto rounded-md px-4 py-3" :data-testid="`update-notes-${module.id}`">
            <article v-for="entry in module.update!.notes" :key="entry.version">
              <header class="mb-1 flex flex-wrap items-baseline gap-x-3">
                <h4 class="font-semibold tabular-nums">{{ entry.version }}</h4>
                <span v-if="entry.date" class="text-muted-foreground text-sm">{{ formatDate(entry.date) }}</span>
              </header>
              <ul class="text-muted-foreground flex list-disc flex-col gap-1 pl-5 text-sm">
                <li v-for="(note, index) in entry.notes" :key="index">{{ note }}</li>
              </ul>
            </article>
          </div>
          <p v-if="errors[module.id]" class="text-destructive flex items-center gap-2 text-sm" role="alert" :data-testid="`update-error-${module.id}`">
            <CircleAlert class="size-4 flex-none" aria-hidden="true" /> {{ errors[module.id] }}
          </p>
        </li>
        <li v-for="module in blocked" :key="module.id" class="bg-background/40 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border p-4" :data-testid="`update-needs-tavora-${module.id}`">
          <span class="module-tile size-10" aria-hidden="true">
            <ModuleIcon :module-id="module.id" size="size-[34px]" />
          </span>
          <div class="min-w-0 flex-1 basis-48">
            <p class="truncate font-medium" :title="module.name">{{ module.name }}</p>
            <p class="text-muted-foreground text-sm tabular-nums" :data-testid="`update-versions-${module.id}`">{{ module.version }} → {{ module.updateNeedsNewer!.version }}</p>
          </div>
          <Badge variant="warning" :title="t('catalog.needsTavoraHint')">{{ t("catalog.needsTavora", { version: module.updateNeedsNewer!.needs }) }}</Badge>
        </li>
      </ul>
    </template>
  </div>
</template>
