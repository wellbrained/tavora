<script setup lang="ts">
// Settings > Connections > Accounts (docs/features/connected-accounts.md, Q7, picture 1): every account a module signed
// in to, with what it may do, Sign out, and Sign in again when the service ended the sign-in. Under an account, or on
// its own, a sign-out the module hasn't confirmed yet: it deletes what it kept the next time it opens (Q16). Sign out asks
// first, with what the module keeps (picture 3). Nothing here is a token or a key: the main process keeps those.
import { Loader } from "@lucide/vue";
import { computed } from "vue";
import { AnimatedList } from "@tavora/official-ui/components/ui/animated-list";
import { Button } from "@tavora/official-ui/components/ui/button";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import type { ConnectedAccountForget, ConnectedAccountLine } from "../../../shared/host-api";
import { act, confirmAction, connectedAccounts, listOf, submitAction } from "../../host";
import { language, t } from "../../i18n";
import ModuleIcon from "../ModuleIcon.vue";
import { afterColon, sentence } from "../account-words";

const lines = computed(() => connectedAccounts.value?.accounts ?? []);
const forgets = computed(() => connectedAccounts.value?.forgets ?? []);
const same = (line: ConnectedAccountLine, forget: ConnectedAccountForget) => line.owner === forget.owner && line.moduleId === forget.moduleId && line.account === forget.account;
/** Waiting deletions of an account that is still listed show under it; the rest on their own. */
const forgetsOf = (line: ConnectedAccountLine) => forgets.value.filter((forget) => same(line, forget));
const alone = computed(() => forgets.value.filter((forget) => !lines.value.some((line) => same(line, forget))));

const keyOf = (line: { owner: string; moduleId: string; account: string }) => `${line.owner}/${line.moduleId}/${line.account}`;

/** The second line: whose it is, and what it may do (or where the key goes, or that the service ended it). */
function detail(line: ConnectedAccountLine): string {
  const owner = t("connectedAccounts.for", { module: line.moduleName });
  if (line.status === "sign-in-again") return `${owner} · ${t("connectedAccounts.ended", { service: line.service })}`;
  if (line.kind === "api-key") return `${owner} · ${t("connectedAccounts.sentTo", { hosts: listOf(line.hosts) })}`;
  return line.can.length ? `${owner} · ${sentence(line.can, language.value)}` : owner;
}

function signOut(line: ConnectedAccountLine) {
  const name = line.name ?? line.service;
  const message = line.keeps
    ? t("connectedAccounts.signOutKeeps", { module: line.moduleName, name, keeps: afterColon(line.keeps, language.value) })
    : t("connectedAccounts.signOutNoKeeps", { module: line.moduleName });
  confirmAction({
    title: t("connectedAccounts.signOutTitle", { service: line.service }),
    message,
    ...(line.keeps && !line.running ? { note: t("connectedAccounts.signOutLater", { module: line.moduleName }) } : {}),
    confirm: line.keeps ? t("connectedAccounts.signOutAndDelete") : t("connectedAccounts.signOut"),
    danger: true,
    run: () => submitAction({ type: "connected-account-sign-out", owner: line.owner, moduleId: line.moduleId, account: line.account }),
  });
}
</script>

<template>
  <p class="text-muted-foreground pt-3 pb-1 text-xs">{{ t("connectedAccounts.intro") }}</p>
  <p v-if="!lines.length && !alone.length" class="text-muted-foreground py-3 text-sm" data-testid="connected-accounts-none">{{ t("connectedAccounts.none") }}</p>
  <AnimatedList v-else tag="ul" class="flex flex-col pb-2" data-testid="connected-accounts">
    <li v-for="line in lines" :key="keyOf(line)" class="flex flex-col gap-1 border-b border-dashed py-2 last:border-b-0" :data-testid="`connected-account-${line.moduleId}-${line.account}`" :data-status="line.status">
      <ListRow as="div" class="h-auto gap-3 rounded-none px-0 font-medium">
        <template #leading>
          <span class="module-tile size-8" aria-hidden="true"><ModuleIcon :module-id="line.moduleId" size="size-4" /></span>
        </template>
        {{ line.service }} · {{ line.kind === "api-key" ? t("connectedAccounts.apiKey") : line.name }}
        <template #description>
          <span :class="line.status === 'sign-in-again' && 'text-warning'" :title="detail(line)">{{ detail(line) }}</span>
        </template>
        <template #trailing>
          <Button
            v-if="line.status === 'sign-in-again'"
            variant="ghost"
            size="sm"
            :data-testid="`connected-account-sign-in-${line.moduleId}-${line.account}`"
            @click="act({ type: 'connected-account-sign-in', owner: line.owner, moduleId: line.moduleId, account: line.account })"
          >
            {{ t("connectedAccounts.signInAgain") }}
          </Button>
          <Button
            variant="outline"
            size="sm"
            :aria-label="t('connectedAccounts.signOutLabel', { service: line.service, module: line.moduleName })"
            :data-testid="`connected-account-sign-out-${line.moduleId}-${line.account}`"
            @click="signOut(line)"
          >
            {{ t("connectedAccounts.signOut") }}
          </Button>
        </template>
      </ListRow>
      <p v-for="forget in forgetsOf(line)" :key="forget.id" class="text-muted-foreground flex items-center gap-1.5 pl-11 text-xs" data-testid="connected-account-forget">
        <Loader class="size-3.5 flex-none" aria-hidden="true" />{{ t("connectedAccounts.forgetWaiting", { module: forget.moduleName, service: forget.service }) }}
      </p>
    </li>
    <li v-for="forget in alone" :key="forget.id" class="text-muted-foreground flex items-center gap-3 border-b border-dashed py-2 text-xs last:border-b-0" data-testid="connected-account-forget">
      <span class="module-tile size-8 flex-none" aria-hidden="true"><ModuleIcon :module-id="forget.moduleId" size="size-4" /></span>
      <span class="flex min-w-0 flex-1 items-center gap-1.5"><Loader class="size-3.5 flex-none" aria-hidden="true" />{{ t("connectedAccounts.forgetWaiting", { module: forget.moduleName, service: forget.service }) }}</span>
    </li>
  </AnimatedList>
</template>
