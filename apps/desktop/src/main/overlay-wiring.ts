// Wires the services behind Stream overlays, game overlays, overlay previews and the Overlay page from the objects
// that own what they read (the library, the installed modules, the grants, Panel views, the game watcher) plus the few
// things only the host around them can do (OverlayHostPorts). None of them is handed the Host.
import type { ConnectorQuestions } from "./panel-gate";
import { clipboard, desktopCapturer, globalShortcut, nativeImage, screen, type BrowserWindow } from "electron";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { isVoicePaused } from "../shared/discord-voice";
import { translate, type Language } from "../shared/i18n";
import { monitorModel, previewScreen, sharedOrigin, type Monitor } from "../shared/layout-preview";
import { HOST_SCHEME } from "./assets";
import type { TavoraTheme } from "@tavora/sdk/protocol";
import { electronLayerPlatform } from "./game-layer-electron";
import { GameOverlays, type PanelInfo } from "./game-overlay-service";
import type { GameOverlaySubject } from "./game-overlays";
import { standInGames } from "./game-stand-in";
import type { GameWatcher } from "./game-watch";
import type { GrantStore } from "./grants";
import type { Installed } from "./installed-modules";
import { clientArea, LayoutPictures, MAX_PICTURE_BYTES, MAX_PICTURE_WIDTH, PICTURES_FOLDER, picturePixels, sourceForHandle } from "./layout-pictures";
import type { Library } from "./library";
import { openPictureFrame, pictureWithFallback, takeWindowPicture } from "./window-picture";
import { OverlayCanvas } from "./overlay-canvas";
import { OverlayLayout, type SourcePanel } from "./overlay-layout";
import { OverlayPreviewWindow } from "./overlay-preview-window";
import { OverlayPreviews } from "./overlay-previews";
import type { OverlayReloads } from "./overlay-reloads";
import type { PanelViews } from "./panel-views";
import type { Shell } from "./shell";
import { Streaming } from "./streaming";
import type { OverlayPictures } from "./overlay-pictures";
import type { WorkspaceNames } from "./workspace-lookup";

/** What the overlay services ask of the host around them; the host answers (host.ts). */
export interface OverlayHostPorts {
  shell: Shell;
  language(): Language;
  /** The theme Tavora's own UI is drawn in now (the in-game layer's card). */
  theme(): TavoraTheme;
  /** The interface font's stylesheet for Tavora's own overlay chrome (module-fonts.ts). */
  fontCss?(): string;
  /** Something the Settings page depends on changed. */
  changed(): void;
  /** Something the Settings page or the game watcher depends on changed (a game overlay was added, removed or toggled). */
  overlaysChanged(): void;
  /** The start or stop key was pressed. */
  startStopOverlays(): void;
  /** Which overlay links OBS has open changed: the panels feeding them keep running or may stop. */
  streamsChanged?(): void;
  /** What a module told one of its item's overlays (Streaming's `published`), for Stream Deck keys. */
  published?(subject: { owner: string; moduleId: string; workspaceId: string; key: string }, state: import("@tavora/sdk/protocol").JsonValue | null): void;
  /** Which overlay setups can show now changed (a game started or quit): the panels behind their items run or rest. */
  liveSetupsChanged?(): void;
  /** A module's game overlays in one workspace changed (the Overlay page added or removed one): its panels there hear it. */
  overGameChanged(module: { owner: string; moduleId: string; workspaceId: string }): void;
  saveLibrary(): void;
  /** The workspace shown now, or null. */
  workspaceId(): string | null;
  /** Asks the user in Tavora's consent dialog for a connector the module asks for on request. */
  askConnector: ConnectorQuestions["ask"];
  /** What the in-game layer knows of a panel (its view is lent by Panel views itself). */
  panelInfo(instanceId: string, workspaceId?: string): PanelInfo | null;
  /** The Overlay page's side of the host: every panel, which ones run, leaving the page, and the system's picture dialog. */
  page: {
    sources(): SourcePanel[];
    keepRunning(panels: { workspaceId: string; moduleId: string; instanceId: string | null; key?: string | null }[]): boolean[];
    leave(): void;
    openSettings(target: { workspaceId: string; moduleId: string; instanceId: string | null; key: string | null }): void;
    /** The Key row of a frame's menu: the dialog that sets an overlay's key. */
    askKey(target: GameOverlaySubject): void;
    choosePicture(): Promise<string | undefined>;
    rememberPicture(file: string): void;
  };
}

export interface OverlayWiringOptions {
  userData: string;
  hidden: boolean;
  devServer?: string | undefined;
  devTools: boolean;
  hostPreload: string;
  /** The height of the main window's title bar, which the Overlay page's layer never grows over. */
  titleBar: number;
  modulePreload: string;
  /** Tests only: the library workspace whose game a window of the test's own stands in for (game-stand-in.ts). */
  testGameWindow?: string | undefined;
}

