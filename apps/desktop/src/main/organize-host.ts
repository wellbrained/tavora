// Organizing files for one module, as Tavora serves it to the module's pages (manifest permissions.organize): the grant
// and the user's answers, around the moves (organize-files.ts) and what is kept about them (organize-store.ts).
//
// - By hand: the user sees every old and new name and folder in Tavora's own dialog, and nothing moves before their yes.
// - Automatically: only once the user turned it on in Tavora's own question, and only files that are new since then.
// - Undo: for 7 days, from the module or Settings, also after the grant was taken back.
// Every call asks the grant again, and so does every file right before it moves.
import { stat } from "node:fs/promises";
import { organizeKey, type FolderAccess, type OrganizeAccess } from "@tavora/module-schema";
import { MAX_ORGANIZE_FILES, type OrganizeBatch, type OrganizeFile, type OrganizeResult, type OrganizeSkip, type OrganizeState, type OrganizeUndoResult } from "@tavora/sdk/protocol";
import { HostError } from "./errors";
import { grantedFolder } from "./folder-access";
import { isFileAt, isOrganizeItem, MAX_NUMBER, moveBack, moveFile, planMove, targetOf, type PlannedMove } from "./organize-files";
import { fileIdText, type FindMoved, type OrganizeStore } from "./organize-store";

/** One file as Tavora's questions show it: where it is below its home, and the folders and name it gets. */
export interface OrganizeShownFile {
  from: string;
  folder: string[];
  name: string;
}

/** What Tavora shows before files move. `type`: the files' type, or "" for several. */
export interface OrganizeQuestion {
  type: string;
  files: OrganizeShownFile[];
}

/** What Tavora shows before it does so automatically, with an example when there is one. */
export interface AutomaticQuestion {
  type: string;
  automatic: true;
  example: OrganizeShownFile | null;
}

export interface OrganizeHostOptions {
  store: OrganizeStore;
  /** The module's permissions, as installed now. */
  asks(): { folders?: readonly FolderAccess[]; organize?: readonly OrganizeAccess[] };
  /** The grant keys the user allowed and the module still asks for (grants.ts), asked on every call and before every file. */
  allowed(): { folders: readonly string[]; organize?: readonly string[] };
  /** When the module could last start to use an organize key (grants.ts organizeSince), or null when it may not now. */
  grantedSince(key: string): number | null;
  /** Where a granted folder really is, or null when it isn't there (findFolder). */
  find(entry: FolderAccess): Promise<string | null>;
  /** Whether a folder files were organized in is still that folder, and one Tavora may touch. */
  usable(base: string): Promise<boolean>;
  /** Tavora's own dialog with every file that would move. */
  confirm(question: OrganizeQuestion): Promise<boolean>;
  /** Tavora's own question to turn automatic on. */
  confirmAutomatic(question: AutomaticQuestion): Promise<boolean>;
  /** Files moved, or automatic changed: the module's pages and Settings look again. */
  changed(): void;
}

/** The moves in each folder, by its real path, one at a time, whichever module asks. */
const lines = new Map<string, Promise<unknown>>();
function inTurn<T>(base: string, task: () => Promise<T>): Promise<T> {
  const key = process.platform === "win32" ? base.toLowerCase() : base;
  const run = (lines.get(key) ?? Promise.resolve()).catch(() => undefined).then(task);
  lines.set(key, run);
  const done = () => void (lines.get(key) === run && lines.delete(key));
  run.then(done, done);
  return run;
}

/** Each module's planning, one at a time across its panels: checking 2,000 files takes many disk calls. */
const planning = new WeakMap<OrganizeStore, Promise<unknown>>();
function planInTurn<T>(store: OrganizeStore, task: () => Promise<T>): Promise<T> {
  const run = (planning.get(store) ?? Promise.resolve()).catch(() => undefined).then(task);
  planning.set(store, run);
  return run;
}

