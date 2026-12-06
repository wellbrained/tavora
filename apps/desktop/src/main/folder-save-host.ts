// Saving files for modules (folders.save, a folder entry's `save`): one service for every panel and Settings.
//
// 1. folders.saveStart (after a click, in the panel's gate): the module lists the files. The grant, the patterns and the
//    sizes are checked, and the module gets an upload id, bound to its owner, id and workspace, good for UPLOAD_MS once.
// 2. The page sends the bytes to its own FOLDER_SAVE_PATH with that id (module-view.ts serveFolderSave). Tavora checks
//    every file where it goes (folder-save-files.ts planSave), works out what changes (folder-save-diff.ts) and asks
//    the user in its own dialog. Nothing is written before their yes.
// 3. After the yes: the grant and the folder again, every file again, then the save, its old files kept first
//    (folder-save-store.ts). The user can undo it from the message after it or from Settings.
// No standing right: every save asks. Files on the drive only, never a running game.
import { randomBytes } from "node:crypto";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { allowedSavePatterns, folderKey, isModuleId, isOwnerId, type FileRules, type FolderAccess } from "@tavora/module-schema";
import type { FolderSaved } from "@tavora/sdk/protocol";
import type { FolderSaveEntryView, FolderSavedNotice, FolderSaveQuestionView, FolderSavesView } from "../shared/host-api";
import { readBody } from "./clipboard-http";
import { HostError } from "./errors";
import { grantedFolder } from "./folder-access";
import { diffView, MAX_DIFF_LINES, MAX_SAVE_DIFF_LINES } from "./folder-save-diff";
import { checkSaveAllowed, checkTexts, planSave, readSaveItems, readSaveTitle, rollBack, undoSave, writeSave, type SaveItem } from "./folder-save-files";
import { FOLDER_SAVES_DIR, FolderSaveStore, type SaveRecord } from "./folder-save-store";
import type { GrantStore } from "./grants";
import { LibraryError } from "./library";
import { sameOwner } from "./module-owner";
import type { PendingQuestions, QuestionScope } from "./pending-questions";
import type { InstalledModule } from "./registry";

/** What Tavora's dialog shows (the host adds the question's id and the module). */
export type FolderSaveQuestion = Omit<FolderSaveQuestionView, "id" | "moduleId">;

/** How long an upload id waits for its bytes: the SDK sends them right after the click, from this PC to itself. */
export const UPLOAD_MS = 30_000;

/** A save waiting for its bytes: whose it is, how many bytes of each file, and what to do with them. */
interface Upload {
  owner: string;
  moduleId: string;
  workspaceId: string;
  until: number;
  sizes: number[];
  run(parts: Buffer[]): Promise<FolderSaved[] | null>;
}

/** Every save waiting for its bytes, by upload id; one per module and workspace (a newer start replaces it). */
const uploads = new Map<string, Upload>();

function takeUpload(id: string, owner: string, moduleId: string, workspaceId: string): Upload {
  const upload = uploads.get(id);
  if (!upload || upload.owner !== owner || upload.moduleId !== moduleId || upload.workspaceId !== workspaceId) throw new HostError("BAD_REQUEST", "This save isn't waiting any more. Try again.");
  uploads.delete(id);
  if (upload.until < Date.now()) throw new HostError("BAD_REQUEST", "This save took too long. Try again.");
  return upload;
}

/**
 * Answers FOLDER_SAVE_PATH + id from a module's own page (module-view.ts): the bytes of the files, one after another, as
 * the body. `{ saved }` once the user answered (null: they said no), or `{ error }`.
 */
export async function serveFolderSave(request: Request, id: string, who: { owner: string; moduleId: string; workspaceId: string }): Promise<Response> {
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox" };
  try {
    if (request.method !== "POST") return new Response(null, { status: 405, headers });
    const upload = takeUpload(id, who.owner, who.moduleId, who.workspaceId);
    const total = upload.sizes.reduce((sum, size) => sum + size, 0);
    const body = request.body ? await readBody(request, total, "the files") : Buffer.alloc(0);
    if (body.byteLength !== total) throw new HostError("INVALID_PARAMS", "The files aren't the sizes the save listed.");
    const parts: Buffer[] = [];
    let at = 0;
    for (const size of upload.sizes) {
      parts.push(body.subarray(at, at + size));
      at += size;
    }
    return Response.json({ saved: await upload.run(parts) }, { headers });
  } catch (error) {
    const known = error instanceof HostError;
    if (!known) console.error("[tavora] saving files for a module failed", error);
    const status = !known ? 500 : error.code === "BAD_REQUEST" ? 400 : error.code === "PERMISSION_DENIED" ? 403 : error.code === "CONFLICT" ? 409 : error.code === "QUOTA_EXCEEDED" ? 413 : 400;
    return Response.json({ error: known ? error.toPayload() : { code: "INTERNAL", message: "Couldn't save the files." } }, { status, headers });
  }
}

