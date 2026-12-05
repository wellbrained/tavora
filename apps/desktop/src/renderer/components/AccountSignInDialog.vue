<script setup lang="ts">
// Tavora's sign-in dialog for a module's account (docs/features/connected-accounts.md, Q8, picture 2). Tavora draws it,
// never the module, so the module can't change what it says, and it never sees the code or the key. The steps come
// from the main process (`connectedAccounts.signIn`, main/connected-accounts.ts): what the module may do, in Tavora's
// words (`consent`), then the code to enter at the service while Tavora waits (`code`), or why it stopped
// (`expired`, `denied`, `failed`, `offline`), with a way to go again. An API key is one step: the field. The dialog
// closes itself once the sign-in is over: signed in, cancelled, or its module gone.
import { ArrowUpRight, Copy, KeyRound, Loader, ShieldCheck } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { Field } from "@tavora/official-ui/components/ui/field";
import { Input } from "@tavora/official-ui/components/ui/input";
import { TextLink } from "@tavora/official-ui/components/ui/text-link";
import { useTask } from "@tavora/official-ui/use-task";
import { act, closeDialog, connectedAccounts, listOf, showToast, state, submitAction } from "../host";
import { t } from "../i18n";
import { capitalized } from "./account-words";
import ModalDialog from "./ModalDialog.vue";
import ModuleIcon from "./ModuleIcon.vue";
import { moduleFrom } from "./module-from";

const props = defineProps<{ request: { kind: "account-sign-in"; id: string } }>();

const view = computed(() => (connectedAccounts.value?.signIn?.id === props.request.id ? connectedAccounts.value.signIn : null));
watch(
  view,
  (now) => {
    if (!now) closeDialog(props.request);
  },
  { immediate: true },
);
const step = computed(() => view.value?.step ?? { status: "consent" as const });
const module = computed(() => state.value?.modules.find((item) => item.id === view.value?.moduleId && item.owner === view.value?.owner) ?? null);
const from = computed(() => (module.value ? moduleFrom(module.value) : ""));

const title = computed(() => {
  const current = view.value;
  if (!current) return "";
  return current.kind === "api-key" ? t("connectedAccounts.dialog.keyTitle", { service: current.service }) : t("connectedAccounts.dialog.title", { service: current.service });
});

/** How long the code works, as the service said when it gave it. */
const minutes = computed(() => (step.value.status === "code" ? Math.max(1, Math.round((step.value.expiresAt - Date.now()) / 60_000)) : 0));
const STOPPED = { expired: "connectedAccounts.dialog.expired", denied: "connectedAccounts.dialog.denied", failed: "connectedAccounts.dialog.failed", offline: "connectedAccounts.dialog.offline" } as const;
const stopped = computed(() => (step.value.status in STOPPED ? STOPPED[step.value.status as keyof typeof STOPPED] : null));

const signInId = () => props.request.id;

/** Cancel, the close button or Escape: the sign-in stops in the main process, and the dialog goes. */
function cancel() {
  void act({ type: "connected-account-cancel", signInId: signInId() }, { quiet: true });
  closeDialog(props.request);
}

function goOn() {
  void act({ type: "connected-account-continue", signInId: signInId() });
}

async function copyCode() {
  const result = await act({ type: "connected-account-copy-code", signInId: signInId() });
  if (result.ok) showToast(t("connectedAccounts.dialog.copied"));
}

const key = ref("");
const saving = useTask({ describe: () => t("error.generic") });
async function saveKey() {
  if (!key.value.trim()) return;
  const error = await saving.run(() => submitAction({ type: "connected-account-save-key", signInId: signInId(), key: key.value }));
  if (error) saving.fail(error);
}
</script>

