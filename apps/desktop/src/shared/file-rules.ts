// What the host UI needs of the file rules in force (module-schema FileRules, main/safety-lists.ts fileRules): which types
// Tavora saves, and which it organizes where. A grant names what the manifest asks; what the rules no longer allow is
// left out of what Tavora shows, as it would do nothing. Written out here like organize-type.ts: the host UI type-checks
// packages from their builds, which aren't there yet when CI type-checks.

export interface FileRulesView {
  /** Types modules may save (lowercase, without the dot). */
  save: string[];
  /** Types Tavora organizes, each with the roots of FOLDER_ROOTS it may do it in. */
  organize: { type: string; roots: string[] }[];
}

/** The type a save pattern ends in, lowercase (module-schema savePatternType): what follows the file name's last dot. */
function patternType(pattern: string): string {
  const name = pattern.split("/").at(-1) ?? "";
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

/**
 * The save patterns the rules allow; all of them without rules (an older main process) or for a module from a
 * development folder, which keeps to the hard limits only.
 */
export function allowedSaves(patterns: readonly string[], rules: FileRulesView | undefined, development: boolean): string[] {
  if (!rules || development) return [...patterns];
  return patterns.filter((pattern) => rules.save.includes(patternType(pattern)));
}

/** The types of an organize entry the rules allow in its folder (`path`, starting at its root); all of them without rules. */
export function allowedOrganizeTypes(entry: { path: string; types: readonly string[] }, rules: FileRulesView | undefined): string[] {
  if (!rules) return [...entry.types];
  return entry.types.filter((type) => rules.organize.some((rule) => rule.type === type && rule.roots.some((root) => entry.path.startsWith(`${root}/`))));
}
