<script setup lang="ts">
import { TooltipProvider } from "reka-ui";
import AddGameDialog from "./components/AddGameDialog.vue";
import AddModuleDialog from "./components/AddModuleDialog.vue";
import CloudCopyDialog from "./components/CloudCopyDialog.vue";
import ProfileDialog from "./components/profile/ProfileDialog.vue";
import RecoveryAskDialog from "./components/settings/RecoveryAskDialog.vue";
import ConfirmDialog from "./components/ConfirmDialog.vue";
import GrantDialog from "./components/GrantDialog.vue";
import AccountSignInDialog from "./components/AccountSignInDialog.vue";
import AccountSignOutDialog from "./components/AccountSignOutDialog.vue";
import HotkeyDialog from "./components/HotkeyDialog.vue";
import LinkChoiceDialog from "./components/LinkChoiceDialog.vue";
import NavigationChoiceDialog from "./components/NavigationChoiceDialog.vue";
import FolderSaveDialog from "./components/FolderSaveDialog.vue";
import StorageOverDialog from "./components/StorageOverDialog.vue";
import OrganizeDialog from "./components/OrganizeDialog.vue";
import WorkspaceRail from "./components/WorkspaceRail.vue";
import GameSwitchDialog from "./components/GameSwitchDialog.vue";
import ModuleMenu from "./components/menus/ModuleMenu.vue";
import PanelDialog from "./components/PanelDialog.vue";
import PromptDialog from "./components/PromptDialog.vue";
import SearchDialog from "./components/SearchDialog.vue";
import GameProgramDialog from "./components/GameProgramDialog.vue";
import ShareIconsDialog from "./components/ShareIconsDialog.vue";
import ServiceLogoDialog from "./components/ServiceLogoDialog.vue";
import SettingsDialog from "./components/settings/SettingsDialog.vue";
import InboxDialogs from "./components/messages/InboxDialogs.vue";
import { computed, defineAsyncComponent, onMounted, watch } from "vue";
import { act, api, dialog, pairing, publish, settingsOpen, showToast, state, trialWelcome } from "./host";
import { t } from "./i18n";
import { Toaster, toast } from "@tavora/official-ui/components/ui/toast";
import { bridgeToasts, toastsFallback } from "./toast-bridge";
import OverlayPage from "./pages/OverlayPage.vue";
import WorkspacePage from "./pages/WorkspacePage.vue";
import OnboardingPage from "./pages/OnboardingPage.vue";
import WelcomePage from "./pages/WelcomePage.vue";
import { everWanted } from "./lib/ever-wanted";
import { findInstalledGames } from "./lib/installed-games";

// Dialogs most people never open load the first time they are wanted, not with the window.
const PairingDialog = defineAsyncComponent(() => import("./components/PairingDialog.vue"));
const CopyExampleDialog = defineAsyncComponent(() => import("./components/developer/CopyExampleDialog.vue"));
const DeveloperStartDialog = defineAsyncComponent(() => import("./components/developer/DeveloperStartDialog.vue"));
const OfficialPublishDialog = defineAsyncComponent(() => import("./components/developer/OfficialPublishDialog.vue"));
const PublishDialog = defineAsyncComponent(() => import("./components/developer/PublishDialog.vue"));
const SteamImportDialog = defineAsyncComponent(() => import("./components/SteamImportDialog.vue"));
// These three are always in the page; they are drawn from the first time they have something to show.
const publishWanted = everWanted(publish);
const officialPublishWanted = everWanted(() => (state.value?.officialPublish?.run.phase ?? "idle") !== "idle");
const pairingWanted = everWanted(() => pairing.value?.approve);

// Finding the games on this PC takes a while the first time, so it starts quietly a few seconds after launch
// (once the app has drawn and loaded what it needs) and the Add a game dialog finds the list ready.
const FIRST_SEARCH_DELAY_MS = 4000;
onMounted(() => setTimeout(() => void findInstalledGames(), FIRST_SEARCH_DELAY_MS));