/** Where the files of a batch that a crash left open are: each where it was, so it didn't move, or in one of the places it may have gone. */
export const findMoved: FindMoved = async ({ base, files }) => {
  const there = async () => (await stat(base).catch(() => null))?.isDirectory() === true;
  if (!(await there())) return "unknown";
  const found: (string[] | null)[] = [];
  for (const file of files) found.push(await findFile(base, file));
  // A drive that went away meanwhile makes files look gone.
  return (await there()) ? found : "unknown";
};

async function findFile(base: string, file: PlannedMove): Promise<string[] | null> {
  if (await isFileAt(base, file.from, file.id)) return null;
  for (let number = 1; number <= MAX_NUMBER; number++) {
    const to = targetOf(file, number);
    if (await isFileAt(base, to, file.id)) return to;
  }
  return null;
}

export class OrganizeHost {
  constructor(private readonly options: OrganizeHostOptions) {}

  /** The entries of a folder the module may organize now, or null. */
  private entries(folder: unknown): { read: FolderAccess; organize: OrganizeAccess; key: string } | null {
    const asks = this.options.asks();
    const allowed = this.options.allowed();
    const read = grantedFolder(asks.folders, new Set(allowed.folders), folder);
    const organize = read ? asks.organize?.find((entry) => entry.path === read.path) : undefined;
    const key = organize ? organizeKey(organize) : "";
    return read && organize && allowed.organize?.includes(key) ? { read, organize, key } : null;
  }

  private need(folder: unknown) {
    const entries = this.entries(folder);
    if (!entries) throw new HostError("PERMISSION_DENIED", "This module may not organize files in this folder.", { capability: "organize" });
    return entries;
  }

  /**
   * Whether Tavora organizes a key's new files automatically: turned on after the module could last start to use it.
   * One that was on before (the grant was gone meanwhile) is off now, and stays off until the user turns it on again.
   */
  private async automaticOn(key: string): Promise<boolean> {
    const since = await this.options.store.since(key);
    if (since === null) return false;
    const granted = this.options.grantedSince(key);
    if (granted !== null && since >= granted) return true;
    if (granted !== null) {
      await this.options.store.setAutomatic(key, false);
      this.options.changed();
    }
    return false;
  }

  private async base(read: FolderAccess): Promise<string> {
    const base = await this.options.find(read);
    if (!base) throw new HostError("BAD_REQUEST", "Can't find this folder. Show Tavora where it is.");
    return base;
  }

  async state(folder: unknown): Promise<OrganizeState> {
    const entries = this.entries(folder);
    const batches = typeof folder === "string" ? (await this.history()).filter((batch) => batch.folder === folder) : [];
    return { allowed: entries !== null, automatic: entries !== null && (await this.automaticOn(entries.key)), undo: batches.map(({ folder: _folder, ...view }) => view) };
  }

  /** What can be undone, newest first, whatever the module may do now. */
  history(): Promise<(OrganizeBatch & { folder: string })[]> {
    return this.options.store.views();
  }

  /** After a click: shows the user every file that would move, and moves them after their yes. Null: they said no. */
  async organize(folder: unknown, items: unknown): Promise<OrganizeResult[] | null> {
    const wanted = readItems(items);
    const { read, organize, key } = this.need(folder);
    const base = await this.base(read);
    const { plans, results } = await this.plan(base, wanted, read, organize);
    if (plans.length === 0) return results;
    if (!(await this.options.confirm({ type: onlyType(organize), files: plans.map(shownFile) }))) return null;
    // The dialog may have been open a while: only for the same grant and the same folder the user said yes to.
    const now = this.need(folder);
    if (now.key !== key || (await this.options.find(now.read)) !== base) throw new HostError("CONFLICT", "This changed while you were asked. Try again.");
    return [...results, ...(await this.run(base, plans, now, false))];
  }

