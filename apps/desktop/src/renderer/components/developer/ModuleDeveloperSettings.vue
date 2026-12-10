<script setup lang="ts">
import { Copy, Pencil, Plus, Trash2 } from "@lucide/vue";
// Settings > Publishing, once signed in: the public developer name and the id prefixes the account holds, and how
// users reach the developer about modules without a choice of their own. Saving the name the first time also claims its prefix and makes the
// publisher key (host.ts), so publishing from Tavora needs nothing more here; the keys (Export, Lost
// it?, Unlink), key files, link codes and publish tokens are folded away under Publisher keys and CI.
import { computed, ref, watch } from "vue";
import { AnimatedList } from "@tavora/official-ui/components/ui/animated-list";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import { Button } from "@tavora/official-ui/components/ui/button";
import { Field } from "@tavora/official-ui/components/ui/field";
import { Input } from "@tavora/official-ui/components/ui/input";
import type { AccountPublishToken, HostAction } from "../../../shared/host-api";
import { suggestPrefix } from "../../../shared/id-prefix";
import type { Contact } from "../../../shared/conversations";
import { account, act, confirmAction, developerKeys, inbox, prompt, showToast, submitAction } from "../../host";
import { formatDate, t } from "../../i18n";
import SettingGroup from "../settings/SettingGroup.vue";
import SettingRow from "../settings/SettingRow.vue";
import ContactChoice from "./ContactChoice.vue";
import PrefixClaim from "./PrefixClaim.vue";

defineProps<{ highlight: string | null }>();

const view = computed(() => account.value);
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

const developerName = ref("");
watch(
  () => view.value?.developer?.name,
  (name) => (developerName.value = name ?? ""),
  { immediate: true },
);
const nameHint = computed(() => {
  const next = view.value?.developer?.nextChangeAt;
  return next && Date.parse(next) > Date.now() ? t("account.developer.nameNext", { date: formatDate(next) }) : t("account.developer.nameHint");
});
async function saveDeveloperName() {
  const name = developerName.value.trim();
  if (await run({ type: "account-developer-name", name })) showToast(t("account.developer.saved", { name }));
}

async function saveContactDefault(contact: Contact): Promise<string | null> {
  const result = await act({ type: "inbox-contact-default", ...contact }, { quiet: true });
  if (!result.ok) return result.error;
  showToast(t("contactChoice.saved"));
  return null;
}

// One list of publisher keys: the ones linked to the account (oldest first), then the ones Tavora keeps
// in the account's vault but couldn't link yet. Tavora signs modules with a key it keeps; a linked key
// it doesn't keep is a key file, linked with `tavora-pack link`.
const keys = computed(() => developerKeys.value);
// A paused key (the account's email changed, or a device was removed) is still the account's, but signs nothing until
// it is linked again: Tavora links a key it keeps itself, a key file goes through `tavora-pack link`.
const rows = computed(() => {
  const kept = new Set((keys.value?.keys ?? []).map((key) => key.fingerprint));
  const linked = view.value?.publisherKeys ?? [];
  const paused = view.value?.pausedKeys ?? [];
  const known = new Set([...linked, ...paused].map((key) => key.fingerprint));
  return [
    ...linked.map((key) => ({ fingerprint: key.fingerprint, linkedAt: key.linkedAt, note: key.note ?? null, official: key.official === true, kept: kept.has(key.fingerprint), paused: false })),
    ...paused.map((key) => ({ fingerprint: key.fingerprint, linkedAt: key.linkedAt, note: key.note ?? null, official: key.official === true, kept: kept.has(key.fingerprint), paused: true })),
    ...[...kept].filter((fingerprint) => !known.has(fingerprint)).map((fingerprint) => ({ fingerprint, linkedAt: null, note: null, official: false, kept: true, paused: false })),
  ];
});
type KeyRow = (typeof rows.value)[number];