export interface OverlayServices {
  streaming: Streaming;
  gameOverlays: GameOverlays;
  previews: OverlayPreviews;
  layout: OverlayLayout<OverlayCanvas>;
}

export interface OverlayWiring {
  options: OverlayWiringOptions;
  /** The pictures modules handed over for their overlay pages (overlay-pictures.ts), kept by the host. */
  pictures: OverlayPictures;
  /** The window the Overlay page's canvas is drawn in. */
  window: BrowserWindow;
  library: Library;
  workspaces: WorkspaceNames;
  installed: Installed;
  grants: GrantStore;
  panels: PanelViews;
  watcher: GameWatcher;
  /** Tells the pages of a module that its build changed, so every window showing one loads the new build (overlay-reloads.ts). */
  reloads: OverlayReloads;
  ports: OverlayHostPorts;
}

/** The services, in the order they depend on each other: Streaming, then game overlays on its stores, then the Overlay page on those. */
export async function createOverlayServices(wiring: OverlayWiring): Promise<OverlayServices> {
  const { options, library, ports } = wiring;
  const installed = overlayModules(wiring.installed);
  const streaming = await Streaming.create({
    userData: options.userData,
    settings: () => library,
    saveSettings: (next) => {
      if (next.streamOverlays !== undefined) library.streamOverlays = next.streamOverlays;
      if (next.overlayPort !== undefined) library.overlayPort = next.overlayPort;
      ports.saveLibrary();
    },
    installed,
    grants: wiring.grants,
    askConnector: ports.askConnector,
    workspaceId: ports.workspaceId,
    workspaces: wiring.workspaces,
    panels: wiring.panels,
    shortcuts: globalShortcut,
    writeClipboard: (text) => clipboard.writeText(text),
    shell: ports.shell,
    language: ports.language,
    changed: ports.changed,
    ...(ports.streamsChanged ? { streamsChanged: ports.streamsChanged } : {}),
    ...(ports.published ? { published: ports.published } : {}),
    pictures: wiring.pictures,
  });
  const gameOverlays = await GameOverlays.create({
    userData: options.userData,
    streaming,
    pictures: wiring.pictures,
    installed,
    workspaces: wiring.workspaces,
    settings: library,
    watcher: options.testGameWindow ? standInGames(wiring.watcher, options.testGameWindow) : wiring.watcher,
    platform: electronLayerPlatform({
      hidden: options.hidden,
      devServer: options.devServer,
      devTools: options.devTools,
      hostPreload: options.hostPreload,
      modulePreload: options.modulePreload,
      theme: ports.theme,
      language: ports.language,
      fontCss: ports.fontCss,
      standIn: options.testGameWindow !== undefined,
    }),
    panels: { info: ports.panelInfo, lend: (instanceId, workspaceId, open, revoked) => wiring.panels.lend(instanceId, workspaceId, open, revoked) },
    shell: ports.shell,
    language: ports.language,
    changed: ports.overlaysChanged,
    startStop: ports.startStopOverlays,
    overGameChanged: ports.overGameChanged,
    ...(ports.liveSetupsChanged ? { liveSetupsChanged: ports.liveSetupsChanged } : {}),
    reloads: wiring.reloads,
  });
  streaming.useOverlayKeys(gameOverlays);
  const previews = new OverlayPreviews({
    overlays: streaming.overlayStore,
    pictures: wiring.pictures,
    installed,
    reloads: wiring.reloads,
    openWindow: (request) =>
      new OverlayPreviewWindow(request, {
        hidden: options.hidden,
        labels: { dark: translate(ports.language(), "preview.dark"), light: translate(ports.language(), "preview.light"), checker: translate(ports.language(), "preview.checker") },
        ...(ports.fontCss ? { fontCss: ports.fontCss } : {}),
      }),
  });
  const layout = overlayLayout(wiring, gameOverlays);
  // The layer's frames open the Overlay page, and the page looks again when a game's window is seen: both need the page, which needs the layer.
  gameOverlays.useLayout(layout);
  return { streaming, gameOverlays, previews, layout };
}

/** The `model` of a display's label, or nothing. */
const modelOf = (label: string): { model?: string } => {
  const model = monitorModel(label);
  return model ? { model } : {};
};

