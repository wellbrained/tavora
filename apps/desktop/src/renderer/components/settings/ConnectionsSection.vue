<script setup lang="ts">
// Settings > Connections: everything a module may reach outside its panel, one row each: websites, Discord, the AI
// accounts, system info, media and leaderboards. A row says how much it is used; opened, it lists the modules
// allowed to use it, each with Take back, and what there is to set up. Discord, AI accounts and Leaderboards show
// only once an installed module asks for them (hiddenSettingIds), and so does Organize files. A search result opens its row. Running while its
// game runs (main/with-game.ts) is a switch per module instead: off is kept as an answer, so the module doesn't ask
// again, and on starts it at once if its game runs.
import { Cpu, FileClock, Folder, FolderPen, Gamepad2, Globe, Grid3x3, Headphones, KeyRound, Music, Sparkles, Trophy } from "@lucide/vue";
import { computed, reactive, watch } from "vue";
import { AnimatedList } from "@tavora/official-ui/components/ui/animated-list";
import { Button } from "@tavora/official-ui/components/ui/button";
import { Switch } from "@tavora/official-ui/components/ui/switch";
import { ListRow } from "@tavora/official-ui/components/ui/list-row";
import { account, act, aiUsage, confirmAction, connectedAccounts, discord, hiddenSettingIds, state, submitAction } from "../../host";
import { t } from "../../i18n";
import ModuleIcon from "../ModuleIcon.vue";
import AiUsageAccounts from "./AiUsageAccounts.vue";
import ConnectedAccountsList from "./ConnectedAccountsList.vue";
import GrantedModules from "./GrantedModules.vue";
import OrganizeModules from "./OrganizeModules.vue";
import SavedFilesModules from "./SavedFilesModules.vue";
import { folderLabel } from "../../folder-label";
import { revokeModule, type ModuleView } from "./grants";
import SettingExpand from "./SettingExpand.vue";
import SettingGroup from "./SettingGroup.vue";
import SettingRow from "./SettingRow.vue";
import type { SettingsSection } from "./settings-index";

const props = defineProps<{ highlight: string | null }>();
const emit = defineEmits<{ show: [section: SettingsSection] }>();

/** Stream Deck, on top as a device (Nik, 2026-12-15: "devices should be on top"); null while Tavora doesn't offer it yet. */
const streamDeck = computed(() => state.value?.streamDeck ?? null);
const streamDeckSummary = computed(() => {
  const deck = streamDeck.value;
  if (!deck?.enabled) return t("streamDeck.off");
  const count = deck.devices.filter((device) => device.connected).length;
  return count ? t("streamDeck.on", { count }) : t("streamDeck.onNone");
});

const modules = computed(() => state.value?.modules ?? []);
const granted = (connector: string) => modules.value.filter((module) => module.permissions.granted.connectors.includes(connector as never)).length;

/** The rows opened; a search result opens its own. */
const open = reactive<Record<string, boolean>>({});
watch(
  () => props.highlight,
  (setting) => {
    if (setting) open[setting] = true;
  },
  { immediate: true },
);

/** How many modules may use it, or that none may yet. */
const usedBy = (count: number) => (count ? t("connections.usedBy", { count }) : t("connections.unused"));

const websites = computed(() => modules.value.filter((module) => module.permissions.granted.network.length > 0).length);
const folderModules = computed(() => modules.value.filter((module) => module.permissions.granted.folders.length > 0).length);

const organizing = computed(() => modules.value.filter((module) => (module.permissions.granted.organize?.length ?? 0) > 0).length);
/** Saves that can still be undone, of every module. */
const undoable = computed(() => (state.value?.folderSaves ?? []).reduce((sum, group) => sum + group.saves.filter((save) => save.state === "saved").length, 0));

const DISCORD_STATUS = {
  off: "discord.status.off",
  "signed-out": "discord.status.signedOut",
  connecting: "discord.status.connecting",
  "not-running": "discord.status.notRunning",
  approving: "discord.status.approving",
} as const;
const discordStatus = computed(() => {
  const current = discord.value;
  if (!current) return "";
  if (current.status === "connected") return current.user ? t("discord.status.connectedAs", { name: current.user.name }) : t("discord.status.connected");
  if (current.status === "error") return t(current.error ?? "discord.status.notConnected");
  return t(DISCORD_STATUS[current.status]);
});
const discordOn = computed(() => discord.value?.status === "connected" || discord.value?.status === "not-running");

