// Organizing files for every module: one store per publisher and module (organize-store.ts), shared by the module's
// panels and Settings, and Tavora's own questions, asked for the panel that clicked or for Settings. What a module may do
// is organize-host.ts, the moves are organize-files.ts.
import { parseOrganizeKey, type FolderAccess } from "@tavora/module-schema";
import type { OrganizeUndoResult } from "@tavora/sdk/protocol";
import type { OrganizeView } from "../shared/host-api";
import type { GrantStore } from "./grants";
import { LibraryError } from "./library";
import { sameOwner } from "./module-owner";
import { findMoved, OrganizeHost, type AutomaticQuestion, type OrganizeQuestion } from "./organize-host";
import { OrganizeStore } from "./organize-store";
import type { PendingQuestions, QuestionScope } from "./pending-questions";
import type { InstalledModule } from "./registry";

export interface OrganizeServiceOptions {
  userData: string;
  modules(): ReadonlyMap<string, InstalledModule>;
  grants(): Pick<GrantStore, "allowed" | "revoke" | "organizeSince">;
  questions: PendingQuestions;
  /** Where a module's granted folder really is, or null (findFolder). */
  find(module: InstalledModule, entry: FolderAccess): Promise<string | null>;
  /** Whether a folder files were organized in is still that folder, and one Tavora may touch. */
  usable(base: string): Promise<boolean>;
  /** Something the host UI shows changed. */
  changed(): void;
  /** A grant changed outside the consent dialog: the module's pages start again with what it has now. */
  grantChanged(moduleId: string): void;
}

/** The module Settings or a panel means: its owner and id, as they were shown. */
export interface ShownOwner {
  owner: string;
  id: string;
}

const scopeKey = (owner: string, id: string) => `${owner}/${id}`;

export class OrganizeService {
  private readonly stores = new Map<string, OrganizeStore>();
  /** What Settings shows, by owner and id; read once and again after each change. */
  private readonly views = new Map<string, OrganizeView>();
  private readonly reading = new Set<string>();
  /** Told about a module's changes: its panels' pages, by owner and id. */
  private readonly listeners = new Map<string, Set<() => void>>();

  constructor(private readonly options: OrganizeServiceOptions) {}

  private store(owner: string, id: string): OrganizeStore {
    const key = scopeKey(owner, id);
    let store = this.stores.get(key);
    if (!store) this.stores.set(key, (store = new OrganizeStore(this.options.userData, owner, id, findMoved)));
    return store;
  }

  /**
   * Organizing for `module`, as one of its panels or Settings asks for it: for the copy of its owner installed now, with
   * the grant asked again on every call and before every file. A question ends with its `scope`.
   */
  of(module: InstalledModule, scope: QuestionScope): OrganizeHost & { granted(): boolean; onChanged(listener: () => void): () => void } {
    const { owner } = module;
    const { id } = module.manifest;
    const current = () => sameOwner(module, this.options.modules());
    const allowed = () => ((found) => (found ? this.options.grants().allowed(found) : { network: [], connectors: [], folders: [] }))(current());
    const ask = (question: OrganizeQuestion | AutomaticQuestion) => this.ask(module, scope, question);
    const host = new OrganizeHost({
      store: this.store(owner, id),
      asks: () => current()?.manifest.permissions ?? {},
      allowed,
      grantedSince: (key) => ((found) => (found ? this.options.grants().organizeSince(found, key) : null))(current()),
      find: (entry) => this.options.find(module, entry),
      usable: (base) => this.options.usable(base),
      confirm: ask,
      confirmAutomatic: ask,
      changed: () => this.changed(owner, id),
    });
    return Object.assign(host, {
      granted: () => (allowed().organize?.length ?? 0) > 0,
      onChanged: (listener: () => void) => {
        const key = scopeKey(owner, id);
        const listeners = this.listeners.get(key) ?? new Set();
        this.listeners.set(key, listeners.add(listener));
        return () => void (listeners.delete(listener) && listeners.size === 0 && this.listeners.delete(key));
      },
    });
  }

  private async ask(module: InstalledModule, scope: QuestionScope, question: OrganizeQuestion | AutomaticQuestion): Promise<boolean> {
    const { answer } = this.options.questions.ask("organize", scope, { moduleId: module.manifest.id, owner: module.owner, question });
    this.options.changed();
    try {
      return await answer;
    } finally {
      this.options.changed();
    }
  }

  /** The user's answer in Tavora's question; nothing when it isn't the one shown any more. */
  answer(id: number, yes: boolean): void {
    if (this.options.questions.peek("organize")?.id === id) this.options.questions.answer<"organize">(id, yes);
  }

  /** A module's panels start again as another owner's: a question its old pages or Settings asked for it ends as no. */
  ownerChanged(moduleId: string): void {
    if (this.options.questions.peek("organize")?.payload.moduleId === moduleId && this.options.questions.cancelKind("organize") > 0) this.options.changed();
  }