  /** Without a click, once the user turned it on: moves the files that are new since then. */
  async organizeNew(folder: unknown, items: unknown): Promise<OrganizeResult[]> {
    const wanted = readItems(items);
    const entries = this.need(folder);
    if (!(await this.automaticOn(entries.key))) throw new HostError("PERMISSION_DENIED", "Organizing automatically is off.", { capability: "organize" });
    const base = await this.base(entries.read);
    const { plans, results } = await this.plan(base, wanted, entries.read, entries.organize);
    const fresh: PlannedMove[] = [];
    for (const plan of plans) {
      if (await this.options.store.isNew(entries.key, plan)) fresh.push(plan);
      else results.push({ path: plan.from.join("/"), skipped: "not-new" });
    }
    return fresh.length > 0 ? [...results, ...(await this.run(base, fresh, entries, true))] : results;
  }

  /** After a click in the module, or in Settings. Turning it on asks the user first; off needs no question. Answers whether it is on. */
  async setAutomatic(folder: unknown, on: unknown, example?: unknown): Promise<boolean> {
    if (typeof on !== "boolean") throw new HostError("INVALID_PARAMS", "on must be true or false");
    if (example !== undefined && !isOrganizeItem(example)) throw new HostError("INVALID_PARAMS", "example must be { path, name, folders }");
    // Off needs no grant: a module that may not organize any more can still stop it.
    if (!on) {
      const entry = this.options.asks().organize?.find((one) => one.path === folder);
      if (!entry) throw new HostError("PERMISSION_DENIED", "This module may not organize files in this folder.", { capability: "organize" });
      const key = organizeKey(entry);
      if ((await this.options.store.since(key)) === null) return false;
      await this.options.store.setAutomatic(key, false);
      this.options.changed();
      return false;
    }
    const { read, organize, key } = this.need(folder);
    if (await this.automaticOn(key)) return true;
    if (!(await this.options.confirmAutomatic({ type: onlyType(organize), automatic: true, example: await this.example(read, organize, example) }))) return false;
    if (this.need(folder).key !== key) throw new HostError("CONFLICT", "This changed while you were asked. Try again.");
    await this.options.store.setAutomatic(key, true);
    this.options.changed();
    return true;
  }

  /** The example for the question: the module's, when it could really be done, else the last file organized here. */
  private async example(read: FolderAccess, organize: OrganizeAccess, wanted: OrganizeFile | undefined): Promise<OrganizeShownFile | null> {
    const base = wanted ? await this.options.find(read) : null;
    const plan = wanted && base ? await planMove(base, wanted, read, organize) : null;
    if (plan && typeof plan !== "string") return shownFile(plan);
    const last = (await this.options.store.batches()).find((batch) => batch.folder === read.path)?.files.at(-1);
    return last ? { ...shownFile(last), folder: last.to!.slice(last.home.length, -1), name: last.to!.at(-1)! } : null;
  }

  /** Puts the files of a batch back. Files the user moved, whose old name is taken or that are in use stay. */
  async undo(id: unknown): Promise<OrganizeUndoResult[]> {
    const find = async () => (await this.options.store.batches()).find((batch) => batch.id === id);
    const first = await find();
    if (!first) throw new HostError("BAD_REQUEST", "This can't be undone any more.");
    const results = await inTurn(first.base, async () => {
      // As it is in its turn: another undo may have been first.
      const batch = await find();
      if (!batch) return [];
      if (!(await this.options.usable(batch.base))) throw new HostError("BAD_REQUEST", "Can't find this folder.");
      const answers: OrganizeUndoResult[] = [];
      const back = new Set<string>();
      // The last one first, as each may have made room for the one after it.
      for (const file of [...batch.files].reverse()) {
        const to = file.to!;
        let result = await moveBack(batch.base, { from: file.from, to, id: file.id }).catch((error: unknown) => {
          console.error("[tavora] putting a file back failed", error);
          return "in-use" as const;
        });
        // Back already, put there by the user or by an undo that Tavora ended in.
        if (result === "moved" && (await isFileAt(batch.base, file.from, file.id))) result = "done";
        if (result === "done") back.add(fileIdText(file.id));
        answers.push(result === "done" ? { path: to.join("/"), to: file.from.join("/") } : { path: to.join("/"), skipped: result === "taken" ? "name-taken" : result });
      }
      if (back.size > 0) await this.options.store.undone(batch.id, back);
      return answers;
    });
    this.options.changed();
    return results;
  }

