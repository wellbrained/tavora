<script setup lang="ts">
// Settings > Updates & About: this version (its patch notes are a page of their own), updates, backups, the
// diagnostic info, and where to ask for a module or share an idea (Discord, email).
import { ArrowUpRight, Copy, FileText, Heart, Info, Mail, Scale, ScrollText, ShieldCheck } from "@lucide/vue";
import { computed, ref } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { Progress } from "@tavora/official-ui/components/ui/progress";
import { Switch } from "@tavora/official-ui/components/ui/switch";
import { act, state, submitAction } from "../../host";
import { formatDate, t } from "../../i18n";
import { CONTACT_EMAIL } from "../../../shared/legal-links";
import DiscordLogo from "../DiscordLogo.vue";
import SettingGroup from "./SettingGroup.vue";
import SettingRow from "./SettingRow.vue";

defineProps<{ highlight: string | null }>();
const emit = defineEmits<{ patchNotes: []; licences: [] }>();

/** The legal pages on Tavora's website; each opens in the browser, in the app's language. */
const LEGAL = [
  { page: "privacy", icon: ShieldCheck },
  { page: "terms", icon: FileText },
  { page: "imprint", icon: Info },
] as const;

const library = computed(() => state.value!.library);
const version = computed(() => state.value!.appVersion);
const formatDateTime = (iso: string) => formatDate(iso, { dateStyle: "medium", timeStyle: "short" });

const autoUpdate = computed({
  get: () => library.value.autoUpdate,
  set: (enabled: boolean) => void act({ type: "set-auto-update", enabled }),
});

/** What the Updates row says, and what its button does. */
const updateRow = computed(() => {
  const u = state.value!.update;
  if (u.status === "checking") return { text: t("settings.updates.checking"), button: t("settings.updates.checkingButton"), busy: true, run: null };
  if (u.status === "downloading") return { text: t("settings.updates.downloading", { version: u.version }), button: t("settings.updates.downloadingButton"), busy: true, run: null };
  if (u.status === "ready") return { text: t("settings.updates.ready", { version: u.version }), button: t("common.restartNow"), busy: false, run: "restart-to-update" as const };
  if (u.status === "available" && u.failed === "refused") return { text: t("settings.updates.refused", { version: u.version }), button: t("update.popover.retry"), busy: false, run: "download-update" as const };
  if (u.status === "available" && u.failed) return { text: t("update.popover.failed"), button: t("update.popover.retry"), busy: false, run: "download-update" as const };
  if (u.status === "available") return { text: t("settings.updates.available", { version: u.version }), button: t("settings.updates.download"), busy: false, run: "download-update" as const };
  const text = u.failed === "unconfirmed" ? t("settings.updates.unconfirmed") : u.failed ? t("settings.updates.failed") : u.checkedAt ? t("settings.updates.upToDate", { date: formatDateTime(u.checkedAt) }) : t("settings.updates.idle");
  return { text, button: t("settings.updates.checkNow"), busy: false, run: "check-for-updates" as const };
});

function pressUpdateButton() {
  const run = updateRow.value.run;
  if (run) void act({ type: run });
}

const copied = ref(false);
async function copyDiagnostics() {
  const result = await act({ type: "copy-diagnostics" });
  if (!result.ok) return;
  copied.value = true;
  setTimeout(() => (copied.value = false), 2500);
}
</script>