const aiAccounts = computed(() => aiUsage.value?.accounts.length ?? 0);
/** Modules' accounts signed in now; one the service ended is listed, but not counted. */
const signedInAccounts = computed(() => connectedAccounts.value?.accounts.filter((line) => line.status === "signed-in").length ?? 0);

/** Installed modules that offer leaderboards, granted or not. */
const boards = computed(() => modules.value.filter((module) => module.permissions.asks.connectors.includes("leaderboards")));
const boardsGranted = (module: ModuleView) => module.permissions.granted.connectors.includes("leaderboards");
const signedIn = computed(() => account.value?.account != null);

/** Installed modules that ask to run while their game runs, on or off. */
const withGame = computed(() => modules.value.filter((module) => module.permissions.asks.withGame));
const withGameOn = computed(() => withGame.value.filter((module) => module.permissions.granted.withGame).length);
function setWithGame(module: ModuleView, on: boolean) {
  void act({ type: "set-module-with-game", owner: module.owner, moduleId: module.id, on });
}

function leaveBoards(module: ModuleView) {
  confirmAction({
    title: t("integrations.leaderboards.leaveTitle", { name: module.name }),
    message: t("integrations.leaderboards.leaveText", { name: module.name }),
    confirm: t("integrations.leaderboards.leave"),
    danger: true,
    run: () => submitAction({ type: "leaderboards-hide", moduleId: module.id }),
  });
}
</script>

