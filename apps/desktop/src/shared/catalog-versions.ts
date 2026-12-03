// What a catalog module's versions mean for the copy installed here (ModuleVersions.vue) and for its developer
// (Take back this version): which older version can be installed again, whether the installed one was taken back, and
// which version players get once the listed one is taken back. A service from before 2026-12 marks no version as
// installable or taken back, so then nothing here offers anything.
import type { CatalogVersionView } from "./host-api";
import { compareModuleVersions } from "./module-version";

export interface VersionRow extends CatalogVersionView {
  /** The version installed here. */
  installed: boolean;
  /** Install this version: an older version the catalog still hands out, for a copy that may go back. */
  canInstall: boolean;
}

/**
 * The page's version rows. `installed` is the version installed here (null: not installed); `goesBack` whether that copy
 * may go back to an older version: one installed from the catalog, never Tavora's own, a development folder or a zip
 * installed by hand.
 */
export function versionRows(versions: readonly CatalogVersionView[], installed: string | null, goesBack: boolean): VersionRow[] {
  return versions.map((item) => ({
    ...item,
    installed: item.version === installed,
    canInstall: goesBack && installed !== null && item.installable === true && !item.takenBack && compareModuleVersions(item.version, installed) < 0,
  }));
}

/**
 * When the installed version was taken back and the catalog serves another one now: the developer's reason (null
 * without one), for the page's "New version available". Null otherwise.
 */
export function takenBackNotice(versions: readonly CatalogVersionView[], installed: string | null, served: string): { reason: string | null } | null {
  if (installed === null || installed === served) return null;
  const mine = versions.find((item) => item.version === installed)?.takenBack;
  return mine ? { reason: mine.reason } : null;
}

/**
 * The version players get once `current` is taken back: the newest other version not taken back, when the catalog still
 * hands it out (else the catalog refuses the take-back). Null when that can't be said.
 */
export function versionAfterTakeBack(versions: readonly CatalogVersionView[], current: string): string | null {
  const next = versions.filter((item) => item.version !== current && !item.takenBack).sort((a, b) => compareModuleVersions(b.version, a.version))[0];
  return next?.installable ? next.version : null;
}