/** The saves into each folder, by its real path, one at a time, whichever module asks; undo too. */
const lines = new Map<string, Promise<unknown>>();
function inTurn<T>(base: string, task: () => Promise<T>): Promise<T> {
  const key = process.platform === "win32" ? base.toLowerCase() : base;
  const run = (lines.get(key) ?? Promise.resolve()).catch(() => undefined).then(task);
  lines.set(key, run);
  const done = () => void (lines.get(key) === run && lines.delete(key));
  run.then(done, done);
  return run;
}

export interface FolderSaveServiceOptions {
  userData: string;
  modules(): ReadonlyMap<string, InstalledModule>;
  grants(): Pick<GrantStore, "allowed">;
  questions: PendingQuestions;
  /** Where a module's granted folder really is, or null (findFolder). */
  find(module: InstalledModule, entry: FolderAccess): Promise<string | null>;
  /** Something the host UI shows changed. */
  changed(): void;
  /** The file rules in force (safety-lists.ts fileRules): which types Tavora saves now. */
  rules(): FileRules;
  now?: () => number;
}

/** The module Settings means: its owner and id, as they were shown. */
export interface ShownSaves {
  owner: string;
  id: string;
}

const scopeKey = (owner: string, id: string) => `${owner}/${id}`;

/** The lines each file's changes may take in the dialog, so a save of many files stays one that can be read. */
function diffRoom(count: number): number {
  return Math.max(20, Math.min(MAX_DIFF_LINES, Math.floor(MAX_SAVE_DIFF_LINES / count)));
}

export class FolderSaveService {
  private readonly stores = new Map<string, FolderSaveStore>();
  /** What Settings shows, by owner and id, for every module with saves kept, installed or not. */
  private readonly views = new Map<string, FolderSavesView>();
  /** Reads running, by owner and id: true when another change came meanwhile, so it reads once more. */
  private readonly reading = new Map<string, boolean>();
  private seq = 0;
  /** The save just done, for the message with Undo. */
  notice: FolderSavedNotice | null = null;

  constructor(private readonly options: FolderSaveServiceOptions) {}

  private store(owner: string, id: string): FolderSaveStore {
    const key = scopeKey(owner, id);
    let store = this.stores.get(key);
    if (!store) this.stores.set(key, (store = new FolderSaveStore(this.options.userData, owner, id, this.options.now)));
    return store;
  }

  /**
   * The module's folder entry the call names, while the user allows it and it may save there; PERMISSION_DENIED otherwise.
   * Its `save` holds only the patterns of types the file rules let Tavora save now (all of them for a module loaded from
   * a development folder, which keeps to the hard limits only; never for an unsigned zip or a folder put in by hand);
   * `key` is the grant's, of the entry as the manifest has it.
   */
  private entry(module: InstalledModule, folder: unknown): { entry: FolderAccess; key: string } {
    const current = sameOwner(module, this.options.modules());
    const granted = current ? grantedFolder(current.manifest.permissions.folders, new Set(this.options.grants().allowed(current).folders), folder) : null;
    const save = granted && current?.developmentFolder === undefined ? allowedSavePatterns(granted.save, this.options.rules()) : (granted?.save ?? []);
    if (!granted || save.length === 0) throw new HostError("PERMISSION_DENIED", "This module may not save files in this folder.", { capability: "folders" });
    return { entry: { ...granted, save }, key: folderKey(granted) };
  }

  /** Saving for `module` as one of its panels in `workspaceId` asks for it; a question ends with `scope`. */
  of(module: InstalledModule, scope: QuestionScope, workspaceId: string): { start(folder: unknown, files: unknown, title: unknown): Promise<{ upload: string }> } {
    return {
      start: async (folder, files, title) => {
        const { entry, key } = this.entry(module, folder);
        const items = readSaveItems(files);
        const shownTitle = readSaveTitle(title);
        checkSaveAllowed(entry, items);
        const { owner } = module;
        const moduleId = module.manifest.id;
        // One save waiting per module and workspace: a newer one replaces it.
        for (const [id, other] of uploads) if (other.owner === owner && other.moduleId === moduleId && other.workspaceId === workspaceId) uploads.delete(id);
        const id = randomBytes(16).toString("hex");
        uploads.set(id, {
          owner,
          moduleId,
          workspaceId,
          until: Date.now() + UPLOAD_MS,
          sizes: items.map((item) => item.size),
          run: (parts) => this.save(module, scope, key, entry.path, items, parts, shownTitle),
        });
        return { upload: id };
      },
    };
  }

