// Where putting a cloud copy in place stands: one value, kept in its own file (copy-files.ts), written before any step
// that depends on it. Older Tavoras don't know the file, so it can't mislead them. Transitions are the pure stepSwap below.
import path from "node:path";
import { lookCopyFile, removeCopyFile, writeCopyFile } from "./copy-files";
import { DamagedFile, lookJson, type Looked } from "./file-look";
import { writeFileAtomic } from "./fsutil";
import type { PcParts } from "./cloud-copy-overlays";

export const COPY_STATUS_FILE = "cloud-copy-status.json";

/** What a swap needs to go on from any point, or to be taken back. */
export interface SwapPlan {
  /** The backup folder for what was here. */
  keepIn: string;
  /** The module files folder when it began: the library that names it may be the part that is moved away. */
  moduleFiles: string;
  /** This PC's own settings from before the swap (PC_SETTINGS). */
  own: Record<string, unknown> | null;
  /**
   * This PC's own parts of the overlay files from before the swap, by file name (cloud-copy-overlays.ts). Missing in a
   * plan of an older Tavora: then the copy's stay.
   */
  pcParts?: Record<string, PcParts | null>;
  /** Places the copy fills that held nothing before it: taking the swap back empties them again. */
  empty: string[];
  /**
   * Where the copy was kept when it began: a folder, or null for the service. Missing in a plan of 0.24.133 and older, and
   * in one made again from a backup: then it can't be told.
   */
  place?: string | null;
  /** The account signed in when it began, or null signed out; missing where `place` is. Both say where the copy was. */
  account?: string | null;
  /**
   * Places (by name in the copy) that an earlier copy of this swap surely put in, when its list was lost and a newer copy
   * came down: only there do files with that copy's content count as no one's work.
   */
  earlierIn?: string[];
}

/**
 * - `idle`: nothing is going on (no file).
 * - `chosen`: the user chose the staged copy; it goes in at the next start, and nothing goes up until it has.
 * - `swapping`: files are moving, or stopped halfway. The next start finishes.
 * - `undoing`: the user went back to this PC's data, or turned the copy off. The next start takes the swap back.
 * - `asking`: the user has to choose a side: data was `lost` here, or they `went-back` from a copy.
 * - `held`: in memory only. This start couldn't read or settle what is there, so it does nothing until the next. `open`
 *   when a swap may be half done or the user has to answer, which the dialog then asks; otherwise it is only a problem note.
 */
export type SwapStatus =
  | { phase: "idle" }
  | { phase: "chosen" }
  | { phase: "swapping"; plan: SwapPlan }
  | { phase: "undoing"; plan: SwapPlan }
  | { phase: "asking"; why: "lost" | "went-back"; files: string[] }
  | { phase: "held"; open: boolean };

export type SwapEvent =
  /** The user chose the staged copy. */
  | { type: "chosen" }
  /** The first file is about to move. */
  | { type: "begin"; plan: SwapPlan }
  /** The state says the copy is in. */
  | { type: "finished" }
  /** The user chose this PC's data during a swap. */
  | { type: "go-back" }
  /** The user chose the copy during a swap: it stays as it is. A swap being taken back finishes that first, then asks. */
  | { type: "try-again" }
  /** The swap was taken back. With the copy on, the question stands until it is answered. */
  | { type: "went-back"; copyOn: boolean }
  /** Data files are lost here. */
  | { type: "lost"; files: string[] }
  /** The chosen copy can't be used any more: the user chooses again. */
  | { type: "copy-gone" }
  /** The user answered the question. */
  | { type: "answered" }
  /** The copy is being forgotten on this PC. */
  | { type: "forgotten" };

export const SWAP_IDLE: SwapStatus = { phase: "idle" };

/** The next status; an event that doesn't apply leaves it as it is. */
export function stepSwap(status: SwapStatus, event: SwapEvent): SwapStatus {
  switch (event.type) {
    case "chosen":
      return status.phase === "idle" || status.phase === "asking" || status.phase === "chosen" ? { phase: "chosen" } : status;
    case "begin":
      return status.phase === "idle" || status.phase === "chosen" ? { phase: "swapping", plan: event.plan } : status;
    case "finished":
      return status.phase === "swapping" ? SWAP_IDLE : status;
    case "go-back":
      return status.phase === "swapping" || status.phase === "undoing" ? { phase: "undoing", plan: status.plan } : status;
    case "try-again":
      return status;
    case "went-back":
      if (status.phase !== "undoing") return status;
      return event.copyOn ? { phase: "asking", why: "went-back", files: [] } : SWAP_IDLE;
    case "lost":
      if (status.phase === "idle") return { phase: "asking", why: "lost", files: event.files };
      return status.phase === "asking" ? { phase: "asking", why: "lost", files: [...new Set([...status.files, ...event.files])] } : status;
    case "copy-gone":
      return status.phase === "chosen" ? { phase: "asking", why: "went-back", files: [] } : status;
    case "answered":
      return status.phase === "chosen" || status.phase === "asking" ? SWAP_IDLE : status;
    case "forgotten":
      if (status.phase === "swapping" || status.phase === "undoing") return { phase: "undoing", plan: status.plan };
      return status.phase === "held" ? status : SWAP_IDLE;
  }
}