  /** The copy installed now, only while it is the owner's that was shown. */
  private shown({ owner, id }: ShownOwner): InstalledModule {
    const module = sameOwner({ owner, manifest: { id } }, this.options.modules());
    if (!module) throw new LibraryError("error.moduleMissing");
    return module;
  }

  /** Settings: turns automatic on (after Tavora's question) or off for what a key stands for. */
  async setAutomatic(shown: ShownOwner, key: string, on: boolean): Promise<void> {
    const module = this.shown(shown);
    await this.of(module, { module: shown.id }).setAutomatic(parseOrganizeKey(key)?.path, on);
  }

  /**
   * Settings: takes back organizing only. The module goes on reading; automatic is off, also when it is allowed again,
   * and what was done can still be undone. Always safe, so it doesn't matter which copy is installed now.
   */
  async takeBack({ owner, id }: ShownOwner, key: string): Promise<void> {
    await this.options.grants().revoke(owner, id, { network: [], connectors: [], folders: [], organize: [key] });
    if (this.options.questions.peek("organize")?.payload.moduleId === id) this.options.questions.cancelKind("organize");
    try {
      await this.store(owner, id).setAutomatic(key, false);
    } finally {
      this.changed(owner, id);
      this.options.grantChanged(id);
    }
  }

  /** Settings: puts the files of a batch back, whatever the module may do now. */
  async undo(shown: ShownOwner, batch: string): Promise<OrganizeUndoResult[]> {
    return this.of(this.shown(shown), { module: shown.id }).undo(batch);
  }

  /** Everything granted to the module was taken back: automatic is off for all of it. */
  async revoked(owner: string, id: string): Promise<void> {
    const automatic = await this.store(owner, id).automatic();
    for (const key of automatic) await this.store(owner, id).setAutomatic(key, false);
    if (automatic.length > 0) this.changed(owner, id);
  }

  /**
   * Modules or grants changed: Automatic goes off for every key a module may not use now (a version that stopped asking
   * for it, its folder taken back), so a later yes never brings it back without Tavora's question.
   */
  async settle(): Promise<void> {
    const grants = this.options.grants();
    for (const module of this.options.modules().values()) {
      const store = this.store(module.owner, module.manifest.id);
      let off = false;
      for (const key of await store.automatic().catch(() => [])) {
        if (grants.organizeSince(module, key) !== null) continue;
        await store.setAutomatic(key, false);
        off = true;
      }
      if (off) this.changed(module.owner, module.manifest.id);
    }
  }

  /** The module's data was deleted: what is in memory is gone too. */
  forget(owner: string, id: string): void {
    // The same store stays, as open panels hold it: two for one file would write over each other.
    this.stores.get(scopeKey(owner, id))?.forget();
    this.views.delete(scopeKey(owner, id));
  }

  /**
   * What Settings shows for a module that asks to organize files, or null until it was read. The first call reads it,
   * which also settles a batch a crash left open; `changed` follows.
   */
  view(module: InstalledModule): OrganizeView | null {
    if (!module.manifest.permissions.organize?.length) return null;
    const key = scopeKey(module.owner, module.manifest.id);
    const view = this.views.get(key);
    if (!view) this.read(module.owner, module.manifest.id);
    if (!view) return null;
    // On only when turned on after the grant last started to count (organize-host.ts automaticOn), as the module sees it.
    const grants = this.options.grants();
    const automatic = view.automatic.filter((on) => {
      const granted = grants.organizeSince(module, on);
      return granted !== null && (this.since.get(key)?.get(on) ?? 0) >= granted;
    });
    return { ...view, automatic };
  }

  /** When each key's automatic was turned on, as last read, by owner and id. */
  private readonly since = new Map<string, Map<string, number>>();

  private read(owner: string, id: string): void {
    const key = scopeKey(owner, id);
    if (this.reading.has(key)) return;
    this.reading.add(key);
    const store = this.store(owner, id);
    Promise.all([store.automatic(), store.views()])
      .then(async ([automatic, undo]) => {
        const since = new Map<string, number>();
        for (const on of automatic) since.set(on, (await store.since(on)) ?? 0);
        this.since.set(key, since);
        this.views.set(key, { automatic, undo });
      })
      .catch((error: unknown) => {
        // Not read: shown as nothing, and read again after the next change. What can't be read is never written over.
        console.error("[tavora] what was organized couldn't be read", error);
        this.views.set(key, { automatic: [], undo: [] });
      })
      .finally(() => {
        this.reading.delete(key);
        this.options.changed();
      });
  }

  private changed(owner: string, id: string): void {
    const key = scopeKey(owner, id);
    this.read(owner, id);
    for (const listener of [...(this.listeners.get(key) ?? [])]) listener();
  }
}