  /** The bytes came: checks every file, asks the user, and saves after their yes. Null: they said no. */
  private async save(module: InstalledModule, scope: QuestionScope, key: string, folder: string, items: SaveItem[], parts: Buffer[], title: string | null): Promise<FolderSaved[] | null> {
    const now = () => {
      const found = this.entry(module, folder);
      if (found.key !== key) throw new HostError("CONFLICT", "What this module may save changed meanwhile. Try again.");
      return found.entry;
    };
    const entry = now();
    const base = await this.options.find(module, entry);
    if (!base) throw new HostError("BAD_REQUEST", "Can't find this folder. Show Tavora where it is.");
    checkTexts(items, parts);
    const plans = await planSave(base, entry, items, parts);
    const room = diffRoom(plans.length);
    const question: FolderSaveQuestion = {
      title,
      folder,
      files: plans.map((plan) => ({
        path: plan.item.path,
        label: plan.item.label,
        replaced: plan.old !== null,
        sizeBefore: plan.old?.byteLength ?? null,
        sizeAfter: plan.data.byteLength,
        diff: diffView(plan.old, plan.data, room, this.options.rules()),
      })),
    };
    if (!(await this.ask(module, scope, question))) return null;
    // The dialog may have been open a while: only for the same grant and the same folder the user said yes to.
    const after = now();
    if ((await this.options.find(module, after)) !== base) throw new HostError("CONFLICT", "The folder changed while you were asked. Try again.");
    // The rules may have taken a type out while the dialog was open: then none of it is saved.
    checkSaveAllowed(after, items);
    const store = this.store(module.owner, module.manifest.id);
    const id = await inTurn(base, async () => {
      // A save that couldn't be put back yet (a file was held) is put back first: it would otherwise take back this one's
      // files at the next start. While one can't be, nothing more is saved into that folder.
      if (!(await this.settleStuck(base))) throw new LibraryError("error.saveStuck");
      return writeSave(store, base, folder, title, plans);
    });
    this.notice = { seq: ++this.seq, owner: module.owner, moduleId: module.manifest.id, id, files: plans.length, folder };
    this.changed(module.owner, module.manifest.id);
    void store.prune().then((dropped) => dropped && this.changed(module.owner, module.manifest.id)).catch((error: unknown) => console.error("[tavora] keeping old saves in bounds failed", error));
    return plans.map((plan) => ({ path: plan.item.path, replaced: plan.old !== null }));
  }

  private async ask(module: InstalledModule, scope: QuestionScope, question: FolderSaveQuestion): Promise<boolean> {
    const { answer } = this.options.questions.ask("folderSave", scope, { moduleId: module.manifest.id, owner: module.owner, question });
    this.options.changed();
    try {
      return await answer;
    } finally {
      this.options.changed();
    }
  }

  /** The user's answer in Tavora's dialog; nothing when it isn't the one shown any more. */
  answer(id: number, yes: boolean): void {
    if (this.options.questions.shown("folderSave")?.id === id) this.options.questions.answer<"folderSave">(id, yes);
  }

  /** A module's panels start again as another owner's: a question its old pages asked ends as no, and waiting saves go. */
  ownerChanged(moduleId: string): void {
    for (const [id, upload] of uploads) if (upload.moduleId === moduleId) uploads.delete(id);
    if (this.options.questions.cancelWhere("folderSave", (payload) => payload.moduleId === moduleId) > 0) this.options.changed();
  }

