<script setup lang="ts">
// Missing a module? The module library's way to ask for one or share an idea: Tavora's Discord in the browser, or an
// email in the mail app. At the end of a list it is a framed box; where a search found nothing it takes the empty
// list's place (`bare`, with that title), and `action` adds a button of the caller's, such as Show all. With a `game`
// (For this game), Ask for a module comes first: one anonymous vote for that game, a thanks once given.
import { ArrowUpRight, Lightbulb, Mail, MessageSquarePlus } from "@lucide/vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { EmptyState } from "@tavora/official-ui/components/ui/empty-state";
import { Notice } from "@tavora/official-ui/components/ui/notice";
import type { AskedGame } from "../../shared/module-request";
import { act } from "../host";
import { t } from "../i18n";
import { useAskModule } from "../lib/use-ask-module";
import DiscordLogo from "./DiscordLogo.vue";

const props = withDefaults(defineProps<{ title?: string; bare?: boolean; game?: AskedGame | null }>(), { title: undefined, bare: false, game: null });
const { asked, asker, ask } = useAskModule(() => props.game);
</script>

<template>
  <EmptyState :title="title ?? t('askModule.title')" :description="t('askModule.text')" :variant="bare ? 'bare' : 'framed'" data-testid="ask-for-module">
    <template #icon><Lightbulb /></template>
    <template #action>
      <p v-if="game && asked" class="text-muted-foreground -mt-2 mb-3 text-sm" role="status" data-testid="ask-module-thanks">{{ t("workspace.askThanks") }}</p>
      <div class="flex flex-wrap justify-center gap-2">
        <Button v-if="game && !asked" variant="secondary" :disabled="asker.busy.value" data-testid="ask-module" @click="ask"><MessageSquarePlus />{{ t("workspace.askModule") }}</Button>
        <Button variant="secondary" data-testid="ask-discord" @click="act({ type: 'open-community', via: 'discord' })"><DiscordLogo />{{ t("askModule.discord") }}<ArrowUpRight data-icon="end" /></Button>
        <Button variant="secondary" data-testid="ask-email" @click="act({ type: 'open-community', via: 'email' })"><Mail />{{ t("askModule.email") }}<ArrowUpRight data-icon="end" /></Button>
        <slot name="action" />
      </div>
      <Notice v-if="asker.error.value" variant="destructive" class="mt-3 w-full text-left" data-testid="ask-module-error">{{ asker.error.value }}</Notice>
    </template>
  </EmptyState>
</template>
