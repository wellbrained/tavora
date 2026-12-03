<script setup lang="ts">
// This page runs inside a Tavora panel; in a normal browser the connection fails. Build it and add this
// folder in Tavora (Settings > Developer > Project folders > Add folder) to see it.
// Built on Tavora's UI kit (@tavora/official-ui): its controls, theme and texts make the module look like Tavora.
import type { TavoraSDK } from "@tavora/sdk";
import { connectModule, type ModuleHandle } from "@tavora/official-ui";
import { Button } from "@tavora/official-ui/components/ui/button";
import { computed, onMounted, onUnmounted, ref, shallowRef } from "vue";
import { TEXTS, type TextKey } from "./texts";

const title = document.title;
const kit = shallowRef<ModuleHandle<TextKey> | null>(null);
const tavora = shallowRef<TavoraSDK | null>(null);
const workspace = ref("");
const count = ref(0);
const failed = ref(false);
// The kit's translator follows Tavora's language by itself; until it is there, the English texts show.
const t = (key: TextKey, params?: Record<string, string | number>) => kit.value?.t.t(key, params) ?? TEXTS.en[key];
const status = computed(() => (failed.value ? t("notConnected") : tavora.value ? t("status", { workspace: workspace.value, count: count.value }) : t("connecting")));

let unmounted = false;
onUnmounted(() => {
  unmounted = true;
  kit.value?.dispose();
});

onMounted(async () => {
  // Connects, applies Tavora's theme and keeps following it, and follows the user's language.
  const connected = await connectModule({ texts: TEXTS });
  // Taken down while it connected: let go of it.
  if (unmounted) return connected.dispose();
  kit.value = connected;
  const sdk = connected.sdk;
  if (!sdk) {
    console.error("Not connected to Tavora", connected.error);
    failed.value = true;
    return;
  }
  try {
    workspace.value = (await sdk.workspace.getCurrent()).displayName;
    // storage keeps small settings for this module in the current workspace.
    count.value = (await sdk.storage.get<number>("count")) ?? 0;
    tavora.value = sdk;
  } catch (error) {
    console.error("Not connected to Tavora", error);
    failed.value = true;
  }
});

async function add() {
  count.value += 1;
  await tavora.value?.storage.set("count", count.value);
}
</script>

<template>
  <main class="flex flex-col items-start gap-2 p-4">
    <h1 class="text-base font-semibold">{{ title }}</h1>
    <p class="text-muted-foreground text-sm">{{ status }}</p>
    <Button :disabled="!tavora" @click="add">{{ t("add") }}</Button>
  </main>
</template>
