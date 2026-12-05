<script setup lang="ts">
// Every state of an AccountRow, each on a pretend SDK (the Playground has no accounts). Sign in and Sign out work on
// the first three after a short wait, so the busy button can be seen.
import type { Account } from "@tavora/sdk";
import { AccountRow } from "@tavora/official-ui/components/ui/account-row";
import { ref } from "vue";

type Pretend = { supports: () => boolean; accounts: { list: () => Promise<Account[]>; onChange: (fn: (accounts: Account[]) => void) => () => void; signIn: () => Promise<Account | null>; signOut: () => Promise<boolean> } };

const base = (change: Partial<Account>): Account => ({ id: "twitch", service: "twitch", kind: "oauth", status: "signed-out", scopes: [], can: [], ...change });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function pretend(start: Partial<Account>, supported = true): Pretend {
  let account = base(start);
  const listeners = new Set<(accounts: Account[]) => void>();
  const set = (change: Partial<Account>) => {
    account = { ...account, ...change };
    listeners.forEach((fn) => fn([account]));
  };
  return {
    supports: () => supported,
    accounts: {
      list: async () => [account],
      onChange: (fn) => {
        listeners.add(fn);
        return () => void listeners.delete(fn);
      },
      signIn: async () => {
        set({ status: "signing-in" });
        await wait(1200);
        set(account.kind === "api-key" ? { status: "signed-in" } : { status: "signed-in", name: "nik_streams" });
        return account;
      },
      signOut: async () => {
        await wait(800);
        set({ status: "signed-out", name: undefined });
        return true;
      },
    },
  };
}

const rows = [
  { sdk: pretend({}), name: "Twitch" },
  { sdk: pretend({ status: "signed-in", name: "nik_streams" }), name: "Twitch" },
  { sdk: pretend({ id: "youtube", service: "youtube", status: "sign-in-again", name: "nik_streams" }), name: "YouTube", id: "youtube" },
  { sdk: pretend({ id: "faceit", service: "faceit", kind: "api-key" }), name: "FACEIT", id: "faceit" },
  { sdk: pretend({ id: "faceit", service: "faceit", kind: "api-key", status: "signed-in" }), name: "FACEIT", id: "faceit" },
  { sdk: pretend({}, false), name: "Twitch" },
];
const last = ref("");
</script>

<template>
  <div class="flex max-w-xl flex-col">
    <AccountRow v-for="(row, index) in rows" :key="index" :id="row.id ?? 'twitch'" :name="row.name" :sdk="row.sdk" @signed-in="last = `Signed in: ${row.name}`" @signed-out="last = `Signed out: ${row.name}`" />
    <p class="text-muted-foreground mt-2 text-xs" aria-live="polite">{{ last || "Press a button to see the row react." }}</p>
  </div>
</template>
