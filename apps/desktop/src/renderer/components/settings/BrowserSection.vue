<script setup lang="ts">
// Settings > Browser: where links from modules open, the sites the user marked in a Browser panel's
// toolbar, and clearing what websites stored. Sites are only added from the
// toolbar, where the user is on the site; here they can be removed.
import { computed } from "vue";
import { Button } from "@tavora/official-ui/components/ui/button";
import { Chip } from "@tavora/official-ui/components/ui/chip";
import { Kbd } from "@tavora/official-ui/components/ui/kbd";
import { SegmentedControl } from "@tavora/official-ui/components/ui/segmented-control";
import { act, confirmAction, state, submitAction } from "../../host";
import { t } from "../../i18n";
import SettingGroup from "./SettingGroup.vue";
import SettingRow from "./SettingRow.vue";

defineProps<{ highlight: string | null }>();

const browser = computed(() => state.value!.library.browser);
const workspace = computed(() => {
  const view = state.value!;
  return view.currentWorkspaceId ? view.library.workspaces[view.currentWorkspaceId] : undefined;
});

const links = computed({
  get: () => state.value!.library.moduleLinks,
  set: (open: "tavora" | "browser") => void act({ type: "set-module-links", open }),
});
const linkOptions = computed(() =>
  (["tavora", "browser"] as const).map((value) => ({ value, label: t(`settings.browser-links.${value}`), testid: `browser-links-${value}` })),
);
/** The sentence around the Shift key cap. */
const aroundShift = computed(() => t("settings.browser-links.description").split("{key}"));

const LISTS = [
  {
    id: "shared" as const,
    setting: "browser-shared-sites",
    label: () => t("settings.browser-shared-sites.label"),
    description: () => t("settings.browser-shared-sites.description"),
    details: () => t("settings.browser-shared-sites.details"),
    empty: () => t("settings.browser.sharedEmpty"),
    sites: () => browser.value.sharedSites,
  },
  {
    id: "adblock-off" as const,
    setting: "browser-adblock-off",
    label: () => t("settings.browser-adblock-off.label"),
    description: () => t("settings.browser-adblock-off.description"),
    details: () => t("settings.browser-adblock-off.details"),
    empty: () => t("settings.browser.adblockEmpty"),
    sites: () => browser.value.adblockOff,
  },
];

function clear(scope: "workspace" | "shared") {
  confirmAction({
    title: scope === "workspace" ? (workspace.value ? t("settings.browser.clearWorkspaceTitle", { name: workspace.value.name }) : t("settings.browser.clearWorkspaceTitleFallback")) : t("settings.browser.clearSharedTitle"),
    message: scope === "workspace" ? t("settings.browser.clearWorkspaceMessage") : t("settings.browser.clearSharedMessage"),
    confirm: t("settings.browser.clearConfirm"),
    danger: true,
    run: () => submitAction({ type: "clear-browser-data", scope }),
  });
}
</script>

<template>
  <SettingGroup :title="t('settings.heading.links')">
    <SettingRow :label="t('settings.browser-links.label')" setting="browser-links" :highlighted="highlight === 'browser-links'">
      <template #below>
        <span class="text-muted-foreground text-sm">{{ aroundShift[0] }}<Kbd>Shift</Kbd>{{ aroundShift[1] }}</span>
      </template>
      <SegmentedControl v-model="links" :label="t('settings.browser-links.label')" :options="linkOptions" />
    </SettingRow>
  </SettingGroup>
  <SettingGroup :title="t('settings.heading.sites')" :description="t('settings.browser.intro')">
    <SettingRow
      v-for="list in LISTS"
      :key="list.id"
      :label="list.label()"
      :description="list.description()"
      :details="list.details()"
      :setting="list.setting"
      :highlighted="highlight === list.setting"
    >
      <template #below>
        <p v-if="!list.sites().length" class="text-muted-foreground/80 mt-2 text-sm">{{ list.empty() }}</p>
        <ul v-else class="mt-2 flex flex-wrap gap-2" :data-testid="list.setting">
          <li v-for="site in list.sites()" :key="site" class="flex">
            <Chip removable size="lg" :label="site" :remove-label="t('settings.browser.removeSite', { site })" @remove="act({ type: 'browser-forget-site', list: list.id, site })" />
          </li>
        </ul>
      </template>
    </SettingRow>
  </SettingGroup>
  <SettingGroup :title="t('settings.heading.browserData')">
    <SettingRow
      :label="t('settings.browser-clear-workspace.label')"
      :description="t('settings.browser-clear-workspace.description')"
      setting="browser-clear-workspace"
      :highlighted="highlight === 'browser-clear-workspace'"
    >
      <Button variant="secondary" :disabled="!workspace" data-testid="browser-clear-workspace" @click="clear('workspace')">{{ t("common.clear") }}</Button>
    </SettingRow>
    <SettingRow
      :label="t('settings.browser-clear-shared.label')"
      :description="t('settings.browser-clear-shared.description')"
      setting="browser-clear-shared"
      :highlighted="highlight === 'browser-clear-shared'"
    >
      <Button variant="secondary" data-testid="browser-clear-shared" @click="clear('shared')">{{ t("common.clear") }}</Button>
    </SettingRow>
  </SettingGroup>
</template>