/** The Overlay layout (overlay-layout.ts): the window where the user arranges the overlays and panels in game. */
function overlayLayout(wiring: OverlayWiring, gameOverlays: GameOverlays): OverlayLayout<OverlayCanvas> {
  const { options, library, ports } = wiring;
  const pictures = new LayoutPictures(path.join(options.userData, PICTURES_FOLDER));
  /**
   * The older way, kept for when the window stream (window-picture.ts) can't be had: Electron can't capture one window
   * alone, so it takes a picture of every open window at this size and hands them all over, and the main process waits
   * for it. Tavora keeps the game's by its id and lets the rest go at once, unread.
   */
  const captureByThumbnails = async (handle: string, size: { width: number; height: number }): Promise<Buffer | null> => {
    const listed = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false });
    const wanted = sourceForHandle(listed, handle);
    if (!wanted) return null;
    // The size is in DIPs; the window's pixels are more on a scaled screen, and the game may not be on the main one.
    const gameWindow = gameOverlays.layout.gameWindow();
    const display = gameWindow ? screen.getDisplayMatching(gameWindow) : screen.getPrimaryDisplay();
    const thumbnailSize = picturePixels(size, display.scaleFactor);
    const sources = await desktopCapturer.getSources({ types: ["window"], thumbnailSize, fetchWindowIcons: false });
    const found = sources.find((source) => source.id === wanted.id);
    if (!found || found.thumbnail.isEmpty()) return null;
    return found.thumbnail.crop(clientArea(found.thumbnail.getSize(), size)).toPNG();
  };
  return new OverlayLayout<OverlayCanvas>({
    source: gameOverlays.layout,
    pictures,
    workspaces: wiring.workspaces,
    screen: () => previewScreen(screen.getPrimaryDisplay()),
    // The monitors in their own pixels (DIPs times the scale), the main one first: only their shapes are used, for "Preview as".
    monitors: () => {
      const main = screen.getPrimaryDisplay().id;
      const monitors = screen
        .getAllDisplays()
        .sort((a, b) => Number(b.id === main) - Number(a.id === main))
        .map((display): Monitor => {
          // The position in physical pixels, to draw the arrangement. Windows' friendly name (its EDID) is the display's label.
          const origin = process.platform === "win32" ? screen.dipToScreenPoint({ x: display.bounds.x, y: display.bounds.y }) : sharedOrigin(display.bounds, screen.getPrimaryDisplay().scaleFactor);
          return {
            id: display.id,
            x: Math.round(origin.x),
            y: Math.round(origin.y),
            width: Math.round(display.size.width * display.scaleFactor),
            height: Math.round(display.size.height * display.scaleFactor),
            primary: display.id === main,
            ...modelOf(display.label),
          };
        });
      return monitors;
    },
    settings: library,
    language: ports.language,
    sources: ports.page.sources,
    keepRunning: ports.page.keepRunning,
    leave: ports.page.leave,
    openSettings: ports.page.openSettings,
    askKey: ports.page.askKey,
    openWindow: () => {
      const page = options.devServer ? new URL("layout.html", options.devServer) : new URL("layout.html", `${HOST_SCHEME}://app/`);
      return new OverlayCanvas({ window: wiring.window, preload: options.hostPreload, devTools: options.devTools, titleBar: options.titleBar, address: () => `${page.href.split("#")[0]}#layer` });
    },
    // Only on the user's click, only the game's own window, with the OS's window capture (as OBS's Window Capture does).
    capture: async (handle, size) => {
      if (options.hidden) return null;
      const started = Date.now();
      // The first look asks for no picture at all (a 0 x 0 thumbnail), only for the list: no such window open, nothing to take.
      const listed = await desktopCapturer.getSources({ types: ["window"], thumbnailSize: { width: 0, height: 0 }, fetchWindowIcons: false });
      const wanted = sourceForHandle(listed, handle);
      if (!wanted) return null;
      const listedAt = Date.now();
      // The game's window alone, as a stream of its own in a hidden page: the main process only hands it over, so no window
      // of Tavora waits. The picture is the window's client area (the title bar is cut off), in the shape of `size`.
      // Only a stream that can't be had at all falls back to the older way, with its wait; anything else ends with the failure notice.
      return pictureWithFallback(
        () => takeWindowPicture(() => openPictureFrame(wanted), size),
        () => captureByThumbnails(handle, size),
        (message, error) => console.warn(`Take picture: (list ${listedAt - started} ms) ${message}`, error),
      );
    },
    choose: async () => {
      const file = await ports.page.choosePicture();
      if (!file) return "cancelled";
      try {
        if ((await stat(file)).size > MAX_PICTURE_BYTES) return "bad";
        let image = nativeImage.createFromBuffer(await readFile(file));
        if (image.isEmpty()) return "bad";
        if (image.getSize().width > MAX_PICTURE_WIDTH) image = image.resize({ width: MAX_PICTURE_WIDTH });
        ports.page.rememberPicture(file);
        return image.toPNG();
      } catch {
        return "bad";
      }
    },
  });
}

/**
 * The installed modules as the overlays see them. While Discord voice is paused (shared/discord-voice.ts) the Discord
 * module has no overlay page: its game and stream overlays aren't shown or served and none can be added, but they stay
 * saved (nothing is forgotten for a missing page, only for another publisher's module) and come back with it.
 */
export function overlayModules(installed: Installed): Pick<Installed, "shown" | "get"> {
  return {
    shown: (moduleId) => {
      const module = installed.shown(moduleId);
      if (!module || !isVoicePaused(moduleId)) return module;
      const { overlay: _paused, ...manifest } = module.manifest;
      return { ...module, manifest };
    },
    get: (moduleId) => installed.get(moduleId),
  };
}