<template>
  <ModalDialog v-if="view" :title="title" :description="t('connectedAccounts.for', { module: view.moduleName })" :icon="KeyRound" testid="account-sign-in" :status="step.status" :busy="saving.busy.value" @close="cancel">
    <div class="flex items-center gap-3">
      <span class="module-tile size-10" aria-hidden="true">
        <ModuleIcon :module-id="view.moduleId" size="size-[34px]" />
      </span>
      <span class="text-muted-foreground text-sm" data-testid="account-sign-in-from">{{ from }}</span>
    </div>

    <form v-if="view.kind === 'api-key'" class="contents" @submit.prevent="saveKey">
      <Field :label="t('connectedAccounts.dialog.key')" :error="saving.error.value ?? undefined">
        <Input v-model="key" type="password" maxlength="4096" autocomplete="off" spellcheck="false" autofocus data-testid="account-sign-in-key" />
      </Field>
      <TextLink v-if="view.getKey" class="self-start" data-testid="account-sign-in-get-key" @click="act({ type: 'connected-account-open-get-key', signInId: signInId() })">
        {{ t("connectedAccounts.dialog.getKey", { service: view.service }) }}<ArrowUpRight class="size-4" aria-hidden="true" />
      </TextLink>
      <p class="text-muted-foreground text-sm">{{ t("connectedAccounts.dialog.keyPromise", { hosts: listOf(view.hosts), module: view.moduleName }) }}</p>
      <DialogFooter>
        <DialogButton type="button" close :disabled="saving.busy.value" @click="cancel">{{ t("common.cancel") }}</DialogButton>
        <DialogButton type="submit" :busy="saving.busy.value" :disabled="!key.trim() || saving.busy.value" data-testid="account-sign-in-save">{{ t("common.save") }}</DialogButton>
      </DialogFooter>
    </form>

    <template v-else-if="step.status === 'consent'">
      <section class="flex flex-col gap-2" :aria-label="t('connectedAccounts.dialog.can', { module: view.moduleName })">
        <h3 class="flex items-center gap-2 font-medium"><ShieldCheck class="size-4" /> {{ t("connectedAccounts.dialog.can", { module: view.moduleName }) }}</h3>
        <ul class="bg-muted flex list-disc flex-col gap-1 rounded-md py-2 pr-3 pl-7 text-sm" data-testid="account-sign-in-can">
          <li v-for="words in view.can" :key="words">{{ capitalized(words) }}</li>
        </ul>
        <p class="text-muted-foreground text-sm">{{ t("connectedAccounts.dialog.promise", { service: view.service, module: view.moduleName }) }}</p>
      </section>
      <DialogFooter>
        <DialogButton type="button" close autofocus @click="cancel">{{ t("common.cancel") }}</DialogButton>
        <DialogButton type="button" data-testid="account-sign-in-continue" @click="goOn">{{ t("connectedAccounts.dialog.continue") }}</DialogButton>
      </DialogFooter>
    </template>

    <template v-else>
      <section v-if="step.status === 'code'" class="flex flex-col items-start gap-3" data-testid="account-sign-in-code">
        <p class="text-sm">{{ t("connectedAccounts.dialog.code", { service: view.service }) }}</p>
        <div class="bg-muted flex w-full flex-wrap items-center justify-between gap-3 rounded-md px-4 py-3">
          <span class="font-mono text-3xl font-semibold tracking-[0.2em] select-all" data-testid="account-sign-in-user-code">{{ step.userCode }}</span>
          <Button variant="outline" size="sm" data-testid="account-sign-in-copy" @click="copyCode"><Copy />{{ t("connectedAccounts.dialog.copyCode") }}</Button>
        </div>
        <Button data-testid="account-sign-in-open" @click="act({ type: 'connected-account-open-service', signInId: signInId() })">
          {{ t("connectedAccounts.dialog.open", { service: view.service }) }}<ArrowUpRight data-icon="end" />
        </Button>
        <p class="text-muted-foreground flex items-center gap-2 text-sm" role="status">
          <Loader class="size-4 flex-none animate-spin motion-reduce:animate-none" aria-hidden="true" />{{ t("connectedAccounts.dialog.waiting", { service: view.service }) }}
        </p>
        <p class="text-muted-foreground text-sm">{{ t("connectedAccounts.dialog.codeTime", { count: minutes }) }}</p>
      </section>
      <p v-else-if="step.status === 'starting'" class="text-muted-foreground flex items-center gap-2 text-sm" role="status">
        <Loader class="size-4 flex-none animate-spin motion-reduce:animate-none" aria-hidden="true" />{{ t("connectedAccounts.dialog.starting", { service: view.service }) }}
      </p>
      <p v-else-if="stopped" class="text-sm" role="alert" data-testid="account-sign-in-stopped">{{ t(stopped, { service: view.service }) }}</p>
      <DialogFooter>
        <DialogButton type="button" close @click="cancel">{{ t("common.cancel") }}</DialogButton>
        <DialogButton v-if="stopped" type="button" data-testid="account-sign-in-again" @click="goOn">
          {{ step.status === "expired" ? t("connectedAccounts.dialog.newCode") : t("connectedAccounts.dialog.tryAgain") }}
        </DialogButton>
      </DialogFooter>
    </template>
  </ModalDialog>
</template>
