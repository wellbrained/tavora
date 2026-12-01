// What Tavora keeps about the files it organizes for one module (organize-host.ts): whether it does so automatically and
// since when, and which files it had already, so none is taken as new again. Kept per publisher and module, on this PC
// only (outside backups and cloud copies), and by Tavora, so it survives updates of the module and the grant being
// taken back. There is no undo (Nik, 2026-12-01: not for replays).
//
// A batch is saved whole before its first file moves, with each file's id and where it may go. So after a crash in
// between, each file is looked for by its id: where it was (it didn't move) or in one of those places (it did).
// Nothing is moved again for that.
import { randomBytes } from "node:crypto";
import path from "node:path";
import { BUILT_IN_FILE_RULES, isModuleId, isOwnerId, organizeRuleOf, parseOrganizeKey, type FileRules } from "@tavora/module-schema";
import { insidePath } from "./folder-access";
import type { FileId } from "./fsutil";
import { homeOf, type PlannedMove } from "./organize-files";
import { SAVED_FILES, SavedFile } from "./saved-file";

export const ORGANIZE_DIR = "organize";
/** How long a batch a crash left open is looked for again, while its folder can't be reached; then it is dropped. */
export const OPEN_BATCH_MS = 7 * 24 * 60 * 60 * 1000;
/** Most files kept as handled. Past that the oldest go, and everything up to them counts as not new. */
export const MAX_HANDLED = 5_000;

/** One file of a batch. `to` is where it went; null until it is known, or when it didn't move. */
export interface BatchFile extends PlannedMove {
  to: string[] | null;
}

/** Files organized together, by hand at one time or automatically: kept only until it is known where they went. */
export interface Batch {
  id: string;
  /** When (ms since 1970). */
  at: number;
  automatic: boolean;
  /** The folder as the manifest names it, and where it really was. */
  folder: string;
  base: string;
  /** Saved before the first file moved, and not finished yet: where its files are isn't known. */
  open: boolean;
  files: BatchFile[];
}

/** A file Tavora organized before, so it is never taken as a new one again. */
interface Handled {
  id: string;
  modifiedAt: number;
}

interface State {
  /** The organizeKeys Tavora organizes automatically, each with the time it was turned on. */
  automatic: Map<string, number>;
  handled: Handled[];
  batches: Batch[];
}

const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const record = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
/** Which file it is, as text. A volume's number may come with 32 or 64 bits: its low 32 always match (sameFileId). */
export const fileIdText = (id: FileId): string => `${BigInt.asUintN(32, id.dev)}:${BigInt.asUintN(64, id.ino)}`;

function readFileId(value: unknown): FileId | null {
  const match = typeof value === "string" ? /^(\d{1,10}):(\d{1,20})$/.exec(value) : null;
  return match ? { dev: BigInt(match[1]!), ino: BigInt(match[2]!) } : null;
}

/**
 * Whether `home` is a home of files of `type` (its rule's folders, at its end): by the rules in force or by the copy built
 * into Tavora, so a batch a crash left open is still settled when its type was taken out of the rules meanwhile.
 */
function isHomeOf(home: string[], type: string, rules: FileRules): boolean {
  return [rules, BUILT_IN_FILE_RULES].some((each) => organizeRuleOf(each, type) !== null && homeOf(home.concat("x"), type, each)?.length === home.length);
}

function readBatchFile(raw: unknown, rules: FileRules): BatchFile | null {
  const { from, home, folders, name, extension, id, modifiedAt, to } = record(raw);
  const fromParts = insidePath(from);
  const homeParts = insidePath(home);
  const toParts = to === null ? null : insidePath(to);
  const fileId = readFileId(id);
  if (!fromParts || !homeParts || !fileId || (to !== null && !toParts) || !isTime(modifiedAt)) return null;
  if (typeof name !== "string" || typeof extension !== "string" || !list(folders).every((folder) => typeof folder === "string")) return null;
  // Where it may go is inside the folder too, whatever the file says.
  const target = insidePath([...homeParts, ...(list(folders) as string[]), `${name}${extension}`].join("/"));
  if (!target || target.length !== homeParts.length + list(folders).length + 1) return null;
  // And it never leaves its home or becomes another kind of file, whatever the file says: a crash is settled by these.
  const type = extension.slice(1).toLowerCase();
  const below = (parts: readonly string[]) => parts.length > homeParts.length && homeParts.every((part, index) => part.toLowerCase() === parts[index]!.toLowerCase());
  const ofType = (parts: readonly string[]) => path.extname(parts.at(-1)!).toLowerCase() === extension.toLowerCase();
  if (!extension.startsWith(".") || !isHomeOf(homeParts, type, rules)) return null;
  if (!below(fromParts) || !ofType(fromParts) || (toParts && (!below(toParts) || !ofType(toParts)))) return null;
  return { from: fromParts, home: homeParts, folders: list(folders) as string[], name, extension, id: fileId, modifiedAt, to: toParts };
}

