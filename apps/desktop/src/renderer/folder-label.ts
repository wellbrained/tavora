// How the host UI names a folder of permissions.folders: its root as the system calls it in the app's language, then
// the folders below it, with the separator of this PC ("Documents\My Game" on Windows).
import type { MessageKey } from "../shared/i18n";
import { folderView, type FolderView } from "../shared/folder-keys";
import { t } from "./i18n";

export const separator = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent) ? "\\" : "/";

export function folderLabel(folder: FolderView | string): string {
  const view = typeof folder === "string" ? folderView(folder) : folder;
  if (!view) return "";
  if (!view.root) return view.path;
  if (view.game !== null) return t("folders.game", { game: view.game });
  return [t(`folders.root.${view.root}` as MessageKey), ...view.names].join(separator);
}

/** The same for a path as the manifest names it, such as Documents/My Game. */
export const folderPathLabel = (path: string): string => folderLabel(`${path}||`) || path;

/** The folders of a list of grant keys, leaving out any that can't be one. */
export function foldersOf(keys: readonly string[]): FolderView[] {
  return keys.map(folderView).filter((view): view is FolderView => view !== null);
}

/**
 * Where a folder the user chooses is, as the folder step shows it: for Steam's cloud saves the way through Steam's own
 * folder, with the account as a placeholder (Steam\userdata\<your Steam account>\892970\remote); others as folderLabel.
 */
export function choosePlaceLabel(view: FolderView): string {
  if (view.root !== "Steam cloud") return folderLabel(view);
  const [app, ...below] = view.names;
  return ["Steam", "userdata", t("grant.folderStep.account"), app ?? "", "remote", ...below].join(separator);
}
