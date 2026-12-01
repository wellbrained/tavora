// A folder of permissions.folders as the host UI shows it, from its grant key (module-schema folderKey: the path, the
// extensions it may read, those it may only see by name and, when there are any, the names and patterns of files it may read,
// joined by "|", and, when it may ask to save any, where: the fifth part). The main process checks every key it
// gets; this only splits one for showing.

/**
 * Key and certificate files: never read from a folder, at most seen by name, wherever they are. Tavora's own key files
 * are .pem; a module has no use for a private key. Written out here like FOLDER_ROOT_NAMES (module-schema KEY_EXTENSIONS;
 * folder-access.test.ts checks they match).
 */
export const KEY_EXTENSIONS: readonly string[] = ["pem", "key", "p12", "pfx", "ppk"];

/**
 * Where a folder may start (module-schema FOLDER_ROOTS). Written out here: the host UI type-checks packages from their
 * builds, which aren't there yet when CI type-checks. A root may have two parts (AppData/LocalLow).
 */
export const FOLDER_ROOT_NAMES: readonly string[] = ["Documents", "Saved Games", "AppData/LocalLow", "AppData/Local", "AppData/Roaming", "Steam cloud", "Game"];

export interface FolderView {
  key: string;
  /** The path from the manifest, such as Documents/My Game. */
  path: string;
  /**
   * The root (one of FOLDER_ROOT_NAMES) and the folders below it. An empty root when the path starts
   * at none this Tavora knows: then `names` is empty and the UI shows `path` as it is, so a folder is never left out.
   */
  root: string;
  names: string[];
  /** Extensions it may read, and those it may only see by name (key files asked for in read go here: they are never read). */
  read: string[];
  nameOnly: string[];
  /** Exact names of files it may read too. */
  files: string[];
  /** Patterns with `*` for files without an extension it may read too; none when `anyFile` is true, which covers them. */
  patterns: string[];
  /** Whether it may read every file without an extension (the pattern `*` alone). */
  anyFile: boolean;
  /** Whether the user confirms it in the folder dialog (module-schema isConfirmedFolder). */
  confirmed: boolean;
  /** The Steam app id a folder in Steam's cloud saves is for, else null. */
  steamAppId: number | null;
  /** The game a game's install folder (`Game/<game>`) is for, else null. Its `files` are paths inside it (`paths`). */
  game: string | null;
  /** The paths inside a game's install folder it may read, with `*`, `#` and `**` (module-schema isInstallFilePath). */
  paths: string[];
  /** Where it may ask Tavora to save files, as paths inside the folder with `*` (module-schema isSavePattern); every save asks. */
  save: string[];
}

export function folderView(key: string): FolderView | null {
  const parts = key.split("|");
  if (parts.length < 3 || parts.length > 5 || !parts[0]) return null;
  const path = parts[0];
  const root = FOLDER_ROOT_NAMES.find((item) => path.startsWith(`${item}/`)) ?? "";
  const names = root ? path.slice(root.length + 1).split("/") : [];
  const list = (text: string) => (text ? text.split(",") : []);
  const files = list(parts[3] ?? "");
  const game = root === "Game" ? (names[0] ?? null) : null;
  const anyFile = game === null && files.includes("*");
  const asked = list(parts[1]!);
  const isKey = (extension: string) => KEY_EXTENSIONS.includes(extension);
  return {
    key,
    path,
    root,
    names,
    read: asked.filter((extension) => !isKey(extension)),
    nameOnly: [...list(parts[2]!), ...asked.filter(isKey)],
    files: game === null ? files.filter((file) => !file.includes("*")) : [],
    patterns: anyFile || game !== null ? [] : files.filter((file) => file.includes("*")),
    anyFile,
    confirmed: root === "AppData/Local" || root === "AppData/Roaming" || root === "Steam cloud" || root === "Game",
    steamAppId: root === "Steam cloud" ? Number(names[0]) : null,
    game,
    paths: game === null ? [] : files,
    save: game === null ? list(parts[4] ?? "") : [],
  };
}

/**
 * A manifest path as the folder dialog can name it: for Steam's cloud saves, where the game's folder is in Steam's
 * own, with … for the account (the user picks one). Others stay as they are.
 */
export function folderPlace(path: string): string {
  const [root, app, ...below] = path.split("/");
  if (root === "Game") return app ?? path;
  return root === "Steam cloud" ? ["Steam", "userdata", "…", app, "remote", ...below].join("/") : path;
}

/** Extensions as the user knows them: ".sav, .txt". */
export function extensionList(extensions: readonly string[]): string {
  return extensions.map((extension) => `.${extension}`).join(", ");
}
