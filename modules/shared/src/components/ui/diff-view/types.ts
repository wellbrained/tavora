/**
 * One line of a file's changes: kept (` `), taken out (`-`) or added (`+`), with its number in the old file and in the
 * new one (null on the side it isn't on). `secrets`: where secret values are in `text` (from, to), sorted and apart, each
 * shown as •••• until the user presses Show.
 */
export interface DiffLine {
  kind: " " | "-" | "+"
  old: number | null
  new: number | null
  text: string
  secrets?: [number, number][]
}

/** A line, or a run of `gap` unchanged lines left out. */
export type DiffRow = DiffLine | { gap: number }
