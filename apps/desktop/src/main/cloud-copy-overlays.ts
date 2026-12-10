// The overlay files in the cloud copy (decided 2026-12-10): the hotkeys (hotkeys.ts), the game overlay setups
// (game-overlays.ts) and the stream overlay links with their tokens (overlays.ts). They sync everywhere, except what
// each PC has of its own: what game-overlays.json knows about this PC alone (the game window sizes it has seen, and
// whether the exclusive full screen hint was shown) stays on each PC, as library.json's PC_SETTINGS do; what modules
// publish to a link is in overlay-states.json, which the copy leaves out (Nik, 2026-12-10), so a publish never makes a
// change to send. An older Tavora's overlays.json still holds it in each link's `state`: it counts as nothing here.
//
// In the copy they travel inside the module-data folder, under a name no module owner can have (CARRIED_DIR), because
// every Tavora since 1.0 refuses a copy whose list names a file outside its own places (safeCopyPath). An older Tavora
// so keeps them in its module-data folder, which nothing of it reads or cleans up there (only owner and module folders
// are), and sends them back unchanged with its next upload. This Tavora keeps them where they always were, in the data
// folder, and translates the path at the copy's list only (cloud-copy.ts `carried`). On a PC that ran an older Tavora
// with the copy on, the copies it carried are still in module-data/$tavora; settleCarried (cloud-copy-sync.ts) puts
// them to rest at the first start.
import { MORE_DATA_FILES } from "./backup";
import { isRecord } from "../shared/is-record";

/** The folder in the copy's module-data that carries them. No owner id starts with `$` (isOwnerId), so no module's data is ever there. */
export const CARRIED_DIR = "$tavora";

/** The files the copy carries this way, by their names in the data folder. */
export const CARRIED_FILES: readonly string[] = MORE_DATA_FILES;

/** Where one of them is in the copy (and where an older Tavora keeps it, under its data folder). */
export const carriedPath = (name: string): string => `module-data/${CARRIED_DIR}/${name}`;

const nonEmptyList = (value: unknown): boolean => Array.isArray(value) && value.length > 0;

/**
 * Whether a file holds nothing the user made: no hotkey, no overlay link, no overlay or panel in any setup. A PC that
 * never synced such a file isn't asked which side to keep for it (it is only a game window size or a setting); one that
 * holds something is, as for any other change. A file that isn't one of these counts as holding something.
 */
export function holdsNothing(name: string, saved: Record<string, unknown>): boolean {
  switch (name) {
    case "hotkeys.json":
      return !nonEmptyList(saved.hotkeys);
    case "overlays.json":
      return !nonEmptyList(saved.links);
    case "game-overlays.json": {
      // Versions 4 and before kept the items at the top; version 5 in setups.
      if (nonEmptyList(saved.overlays) || nonEmptyList(saved.panels)) return false;
      const setups = Array.isArray(saved.setups) ? saved.setups : [];
      return setups.every((setup) => !isRecord(setup) || (!nonEmptyList(setup.overlays) && !nonEmptyList(setup.panels)));
    }
    default:
      return false;
  }
}

/** What a file keeps of this PC alone: game-overlays.json's seen window sizes and its hint. Null for any other file. */
export interface PcParts {
  seen?: unknown;
  exclusiveHintShown?: unknown;
}

/** The parts of this PC alone in one of these files as saved (null when it has none, or isn't there). */
export function pcPartsOf(name: string, saved: Record<string, unknown> | null): PcParts | null {
  if (name !== "game-overlays.json" || !saved) return null;
  const layout = isRecord(saved.layout) ? saved.layout : {};
  return {
    ...(layout.seen !== undefined ? { seen: layout.seen } : {}),
    ...(saved.exclusiveHintShown !== undefined ? { exclusiveHintShown: saved.exclusiveHintShown } : {}),
  };
}

/** A value as text with its keys in order, so two saves of the same data read the same however they were written. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Whether two saves of one of these files hold the same, leaving out the parts of each PC alone, and what an older
 * Tavora kept of a link's live values in overlays.json.
 */
export function sameData(name: string, a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const strip = (saved: Record<string, unknown>) => {
    const copy = structuredClone(saved);
    putPcParts(name, copy, null);
    if (name === "overlays.json" && Array.isArray(copy.links)) for (const link of copy.links) if (isRecord(link)) delete link.state;
    return canonical(copy);
  };
  return strip(a) === strip(b);
}

/** The files that have parts of this PC alone. */
export const FILES_WITH_PC_PARTS: readonly string[] = ["game-overlays.json"];

/**
 * Puts this PC's own parts (`own`, as pcPartsOf read them before) into a file a copy brought; what this PC didn't have
 * goes. True when anything changed.
 */
export function putPcParts(name: string, taken: Record<string, unknown>, own: PcParts | null): boolean {
  if (name !== "game-overlays.json") return false;
  let changed = false;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const layout = isRecord(taken.layout) ? taken.layout : null;
  if (!same(layout?.seen, own?.seen)) {
    if (own?.seen === undefined) {
      if (layout) delete layout.seen;
    } else if (layout) layout.seen = own.seen;
    else taken.layout = { seen: own.seen };
    changed = true;
  }
  if (!same(taken.exclusiveHintShown, own?.exclusiveHintShown)) {
    if (own?.exclusiveHintShown === undefined) delete taken.exclusiveHintShown;
    else taken.exclusiveHintShown = own.exclusiveHintShown;
    changed = true;
  }
  return changed;
}
