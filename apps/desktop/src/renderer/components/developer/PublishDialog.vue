<script setup lang="ts">
// The review screen before a dev module goes to the catalog (module-publish.ts): what Tavora packed from
// the project folder, what it asks for, how old the build is and what the catalog lists. What stops it is
// listed with its fix right here: the next version and its patch notes, an id with the developer's own
// prefix (Use it, or Check and Claim it), or a build. Publish uploads exactly what this shows; the click is the
// approval, so nothing asks again.
import { CircleAlert, Loader, TriangleAlert, Upload } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { Input } from "@tavora/official-ui/components/ui/input";
import { RadioGroup } from "@tavora/official-ui/components/ui/radio-group";
import { RadioField } from "@tavora/official-ui/components/ui/radio-field";
import { Textarea } from "@tavora/official-ui/components/ui/textarea";
import type { HostAction, PublishProblem } from "../../../shared/host-api";
import { account, act, dialog, publish, settingsOpen, showToast } from "../../host";
import { formatAgo, t } from "../../i18n";
import { folderLabel, folderPathLabel, foldersOf } from "../../folder-label";
import { organizeEntries, organizeText } from "../../../shared/organize-type";
import { missingSections } from "../../../shared/readme-sections";
import ModalDialog from "../ModalDialog.vue";
import ModuleDescription from "../ModuleDescription.vue";

const view = computed(() => publish.value);
const module = computed(() => view.value?.module ?? null);
const busy = ref(false);

async function run(action: HostAction): Promise<boolean> {
  if (busy.value) return false;
  busy.value = true;
  try {
    return (await act(action)).ok;
  } finally {
    busy.value = false;
  }
}

const problem = <K extends PublishProblem["kind"]>(kind: K) => view.value?.problems.find((item): item is Extract<PublishProblem, { kind: K }> => item.kind === kind) ?? null;
const versionProblem = computed(() => problem("version"));
const prefixProblem = computed(() => problem("prefix"));
const notBuilt = computed(() => problem("not-built"));
const invalid = computed(() => problem("invalid"));

const waiting = computed(() => view.value?.published?.waiting === true);
const title = computed(() => (view.value?.status === "published" ? t(waiting.value ? "publish.waiting" : "publish.done", { version: view.value.published?.version ?? "" }) : module.value ? t("publish.title", { name: module.value.name }) : t("publish.publish")));
// The description as the module's page will show it, with a soft tip for what a page usually has. Never blocks.
const readmeMissing = computed(() => (view.value?.readme?.length ? missingSections(view.value.readme) : []));
const catalogLine = computed(() => {
  const catalog = view.value?.catalog;
  if (!catalog) return "";
  if (catalog.kind === "first") return t("publish.first");
  if (catalog.kind === "update") return t("publish.update", { version: catalog.version });
  return t("publish.catalogUnknown");
});
const asks = computed(() => {
  const list = [
    ...(view.value?.asks.network ?? []),
    ...(view.value?.asks.connectors ?? []).map((id) => t(`catalog.accessConnector.${id}`)),
    ...foldersOf(view.value?.asks.folders ?? []).map((folder) => folderLabel(folder)),
    ...organizeEntries(view.value?.asks.organize).map((entry) => t(`catalog.accessOrganize.${organizeText(entry.types)}`, { folder: folderPathLabel(entry.path) })),
  ];
  return list.length ? t("publish.asks", { list: list.join(", ") }) : t("publish.asksNothing");
});
const size = computed(() => {
  const bytes = view.value?.size;
  if (bytes == null) return null;
  return bytes < 1024 * 1024 ? t("catalog.sizeKb", { size: Math.max(1, Math.round(bytes / 1024)) }) : t("catalog.sizeMb", { size: (bytes / 1024 / 1024).toFixed(1) });
});