/** The owner's note on a key (what it is for): one short line, saved with the account. Empty clears it. */
function editNote(row: KeyRow) {
  prompt({
    title: t("account.developer.noteTitle"),
    label: t("account.developer.noteLabel"),
    value: row.note ?? "",
    maxLength: 60,
    confirm: t("common.save"),
    submit: async (note) => {
      const result = await act({ type: "account-key-note", fingerprint: row.fingerprint, note: note.trim() }, { quiet: true });
      return result.ok ? null : result.error;
    },
  });
}
/** Emails about your publishing the service couldn't send lately: you check those versions were yours. */
const unsent = computed(() => view.value?.unsentNotices ?? []);
const UNSENT_TEXT = { published: "account.developer.unsentPublished", waiting: "account.developer.unsentWaiting", withdrawn: "account.developer.unsentWithdrawn", pulled: "account.developer.unsentPulled" } as const;
/** The key a build server gets as a file: the newest linked key Tavora keeps, the one it signs with. */
/** Tavora can make or add a key here: it keeps keys for this account on this PC, or makes the account's recovery key first. */
const canKeep = computed(() => keys.value?.status === "ready" || keys.value?.status === "none");
const exportable = computed(() => rows.value.filter((row) => row.kept && row.linkedAt && !row.paused).at(-1)?.fingerprint ?? null);
async function makeKey() {
  if (await run({ type: "developer-key-create" })) showToast(t("account.developer.created"));
}
async function addKey() {
  const before = keys.value?.keys.length ?? 0;
  if ((await run({ type: "developer-key-add" })) && (keys.value?.keys.length ?? 0) > before) showToast(t("account.developer.added"));
}
function exportKey(fingerprint: string) {
  confirmAction({
    title: t("account.developer.exportTitle"),
    message: t("account.developer.exportMessage"),
    confirm: t("account.developer.export"),
    run: () => submitAction({ type: "developer-key-export", fingerprint }),
  });
}
function unlinkKey(fingerprint: string) {
  confirmAction({
    title: t("account.developer.unlinkTitle"),
    message: t("account.developer.unlinkMessage"),
    confirm: t("account.developer.unlink"),
    danger: true,
    run: () => submitAction({ type: "account-unlink-key", fingerprint }),
  });
}

// "I lost this key": the newest request for each linked key, and the key whose choice is open.
const requests = computed(() => new Map((view.value?.keyRequests ?? []).map((request) => [request.old, request])));
const waiting = computed(() => new Set((view.value?.keyRequests ?? []).filter((request) => request.status === "waiting").flatMap((request) => [request.old, request.new])));
const replacing = ref<string | null>(null);
async function replaceKey(fingerprint: string, leaked: boolean) {
  if (await run({ type: "account-replace-key", fingerprint, leaked })) {
    replacing.value = null;
    showToast(t("account.developer.replaceSent"));
  }
}

// The id prefixes the account holds; a new one is suggested from the developer name.
const prefixes = computed(() => view.value?.prefixes ?? null);
const suggested = computed(() => suggestPrefix(view.value?.developer?.name ?? ""));
const addingPrefix = ref(false);
/** The prefix saving the typed name claims with it; none once the account holds one. */
const namePrefix = computed(() => (prefixes.value?.held.length === 0 && developerName.value.trim() !== (view.value?.developer?.name ?? "") ? suggestPrefix(developerName.value) : null));

// Publish from CI: folded away until opened.
const ciOpen = ref(false);
// Paused keys need you: the keys open by themselves to show them.
watch(
  () => (view.value?.pausedKeys?.length ?? 0) > 0,
  (paused) => {
    if (paused) ciOpen.value = true;
  },
  { immediate: true },
);
const linkCommandText = computed(() => {
  const code = view.value?.linkCode?.code ?? "";
  return `npx @tavora/pack link ${code.slice(0, 4)}-${code.slice(4)} --key <key file>`;
});
async function copyLinkCommand() {
  if ((await act({ type: "account-copy-link-command" })).ok) showToast(t("account.developer.copied"));
}
// Publish tokens let CI publish with an exported key file; a new one's secret is shown once.
const tokenName = ref("");
async function makeToken() {
  if (await run({ type: "account-publish-token-create", name: tokenName.value.trim() })) tokenName.value = "";
}
async function copyToken() {
  if ((await act({ type: "account-publish-token-copy" })).ok) showToast(t("account.developer.tokenCopied"));
}
function renameToken(token: AccountPublishToken) {
  prompt({
    title: t("account.developer.tokenRenameTitle"),
    label: t("account.developer.tokenName"),
    value: token.name,
    maxLength: 40,
    confirm: t("common.save"),
    submit: async (name) => {
      if (!name.trim()) return t("error.name.empty");
      const result = await act({ type: "account-publish-token-rename", id: token.id, name: name.trim() }, { quiet: true });
      return result.ok ? null : result.error;
    },
  });
}
function removeToken(token: AccountPublishToken) {
  confirmAction({
    title: t("account.developer.tokenRemoveTitle"),
    message: t("account.developer.tokenRemoveMessage"),
    confirm: t("account.developer.tokenRemove"),
    danger: true,
    run: () => submitAction({ type: "account-publish-token-delete", id: token.id }),
  });
}
</script>

