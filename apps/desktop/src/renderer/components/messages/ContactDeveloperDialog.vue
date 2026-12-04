<script setup lang="ts">
// Contact the developer: a request (bug report, feature request or question) to the developer of a catalog module. It
// needs a sign-in; the developer never sees who wrote. The Tavora and module version are filled in and shown before
// sending. If the developer chose another way (contactChoice), that is offered instead: a link opens with a warning
// that it leaves Tavora and isn't anonymous, an email address or Discord name can be copied; Nobody says so.
// A bug report asks whether the module can still be used: a player who actively says No sends a "stops working" report,
// and Tavora adds how often the module's panels stopped with an error on this PC since that version (only the count).
import { ArrowUpRight, Copy, MessageCircle } from "@lucide/vue";
import { computed, onMounted, ref, watch } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { DialogButton, DialogFooter } from "@tavora/official-ui/components/ui/dialog";
import { Label } from "@tavora/official-ui/components/ui/label";
import { Notice } from "@tavora/official-ui/components/ui/notice";
import { RadioGroup } from "@tavora/official-ui/components/ui/radio-group";
import { RadioField } from "@tavora/official-ui/components/ui/radio-field";
import { Textarea } from "@tavora/official-ui/components/ui/textarea";
import { useTask } from "@tavora/official-ui/use-task";
import { MAX_MESSAGE_LENGTH, messageProblem, REQUEST_TYPES, type ContactDraft, type RequestType } from "../../../shared/conversations";
import { act, api, openInbox, openProfile, showToast } from "../../host";
import type { MessageKey } from "../../../shared/i18n";
import { t } from "../../i18n";
import ModalDialog from "../ModalDialog.vue";

const props = defineProps<{ moduleId: string; moduleName: string; previousId?: string }>();
const emit = defineEmits<{ close: [] }>();

const draft = ref<ContactDraft | null>(null);
const kind = ref<RequestType>("bug");
/** Can you still use it? "works" until the player picks otherwise; only a bug report asks. */
const use = ref<"works" | "breaks">("works");
// Another type asks nothing about it: back to the default, so a later Bug report starts from Yes again.
watch(kind, (next) => {
  if (next !== "bug") use.value = "works";
});
const stopsWorking = computed(() => kind.value === "bug" && use.value === "breaks");
const text = ref("");
/** Sending and opening a link: each ends (a throw shows as an error), so the buttons are usable again. */
const sender = useTask({ describe: () => t("error.generic") });
const busy = sender.busy;
/** The service's own answer when it did not go through; a request that threw is the task's error. */
const answered = ref<string | null>(null);
const error = computed(() => answered.value ?? sender.error.value);
/** The draft's load: it ends as `failed` when the request threw, and Try again asks once more. */
const loader = useTask({ mode: "latest", describe: () => t("error.generic") });
const status = computed(() => (loader.busy.value ? "running" : loader.error.value ? "failed" : sender.state.value.status));

async function loadDraft() {
  const next = await loader.run(() => api.contactDraft(props.moduleId));
  if (next) draft.value = next;
}
onMounted(loadDraft);

const length = computed(() => [...text.value.trim()].length);
const problem = computed(() => messageProblem(text.value));
const name = computed(() => (draft.value && "moduleName" in draft.value ? draft.value.moduleName : props.moduleName));
/** What Tavora adds to a "stops working" report: the panel error count since the version, or only that it stops working. */
const facts = computed(() => {
  if (draft.value?.status !== "ok") return "";
  const { errors, versions } = draft.value;
  return errors ? t("contact.facts", { count: errors, version: versions.module }) : t("contact.factsNone", { version: versions.module });
});

async function send() {
  if (problem.value || busy.value) return;
  answered.value = null;
  const result = await sender.run(() =>
    act(
      {
        type: "inbox-send-request",
        moduleId: props.moduleId,
        requestType: kind.value,
        text: text.value.trim(),
        ...(props.previousId ? { previousId: props.previousId } : {}),
        ...(stopsWorking.value ? { stopsWorking: true } : {}),
      },
      { quiet: true },
    ),
  );
  if (!result) return;
  if (!result.ok) {
    answered.value = result.error;
    return;
  }
  emit("close");
  openInbox(result.id);
}

async function openLink() {
  answered.value = null;
  const result = await sender.run(() => act({ type: "open-contact-link", moduleId: props.moduleId }, { quiet: true }));
  if (!result) return;
  if (!result.ok) answered.value = result.error;
  else if (result.id === "copied") showToast(t("contact.copied"));
  else emit("close");
}

function signIn() {
  emit("close");
  openProfile("account");
}
</script>