// The version and its patch notes: the next versions when the catalog has this one, or notes for this one.
const version = ref("");
const notesText = ref("");
const writingNotes = ref(false);
// The view is sent again on every change, so this follows the version suggested, not the problem object.
watch(
  () => versionProblem.value?.next.patch ?? "",
  (next) => {
    version.value = next;
  },
  { immediate: true },
);
const notes = computed(() =>
  notesText.value
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean),
);
async function saveVersion() {
  const next = versionProblem.value ? version.value : module.value?.version;
  if (!next || !notes.value.length) return;
  if (await run({ type: "publish-write", version: next, notes: notes.value })) {
    notesText.value = "";
    writingNotes.value = false;
  }
}

// A new id, with the developer's own prefix. A prefix the account holds is known at once: Use it. Any other is
// Checked first, then Claimed. Use it writes the id into the module's manifest, so it is its own press, never a side
// effect of Publish.
const newId = ref("");
watch(
  () => JSON.stringify([prefixProblem.value?.prefix, module.value?.id, view.value?.ownPrefix]),
  () => {
    const bad = prefixProblem.value?.prefix;
    const id = module.value?.id;
    if (bad && id) newId.value = `${view.value?.ownPrefix ?? bad}.${id.split(".").slice(1).join(".")}`;
  },
  { immediate: true },
);
const idPrefix = computed(() => newId.value.trim().split(".")[0] ?? "");
const idState = computed(() => {
  if (idPrefix.value === prefixProblem.value?.prefix) return null;
  if (account.value?.prefixes?.held.some((item) => item.prefix === idPrefix.value)) return "held" as const;
  const checked = account.value?.prefixCheck;
  return checked && checked.prefix === idPrefix.value ? checked.state : null;
});
// An id is a prefix, a dot and a name; the main process checks the rest.
const idComplete = computed(() => /^[^.\s]+\.\S+$/.test(newId.value.trim()));
async function pressId() {
  const id = newId.value.trim();
  if (!idComplete.value) return;
  if (idState.value === "free") {
    if (await run({ type: "account-prefix-claim", prefix: idPrefix.value })) await run({ type: "publish-set-id", id });
  } else if (idState.value === "held") {
    await run({ type: "publish-set-id", id });
  } else {
    await run({ type: "account-prefix-check", prefix: idPrefix.value });
  }
}
// Why Publish is off, in the order the problems are shown; null while it works.
const publishReason = computed(() => {
  if (!view.value || view.value.status === "publishing" || view.value.status === "checking") return undefined;
  if (versionProblem.value) return t("publish.needVersion");
  if (prefixProblem.value) return t("publish.needPrefix");
  if (notBuilt.value) return t("publish.needBuild");
  if (view.value.problems.length) return t("publish.needFix");
  return undefined;
});
const idButton = computed(() => (idState.value === "free" ? t("prefix.claim") : idState.value === "held" ? t("publish.useId") : idState.value === null ? t("prefix.check") : t("prefix.checkAgain")));

async function claimNew() {
  const prefix = view.value?.newPrefix?.prefix;
  if (prefix && (await run({ type: "account-prefix-claim", prefix }))) {
    showToast(t("prefix.claimed", { prefix }));
    await run({ type: "publish-refresh" });
  }
}

function close() {
  if (view.value?.status !== "publishing") void act({ type: "publish-close" });
}

function browse() {
  const id = view.value?.published?.id;
  void act({ type: "publish-close" });
  if (!id) return;
  settingsOpen.value = false;
  dialog.value = { kind: "add-module", browse: id };
}
</script>