// Tavora's own toasts are drawn by a page above the panels, where the user put them (main/toast-view.ts).
bridgeToasts(api.toasts);
// Only if that page is down for good (main/toast-view.ts): then this page draws them, as it did before. Module panels are native
// views above this page, so at the top, over the toolbar, is where they stay in sight; while Settings covers the panels, where the user put them.
const fallbackPosition = computed(() => (settingsOpen.value && state.value ? state.value.library.toasts : "top-center"));

// Saved data that couldn't be opened was set aside and kept (main/json.ts readSavedFile): say so each time more is.
watch(
  () => state.value?.keptAside ?? 0,
  (count, before) => {
    if (count > (before ?? 0)) showToast(t("savedData.keptAside"));
  },
  { immediate: true },
);
// The user's data can't be saved right now and Tavora keeps trying (main/saved-data.ts): one toast stays while it fails,
// and goes with a short "Saved again" once everything landed.
// Its button helps: Free up space opens Windows' storage settings, Try again tries at once. Pressing it closes the toast,
// so it comes back while saving still fails; closed with its ✕, it stays closed until saving fails again.
let saveFailingToast: ReturnType<typeof toast> | null = null;
function saveFailingOptions(failing: "disk-full" | "failing") {
  const full = failing === "disk-full";
  return {
    description: full ? t("savedData.diskFull") : t("savedData.retrying"),
    action: {
      label: full ? t("savedData.freeSpace") : t("savedData.tryAgain"),
      // The press closes this toast (it goes once its animation ends); a new one shows once the try is done.
      onClick: async () => {
        saveFailingToast = null;
        await act({ type: full ? "open-storage-settings" : "retry-saves" }, { quiet: true });
        const now = state.value?.saveFailing;
        if (now && !saveFailingToast) showSaveFailing(now);
      },
    },
  };
}
function showSaveFailing(failing: "disk-full" | "failing") {
  const shown: ReturnType<typeof toast> = toast({
    title: t("savedData.failing"),
    ...saveFailingOptions(failing),
    variant: "error",
    duration: Infinity,
    testid: "toast-save-failing",
    actionTestid: "toast-save-failing-action",
    onDismiss: () => {
      if (saveFailingToast === shown) saveFailingToast = null;
    },
  });
  saveFailingToast = shown;
}
watch(
  () => state.value?.saveFailing ?? null,
  (failing) => {
    if (failing && saveFailingToast) saveFailingToast.update(saveFailingOptions(failing));
    else if (failing) showSaveFailing(failing);
    else if (saveFailingToast) {
      saveFailingToast.dismiss();
      saveFailingToast = null;
      toast({ title: t("savedData.savedAgain"), variant: "success", testid: "toast-saved-again" });
    }
  },
  { immediate: true },
);
// A sign-in or key that can't be saved, as its file can't be read right now (main/sealed-file.ts): say so for each one.
watch(
  () => state.value?.sealedHeld ?? 0,
  (count, before) => {
    if (count > (before ?? 0)) showToast(t("savedData.sealedHeld"));
  },
  { immediate: true },
);
// The start kept what a lost workspace list may have listed, or removed it once its 30 days were up (main/module-data.ts
// holdLeftovers): said once a start, until closed, with a way to the backups.
watch(
  () => state.value?.sweepHold ?? null,
  (news) => {
    if (!news) return;
    const started = news === "started";
    toast({
      title: t(started ? "sweepHold.started.title" : "sweepHold.ended.title"),
      description: t(started ? "sweepHold.started.body" : news === "ended" ? "sweepHold.ended.body" : "sweepHold.ended.bodyWithoutBackup"),
      variant: started ? "warning" : "info",
      duration: Infinity,
      action: { label: t("sweepHold.openBackups"), onClick: () => void act({ type: "open-backups" }) },
      testid: `toast-sweep-hold-${started ? "started" : "ended"}`,
      actionTestid: "toast-sweep-hold-action",
    });
  },
  { immediate: true },
);
// A PC asked while this one answers no more for now (main/pairing.ts MAX_OPEN_ANSWERS): say so each time. The count
// the window first sees is from before it was there, so only a rise after that shows the notice.
watch(
  () => pairing.value?.tooManyTries,
  (count, before) => {
    if (count !== undefined && before !== undefined && count > before) showToast(t("pairing.tooMany"));
  },
);
</script>