function readBatch(raw: unknown, rules: FileRules): Batch | null {
  const { id, at, automatic, folder, base, open, files } = record(raw);
  if (typeof id !== "string" || !/^[0-9a-f]{16}$/.test(id) || !isTime(at) || typeof folder !== "string" || typeof base !== "string" || !path.isAbsolute(base)) return null;
  const kept = list(files).map((file) => readBatchFile(file, rules)).filter((file) => file !== null);
  // Nothing of it could be read: nothing to settle.
  return kept.length > 0 ? { id, at, automatic: automatic === true, folder, base, open: open === true, files: kept } : null;
}

/** What a saved file holds, keeping only what is well-formed. */
function readState(saved: Record<string, unknown> | null, rules: FileRules): State {
  const automatic = new Map<string, number>();
  for (const [key, since] of Object.entries(record(saved?.automatic))) if (parseOrganizeKey(key) && isTime(since)) automatic.set(key, since);
  const handled = list(saved?.handled).flatMap((raw) => {
    const { id, modifiedAt } = record(raw);
    return readFileId(id) && isTime(modifiedAt) ? [{ id: id as string, modifiedAt }] : [];
  });
  // Only batches a crash left open; a finished one is in `handled` (one a development build kept is dropped).
  return { automatic, handled, batches: list(saved?.batches).map((batch) => readBatch(batch, rules)).filter((batch): batch is Batch => batch !== null && batch.open) };
}

const writeState = ({ automatic, handled, batches }: State) => ({
  automatic: Object.fromEntries(automatic),
  handled,
  batches: batches.map((batch) => ({
    ...batch,
    files: batch.files.map(({ from, home, folders, name, extension, id, modifiedAt, to }) => ({
      from: from.join("/"),
      home: home.join("/"),
      folders,
      name,
      extension,
      id: fileIdText(id),
      modifiedAt,
      to: to?.join("/") ?? null,
    })),
  })),
});

/**
 * Finds where the files of an unfinished batch are now, in their order: each one's new place, or null when it didn't
 * move (or is gone). "unknown" when the folder can't be looked at, such as on a drive that isn't there.
 */
export type FindMoved = (batch: Batch) => Promise<(string[] | null)[] | "unknown">;

export class OrganizeStore {
  private readonly file: SavedFile;
  private loaded: Promise<State> | undefined;
  /** Changes wait for each other, so each is saved whole, on top of the one before. */
  private chain: Promise<unknown> = Promise.resolve();
  /** Raised by forget(), so a change that started before it writes nothing. */
  private generation = 0;

  constructor(
    userData: string,
    owner: string,
    moduleId: string,
    private readonly findMoved: FindMoved,
    private readonly now: () => number = Date.now,
    /** The file rules in force, for which homes a batch a crash left open may name (the built-in copy's always count). */
    private readonly rules: () => FileRules = () => BUILT_IN_FILE_RULES,
  ) {
    if (!isOwnerId(owner) || !isModuleId(moduleId)) throw Error("Invalid organize scope");
    this.file = new SavedFile(path.join(userData, ORGANIZE_DIR, owner, moduleId, "organize.json"), SAVED_FILES.organize);
  }

  /** The module's data was deleted: what is in memory goes too, and the next call reads the file again (none). */
  forget(): void {
    this.generation++;
    this.loaded = undefined;
  }

  /** Read once, with batches a crash left open settled. A read that fails is tried again by the next call. */
  private state(): Promise<State> {
    this.loaded ??= this.load().catch((error: unknown) => {
      this.loaded = undefined;
      throw error;
    });
    return this.loaded;
  }