<template>
  <!-- With Stream Deck offered, the devices come first and the module rows follow in a group of their own. -->
  <SettingGroup v-if="streamDeck" :title="t('settings.group.devices')">
    <SettingRow
      :label="t('settings.stream-deck.label')"
      :description="streamDeckSummary"
      :icon="Grid3x3"
      opens
      setting="stream-deck"
      :highlighted="highlight === 'stream-deck'"
      data-testid="connections-open-stream-deck"
      @open="emit('show', 'stream-deck')"
    />
  </SettingGroup>
  <p v-else class="text-muted-foreground mb-6 text-sm">{{ t("connections.intro") }}</p>
  <SettingGroup :title="streamDeck ? t('settings.group.forModules') : undefined" :description="streamDeck ? t('connections.intro') : undefined">
    <SettingExpand
      v-model:open="open['module-grants']"
      :label="t('settings.module-grants.label')"
      :description="websites ? t('connections.websites', { count: websites }) : t('connections.unused')"
      :details="t('settings.module-grants.description')"
      setting="module-grants"
      :highlighted="highlight === 'module-grants'"
      testid="connection-websites"
    >
      <template #lead><span class="module-tile size-9" aria-hidden="true"><Globe class="size-4" /></span></template>
      <GrantedModules uses="network" :none="t('integrations.grants.none')" revoke-label="integrations.grants.revokeLabel" revoke-unused="integrations.grants.revokeUnused" testid="module-grant" />
    </SettingExpand>

    <SettingExpand
      v-model:open="open['folder-grants']"
      :label="t('settings.folder-grants.label')"
      :description="folderModules ? t('connections.folders', { count: folderModules }) : t('connections.unused')"
      :details="t('settings.folder-grants.description')"
      setting="folder-grants"
      :highlighted="highlight === 'folder-grants'"
      testid="connection-folders"
    >
      <template #lead><span class="module-tile size-9" aria-hidden="true"><Folder class="size-4" /></span></template>
      <GrantedModules uses="folders" :none="t('integrations.folders.none')" revoke-label="integrations.folders.revokeLabel" revoke-unused="integrations.folders.revokeUnused" testid="folder-grant">
        <template #folder="{ module, folder }">
          <Button
            variant="ghost"
            size="sm"
            :aria-label="t('integrations.folders.changeLabel', { folder: folderLabel(folder), name: module.name })"
            :data-testid="`folder-grant-change-${module.id}`"
            @click="act({ type: 'choose-module-folder', owner: module.owner, moduleId: module.id, folder: folder.path })"
          >
            {{ t("integrations.folders.change") }}
          </Button>
        </template>
      </GrantedModules>
    </SettingExpand>

    <SettingExpand
      v-if="!hiddenSettingIds.has('organize-files')"
      v-model:open="open['organize-files']"
      :label="t('settings.organize-files.label')"
      :description="organizing ? t('connections.organize', { count: organizing }) : t('connections.unused')"
      :details="t('settings.organize-files.description')"
      setting="organize-files"
      :highlighted="highlight === 'organize-files'"
      testid="connection-organize"
    >
      <template #lead><span class="module-tile size-9" aria-hidden="true"><FolderPen class="size-4" /></span></template>
      <OrganizeModules />
    </SettingExpand>

    <SettingExpand
      v-if="!hiddenSettingIds.has('saved-files')"
      v-model:open="open['saved-files']"
      :label="t('settings.saved-files.label')"
      :description="undoable ? t('connections.saves', { count: undoable }) : t('folderSave.none')"
      :details="t('settings.saved-files.description')"
      setting="saved-files"
      :highlighted="highlight === 'saved-files'"
      testid="connection-saved-files"
    >
      <template #lead><span class="module-tile size-9" aria-hidden="true"><FileClock class="size-4" /></span></template>
      <SavedFilesModules />
    </SettingExpand>

    <SettingExpand
      v-if="!hiddenSettingIds.has('connected-accounts')"
      v-model:open="open['connected-accounts']"
      :label="t('settings.connected-accounts.label')"
      :description="signedInAccounts ? t('connectedAccounts.count', { count: signedInAccounts }) : t('connectedAccounts.countNone')"
      :details="t('settings.connected-accounts.search')"
      setting="connected-accounts"
      :highlighted="highlight === 'connected-accounts'"
      testid="connection-accounts"
    >
      <template #lead><span class="module-tile size-9" aria-hidden="true"><KeyRound class="size-4" /></span></template>
      <ConnectedAccountsList />
    </SettingExpand>

    <SettingExpand
      v-if="!hiddenSettingIds.has('with-game')"
      v-model:open="open['with-game']"
      :label="t('settings.with-game.label')"
      :description="withGameOn ? t('connections.withGame', { count: withGameOn }) : t('connections.unused')"
      :details="t('settings.with-game.description')"
      setting="with-game"
      :highlighted="highlight === 'with-game'"
      testid="connection-with-game"
    >
      <template #lead><span class="module-tile size-9" aria-hidden="true"><Gamepad2 class="size-4" /></span></template>
      <p v-if="!withGame.length" class="text-muted-foreground py-3 text-sm" data-testid="with-game-users-none">{{ t("integrations.withGame.none") }}</p>
      <AnimatedList v-else tag="ul" class="flex flex-col py-2" data-testid="with-game-users">
        <li v-for="module in withGame" :key="module.id" class="border-b border-dashed last:border-b-0" :data-testid="`with-game-user-${module.id}`">
          <ListRow as="div" class="h-auto gap-3 rounded-none px-0 py-2 font-medium">
            <template #leading>
              <span class="module-tile size-8" aria-hidden="true">
                <ModuleIcon :module-id="module.id" size="size-4" />
              </span>
            </template>
            {{ module.name }}
            <template #trailing>
              <Switch
                :model-value="module.permissions.granted.withGame === true"
                :aria-label="t('integrations.withGame.label', { name: module.name })"
                :data-testid="`with-game-switch-${module.id}`"
                @update:model-value="(on: boolean) => setWithGame(module, on)"
              />
            </template>
          </ListRow>
        </li>
      </AnimatedList>
    </SettingExpand>

    <SettingExpand
      v-if="!hiddenSettingIds.has('discord-connection')"
      v-model:open="open['discord-connection']"
      :label="t('integrations.discord.title')"
      :description="discordStatus"
      :details="t('discord.settings.intro')"
      setting="discord-connection"
      :highlighted="highlight === 'discord-connection'"
      testid="connection-discord"
    >
      <template #lead><span class="module-tile size-9" aria-hidden="true"><Headphones class="size-4" /></span></template>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-dashed py-2">
        <span class="flex min-w-0 flex-1 basis-56 flex-col">
          <span class="font-medium">{{ t("settings.discord-connection.label") }}</span>
          <span class="text-muted-foreground/80 text-xs" data-testid="discord-limited">{{ t("discord.settings.limited") }}</span>
          <span v-if="discord && !discord.canSaveSignIn" class="text-muted-foreground/80 text-xs">{{ t("discord.settings.cantKeep") }}</span>
        </span>
        <Button v-if="discordOn || discord?.user" variant="secondary" size="sm" data-testid="discord-sign-out" @click="act({ type: 'discord-sign-out' })">{{ t("discord.settings.signOut") }}</Button>
        <Button v-else variant="secondary" size="sm" data-testid="discord-settings-connect" @click="act({ type: 'discord-connect' })">{{ t("discord.settings.connect") }}</Button>
      </div>
      <GrantedModules
        uses="discord"
        :heading="t('integrations.discord.modules')"
        :none="t('integrations.discord.noModules')"
        revoke-label="integrations.discord.revokeLabel"
        revoke-unused="integrations.discord.revokeUnused"
        testid="discord"
      />
    </SettingExpand>

    <SettingExpand
      v-if="!hiddenSettingIds.has('ai-usage-accounts')"
      v-model:open="open['ai-usage-accounts']"
      :label="t('settings.ai-usage-accounts.label')"
      :description="`${aiAccounts ? t('connections.aiAccounts', { count: aiAccounts }) : t('aiUsage.settings.empty')} · ${usedBy(granted('ai-usage'))}`"
      :details="t('aiUsage.settings.intro')"
      setting="ai-usage-accounts"
      :highlighted="highlight === 'ai-usage-accounts'"
      testid="connection-ai-usage"
    >
      <template #lead><span class="module-tile size-9" aria-hidden="true"><Sparkles class="size-4" /></span></template>
      <AiUsageAccounts />
      <GrantedModules
        uses="ai-usage"
        :heading="t('integrations.aiUsage.modules')"
        :none="t('integrations.aiUsage.noModules')"
        revoke-label="integrations.aiUsage.revokeLabel"
        revoke-unused="integrations.aiUsage.revokeUnused"
        testid="ai-usage"
      />
    </SettingExpand>

    <SettingExpand
      v-model:open="open['system-info']"
      :label="t('integrations.systemInfo.title')"
      :description="usedBy(granted('system-info'))"
      :details="t('integrations.systemInfo.intro')"
      setting="system-info"
      :highlighted="highlight === 'system-info'"
      testid="connection-system-info"
    >
      <template #lead><span class="module-tile size-9" aria-hidden="true"><Cpu class="size-4" /></span></template>
      <GrantedModules
        uses="system-info"
        :none="t('integrations.systemInfo.noModules')"
        revoke-label="integrations.systemInfo.revokeLabel"
        revoke-unused="integrations.systemInfo.revokeUnused"
        testid="system-info"
      />
    </SettingExpand>

    <SettingExpand
      v-model:open="open.media"
      :label="t('integrations.media.title')"
      :description="usedBy(granted('media'))"
      :details="t('integrations.media.intro')"
      setting="media"
      :highlighted="highlight === 'media'"
      testid="connection-media"
    >
      <template #lead><span class="module-tile size-9" aria-hidden="true"><Music class="size-4" /></span></template>
      <GrantedModules uses="media" :none="t('integrations.media.noModules')" revoke-label="integrations.media.revokeLabel" revoke-unused="integrations.media.revokeUnused" testid="media" />
    </SettingExpand>

    <!-- Every module that offers boards, granted or not: Leave works without the grant, so it never depends on the
         module offering it (decided 2026-10-28: leaving deletes the user's results for that module). -->
    <SettingExpand
      v-if="!hiddenSettingIds.has('leaderboards')"
      v-model:open="open.leaderboards"
      :label="t('integrations.leaderboards.title')"
      :description="t('connections.leaderboards', { count: boards.length })"
      :details="t('integrations.leaderboards.intro')"
      setting="leaderboards"
      :highlighted="highlight === 'leaderboards'"
      testid="connection-leaderboards"
    >
      <template #lead><span class="module-tile size-9" aria-hidden="true"><Trophy class="size-4" /></span></template>
      <AnimatedList tag="ul" class="flex flex-col py-2" data-testid="leaderboards-users">
        <li v-for="module in boards" :key="module.id" class="border-b border-dashed last:border-b-0" :data-testid="`leaderboards-user-${module.id}`">
          <ListRow as="div" class="h-auto gap-3 rounded-none px-0 py-2 font-medium">
            <template #leading>
              <span class="module-tile size-8" aria-hidden="true">
                <ModuleIcon :module-id="module.id" size="size-4" />
              </span>
            </template>
            {{ module.name }}
            <template #trailing>
              <Button
                v-if="signedIn"
                variant="outline"
                size="sm"
                :aria-label="t('integrations.leaderboards.leaveLabel', { name: module.name })"
                :data-testid="`leaderboards-leave-${module.id}`"
                @click="leaveBoards(module)"
              >
                {{ t("integrations.leaderboards.leave") }}
              </Button>
              <Button
                v-if="boardsGranted(module)"
                variant="danger"
                size="sm"
                :aria-label="t('integrations.leaderboards.revokeLabel', { name: module.name })"
                :data-testid="`leaderboards-revoke-${module.id}`"
                @click="revokeModule(module, 'integrations.leaderboards.revokeUnused')"
              >
                {{ t("integrations.grants.revoke") }}
              </Button>
            </template>
          </ListRow>
        </li>
      </AnimatedList>
    </SettingExpand>
  </SettingGroup>
</template>