<template>
  <div v-if="state" class="flex h-full">
    <TooltipProvider :delay-duration="150" :skip-delay-duration="500">
      <WorkspaceRail />
    </TooltipProvider>
    <div class="relative h-full min-w-0 flex-1">
      <WorkspacePage v-if="state.screen === 'workspace' && state.currentWorkspaceId" :key="state.currentWorkspaceId" />
      <OverlayPage v-else-if="state.screen === 'overlay'" />
      <template v-else>
        <OnboardingPage v-if="trialWelcome" dry />
        <OnboardingPage v-else-if="!state.library.onboarded" />
        <WelcomePage v-else />
        <!-- Lets the window be moved from the empty top edge of Home. -->
        <div class="app-drag absolute inset-x-0 top-0 h-12" aria-hidden="true" />
      </template>
    </div>

    <SettingsDialog />
    <!-- After Settings, so the account opened from a Settings page comes on top of it. -->
    <ProfileDialog />
    <SearchDialog />
    <AddGameDialog v-if="dialog?.kind === 'add-game'" />
    <SteamImportDialog v-else-if="dialog?.kind === 'steam-import'" />
    <AddModuleDialog v-else-if="dialog?.kind === 'add-module'" />
    <GameProgramDialog v-else-if="dialog?.kind === 'game-program'" :key="dialog.workspaceId" :request="dialog" />
    <ServiceLogoDialog v-else-if="dialog?.kind === 'service-logo'" :key="dialog.workspaceId" :request="dialog" />
    <ShareIconsDialog v-else-if="dialog?.kind === 'share-icons'" :request="dialog" />
    <PromptDialog v-else-if="dialog?.kind === 'prompt'" :key="dialog.title" :request="dialog" />
    <OrganizeDialog v-else-if="dialog?.kind === 'organize'" :key="dialog.question.id" :request="dialog" />
    <FolderSaveDialog v-else-if="dialog?.kind === 'folder-save'" :key="dialog.question.id" :request="dialog" />
    <StorageOverDialog v-else-if="dialog?.kind === 'storage-over'" :key="dialog.question.id" :request="dialog" />
    <LinkChoiceDialog v-else-if="dialog?.kind === 'link-choice'" :url="dialog.url" />
    <NavigationChoiceDialog v-else-if="dialog?.kind === 'navigation-choice'" :panel="dialog.panel" :content="dialog.content" />
    <GameSwitchDialog v-else-if="dialog?.kind === 'game-switch'" :key="dialog.gameId" :game-id="dialog.gameId" />
    <ConfirmDialog v-else-if="dialog?.kind === 'confirm'" :key="dialog.title" :request="dialog" />
    <GrantDialog v-else-if="dialog?.kind === 'grant'" :key="dialog.moduleId" :request="dialog" />
    <AccountSignInDialog v-else-if="dialog?.kind === 'account-sign-in'" :key="dialog.id" :request="dialog" />
    <AccountSignOutDialog v-else-if="dialog?.kind === 'account-sign-out'" :key="dialog.id" :request="dialog" />
    <DeveloperStartDialog v-else-if="dialog?.kind === 'developer-start'" :then="dialog.then" />
    <RecoveryAskDialog v-else-if="dialog?.kind === 'recovery-ask'" />
    <CopyExampleDialog v-else-if="dialog?.kind === 'copy-example'" :key="dialog.moduleId" :module-id="dialog.moduleId" />
    <InboxDialogs />
    <ModuleMenu />
    <PanelDialog />
    <CloudCopyDialog />
    <HotkeyDialog />
    <PublishDialog v-if="publishWanted" />
    <OfficialPublishDialog v-if="officialPublishWanted" />
    <PairingDialog v-if="pairingWanted" />

    <Toaster v-if="toastsFallback" :position="fallbackPosition" :class="settingsOpen ? 'z-[60]!' : 'top-1! z-[60]!'" />
  </div>
</template>
