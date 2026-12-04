import { readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { app, protocol, session } from "electron";
import { GAME_OVERLAY_SCHEME, HOST_SCHEME, MODULE_SCHEME } from "./assets";
import { parseWindowStart } from "./background-window";
import { catchMainErrors, recordCrash, useCrashLog } from "./crash-log";
import { errorLog } from "./diagnostics";
import { BACKUP_ON_QUIT_CAP_MS } from "./backup";
import { Host } from "./host";
import { parseTestHosts } from "./network";
import { parseTestInstalled } from "./installed-list";
import { standInWorkspace } from "./game-stand-in";
import { readGrayscaleText } from "./saved-data";
import { reportStartupFailure } from "./startup-failure";
import { quitOnUnsafeSwitches } from "./unsafe-start";
import { clearUnsafeEnvironment } from "./unsafe-switches";
import { refuseClientCertificates } from "./client-certificates";
import { refuseDevices } from "./devices";
import { START_IN_TRAY, windowsStartEntry } from "./start-with-windows";

// The last errors of this run, for Settings > Copy diagnostic info.
errorLog.capture();
// An error nothing caught is logged there (and in crashes.log once it knows the data folder), never shown in
// Electron's own box (crash-log.ts).
catchMainErrors();

// Installed and development runs keep separate state, independent of the app name.
// Installed data stays in %APPDATA%\@tavora\desktop; dev uses desktop-dev.
// Explicit development/test profiles still take precedence.
// Like every switch below, only a development run honours the environment: whoever can set it for a packaged Tavora
// could otherwise point it at their own data folder or modules, or have a module listed as Official.
const userData = !app.isPackaged && process.env.TAVORA_USER_DATA
  ? path.resolve(process.env.TAVORA_USER_DATA)
  : path.join(app.getPath("appData"), "@tavora", app.isPackaged ? "desktop" : "desktop-dev");

// A packaged Tavora started with a switch that opens it up quits before any page or port exists (unsafe-switches.ts).
// Nothing below may run after it quits, not even the single-instance check.
quitOnUnsafeSwitches({
  packaged: app.isPackaged,
  argv: process.argv.slice(1),
  show: (message) => reportStartupFailure(userData, message),
  quit: () => process.exit(1),
});
// Nor does it pass on the variables that would have Chromium write TLS keys or its log to a file (UNSAFE_ENVIRONMENT):
// gone before any helper process starts, the network service among them.
if (app.isPackaged) clearUnsafeEnvironment(process.env);

// Both schemes behave like https origins: standard URL parsing, a secure
// context and per-origin storage. Neither may register service workers.
// Module pages and the host UI keep their compiled scripts (V8's code cache, in
// each session's own "Code Cache" folder), so a panel opened again starts sooner.
// V8 checks every entry against the script it was made from: a module updated
// since compiles anew. The storage guard doesn't count the folder (CHROMIUM_CACHES).
protocol.registerSchemesAsPrivileged([
  { scheme: MODULE_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
  { scheme: HOST_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
  { scheme: GAME_OVERLAY_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

// Every renderer is sandboxed, including any created by accident.
app.enableSandbox();

// No page has Chromium's own file system pickers (showOpenFilePicker, showSaveFilePicker, showDirectoryPicker), in any
// window, view or frame: a module's files go through Tavora's dialogs (security.md, "The system's file picker"), and a
// page in the Browser panel gets only files you pick in a file input or drop on it. Set for the whole app rather than per view, so every page's process
// gets it, whichever view it was started for. The e2e tests fail when Chromium stops knowing the feature by this name.
app.commandLine.appendSwitch("disable-blink-features", "FileSystemAccessLocal");

app.setPath("userData", userData);
useCrashLog(userData);

// OLED panels don't use the RGB subpixel layout ClearType assumes, so small
// text gets colour fringes there. Chromium only takes this switch before the
// app is ready, so the setting is read straight from the saved library and a
// change applies on the next start.
const grayscaleText = readGrayscaleText(app.getPath("userData"));
if (grayscaleText) app.commandLine.appendSwitch("disable-lcd-text");

// Last line of defence for any webContents the host did not configure itself. WebRTC goes only through a proxy, so
// no UDP leaves a page the host forgot to lock (G4); the Browser panel sets its own policy after this.
app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  contents.on("will-attach-webview", (event) => event.preventDefault());
});
refuseClientCertificates(app);
// No page gets a Bluetooth, HID, serial or USB device, whichever session or view it is in.
refuseDevices(app, () => session.defaultSession);

// `pnpm dev` serves the host UI with hot reload and restarts Tavora when
// main code changes. Packaged builds always use the built files.
const devServer = !app.isPackaged ? process.env.TAVORA_DEV_SERVER : undefined;
// How the window comes back after the dev script restarts Tavora (background-window.ts).
const windowStart = devServer ? parseWindowStart(process.env.TAVORA_DEV_WINDOW) : undefined;
// Set once the dev script asked Tavora to quit: a start it cut short is no failure worth a message box.
let quitAsked = false;

// Quitting saves layouts and window bounds first (see window-all-closed).
// Under `pnpm dev` the dev script restarts Tavora, so it keeps hot reload.
// Tavora relaunches its own executable; nothing in the environment can name another one.
function restart(): void {
  if (devServer && process.send) {
    process.send("restart");
    return;
  }
  app.relaunch();
  app.quit();
}

const repoRoot = path.resolve(__dirname, "../../../..");
const dirList = (value: string) => value.split(path.delimiter).filter(Boolean);
const moduleDirs = !app.isPackaged && process.env.TAVORA_MODULE_DIRS
  ? dirList(process.env.TAVORA_MODULE_DIRS)
  : [app.isPackaged ? path.join(process.resourcesPath, "modules") : path.join(repoRoot, "examples")];
// Official modules (Notes, To-Dos) ship inside a packaged build and are
// loaded from the repo's modules/ folder in a dev run.
const repoModules=path.join(repoRoot,"modules");
const devOfficialModuleDirs=app.isPackaged?[]:readdirSync(repoModules,{withFileTypes:true})
  .filter(entry=>entry.isDirectory()&&existsSync(path.join(repoModules,entry.name,"tavora.module.json")))
  .map(entry=>path.join(repoModules,entry.name));
const officialModuleDirs = !app.isPackaged && process.env.TAVORA_OFFICIAL_MODULE_DIRS
  ? dirList(process.env.TAVORA_OFFICIAL_MODULE_DIRS)
  : app.isPackaged ? [path.join(process.resourcesPath, "official-modules")] : devOfficialModuleDirs;

// Themes work the same way: Tavora's own ship inside the app, and the
// user's own live in the themes folder of their data folder.
const officialThemeDirs = !app.isPackaged && process.env.TAVORA_OFFICIAL_THEME_DIRS
  ? dirList(process.env.TAVORA_OFFICIAL_THEME_DIRS)
  : [app.isPackaged ? path.join(process.resourcesPath, "official-themes") : path.join(repoRoot, "themes")];
const themeDirs = !app.isPackaged && process.env.TAVORA_THEME_DIRS ? dirList(process.env.TAVORA_THEME_DIRS) : [];
// Styles too, but only Tavora's own for now.
const officialStyleDirs = !app.isPackaged && process.env.TAVORA_OFFICIAL_STYLE_DIRS
  ? dirList(process.env.TAVORA_OFFICIAL_STYLE_DIRS)
  : [app.isPackaged ? path.join(process.resourcesPath, "official-styles") : path.join(repoRoot, "styles")];

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let host: Host | undefined;

  // The dev script asks Tavora to quit before restarting it; quit properly so unsaved layouts and window bounds
  // are written first, and say how the window looks, so the next start matches it. A rebuilt repo module only
  // reloads its panels.
  if (devServer) {
    process.on("message", (message: unknown) => {
      if (message === "quit") {
        quitAsked = true;
        // Quits once the answer is out, or the next start would not know.
        if (host && process.send) process.send({ window: host.windowLook() }, () => app.quit());
        else app.quit();
      } else if (typeof message === "object" && message !== null && "moduleBuilt" in message && typeof message.moduleBuilt === "string") {
        void host?.moduleBuilt(message.moduleBuilt).catch((error: unknown) => console.error("[tavora] reloading a rebuilt module failed", error));
      }
    });
    process.on("SIGTERM", () => app.quit());
  }

  // Windows Tavora drew over a game must never outlive Tavora: they go on every way out, before anything else waits.
  const closeOverlays = () => {
    try {
      host?.closeOverlayWindows();
    } catch (error) {
      console.error("[tavora] closing overlay windows failed", error);
    }
  };
  app.on("before-quit", closeOverlays);
  let quitting = false;
  app.on("before-quit", () => (quitting = true));
  app.on("will-quit", closeOverlays);
  // Quitting does not wait for saves that are still running: hold it once until everything is on disk. A save that
  // hangs may delay quitting by a few seconds, never stop it.
  let flushed = false;
  app.on("before-quit", (event) => {
    if (flushed || !host) return;
    event.preventDefault();
    flushed = true;
    const limit = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref());
    const quittingHost = host;
    void Promise.race([quittingHost.flush(), limit(5000)])
      .catch((error: unknown) => console.error("[tavora] saving on quit failed", error))
      // A missed daily backup, made now with the window already gone; it never holds quitting longer than its cap.
      .then(() => {
        if (!quittingHost.window.isDestroyed()) quittingHost.window.hide();
        return Promise.race([quittingHost.backupOnQuit(), limit(BACKUP_ON_QUIT_CAP_MS)]);
      })
      .catch((error: unknown) => console.error("[tavora] backup on quit failed", error))
      .finally(() => app.quit());
  });
  process.on("exit", closeOverlays);
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.on(signal, () => {
      closeOverlays();
      app.quit();
    });
  }

  // Starting Tavora again opens the one running, also from the tray.
  app.on("second-instance", () => host?.showWindow());

  // The GPU process or a helper went away (logs/crashes.log). The window and its panels draw again by themselves once
  // Chromium has a new GPU process; the panels are asked to, so none stays blank.
  app.on("child-process-gone", (_event, details) => {
    // Helpers Tavora ends itself while quitting are no trouble.
    if (quitting && details.reason === "killed") return;
    recordCrash({ type: details.type, reason: details.reason, exitCode: details.exitCode });
    if (details.type === "GPU" && details.reason !== "clean-exit") host?.redrawAfterGpuLoss();
  });

  app.on("window-all-closed", () => {
    void (host?.flush() ?? Promise.resolve()).finally(() => app.quit());
  });

  app
    .whenReady()
    .then(async () => {
      host = await Host.create({
        userData: app.getPath("userData"),
        // Pictures\Tavora, where the user can find them; a development run keeps its own. A run with its own data
        // folder (tests) keeps them in there.
        picturesFolder: !app.isPackaged && process.env.TAVORA_USER_DATA ? undefined : path.join(app.getPath("pictures"), app.isPackaged ? "Tavora" : "Tavora (dev)"),
        moduleDirs,
        officialModuleDirs,
        officialThemeDirs,
        themeDirs,
        officialStyleDirs,
        rendererDir: path.join(__dirname, "../renderer"),
        modulePreload: path.join(__dirname, "../preload/module.cjs"),
        hostPreload: path.join(__dirname, "../preload/host.cjs"),
        // The installer's .ico on Windows, so the taskbar gets every size; the 256 px PNG elsewhere.
        icon: path.join(__dirname, "../../assets", process.platform === "win32" ? "tavora.ico" : "icon-256.png"),
        devTools: !app.isPackaged && process.env.TAVORA_DEVTOOLS === "1",
        grayscaleText,
        restart,
        startInTray: process.argv.includes(START_IN_TRAY),
        // Only an installed Tavora writes Windows' startup list: a run from source would start electron.exe there.
        startEntry: app.isPackaged && process.platform === "win32" ? windowsStartEntry(app, process.execPath) : undefined,
        hidden: !app.isPackaged && process.env.TAVORA_HIDDEN === "1",
        // The installer starts Tavora with --updated after an update (unsafe-switches.ts).
        afterUpdate: process.argv.slice(1).some((arg) => arg.toLowerCase() === "--updated"),
        windowStart,
        moduleStorageLimit: !app.isPackaged && process.env.TAVORA_MODULE_STORAGE_LIMIT_MB ? Number(process.env.TAVORA_MODULE_STORAGE_LIMIT_MB) * 1024 * 1024 : undefined,
        // Tests only: network.fetch reaches these names on a local server over plain http; a packaged app never does.
        testNetworkHosts: !app.isPackaged && process.env.TAVORA_TEST_NETWORK_HOSTS ? parseTestHosts(process.env.TAVORA_TEST_NETWORK_HOSTS) : undefined,
        // Tests only: Claude's usage is asked from a local server; a packaged app always asks Anthropic.
        aiUsageUrl: !app.isPackaged && /^http:\/\/127\.0\.0\.1:\d+\//.test(process.env.TAVORA_TEST_AI_USAGE_URL ?? "") ? process.env.TAVORA_TEST_AI_USAGE_URL : undefined,
        // Tests only: Steam is taken to run this game, so a test sees a game running.
        testSteamAppId: !app.isPackaged && /^\d+$/.test(process.env.TAVORA_TEST_STEAM_APP ?? "") ? Number(process.env.TAVORA_TEST_STEAM_APP) : undefined,
        // Tests only: the games installed on this PC are these (a JSON list of launcher games), never the PC's own.
        testInstalled: !app.isPackaged && process.env.TAVORA_TEST_INSTALLED ? parseTestInstalled(process.env.TAVORA_TEST_INSTALLED) : undefined,
        // Tests only: a window the test opens in Tavora's process stands in for this workspace's game in front; never another program.
        testGameWindow: !app.isPackaged ? standInWorkspace(process.env.TAVORA_TEST_GAME_WINDOW) : undefined,
        systemLocale: !app.isPackaged ? process.env.TAVORA_LOCALE : undefined,
        systemTheme: !app.isPackaged && (process.env.TAVORA_SYSTEM_THEME === "dark" || process.env.TAVORA_SYSTEM_THEME === "light") ? process.env.TAVORA_SYSTEM_THEME : undefined,
        devServer,
        // A packaged app only ever talks to api.mytavora.app.
        apiUrl: !app.isPackaged ? process.env.TAVORA_API_URL : undefined,
        // A development run in its own desktop-dev folder: turning the cloud copy on there asks first, so the
        // installed app's copy isn't mixed with dev data by accident. Test runs (TAVORA_USER_DATA) don't ask.
        devData: !app.isPackaged && !process.env.TAVORA_USER_DATA,
        // Accounts are on for everyone since 0.16.4 (2026-10-16: testers try them in the installed app).
        accounts: true,
        // Development only: another account service, such as a local apps/api with TAVORA_TEST_INBOX_PORT (its codes show on that inbox page).
        accountUrl: !app.isPackaged ? process.env.TAVORA_ACCOUNT_URL : undefined,
        discordAuthorizeUrl: !app.isPackaged ? process.env.TAVORA_DISCORD_AUTHORIZE_URL : undefined,
        // Likewise, a packaged app only ever uses Steam's own icon address.
        steamIcons: !app.isPackaged ? process.env.TAVORA_STEAM_ICONS_URL : undefined,
        // And only ever the real Discord app and discord.com.
        discord:
          !app.isPackaged && process.env.TAVORA_DISCORD_IPC && process.env.TAVORA_DISCORD_TOKEN_URL
            ? { ipcPath: process.env.TAVORA_DISCORD_IPC, tokenUrl: process.env.TAVORA_DISCORD_TOKEN_URL }
            : undefined,
      });
    })
    .catch((error: unknown) => {
      if (quitAsked) return app.exit(0);
      reportStartupFailure(
        userData,
        "Something went wrong while Tavora was starting.",
        error instanceof Error ? (error.stack ?? error.message) : String(error),
        windowStart === "behind" || windowStart === "minimized",
        "startupFailure.message",
      );
      app.exit(1);
    });
}
