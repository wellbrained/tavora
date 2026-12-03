import path from "node:path";
import { LibraryError } from "./library";

/**
 * What a program the user picks for a game (Game on this PC) must be: a program on a drive (an .exe), not one in
 * Windows' app folder (Game Pass), which Tavora can't look into.
 */

/** The locale key of what is wrong with this file, or null when it can stand for a game. */
export function gameProgramProblem(file: string): "error.gameProgram.notProgram" | "error.gameProgram.windowsApps" | null {
  const win = path.win32;
  const normal = win.normalize(file);
  if (!/^[A-Za-z]:\\/.test(normal) || win.extname(normal).toLowerCase() !== ".exe") return "error.gameProgram.notProgram";
  if (normal.toLowerCase().split("\\").includes("windowsapps")) return "error.gameProgram.windowsApps";
  return null;
}

/** The file as it is saved, or a friendly error (shown as the action's toast) when it can't stand for a game. */
export function checkGameProgram(file: string): string {
  const problem = gameProgramProblem(file);
  if (problem) throw new LibraryError(problem);
  return path.win32.normalize(file);
}