<template>
  <ModalDialog v-if="view" :title="title" :icon="Upload" size="lg" testid="publish-review" @close="close">
    <!-- Published. -->
    <template v-if="view.status === 'published'">
      <p class="text-muted-foreground text-sm" data-testid="publish-done">{{ t(waiting ? "publish.waitingText" : "publish.doneText") }}</p>
      <DialogFooter>
        <DialogButton close variant="ghost" @click="close">{{ t("common.close") }}</DialogButton>
        <DialogButton v-if="!waiting" data-testid="publish-browse" @click="browse">{{ t("publish.browse") }}</DialogButton>
      </DialogFooter>
    </template>

    <template v-else>
      <div v-if="module" class="flex items-start gap-3">
        <span class="bg-primary/10 border-primary/20 flex size-10 flex-none items-center justify-center overflow-hidden rounded-lg border" aria-hidden="true">
          <img v-if="module.icon" :src="module.icon" alt="" class="size-6" />
        </span>
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <span class="flex items-center gap-2">
            <span class="truncate font-medium">{{ module.name }}</span>
            <span class="text-muted-foreground text-xs tabular-nums" data-testid="publish-version">{{ module.version }}</span>
          </span>
          <span class="text-muted-foreground truncate font-mono text-xs" data-testid="publish-id">{{ module.id }}</span>
          <span v-if="view.status !== 'checking'" class="text-muted-foreground text-sm" data-testid="publish-catalog">{{ catalogLine }}</span>
        </div>
      </div>

      <p v-if="view.status === 'checking'" class="text-muted-foreground flex items-center gap-2 text-sm" role="status" data-testid="publish-checking">
        <Loader class="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        {{ t("publish.checking") }}
      </p>

      <template v-else>
        <ul v-if="module" class="text-muted-foreground flex flex-col gap-1 text-sm">
          <li data-testid="publish-asks">{{ asks }}</li>
          <li v-if="size || view.builtAt" data-testid="publish-build">
            <template v-if="size">{{ size }}</template><template v-if="size && view.builtAt"> · </template><template v-if="view.builtAt">{{ t("publish.built", { time: formatAgo(view.builtAt) }) }}</template>
          </li>
          <li v-if="view.sourceNewer" class="text-foreground flex gap-2" data-testid="publish-source-newer">
            <TriangleAlert class="text-warning mt-0.5 size-4 flex-none" /> {{ t("publish.sourceNewer") }}
          </li>
        </ul>

        <!-- This version's patch notes, unless picking the next version, which writes its own. -->
        <div v-if="module && !versionProblem" class="flex flex-col gap-1" data-testid="publish-notes">
          <span class="text-sm font-medium">{{ t("publish.notes") }}</span>
          <ul v-if="view.notes.length" class="text-muted-foreground list-disc pl-5 text-sm">
            <li v-for="(line, index) in view.notes" :key="index">{{ line }}</li>
          </ul>
          <template v-else-if="!writingNotes">
            <span class="text-muted-foreground text-sm">{{ t("publish.noNotes", { version: module.version }) }}</span>
            <div>
              <Button variant="ghost" size="sm" data-testid="publish-add-notes" @click="writingNotes = true">{{ t("publish.addNotes") }}</Button>
            </div>
          </template>
          <form v-if="writingNotes" class="flex flex-col gap-2" @submit.prevent="saveVersion">
            <Textarea v-model="notesText" rows="3" :aria-label="t('publish.notesLabel', { version: module.version })" :placeholder="t('publish.notesPlaceholder')" data-testid="publish-notes-input" />
            <div class="flex items-center gap-2">
              <Button type="submit" variant="secondary" size="sm" :disabled="busy || !notes.length" data-testid="publish-notes-save">{{ t("publish.save") }}</Button>
              <span class="text-muted-foreground text-xs">{{ t("publish.saveHint") }}</span>
            </div>
          </form>
        </div>

        <!-- The description as it will appear. -->
        <div v-if="module" class="flex flex-col gap-2" data-testid="publish-readme">
          <span class="text-sm font-medium">{{ t("publish.readme") }}</span>
          <ModuleDescription v-if="view.readme?.length" :blocks="view.readme" :heading="false" />
          <p v-else class="text-muted-foreground text-sm" data-testid="publish-readme-none">{{ t("publish.readmeNone") }}</p>
          <p v-for="id in readmeMissing" :key="id" class="text-muted-foreground text-sm" :data-testid="`publish-readme-hint-${id}`">
            {{ id === "overview" ? t("publish.readmeNoOverview") : t("publish.readmeNoFeatures") }}
          </p>
        </div>

        <!-- What stops it, each with its fix. -->
        <section v-if="versionProblem" class="flex flex-col gap-3 rounded-lg border p-3" data-testid="publish-problem-version">
          <p class="flex gap-2 text-sm"><CircleAlert class="text-warning mt-0.5 size-4 flex-none" /> {{ versionProblem.listed ? t("publish.versionTaken", { version: versionProblem.listed }) : t("publish.versionPrerelease", { version: module?.version ?? "" }) }}</p>
          <RadioGroup v-model="version" class="gap-0.5 pl-4">
            <RadioField v-for="kind in ['patch', 'minor', 'major'] as const" :key="kind" :value="versionProblem.next[kind]" :label="t(`publish.version.${kind}`, { version: versionProblem.next[kind] })" :data-testid="`publish-next-${kind}`" />
          </RadioGroup>
          <form class="flex flex-col gap-2 pl-6" @submit.prevent="saveVersion">
            <Textarea v-model="notesText" rows="3" :aria-label="t('publish.notesLabel', { version })" :placeholder="t('publish.notesPlaceholder')" data-testid="publish-notes-input" />
            <div class="flex items-center gap-2">
              <Button type="submit" variant="secondary" size="sm" :disabled="busy || !notes.length || !version" data-testid="publish-version-save">{{ t("publish.save") }}</Button>
              <span class="text-muted-foreground text-xs">{{ t("publish.saveHint") }}</span>
            </div>
          </form>
        </section>

        <section v-if="prefixProblem" class="flex flex-col gap-2 rounded-lg border p-3" data-testid="publish-problem-prefix">
          <p class="flex gap-2 text-sm">
            <CircleAlert class="text-warning mt-0.5 size-4 flex-none" /> {{ t(`publish.prefix.${prefixProblem.state}`, { id: module?.id ?? "", prefix: prefixProblem.prefix }) }}
          </p>
          <form class="flex flex-col gap-1 pl-6" @submit.prevent="pressId">
            <label class="text-muted-foreground text-sm" for="publish-new-id">{{ t("publish.prefixProblem") }}</label>
            <div class="flex gap-2">
              <Input id="publish-new-id" v-model="newId" class="font-mono" maxlength="128" autocomplete="off" spellcheck="false" data-testid="publish-id-input" />
              <Button type="submit" :variant="idState === 'free' || idState === 'held' ? 'default' : 'secondary'" :disabled="busy || !idComplete" data-testid="publish-id-button">{{ idButton }}</Button>
            </div>
            <span v-if="idState" class="text-muted-foreground text-sm" role="status" data-testid="publish-id-state">{{ t(`prefix.state.${idState}`, { prefix: idPrefix }) }}</span>
          </form>
        </section>

        <p v-if="notBuilt" class="flex gap-2 rounded-lg border p-3 text-sm" data-testid="publish-problem-not-built">
          <CircleAlert class="text-warning mt-0.5 size-4 flex-none" /> {{ t("publish.notBuilt") }}
        </p>
        <p v-if="invalid" class="flex gap-2 rounded-lg border p-3 text-sm" data-testid="publish-problem-invalid">
          <CircleAlert class="text-warning mt-0.5 size-4 flex-none" /> {{ invalid.message }}
        </p>

        <div v-if="view.newPrefix && !view.problems.length" class="flex flex-wrap items-center gap-2 text-sm" data-testid="publish-new-prefix">
          <span class="text-muted-foreground">{{ t("publish.newPrefix", { prefix: view.newPrefix.prefix, max: view.newPrefix.max }) }}</span>
          <Button variant="ghost" size="sm" :disabled="busy" data-testid="publish-claim-prefix" @click="claimNew">{{ t("prefix.claim") }}</Button>
        </div>

        <p v-if="view.error" class="text-destructive text-sm" role="alert" data-testid="publish-error">{{ view.error }}</p>
      </template>

      <DialogFooter>
        <DialogButton close :disabled="view.status === 'publishing'" data-testid="publish-cancel" @click="close">{{ t("common.cancel") }}</DialogButton>
        <DialogButton :busy="view.status === 'publishing'" :disabled="busy || view.status !== 'ready' || view.problems.length > 0" :disabled-reason="publishReason" data-testid="publish-upload" @click="run({ type: 'publish-upload' })">
          {{ view.status === "publishing" ? t("publish.publishing") : t("publish.publish") }}
        </DialogButton>
      </DialogFooter>
    </template>
  </ModalDialog>
</template>