  /**
   * Undoes a save (from its message or Settings): answers the files left as they are because they changed since. Works
   * whatever the module may do now, also once it is removed: it only puts back what Tavora wrote. A file another program
   * holds fails it in words, and the save can be undone again.
   */
  async undo({ owner, id: moduleId }: ShownSaves, saveId: string): Promise<string[]> {
    if (!isOwnerId(owner) || !isModuleId(moduleId)) throw new LibraryError("error.saveUndone");
    const store = this.store(owner, moduleId);
    const first = await store.get(saveId);
    if (!first || first.state !== "saved") throw new LibraryError("error.saveUndone");
    try {
      const { changed, held } = await inTurn(first.base, async () => {
        // Read again in its turn, and kept from prune while it is undone.
        const record = await store.get(saveId);
        if (!record || record.state !== "saved") throw new LibraryError("error.saveUndone");
        return store.holding(saveId, () => undoSave(store, record));
      });
      if (held.length > 0) throw new LibraryError("error.saveHeld", { names: held.map((file) => file.split("/").at(-1)).join(", ") });
      return changed;
    } finally {
      this.changed(owner, moduleId);
    }
  }

  /**
   * At start: puts back every save a crash left half done, and drops what isn't kept any more, for every module that
   * has saves, installed or not. Never throws.
   */
  async recover(): Promise<void> {
    for (const { owner, moduleId, store } of await this.allStores()) {
      try {
        for (const { id, base } of (await store.list()).filter((save: SaveRecord) => save.state === "writing")) {
          // Read again in its turn: a save settled meanwhile is left as it is.
          await inTurn(base, async () => {
            const now = await store.get(id);
            if (now?.state === "writing") await rollBack(store, now);
          });
        }
        await store.prune();
      } catch (error) {
        console.error("[tavora] settling saved files failed", error);
      }
      this.read(owner, moduleId);
    }
  }

  /** The store of every module that has saves kept on this PC, installed or not. */
  private async allStores(): Promise<{ owner: string; moduleId: string; store: FolderSaveStore }[]> {
    const root = path.join(this.options.userData, FOLDER_SAVES_DIR);
    const found: { owner: string; moduleId: string; store: FolderSaveStore }[] = [];
    for (const owner of await readdir(root).catch(() => [] as string[])) {
      if (!isOwnerId(owner)) continue;
      for (const moduleId of await readdir(path.join(root, owner)).catch(() => [] as string[])) {
        if (isModuleId(moduleId)) found.push({ owner, moduleId, store: this.store(owner, moduleId) });
      }
    }
    return found;
  }

  /**
   * Puts back every save into `base` that couldn't be put back yet (still `writing`, of any module). Called in the
   * folder's turn. Answers whether none is left.
   */
  private async settleStuck(base: string): Promise<boolean> {
    const same = (other: string) => (process.platform === "win32" ? other.toLowerCase() === base.toLowerCase() : other === base);
    let clear = true;
    for (const { store } of await this.allStores()) {
      for (const record of (await store.list()).filter((save) => save.state === "writing" && same(save.base))) {
        if (!(await rollBack(store, record))) clear = false;
      }
    }
    return clear;
  }

  /**
   * What Settings > Connections > Saved files lists: every module's saves kept on this PC, newest first, installed or
   * not (read at start by recover, and again after each change), so a save can be undone while its old files are kept.
   */
  view(): FolderSavesView[] {
    return [...this.views.values()].filter((group) => group.saves.length > 0);
  }

  private read(owner: string, id: string): void {
    const key = scopeKey(owner, id);
    if (this.reading.has(key)) {
      this.reading.set(key, true);
      return;
    }
    this.reading.set(key, false);
    this.store(owner, id)
      .list()
      .then((saves) => {
        const shown = saves
          .filter((save) => save.state !== "writing")
          .map((save): FolderSaveEntryView => ({
            id: save.id,
            at: save.at,
            title: save.title,
            folder: save.folder,
            replaced: save.files.filter((file) => file.oldSha256 !== null).length,
            created: save.files.filter((file) => file.oldSha256 === null).length,
            state: save.state === "undone" ? "undone" : "saved",
          }));
        this.views.set(key, { owner, moduleId: id, saves: shown });
      })
      .catch((error: unknown) => console.error("[tavora] the saved files couldn't be read", error))
      .finally(() => {
        const again = this.reading.get(key) === true;
        this.reading.delete(key);
        if (again) this.read(owner, id);
        this.options.changed();
      });
  }

  /** Resolves once the background reads and prunes that follow a change are done (tests wait on it before cleaning up). */
  async idle(): Promise<void> {
    do {
      await Promise.all([...this.stores.values()].map((store) => store.idle()));
      await new Promise((resolve) => setImmediate(resolve));
    } while (this.reading.size > 0);
  }

  private changed(owner: string, id: string): void {
    this.read(owner, id);
    this.options.changed();
  }
}
