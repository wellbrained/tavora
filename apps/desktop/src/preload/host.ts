// Preload for the trusted host UI. Exposes a small, fixed API; the main
// process still checks that every call comes from the host window.
import { contextBridge, ipcRenderer } from "electron";
import type { ToastsEvent } from "../shared/host-toasts";
import type { LayoutCanvasPlace, LayoutStills, LayoutView } from "../shared/layout-view";
import type { ContactDraft, ConversationDetailResult, InboxView } from "../shared/conversations";
import type { AccountView, AiUsageView, CloudCopyView, ConnectedAccountsView, DeveloperKeysView, DiscordView, PairingView, PublishView, HostShortcut, HostViewState, ModuleMenu, PanelDialog, PanelPicture, TavoraHostApi } from "../shared/host-api";

const api: TavoraHostApi = {
  getState: () => ipcRenderer.invoke("host:get-state"),
  act: (action) => ipcRenderer.invoke("host:action", action),
  searchCatalog: (query) => ipcRenderer.invoke("host:search-catalog", query),
  installedGames: () => ipcRenderer.invoke("host:installed-games"),
  gameProgram: (workspaceId) => ipcRenderer.invoke("host:game-program", workspaceId),
  gameCovers: (appids) => ipcRenderer.invoke("host:game-covers", appids),
  popularGames: () => ipcRenderer.invoke("host:popular-games"),
  licences: () => ipcRenderer.invoke("host:licences"),
  moduleNotes: (moduleId) => ipcRenderer.invoke("host:module-notes", moduleId),
  searchOnline: (query) => ipcRenderer.invoke("host:search-online", query),
  steamLibrary: (profile) => ipcRenderer.invoke("host:steam-library", profile),
  steamShareIcons: (appids) => ipcRenderer.invoke("host:steam-share-icons", appids),
  browseCatalog: (target) => ipcRenderer.invoke("host:browse-catalog", target),
  catalogForGames: () => ipcRenderer.invoke("host:catalog-for-games"),
  catalogPage: (moduleId) => ipcRenderer.invoke("host:catalog-page", moduleId),
  modulePage: (moduleId) => ipcRenderer.invoke("host:module-page", moduleId),
  catalogIcon: (moduleId) => ipcRenderer.invoke("host:catalog-icon", moduleId),
  streamDeckPictures: (device) => ipcRenderer.invoke("host:stream-deck-pictures", device),
  catalogReviews: (moduleId) => ipcRenderer.invoke("host:catalog-reviews", moduleId),
  releases: (copies) => ipcRenderer.invoke("host:releases", copies),
  toasts: {
    sync: (items) => ipcRenderer.send("host:toasts", items),
    onEvent: (listener) => {
      ipcRenderer.on("host:toast-event", (_event, event: ToastsEvent) => listener(event));
    },
    onFallback: (listener) => {
      ipcRenderer.on("host:toasts-fallback", (_event, on: unknown) => listener(on === true));
    },
  },
  setPanelBounds: (bounds) => ipcRenderer.send("host:panel-bounds", bounds),
  setWorkspaceBounds: (bounds) => ipcRenderer.send("host:workspace-bounds", bounds),
  panelOverflow: (instanceIds, since) => ipcRenderer.invoke("host:panel-overflow", instanceIds, since === true),
  setOverlay: (open, only, seq) => ipcRenderer.send("host:overlay", open, only, seq),
  prepareOverlay: (near) => ipcRenderer.send("host:overlay-prepare", near),
  onOverlayReady: (listener) => {
    ipcRenderer.on("host:overlay-ready", (_event, seq: unknown) => listener(typeof seq === "number" ? seq : 0));
  },
  onWindowResizing: (listener) => {
    ipcRenderer.on("host:window-resizing", (_event, resizing: unknown) => listener(resizing === true));
  },
  onSaveNow: (listener) => {
    ipcRenderer.on("host:save-now", (_event, seq: unknown) => {
      void listener()
        .catch(() => undefined)
        .then(() => ipcRenderer.send("host:saved", seq));
    });
  },
  layout: {
    getState: () => ipcRenderer.invoke("layout:get-state"),
    onState: (listener) => {
      ipcRenderer.on("layout:state", (_event, view: LayoutView) => listener(view));
    },
    send: (message) => ipcRenderer.send("layout:message", message),
    onStills: (listener) => {
      ipcRenderer.on("layout:stills", (_event, stills: LayoutStills) => listener(stills));
    },
    stillsShown: () => ipcRenderer.send("layout:stills-shown"),
    onCanvas: (listener) => {
      ipcRenderer.on("layout:canvas", (_event, place: LayoutCanvasPlace) => listener(place));
    },
  },
  setDimmed: (dimmed) => ipcRenderer.send("host:dimmed", dimmed),
  setDialogCovered: (covered) => ipcRenderer.send("host:dialog-covered", covered),
  setButtonsBackground: (color) => ipcRenderer.send("host:buttons-background", color),
  onState: (listener) => {
    ipcRenderer.on("host:state", (_event, state: HostViewState) => listener(state));
  },
  onFrozen: (listener) => {
    ipcRenderer.on("host:frozen", (_event, changes: Record<string, PanelPicture | null>, awaited: unknown) => listener(changes, Array.isArray(awaited) ? (awaited as string[]) : []));
  },
  frozenShown: () => ipcRenderer.send("host:frozen-shown"),
  onShortcut: (listener) => {
    ipcRenderer.on("host:shortcut", (_event, shortcut: HostShortcut) => listener(shortcut));
  },
  onWindowBehind: (listener) => {
    ipcRenderer.on("host:window-behind", (_event, behind: boolean) => listener(behind === true));
  },
  getDiscord: () => ipcRenderer.invoke("host:get-discord"),
  onDiscord: (listener) => {
    ipcRenderer.on("host:discord", (_event, view: DiscordView) => listener(view));
  },
  getAiUsage: () => ipcRenderer.invoke("host:get-ai-usage"),
  onAiUsage: (listener) => {
    ipcRenderer.on("host:ai-usage", (_event, view: AiUsageView) => listener(view));
  },
  getConnectedAccounts: () => ipcRenderer.invoke("host:get-connected-accounts"),
  onConnectedAccounts: (listener) => {
    ipcRenderer.on("host:connected-accounts", (_event, view: ConnectedAccountsView) => listener(view));
  },
  getAccount: () => ipcRenderer.invoke("host:get-account"),
  profileRanks: () => ipcRenderer.invoke("host:profile-ranks"),
  onAccount: (listener) => {
    ipcRenderer.on("host:account", (_event, view: AccountView) => listener(view));
  },
  onInstallProgress: (listener) => {
    ipcRenderer.on("host:install-progress", (_event, progress: { moduleId: string; percent: number | null }) => listener(progress));
  },
  getCloudCopy: () => ipcRenderer.invoke("host:get-cloud-copy"),
  onCloudCopy: (listener) => {
    ipcRenderer.on("host:cloud-copy", (_event, view: CloudCopyView) => listener(view));
  },
  getDeveloperKeys: () => ipcRenderer.invoke("host:get-developer-keys"),
  onDeveloperKeys: (listener) => {
    ipcRenderer.on("host:developer-keys", (_event, view: DeveloperKeysView) => listener(view));
  },
  getPublish: () => ipcRenderer.invoke("host:get-publish"),
  onPublish: (listener) => {
    ipcRenderer.on("host:publish", (_event, view: PublishView | null) => listener(view));
  },
  getInbox: () => ipcRenderer.invoke("host:get-inbox"),
  onInbox: (listener) => {
    ipcRenderer.on("host:inbox", (_event, view: InboxView) => listener(view));
  },
  conversation: (id): Promise<ConversationDetailResult> => ipcRenderer.invoke("host:conversation", id),
  contactDraft: (moduleId): Promise<ContactDraft> => ipcRenderer.invoke("host:contact-draft", moduleId),
  getPairing: () => ipcRenderer.invoke("host:get-pairing"),
  onPairing: (listener) => {
    ipcRenderer.on("host:pairing", (_event, view: PairingView) => listener(view));
  },
  onModuleMenu: (listener) => {
    ipcRenderer.on("host:module-menu", (_event, menu: ModuleMenu | null) => listener(menu));
  },
  answerModuleMenu: (requestId, id) => ipcRenderer.send("host:module-menu-answer", { requestId, id }),
  onPanelDialog: (listener) => {
    ipcRenderer.on("host:panel-dialog", (_event, dialog: PanelDialog | null) => listener(dialog));
  },
  onPanelDialogTitle: (listener) => {
    ipcRenderer.on("host:panel-dialog-title", (_event, change: { instanceId: string; title: string | null }) => listener(change.instanceId, change.title));
  },
  onPanelDialogDrawn: (listener) => {
    ipcRenderer.on("host:panel-dialog-drawn", (_event, instanceId: string) => listener(instanceId));
  },
  placePanelDialog: (bounds) => ipcRenderer.send("host:panel-dialog-bounds", bounds),
  panelDialogShown: (instanceId) => ipcRenderer.send("host:panel-dialog-shown", instanceId),
  closePanelDialog: () => ipcRenderer.send("host:panel-dialog-close"),
};

contextBridge.exposeInMainWorld("tavoraHost", api);
