/**
 * Renames a file to a name that must be free, in one step: it never replaces a file, also not one another program puts
 * there at the same moment. Node's rename replaces what is there, and looking first leaves a gap, so on Windows this
 * asks the system itself (MoveFileExW without its replace and copy flags: a taken name and another drive both fail).
 * The file keeps its id and its modified time. Elsewhere (tests, development on a Mac) a second name for the file that
 * fails when taken comes first, then the old name goes.
 */
import { link, unlink } from "node:fs/promises";
import path from "node:path";

/** `taken`: something has that name. `held`: another program uses the file. `missing`: the file or the folder is gone. */
/** `held`: another program uses the file, so it may work in a moment. `denied`: Windows refuses it (rights, Controlled Folder Access, a folder of that name), which waiting won't change. */
export type RenameResult = "done" | "taken" | "held" | "denied" | "missing" | "other-drive";

interface Kernel32 {
  move: (from: string, to: string, flags: number) => number;
  lastError: () => number;
}

let kernel32: Kernel32 | undefined;
function loadKernel32(): Kernel32 {
  if (kernel32) return kernel32;
  // Outside the bundle (scripts/targets.mjs): koffi loads a native file next to it in node_modules.
  const koffi = require("koffi") as typeof import("koffi");
  const library = koffi.load("kernel32.dll");
  return (kernel32 = {
    move: library.func("int32_t __stdcall MoveFileExW(str16 from, str16 to, uint32_t flags)"),
    lastError: library.func("uint32_t __stdcall GetLastError()"),
  });
}

/** Windows' error codes for a rename that didn't happen. Any other is an error of its own. */
const WINDOWS_RESULTS: Readonly<Record<number, RenameResult>> = {
  2: "missing", // ERROR_FILE_NOT_FOUND
  3: "missing", // ERROR_PATH_NOT_FOUND
  5: "denied", // ERROR_ACCESS_DENIED: also a file being deleted or opened without sharing, or a folder of that name
  17: "other-drive", // ERROR_NOT_SAME_DEVICE
  32: "held", // ERROR_SHARING_VIOLATION
  33: "held", // ERROR_LOCK_VIOLATION
  80: "taken", // ERROR_FILE_EXISTS
  183: "taken", // ERROR_ALREADY_EXISTS
};

const OTHER_RESULTS: Readonly<Record<string, RenameResult>> = { EEXIST: "taken", ENOENT: "missing", ENOTDIR: "missing", EXDEV: "other-drive", EBUSY: "held", EPERM: "denied", EACCES: "denied" };

export async function renameNew(from: string, to: string): Promise<RenameResult> {
  if (process.platform === "win32") {
    const windows = loadKernel32();
    // Namespaced (\\?\), so a path over 260 characters works and Windows takes the name as it is.
    // BOOL: any value but 0 is success, so it is read as a number (koffi's bool reads only the lowest bit).
    if (windows.move(path.toNamespacedPath(from), path.toNamespacedPath(to), 0) !== 0) return "done";
    const code = windows.lastError();
    const result = WINDOWS_RESULTS[code];
    if (!result) throw new Error(`renaming a file failed with Windows error ${code}`);
    return result;
  }
  try {
    await link(from, to);
  } catch (error) {
    const result = OTHER_RESULTS[(error as NodeJS.ErrnoException).code ?? ""];
    if (!result) throw error;
    return result;
  }
  await unlink(from);
  return "done";
}