function parsePlan(value: unknown, backups: string): SwapPlan | null {
  if (typeof value !== "object" || value === null) return null;
  const { keepIn, moduleFiles, own, pcParts, empty, place, account, earlierIn } = value as Record<string, unknown>;
  if (typeof keepIn !== "string" || path.dirname(keepIn) !== backups || typeof moduleFiles !== "string" || !path.isAbsolute(moduleFiles)) return null;
  if (!Array.isArray(empty) || !empty.every((item) => typeof item === "string")) return null;
  const plan: SwapPlan = { keepIn, moduleFiles, own: typeof own === "object" && own !== null && !Array.isArray(own) ? (own as Record<string, unknown>) : null, empty: empty as string[] };
  // A place that makes no sense is one that can't be told, not a damaged plan.
  if (place === null || (typeof place === "string" && path.isAbsolute(place))) plan.place = place;
  if (account === null || (typeof account === "string" && account.length > 0 && account.length <= 200)) plan.account = account;
  // Something odd here counts as none: then nothing is taken for an earlier copy's.
  if (Array.isArray(earlierIn) && earlierIn.every((name) => typeof name === "string")) plan.earlierIn = earlierIn as string[];
  // Something odd here counts as none too: the copy's parts stay then.
  if (typeof pcParts === "object" && pcParts !== null && !Array.isArray(pcParts)) {
    plan.pcParts = Object.fromEntries(Object.entries(pcParts).map(([name, parts]) => [name, typeof parts === "object" && parts !== null && !Array.isArray(parts) ? (parts as PcParts) : null]));
  }
  return plan;
}

/** The status a record holds; null for one that isn't one, and for a newer Tavora's, which this one can't follow. */
function parseStatus(saved: Record<string, unknown>, backups: string): SwapStatus | null {
  if (saved.v !== 1) return null;
  switch (saved.phase) {
    case "chosen":
      return { phase: "chosen" };
    case "swapping":
    case "undoing": {
      const plan = parsePlan(saved.plan, backups);
      return plan && { phase: saved.phase, plan };
    }
    case "asking":
      if ((saved.why !== "lost" && saved.why !== "went-back") || !Array.isArray(saved.files) || !saved.files.every((name) => typeof name === "string")) return null;
      return { phase: "asking", why: saved.why, files: saved.files as string[] };
    default:
      return null;
  }
}

/** The plan kept next to the staged copy: it says a swap began, also when the status can't be read. */
export async function lookSwapPlan(file: string, backups: string): Promise<Looked<SwapPlan>> {
  const looked = await lookJson(file);
  if (looked.status !== "present") return looked;
  const plan = parsePlan(looked.value, backups);
  return plan ? { status: "present", value: plan } : { status: "held", error: new DamagedFile(`${file} is damaged`) };
}

/**
 * The status on disk: no file is `idle`, and one that is busy or damaged is held (a damaged one stays, with a copy
 * aside; so does a newer Tavora's). `backups` is the folder a plan's backup must be in.
 */
export async function lookSwapStatus(file: string, backups: string): Promise<Looked<SwapStatus>> {
  const looked = await lookCopyFile(file, "status", (saved) => parseStatus(saved, backups));
  return looked.status === "missing" ? { status: "present", value: SWAP_IDLE } : looked;
}

/** Writes the status before anything goes on, at once and flushed; `idle` removes the file. Refused while it can't be read. */
export async function writeSwapStatus(file: string, status: SwapStatus): Promise<void> {
  if (status.phase === "held") throw new Error("a held status is never written");
  if (status.phase === "idle") return removeCopyFile(file, "status");
  return writeCopyFile(file, "status", status);
}

/** Writes JSON whole and on the disk (writeFileAtomic flushes it before the rename): the swap's plan, and the lost files' note. */
export function writeFlushed(file: string, value: unknown): Promise<void> {
  return writeFileAtomic(file, JSON.stringify(value));
}