<template>
  <ModalDialog :title="t('contact.title', { name })" :icon="MessageCircle" size="lg" testid="contact-dialog" :status="status" @close="emit('close')">
    <div v-if="!draft && loader.error.value" class="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm" data-testid="contact-load-failed">
      <p class="text-destructive min-w-0 flex-1" role="alert">{{ loader.error.value }}</p>
      <Button variant="secondary" size="sm" data-testid="contact-retry" @click="loadDraft">{{ t("catalog.retry") }}</Button>
    </div>
    <p v-else-if="!draft" class="text-muted-foreground text-sm" role="status">{{ t("contact.loading") }}</p>

    <template v-else-if="draft.status === 'signed-out'">
      <p class="text-sm">{{ t("contact.signIn") }}</p>
      <DialogFooter>
        <DialogButton close @click="emit('close')">{{ t("common.cancel") }}</DialogButton>
        <DialogButton data-testid="contact-sign-in" @click="signIn">{{ t("catalog.reviews.signInButton") }}</DialogButton>
      </DialogFooter>
    </template>

    <template v-else-if="draft.status === 'off'">
    <div class="grid gap-3" data-testid="contact-off">
      <template v-if="draft.value && draft.host">
        <p class="text-sm">{{ t(`contact.off.${draft.kind}` as MessageKey, { name }) }}</p>
        <Notice variant="warning">{{ t("contact.offWarning") }}</Notice>
        <Button variant="secondary" class="justify-self-start" data-testid="contact-link" @click="openLink">{{ t("contact.offLink", { host: draft.host }) }}<ArrowUpRight data-icon="end" /></Button>
      </template>
      <template v-else-if="draft.value">
        <p class="text-sm">{{ t(`contact.off.${draft.kind}` as MessageKey, { name }) }}</p>
        <div class="flex items-center gap-2">
          <code class="bg-muted min-w-0 truncate rounded px-2 py-1 font-mono text-sm select-all" data-testid="contact-value">{{ draft.value }}</code>
          <Button variant="secondary" size="sm" data-testid="contact-copy" @click="openLink"><Copy />{{ t("contact.copy") }}</Button>
        </div>
        <p class="text-muted-foreground text-sm">{{ t("contact.offNotAnonymous") }}</p>
      </template>
      <p v-else class="text-sm">{{ t("contact.offNone", { name }) }}</p>
      <p v-if="error" class="text-destructive text-sm" role="alert">{{ error }}</p>
    </div>
    <DialogFooter><DialogButton close @click="emit('close')">{{ t("common.close") }}</DialogButton></DialogFooter>
    </template>

    <p v-else-if="draft.status !== 'ok'" class="text-destructive text-sm" role="alert">{{ draft.error ?? t("error.generic") }}</p>

    <form v-else class="contents" @submit.prevent="send">
      <div class="grid gap-4">
      <div class="grid gap-2">
        <Label class="text-muted-foreground font-normal">{{ t("contact.type") }}</Label>
        <RadioGroup v-model="kind" class="-mx-2 gap-0.5" :aria-label="t('contact.type')" data-testid="contact-type">
          <RadioField v-for="option in REQUEST_TYPES" :key="option" :value="option" :label="t(`contact.type.${option}`)" :data-testid="`contact-type-${option}`" />
        </RadioGroup>
      </div>
      <div v-if="kind === 'bug'" class="grid gap-2" data-testid="contact-use">
        <Label class="text-muted-foreground font-normal">{{ t("contact.use") }}</Label>
        <RadioGroup v-model="use" class="-mx-2 gap-0.5" :aria-label="t('contact.use')">
          <RadioField value="works" :label="t('contact.use.works')" data-testid="contact-use-works" />
          <RadioField value="breaks" :label="t('contact.use.breaks')" data-testid="contact-use-breaks" />
        </RadioGroup>
      </div>
      <div class="grid gap-1.5">
        <Textarea v-model="text" class="min-h-32 text-sm" :placeholder="t('contact.placeholder')" :aria-label="t('contact.placeholder')" :disabled="busy" data-testid="contact-text" />
        <p class="text-muted-foreground flex justify-between gap-3 text-xs">
          <span data-testid="contact-versions">{{ t("contact.versions", { tavora: draft.versions.tavora, name: draft.moduleName, module: draft.versions.module }) }}</span>
          <span class="flex-none" :class="length > MAX_MESSAGE_LENGTH && 'text-destructive'">{{ length }} / {{ MAX_MESSAGE_LENGTH }}</span>
        </p>
      </div>
      <p v-if="stopsWorking" class="text-muted-foreground text-sm" data-testid="contact-facts">{{ facts }}</p>
      <p class="text-muted-foreground text-sm">{{ t("contact.anonymous") }}</p>
      <p v-if="error" class="text-destructive text-sm" role="alert" data-testid="contact-error">{{ error }}</p>
      </div>
      <DialogFooter>
        <DialogButton type="button" close @click="emit('close')">{{ t("common.cancel") }}</DialogButton>
        <DialogButton type="submit" :busy="busy" :disabled="busy || problem !== null" data-testid="contact-send">{{ t("contact.send") }}</DialogButton>
      </DialogFooter>
    </form>
  </ModalDialog>
</template>
