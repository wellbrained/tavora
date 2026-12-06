<script setup lang="ts">
// The `label-end` slot puts a small icon button right after the row's name, e.g. a link to the service's website. The
// row is still named by its label text alone.
import { ExternalLink } from "@lucide/vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { SettingsRow, SettingsSection } from "@tavora/official-ui/components/ui/module-settings";
import { Switch } from "@tavora/official-ui/components/ui/switch";
import { ref } from "vue";

const on = ref(true);
</script>

<template>
  <div class="bg-card max-w-xl rounded-xl border px-4">
    <SettingsSection>
      <SettingsRow label="7TV" hint="Emotes from 7TV.">
        <template #label-end>
          <Button variant="ghost" size="icon-sm" aria-label="Open 7TV's website" title="Open 7TV's website"><ExternalLink /></Button>
        </template>
        <Switch v-model="on" aria-label="7TV" />
      </SettingsRow>
      <SettingsRow label="Show names" hint="A row without the slot looks as before.">
        <Switch v-model="on" aria-label="Show names" />
      </SettingsRow>
    </SettingsSection>
  </div>
</template>
