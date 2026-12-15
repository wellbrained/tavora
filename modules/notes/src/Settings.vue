<script setup lang="ts">
// Notes' settings, shown while the panel is open as a dialog (panel.openDialog): one page for the note over the game,
// its key and whether it stays on screen. Changes save at once. The key is set in Tavora's own hotkey dialog; Notes
// only learns whether there is one.
import { Button } from "@tavora/official-ui/components/ui/button";
import { ModuleSettings, SettingsPage, SettingsRow, SettingsSection } from "@tavora/official-ui/components/ui/module-settings";
import { Switch } from "@tavora/official-ui/components/ui/switch";
import { computed, ref } from "vue";
import { t } from "./i18n";

const props = defineProps<{
  keepOnScreen: boolean;
  /** Whether the note key is set in this workspace. */
  hasKey: boolean;
  /** Whether this Tavora can open the note from its key (panel.toggleOverGame). */
  canOpen: boolean;
  /** What the last try to set the key said, if it failed. */
  keyNote: string | null;
  savedAt?: number;
}>();
const emit = defineEmits<{ "update:keepOnScreen": [on: boolean]; setKey: [] }>();

const page = ref("over");
const groups = computed(() => [{ items: [{ id: "over", label: t("over.title") }] }]);

/** Reset this page: Keep on screen goes back to off. The key stays; Tavora's hotkey dialog removes it. */
function reset(): () => void {
  const before = props.keepOnScreen;
  emit("update:keepOnScreen", false);
  return () => emit("update:keepOnScreen", before);
}
</script>

<template>
  <ModuleSettings v-model:page="page" :groups="groups" :label="t('settings.title')" :reset="reset" :saved-at="savedAt" data-testid="notes-settings">
    <SettingsPage :title="t('over.title')" :description="t('over.intro')">
      <SettingsSection>
        <SettingsRow :label="t('over.key')" :hint="t('over.keyHint')">
          <span class="text-muted-foreground text-xs" data-testid="note-key-state">{{ hasKey ? t("over.keySet") : t("over.noKey") }}</span>
          <Button
            variant="secondary"
            size="sm"
            data-testid="note-key-set"
            :disabled="!canOpen"
            :disabled-reason="canOpen ? undefined : t('over.needsNewer')"
            :aria-label="`${t('over.key')}: ${hasKey ? t('over.change') : t('over.set')}`"
            @click="emit('setKey')"
          >
            {{ hasKey ? t("over.change") : t("over.set") }}
          </Button>
        </SettingsRow>
        <p v-if="keyNote" class="text-muted-foreground pt-2 text-xs" role="status" data-testid="note-key-note">{{ keyNote }}</p>
      </SettingsSection>
      <SettingsSection :title="t('over.screen')">
        <SettingsRow :label="t('over.keep')" :hint="t('over.keepHint')">
          <Switch :model-value="keepOnScreen" :aria-label="t('over.keep')" data-testid="keep-on-screen" @update:model-value="(on: boolean) => emit('update:keepOnScreen', on)" />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  </ModuleSettings>
</template>
