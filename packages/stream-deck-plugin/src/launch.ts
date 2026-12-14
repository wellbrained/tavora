// Starting Tavora from a key while it is closed. Elgato's app can't open a custom URL (`tavora://`), so the plugin starts
// the program the link file names: only an absolute path to an existing .exe, on its own, with nothing passed to it.
// A Tavora already running (with Stream Deck off) just comes to the front: it lets only one copy of itself run.
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";

export async function canStart(app: string | null): Promise<boolean> {
  // A drive path only: no network share (\\server\…), no device path (\\?\…).
  if (!app || !/^[A-Za-z]:[\\/]/.test(app) || path.win32.extname(app).toLowerCase() !== ".exe") return false;
  return stat(app).then(
    (info) => info.isFile(),
    () => false,
  );
}

/** Starts Tavora; false when there is no program to start. */
export async function startTavora(app: string | null, run: typeof spawn = spawn): Promise<boolean> {
  if (!(await canStart(app))) return false;
  // Started in its own folder, so it doesn't hold the plugin's folder (an update of the plugin couldn't replace it).
  const child = run(app!, [], { cwd: path.win32.dirname(app!), detached: true, stdio: "ignore", windowsHide: false });
  child.on("error", () => {});
  child.unref();
  return true;
}