<template>
  <SettingGroup :title="t('account.developer.title')" :description="view?.developer ? undefined : t('account.developer.hint')">
    <div class="-mx-5 px-5 py-4 transition-colors duration-500" :class="highlight === 'module-developer' && 'bg-primary/10'" data-setting="module-developer" data-testid="account-developer">
      <form @submit.prevent="saveDeveloperName">
        <Field :label="t('account.developer.name')">
          <div class="flex gap-2">
            <Input v-model="developerName" class="max-w-60" maxlength="32" autocomplete="off" spellcheck="false" data-testid="account-developer-name" />
            <Button type="submit" :disabled="busy || !developerName.trim() || developerName.trim() === view?.developer?.name" data-testid="account-developer-save">{{ t("account.developer.save") }}</Button>
          </div>
          <template #hint>
            <span class="block" data-testid="account-developer-name-hint">{{ nameHint }}</span>
            <span v-if="namePrefix" class="mt-1 block" data-testid="account-developer-name-prefix">{{ t("devStart.name.prefix", { prefix: namePrefix }) }}</span>
          </template>
        </Field>
      </form>

      <div v-if="prefixes && view?.developer" class="mt-6" data-testid="developer-prefixes">
        <span class="text-sm font-medium">{{ t("developer.prefix") }}</span>
        <template v-if="prefixes.held.length">
          <p class="mt-1 text-sm" data-testid="developer-prefixes-list">{{ prefixes.held.length === 1 ? t("developer.prefixLine", { prefix: prefixes.held[0]!.prefix }) : t("developer.prefixLines", { prefixes: prefixes.held.map((item) => item.prefix).join(", ") }) }}</p>
          <Button v-if="!addingPrefix && prefixes.held.length < prefixes.max" variant="ghost" size="sm" class="mt-1 -ml-2" data-testid="developer-prefix-add" @click="addingPrefix = true"><Plus />{{ t("developer.prefixAdd") }}</Button>
        </template>
        <p v-else class="text-muted-foreground mt-1 text-xs" data-testid="developer-prefixes-none">{{ t("developer.noPrefixes") }}</p>
        <div v-if="!prefixes.held.length || addingPrefix" class="mt-2">
          <PrefixClaim :initial="prefixes.held.length ? null : suggested" @claimed="addingPrefix = false" />
        </div>
      </div>
    </div>
  </SettingGroup>

  <SettingGroup v-if="view?.developer && inbox.contactDefault" :title="t('contactChoice.title')">
    <div
      :class="['-mx-5 px-5 py-4 transition-colors duration-500', highlight === 'contact-default' && 'bg-primary/10']"
      data-setting="contact-default"
    >
      <ContactChoice :contact="inbox.contactDefault" :name="t('contactChoice.yourModules')" :save="saveContactDefault" testid="contact-default">
        <template #label>
          <span class="font-medium">{{ t("settings.contact-default.label") }}</span>
          <span class="text-muted-foreground text-sm">{{ t("settings.contact-default.description") }}</span>
        </template>
      </ContactChoice>
    </div>
  </SettingGroup>

  <SettingGroup v-if="unsent.length" :title="t('account.developer.unsent')">
    <div class="py-4" data-testid="developer-unsent">
      <p class="text-muted-foreground text-sm">{{ t("account.developer.unsentHint") }}</p>
      <ul class="mt-2 flex flex-col gap-1">
        <li v-for="item in unsent" :key="`${item.kind}-${item.id}-${item.version}-${item.at}`" class="text-sm" data-testid="developer-unsent-item">
          {{ t(UNSENT_TEXT[item.kind], { name: item.name, version: item.version, date: formatDate(item.at) }) }}
        </li>
      </ul>
    </div>
  </SettingGroup>

  <SettingGroup>
    <SettingRow :label="t('settings.publish-ci.label')" :description="t('settings.publish-ci.description')" setting="publish-ci" :highlighted="highlight === 'publish-ci'">
      <Button variant="ghost" :aria-expanded="ciOpen" data-testid="developer-ci-toggle" @click="ciOpen = !ciOpen">
        {{ ciOpen ? t("developer.ciHide") : t("developer.ciShow") }}
      </Button>
    </SettingRow>
    <div v-if="ciOpen" class="py-4" data-testid="developer-ci">
      <div data-testid="developer-keys">
        <span class="text-sm font-medium">{{ t("account.developer.kept") }}</span>
        <p class="text-muted-foreground mt-1 text-xs">{{ t("account.developer.keptHint") }}</p>
        <p v-if="keys?.status === 'ask'" class="text-muted-foreground mt-2 text-sm" data-testid="developer-keys-ask">{{ t("account.developer.askKey") }}</p>
        <p v-else-if="keys?.status === 'offline'" class="text-muted-foreground mt-2 text-sm">{{ t("account.developer.offline") }}</p>
        <p v-if="!rows.length" class="text-muted-foreground mt-2 text-sm" data-testid="developer-keys-none">{{ t("account.developer.noKept") }}</p>
        <AnimatedList tag="ul" v-else class="mt-2" data-testid="developer-keys-list">
          <li v-for="row in rows" :key="row.fingerprint" :data-testid="`developer-key-${row.fingerprint}`">
            <div class="flex min-h-10 items-center gap-3">
              <div class="min-w-0 flex-1 py-1">
                <div class="flex items-center gap-2">
                  <span class="font-mono text-sm" :title="row.fingerprint">{{ row.fingerprint.slice(0, 16) }}…</span>
                  <Badge v-if="row.official" variant="outline" :data-testid="`developer-key-official-${row.fingerprint}`">{{ t("account.developer.officialKey") }}</Badge>
                </div>
                <!-- A note is the owner's own, kept with the account: only a key the service knows can have one. -->
                <div v-if="row.linkedAt && !row.official" class="flex items-center gap-1" :data-testid="`developer-key-note-${row.fingerprint}`">
                  <span v-if="row.note" class="text-muted-foreground min-w-0 truncate text-sm" :title="row.note">{{ row.note }}</span>
                  <Button
                    variant="ghost"
                    size="sm"
                    :class="row.note ? '' : '-ml-2'"
                    :disabled="busy"
                    :aria-label="t(row.note ? 'account.developer.noteEditLabel' : 'account.developer.noteAddLabel', { key: row.fingerprint.slice(0, 16) })"
                    data-testid="developer-key-note-edit"
                    @click="editNote(row)"
                  >
                    <Pencil v-if="row.note" /><Plus v-else />{{ t(row.note ? "account.developer.noteEdit" : "account.developer.noteAdd") }}
                  </Button>
                </div>
              </div>
              <!-- Paused: linked again with the key itself, or, when it is lost, replaced like a linked key. -->
              <template v-if="row.paused">
                <span class="text-sm" :data-testid="`account-key-paused-${row.fingerprint}`">{{ t("account.developer.paused") }}</span>
                <span v-if="requests.get(row.fingerprint)?.status === 'waiting'" class="text-sm" data-testid="account-key-waiting">{{ t("account.developer.replaceWaiting") }}</span>
                <span v-else-if="requests.get(row.fingerprint)?.status === 'done'" class="text-sm" data-testid="account-key-replaced">{{ t("account.developer.replaceDone") }}</span>
                <template v-else>
                  <span v-if="requests.get(row.fingerprint)?.status === 'declined'" class="text-muted-foreground text-sm">{{ t("account.developer.replaceDeclined") }}</span>
                  <Button
                    variant="secondary"
                    size="sm"
                    :disabled="busy || !view?.developer"
                    data-testid="account-key-relink"
                    @click="run(row.kept ? { type: 'developer-key-link', fingerprint: row.fingerprint } : { type: 'account-link-code' })"
                  >
                    {{ t("account.developer.linkAgain") }}
                  </Button>
                  <Button variant="ghost" size="sm" :disabled="busy" :aria-label="t('account.developer.replaceLabel', { key: row.fingerprint.slice(0, 16) })" data-testid="account-key-replace" @click="replacing = replacing === row.fingerprint ? null : row.fingerprint">
                    {{ t("account.developer.replace") }}
                  </Button>
                </template>
                <Button v-if="!waiting.has(row.fingerprint)" variant="danger" size="sm" :disabled="busy" :aria-label="t('account.developer.unlinkLabel', { key: row.fingerprint.slice(0, 16) })" @click="unlinkKey(row.fingerprint)">
                  {{ t("account.developer.unlink") }}
                </Button>
              </template>
              <template v-else-if="row.linkedAt">
                <span class="text-muted-foreground text-sm" :data-testid="`account-key-${row.fingerprint}`">
                  {{ t("account.developer.keyLinked", { date: formatDate(row.linkedAt) }) }}<template v-if="!row.kept && keys?.status === 'ready'"> · {{ t("account.developer.fileOnly") }}</template>
                </span>
                <span v-if="requests.get(row.fingerprint)?.status === 'waiting'" class="text-sm" data-testid="account-key-waiting">{{ t("account.developer.replaceWaiting") }}</span>
                <span v-else-if="requests.get(row.fingerprint)?.status === 'done'" class="text-sm" data-testid="account-key-replaced">{{ t("account.developer.replaceDone") }}</span>
                <template v-else>
                  <span v-if="requests.get(row.fingerprint)?.status === 'declined'" class="text-muted-foreground text-sm">{{ t("account.developer.replaceDeclined") }}</span>
                  <Button variant="ghost" size="sm" :disabled="busy" :aria-label="t('account.developer.replaceLabel', { key: row.fingerprint.slice(0, 16) })" data-testid="account-key-replace" @click="replacing = replacing === row.fingerprint ? null : row.fingerprint">
                    {{ t("account.developer.replace") }}
                  </Button>
                </template>
                <Button v-if="!waiting.has(row.fingerprint)" variant="danger" size="sm" :disabled="busy" :aria-label="t('account.developer.unlinkLabel', { key: row.fingerprint.slice(0, 16) })" @click="unlinkKey(row.fingerprint)">
                  {{ t("account.developer.unlink") }}
                </Button>
              </template>
              <template v-else>
                <span class="text-muted-foreground text-sm">{{ t("account.developer.notLinked") }}</span>
                <Button variant="secondary" size="sm" :disabled="busy || !view?.developer" @click="run({ type: 'developer-key-link', fingerprint: row.fingerprint })">
                  {{ t("account.developer.linkKept") }}
                </Button>
              </template>
            </div>
            <div v-if="replacing === row.fingerprint" class="mb-2 flex flex-col gap-2 rounded-md border p-3" data-testid="account-key-replace-choice">
              <span class="text-sm">{{ t("account.developer.replaceHint") }}</span>
              <div class="flex flex-wrap items-center gap-2">
                <Button variant="secondary" size="sm" :disabled="busy" data-testid="account-key-lost" @click="replaceKey(row.fingerprint, false)">{{ t("account.developer.replaceLost") }}</Button>
                <Button variant="destructive" size="sm" :disabled="busy" data-testid="account-key-leaked" @click="replaceKey(row.fingerprint, true)">{{ t("account.developer.replaceLeaked") }}</Button>
                <Button variant="secondary" size="sm" @click="replacing = null">{{ t("common.cancel") }}</Button>
              </div>
            </div>
          </li>
        </AnimatedList>
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <!-- Saving the name makes the first key; this is for an account left without one. -->
          <Button v-if="canKeep && !rows.length" variant="secondary" :disabled="busy || !view?.developer" data-testid="developer-key-create" @click="makeKey">{{ t("account.developer.create") }}</Button>
          <Button v-if="exportable" variant="secondary" :disabled="busy" :data-testid="`developer-key-export-${exportable}`" @click="exportKey(exportable)">{{ t("account.developer.exportMine") }}</Button>
          <Button v-if="canKeep" variant="secondary" :disabled="busy || !view?.developer" data-testid="developer-key-add" @click="addKey">{{ t("account.developer.add") }}</Button>
          <Button variant="ghost" :disabled="busy || !view?.developer" data-testid="account-link-code" @click="run({ type: 'account-link-code' })">{{ t("account.developer.link") }}</Button>
          <span v-if="!view?.developer" class="text-muted-foreground text-sm">{{ t("account.developer.linkNeedsName") }}</span>
        </div>
        <div v-if="view?.linkCode" class="mt-3 flex flex-col gap-2 rounded-md border p-3" data-testid="account-link">
          <span class="text-sm">{{ t("account.developer.linkHint", { time: formatDate(view.linkCode.expiresAt, { timeStyle: "short" }) }) }}</span>
          <div class="flex flex-wrap items-center gap-2">
            <code class="bg-muted rounded px-2 py-1 font-mono text-sm select-all" data-testid="account-link-command">{{ linkCommandText }}</code>
            <Button variant="ghost" size="sm" data-testid="account-link-copy" @click="copyLinkCommand"><Copy />{{ t("account.developer.copy") }}</Button>
            <Button variant="ghost" size="sm" :disabled="busy" data-testid="account-link-refresh" @click="run({ type: 'account-refresh' })">{{ t("account.developer.refresh") }}</Button>
          </div>
        </div>
      </div>

      <div class="mt-6" data-testid="publish-tokens">
        <span class="text-sm font-medium">{{ t("account.developer.tokens") }}</span>
        <p class="text-muted-foreground mt-1 text-xs">{{ t("account.developer.tokensHint") }}</p>
        <div v-if="view?.newPublishToken" class="mt-2 flex flex-col gap-2 rounded-md border p-3" data-testid="publish-token-new">
          <span class="text-sm">{{ t("account.developer.tokenNew", { name: view.newPublishToken.name }) }}</span>
          <div class="flex flex-wrap items-center gap-2">
            <code class="bg-muted rounded px-2 py-1 font-mono text-sm break-all select-all" data-testid="publish-token-secret">{{ view.newPublishToken.token }}</code>
            <Button variant="ghost" size="sm" data-testid="publish-token-copy" @click="copyToken"><Copy />{{ t("account.developer.copy") }}</Button>
            <Button variant="secondary" size="sm" data-testid="publish-token-done" @click="run({ type: 'account-publish-token-saved' })">{{ t("account.developer.tokenDone") }}</Button>
          </div>
        </div>
        <p v-if="!view?.publishTokens?.length" class="text-muted-foreground mt-2 text-sm" data-testid="publish-tokens-none">{{ t("account.developer.noTokens") }}</p>
        <AnimatedList tag="ul" v-else class="mt-2" data-testid="publish-tokens-list">
          <li v-for="token in view.publishTokens" :key="token.id" class="flex min-h-10 items-center gap-3" :data-testid="`publish-token-${token.id}`">
            <span class="min-w-0 flex-1 truncate text-sm">{{ token.name }}</span>
            <span class="text-muted-foreground text-sm">
              {{
                token.lastUsedAt
                  ? t("account.developer.tokenUsed", { used: formatDate(token.lastUsedAt), date: formatDate(token.expiresAt) })
                  : t("account.developer.tokenUntil", { date: formatDate(token.expiresAt) })
              }}
            </span>
            <Button variant="ghost" size="sm" :disabled="busy" :aria-label="t('account.developer.tokenRenameLabel', { name: token.name })" :data-testid="`publish-token-rename-${token.id}`" @click="renameToken(token)">
              <Pencil />{{ t("account.developer.tokenRename") }}
            </Button>
            <Button variant="danger" size="sm" :disabled="busy" :aria-label="t('account.developer.tokenRemoveLabel', { name: token.name })" @click="removeToken(token)">
              <Trash2 />{{ t("account.developer.tokenRemove") }}
            </Button>
          </li>
        </AnimatedList>
        <form class="mt-3" @submit.prevent="makeToken">
          <Field :label="t('account.developer.tokenName')">
            <div class="flex gap-2">
              <Input v-model="tokenName" class="max-w-60" maxlength="40" autocomplete="off" spellcheck="false" :placeholder="t('account.developer.tokenPlaceholder')" data-testid="publish-token-name" />
              <Button type="submit" variant="secondary" :disabled="busy || !view?.developer || !tokenName.trim()" data-testid="publish-token-create">{{ t("account.developer.tokenCreate") }}</Button>
            </div>
          </Field>
        </form>
      </div>
    </div>
  </SettingGroup>
</template>