  private plan(base: string, items: readonly OrganizeFile[], read: FolderAccess, organize: OrganizeAccess): Promise<{ plans: PlannedMove[]; results: OrganizeResult[] }> {
    return planInTurn(this.options.store, () => this.planNow(base, items, read, organize));
  }

  private async planNow(base: string, items: readonly OrganizeFile[], read: FolderAccess, organize: OrganizeAccess): Promise<{ plans: PlannedMove[]; results: OrganizeResult[] }> {
    const plans: PlannedMove[] = [];
    const results: OrganizeResult[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      const plan = await planMove(base, item, read, organize);
      if (typeof plan === "string") results.push({ path: item.path, skipped: plan });
      // The same file by another spelling: once.
      else if (seen.has(fileIdText(plan.id))) results.push({ path: item.path, skipped: "not-allowed" });
      else {
        seen.add(fileIdText(plan.id));
        plans.push(plan);
      }
    }
    return { plans, results };
  }

  private async run(base: string, plans: readonly PlannedMove[], { read, organize, key }: { read: FolderAccess; organize: OrganizeAccess; key: string }, automatic: boolean): Promise<OrganizeResult[]> {
    const { store } = this.options;
    const results = await inTurn(base, async () => {
      // Taken by another call while this one waited for its turn.
      const left: PlannedMove[] = [];
      for (const plan of plans) if (!automatic || (await store.isNew(key, plan))) left.push(plan);
      const answers: OrganizeResult[] = plans.filter((plan) => !left.includes(plan)).map((plan) => ({ path: plan.from.join("/"), skipped: "not-new" }));
      if (left.length === 0) return answers;
      // Saved right before the first rename, so a call where nothing can move writes nothing; when saving fails, nothing moves.
      let id: string | null = null;
      let unsaved: unknown = null;
      const saved = async () => {
        if (id !== null) return;
        try {
          id = await store.begin({ automatic, folder: read.path, base }, left);
        } catch (error) {
          throw (unsaved = error);
        }
      };
      const moved = new Map<string, string[]>();
      try {
        for (const plan of left) {
          const stillOn = !automatic || (await this.automaticOn(key));
          const result = await moveFile(base, plan, read, organize, () => stillOn && this.entries(read.path)?.key === key, saved).catch((error: unknown): OrganizeSkip => {
            // Not saved first: nothing may move, this file or any after it.
            if (error === unsaved) throw error;
            console.error("[tavora] organizing a file failed", error);
            return "in-use";
          });
          if (typeof result !== "string") moved.set(fileIdText(plan.id), result.to);
          answers.push(typeof result === "string" ? { path: plan.from.join("/"), skipped: result } : { path: plan.from.join("/"), to: result.to.join("/") });
        }
      } finally {
        // When this fails, the batch stays open and is settled by its files' ids at the next start.
        if (id !== null) await store.finish(id, moved);
      }
      return answers;
    });
    if (results.some((result) => "to" in result)) this.options.changed();
    return results;
  }
}

/** A file as Tavora's questions show it. */
// Below its home, as the approved list shows it: the same name in two profiles reads the same, which changes nothing
// about where each goes (its own home).
const shownFile = (plan: PlannedMove): OrganizeShownFile => ({ from: plan.from.slice(plan.home.length).join("/"), folder: plan.folders, name: `${plan.name}${plan.extension}` });
const onlyType = (organize: OrganizeAccess): string => (organize.types.length === 1 ? organize.types[0]! : "");

/** The files a module sent: at least one, at most MAX_ORGANIZE_FILES, each path once. */
function readItems(items: unknown): OrganizeFile[] {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_ORGANIZE_FILES || !items.every(isOrganizeItem)) {
    throw new HostError("INVALID_PARAMS", `send 1 to ${MAX_ORGANIZE_FILES} files as { path, name, folders }`);
  }
  if (new Set(items.map((item) => item.path)).size !== items.length) throw new HostError("INVALID_PARAMS", "a file is listed twice");
  return items.map(({ path, name, folders }) => ({ path, name, folders: [...folders] }));
}
