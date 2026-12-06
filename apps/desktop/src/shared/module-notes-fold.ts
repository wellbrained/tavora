// Patch notes that say only "Small changes behind the scenes." come from a kit or SDK update reaching a module, not from
// a change the user can see. They don't make a module's notes New, and a run of them shows as one line.

/** One version of a module's patch notes, as its changelog file says. */
export interface NotesEntry {
  version: string;
  date?: string;
  notes: string[];
}

/** What such an entry says, without its full stop. */
const BEHIND_THE_SCENES = "small changes behind the scenes";

/** Whether an entry says nothing but Small changes behind the scenes. */
export function isBehindTheScenes(entry: NotesEntry): boolean {
  return entry.notes.length > 0 && entry.notes.every((note) => note.trim().replace(/\.$/, "").toLowerCase() === BEHIND_THE_SCENES);
}

/** A line of the patch notes: a version with its notes, or a run of behind-the-scenes versions folded into one. */
export type NotesLine<Entry extends NotesEntry = NotesEntry> =
  | { kind: "entry"; entry: Entry }
  | { kind: "quiet"; newest: string; oldest: string; versions: string[] };

/** Folds each run of behind-the-scenes entries into one line, keeping the order they come in (newest first). */
export function foldNotes<Entry extends NotesEntry>(entries: readonly Entry[]): NotesLine<Entry>[] {
  const lines: NotesLine<Entry>[] = [];
  for (const entry of entries) {
    const last = lines.at(-1);
    if (!isBehindTheScenes(entry)) lines.push({ kind: "entry", entry });
    else if (last?.kind === "quiet") {
      last.oldest = entry.version;
      last.versions.push(entry.version);
    } else lines.push({ kind: "quiet", newest: entry.version, oldest: entry.version, versions: [entry.version] });
  }
  return lines;
}
