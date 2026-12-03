import path from "node:path";
import type { StartWithWindows } from "../shared/host-api";

/**
 * Settings > General, "Start with Windows": Tavora's entry in Windows' list of programs that start when you sign in
 * (HKCU\...\Run, the list Task Manager's Startup apps shows). The entry itself is the only record: nothing is saved
 * in the library, so an entry switched off in Task Manager reads as off here too. Started from it "in the tray",
 * Tavora gets START_IN_TRAY and opens no window (index.ts).
 */

/** The switch the entry adds when Tavora should start in the tray (unsafe-switches.ts takes it). */
export const START_IN_TRAY = "--start-in-tray";
/** The entry's name in the Run key; the uninstaller removes it by this name (build/installer.nsh). */
export const ENTRY_NAME = "Tavora";

/** One entry of Electron's `launchItems`. */
export interface LaunchItem {
  name: string;
  path: string;
  args: string[];
  enabled: boolean;
}

/** What a Run entry says: off without an enabled entry for this program, else in the tray or with the window. */
export function modeOf(items: readonly LaunchItem[], exe: string): StartWithWindows {
  const own = items.find((item) => item.enabled && path.win32.normalize(item.path).toLowerCase() === path.win32.normalize(exe).toLowerCase());
  if (!own) return "off";
  return own.args.includes(START_IN_TRAY) ? "tray" : "window";
}

/** The part of Electron's `app` this uses. */
export interface LoginItemApp {
  getLoginItemSettings(options?: { path?: string; args?: string[] }): { launchItems: LaunchItem[] };
  setLoginItemSettings(settings: { openAtLogin: boolean; path?: string; args?: string[]; enabled?: boolean; name?: string }): void;
}

export interface StartEntry {
  get(): StartWithWindows;
  set(mode: StartWithWindows): void;
}

/** The real entry, for an installed Tavora on Windows. */
export function windowsStartEntry(app: LoginItemApp, exe: string): StartEntry {
  return {
    get: () => {
      try {
        return modeOf(app.getLoginItemSettings({ path: exe }).launchItems ?? [], exe);
      } catch {
        return "off";
      }
    },
    set: (mode) => {
      if (mode === "off") app.setLoginItemSettings({ openAtLogin: false, path: exe, name: ENTRY_NAME });
      else app.setLoginItemSettings({ openAtLogin: true, path: exe, args: mode === "tray" ? [START_IN_TRAY] : [], enabled: true, name: ENTRY_NAME });
    },
  };
}

/** A run from source (or a test) never writes Windows' list: it would start electron.exe at sign-in. The choice lives for this run only. */
export function memoryStartEntry(): StartEntry {
  let mode: StartWithWindows = "off";
  return { get: () => mode, set: (next) => void (mode = next) };
}
