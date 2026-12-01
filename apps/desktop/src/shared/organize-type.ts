// How the host UI names the file types Tavora organizes (module-schema ORGANIZE_TYPES) and the grant keys for them.
// The words are Tavora's own, never the module's. Written out here like folder-keys.ts: the host UI type-checks packages
// from their builds, which aren't there yet when CI type-checks (main/organize-type.test.ts checks it knows every type).

/** Each type as it is written in file names, and its name in the texts (`organize.<text>.…`). */
export const ORGANIZE_TYPE_NAMES: Readonly<Record<string, { extension: string; text: "replays" }>> = {
  sc2replay: { extension: ".SC2Replay", text: "replays" },
};

/** The texts for a type; the ones for any file when there are several types or one this Tavora doesn't know. */
export function organizeText(types: readonly string[]): "replays" | "files" {
  return types.length === 1 && Object.hasOwn(ORGANIZE_TYPE_NAMES, types[0]!) ? ORGANIZE_TYPE_NAMES[types[0]!]!.text : "files";
}

/** Types as the user knows them: ".SC2Replay". */
export function organizeExtensions(types: readonly string[]): string {
  return types.map((type) => (Object.hasOwn(ORGANIZE_TYPE_NAMES, type) ? ORGANIZE_TYPE_NAMES[type]!.extension : `.${type}`)).join(", ");
}

/** A grant key of permissions.organize (module-schema organizeKey) as the host UI shows it: the main process checks every one it gets. */
export interface OrganizeEntry {
  key: string;
  /** The path from the manifest, such as Documents/My Game. */
  path: string;
  types: string[];
}

export function organizeEntries(keys: readonly string[] | undefined): OrganizeEntry[] {
  return (keys ?? []).flatMap((key) => {
    const [path, types, ...rest] = key.split("|");
    return path && types && rest.length === 0 ? [{ key, path, types: types.split(",") }] : [];
  });
}
