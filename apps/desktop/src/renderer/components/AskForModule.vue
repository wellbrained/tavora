<script setup lang="ts">
// Missing a module? The module library's way to ask for one or share an idea: Tavora's Discord in the browser, or an
// email in the mail app. At the end of a list it is a framed box; where a search found nothing it takes the empty
// list's place (`bare`, with that title), and `action` adds a button of the caller's, such as Show all.
import { ArrowUpRight, Lightbulb, Mail } from "@lucide/vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { EmptyState } from "@tavora/official-ui/components/ui/empty-state";
import { act } from "../host";
import { t } from "../i18n";
import DiscordLogo from "./DiscordLogo.vue";

withDefaults(defineProps<{ title?: string; bare?: boolean }>(), { title: undefined, bare: false });
</script>

<template>
  <EmptyState :title="title ?? t('askModule.title')" :description="t('askModule.text')" :variant="bare ? 'bare' : 'framed'" data-testid="ask-for-module">
    <template #icon><Lightbulb /></template>
    <template #action>
      <div class="flex flex-wrap justify-center gap-2">
        <Button variant="secondary" data-testid="ask-discord" @click="act({ type: 'open-community', via: 'discord' })"><DiscordLogo />{{ t("askModule.discord") }}<ArrowUpRight data-icon="end" /></Button>
        <Button variant="secondary" data-testid="ask-email" @click="act({ type: 'open-community', via: 'email' })"><Mail />{{ t("askModule.email") }}<ArrowUpRight data-icon="end" /></Button>
        <slot name="action" />
      </div>
    </template>
  </EmptyState>
</template>