  private async load(): Promise<State> {
    const state = readState(await this.file.read(), this.rules());
    let settled = false;
    for (const batch of state.batches.filter((one) => one.open)) {
      const found = await this.findMoved(batch);
      // Stays open, so the next start looks again.
      if (found === "unknown") continue;
      batch.files.forEach((file, index) => (file.to = found[index] ?? null));
      this.settle(state, batch);
      settled = true;
    }
    if (settled) await this.file.write(writeState(state));
    return state;
  }

  /** A batch that is done: what moved is kept as handled, and the batch goes. */
  private settle(state: State, batch: Batch): void {
    state.batches = state.batches.filter((other) => other !== batch);
    batch.files = batch.files.filter((file) => file.to !== null);
    const known = new Set(state.handled.map((one) => one.id));
    for (const file of batch.files) if (!known.has(fileIdText(file.id))) state.handled.push({ id: fileIdText(file.id), modifiedAt: file.modifiedAt });
    this.trim(state);
  }

  /** Keeps `handled` to what can still be new, and to MAX_HANDLED: the oldest go, and nothing up to them is new again. */
  private trim(state: State): void {
    const earliest = Math.min(...state.automatic.values());
    state.handled = state.handled.filter((one) => one.modifiedAt >= earliest).sort((a, b) => b.modifiedAt - a.modifiedAt);
    const dropped = state.handled.splice(MAX_HANDLED);
    if (dropped.length === 0) return;
    const newest = dropped[0]!.modifiedAt + 1;
    for (const [key, since] of state.automatic) state.automatic.set(key, Math.max(since, newest));
  }

  /** Changes a copy and saves it; only then it counts, so what isn't saved never happened. */
  private change<T>(apply: (state: State) => T): Promise<T> {
    const run = this.chain.then(async () => {
      const generation = this.generation;
      const state = await this.state();
      const next: State = { automatic: new Map(state.automatic), handled: [...state.handled], batches: state.batches.map((batch) => ({ ...batch, files: [...batch.files] })) };
      const result = apply(next);
      next.batches = next.batches.filter((batch) => batch.at + OPEN_BATCH_MS > this.now());
      // The data was deleted meanwhile: nothing of it comes back.
      if (generation !== this.generation) throw new Error("The module's data was deleted.");
      await this.file.write(writeState(next));
      if (generation === this.generation) this.loaded = Promise.resolve(next);
      return result;
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** Since when Tavora organizes a key's new files automatically, or null when it doesn't. */
  async since(key: string): Promise<number | null> {
    return (await this.state()).automatic.get(key) ?? null;
  }

  /** The keys Tavora organizes automatically. */
  async automatic(): Promise<string[]> {
    return [...(await this.state()).automatic.keys()];
  }

  /** Turns automatic on (from now: what is there already isn't new) or off. On again while it is on changes nothing. */
  setAutomatic(key: string, on: boolean): Promise<void> {
    return this.change((state) => {
      if (!on) state.automatic.delete(key);
      else if (!state.automatic.has(key)) state.automatic.set(key, this.now());
      this.trim(state);
    });
  }

  /** Whether a file is new for a key: changed since automatic was turned on, and never organized before. */
  async isNew(key: string, file: Pick<PlannedMove, "id" | "modifiedAt">): Promise<boolean> {
    const { automatic, handled } = await this.state();
    const since = automatic.get(key);
    return since !== undefined && file.modifiedAt >= since && !handled.some((one) => one.id === fileIdText(file.id));
  }

  /** Saves a batch before its first file moves. When this fails, nothing may move. */
  begin(batch: Pick<Batch, "automatic" | "folder" | "base">, plans: readonly PlannedMove[]): Promise<string> {
    return this.change((state) => {
      const id = randomBytes(8).toString("hex");
      state.batches.push({ ...batch, id, at: this.now(), open: true, files: plans.map((plan) => ({ ...plan, to: null })) });
      return id;
    });
  }

  /** The batch is done: where each file of it that moved is now, by its file id. */
  finish(id: string, moved: ReadonlyMap<string, string[]>): Promise<void> {
    return this.change((state) => {
      const batch = state.batches.find((one) => one.id === id);
      if (!batch) return;
      batch.files = batch.files.map((file) => ({ ...file, to: moved.get(fileIdText(file.id)) ?? null }));
      this.settle(state, batch);
    });
  }

}