<template>
  <SettingGroup>
    <SettingRow
      :label="t('settings.about.version', { version })"
      :description="t('settings.about.versionHint')"
      setting="app-version"
      :highlighted="highlight === 'app-version'"
      :icon="ScrollText"
      opens
      data-testid="open-patch-notes"
      @open="emit('patchNotes')"
    />
    <SettingRow :label="t('settings.check-updates.label')" :description="updateRow.text" setting="check-updates" :highlighted="highlight === 'check-updates'">
      <template v-if="state!.update.status === 'downloading'" #below>
        <Progress :model-value="state!.update.percent" class="mt-2 max-w-60" :aria-label="updateRow.text" data-testid="settings-update-progress" />
      </template>
      <Button variant="secondary" :disabled="updateRow.busy" data-testid="check-updates" @click="pressUpdateButton">{{ updateRow.button }}</Button>
    </SettingRow>
    <SettingRow :label="t('settings.auto-update.label')" :description="t('settings.auto-update.description')" :details="t('settings.auto-update.details')" setting="auto-update" :highlighted="highlight === 'auto-update'">
      <Switch v-model="autoUpdate" :aria-label="t('settings.auto-update.label')" data-testid="auto-update" />
    </SettingRow>
  </SettingGroup>
  <SettingGroup :title="t('settings.heading.yourData')">
    <SettingRow :label="t('settings.backups.label')" :description="t('settings.backups.description')" :details="t('settings.backups.details')" setting="backups" :highlighted="highlight === 'backups'">
      <Button variant="secondary" data-testid="open-backups" @click="submitAction({ type: 'open-backups' })">{{ t("common.openFolder") }}</Button>
    </SettingRow>
  </SettingGroup>
  <SettingGroup :title="t('settings.heading.help')">
    <SettingRow :label="t('settings.diagnostics.label')" :description="t('settings.diagnostics.description')" :details="t('settings.diagnostics.details')" setting="diagnostics" :highlighted="highlight === 'diagnostics'">
      <Button variant="secondary" data-testid="copy-diagnostics" @click="copyDiagnostics"><Copy />{{ copied ? t("settings.diagnostics.copied") : t("settings.diagnostics.copy") }}</Button>
    </SettingRow>
  </SettingGroup>
  <SettingGroup :title="t('settings.heading.ideas')">
    <SettingRow :label="t('settings.community-discord.label')" :description="t('settings.community-discord.description')" setting="community-discord" :highlighted="highlight === 'community-discord'" :icon="DiscordLogo">
      <Button variant="secondary" data-testid="open-discord" @click="act({ type: 'open-community', via: 'discord' })">{{ t("settings.community-discord.open") }}<ArrowUpRight data-icon="end" /></Button>
    </SettingRow>
    <SettingRow :label="t('settings.community-email.label')" :description="t('settings.community-email.description', { email: CONTACT_EMAIL })" setting="community-email" :highlighted="highlight === 'community-email'" :icon="Mail">
      <Button variant="secondary" data-testid="open-email" @click="act({ type: 'open-community', via: 'email' })">{{ t("settings.community-email.open") }}<ArrowUpRight data-icon="end" /></Button>
    </SettingRow>
  </SettingGroup>
  <SettingGroup :title="t('settings.heading.support')">
    <SettingRow :label="t('settings.support.label')" :description="t('settings.support.description')" setting="support" :highlighted="highlight === 'support'" :icon="Heart">
      <Button variant="secondary" data-testid="open-support" @click="act({ type: 'open-support-page' })">{{ t("settings.support.open") }}<ArrowUpRight data-icon="end" /></Button>
    </SettingRow>
  </SettingGroup>
  <SettingGroup :title="t('settings.heading.legal')">
    <SettingRow
      :label="t('settings.licences.label')"
      :description="t('settings.licences.description')"
      setting="licences"
      :highlighted="highlight === 'licences'"
      :icon="Scale"
      opens
      data-testid="open-licences"
      @open="emit('licences')"
    />
    <SettingRow v-for="legal in LEGAL" :key="legal.page" :label="t(`settings.${legal.page}.label`)" :description="t(`settings.${legal.page}.description`)" :setting="legal.page" :highlighted="highlight === legal.page" :icon="legal.icon">
      <Button variant="secondary" :data-testid="`legal-${legal.page}`" @click="act({ type: 'open-legal-page', page: legal.page })">{{ t("settings.legal.open") }}<ArrowUpRight data-icon="end" /></Button>
    </SettingRow>
  </SettingGroup>
</template>
