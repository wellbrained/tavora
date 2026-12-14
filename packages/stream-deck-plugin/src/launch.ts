// Starting Tavora from a key while it is closed. Elgato's app can't open a custom URL (`tavora://`), so the plugin starts
// the program the link file names: only an absolute path to an existing .exe, on its own, with nothing passed to it.
// A Tavora already running (with Stream Deck off) just comes to the front: it lets only one copy of itself run.
import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";

export async function canStart(app: string | null): Promise<boolean> {
  if (!app || !path.win32.isAbsolute(app) || path.win32.extname(app).toLowerCase() !== ".exe") return false;
  return stat(app).then(
    (info) => info.isFile(),
    () => false,
  );
}

/** Starts Tavora; false when there is no program to start. */
export async function startTavora(app: string | null, run: typeof spawn = spawn): Promise<boolean> {
  if (!(await canStart(app))) return false;
  const child = run(app!, [], { detached: true, stdio: "ignore", windowsHide: false });
  child.on("error", () => {});
  child.unref();
  return true;
}
