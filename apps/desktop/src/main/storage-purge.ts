// A module's own browser storage grew past the limit (storage-guard.ts): its panels in that session stop at once, and
// Tavora asks the user whether to clear that storage. Nothing is deleted without a yes. Clear empties the session's
// storage and starts the panels again; Leave it stopped keeps everything, and the panels stay stopped until the user
// reloads them (still over: stopped and asked again). Only the module's panels in the session that went over: a panel
// of it kept or lent from another workspace has a session of its own.
import type { Session, WebContents } from "electron";

export function viewsInSession<T extends { moduleId: string; view: { webContents: Pick<WebContents, "isDestroyed" | "session"> } }>(views: T[], moduleId: string, ses: Session): T[] {
  return views.filter((view) => view.moduleId === moduleId && !view.view.webContents.isDestroyed() && view.view.webContents.session === ses);
}

/** A module page the flow stops and starts again (ModuleView). */
export interface StoppablePage {
  stop(): Promise<void>;
  reload(): void;
}

/** Which module copy, in which workspace, went over: what the question is about. */
export interface StorageOverAsk {
  moduleId: string;
  owner: string;
  workspaceId: string;
}

export interface StorageOverDeps {
  /** The module's open pages in that session now (viewsInSession). */
  pages(moduleId: string, ses: Session): StoppablePage[];
  /** Who publishes the module installed under the id now; undefined when it isn't installed. */
  owner(moduleId: string): string | undefined;
  /** Asks the user (pending-questions.ts, kind `storageOver`): true to clear. A question that ends unanswered is false. */
  ask(question: StorageOverAsk): Promise<boolean>;
  /** The same copy is still installed and the workspace is still there: only then is a yes acted on. */
  stillThere(question: StorageOverAsk): boolean;
  /** Something the host UI shows changed. */
  changed(): void;
}

/**
 * Where the flow is for one module in one workspace: `stopping` its pages, `asking` the user, `clearing` the storage.
 * None while nothing is under way.
 */
export type StorageOverStep = "stopping" | "asking" | "clearing";

/** The storage guard's flow, per module and workspace (host.ts wires it to ModuleView's onStorageOver). */
export class StorageOverFlow {
  private readonly steps = new Map<string, StorageOverStep>();

  constructor(private readonly deps: StorageOverDeps) {}

  /** Where the flow is for this module and workspace; undefined when nothing is under way. */
  step(moduleId: string, workspaceId: string): StorageOverStep | undefined {
    return this.steps.get(`${moduleId}@${workspaceId}`);
  }

  /**
   * A page of the module in `ses` went over the limit. Its pages there stop, and the user is asked once, however many
   * pages went over. A page reloaded or opened while the question is open that goes over again is stopped too, without
   * a second question.
   */
  async over(moduleId: string, workspaceId: string, ses: Session): Promise<void> {
    const key = `${moduleId}@${workspaceId}`;
    if (this.steps.has(key)) {
      await this.stopAll(moduleId, ses);
      return;
    }
    this.steps.set(key, "stopping");
    try {
      // The renderers must be gone first: one still writing would fill the storage again.
      await this.stopAll(moduleId, ses);
      const owner = this.deps.owner(moduleId);
      if (!owner) return;
      const question = { moduleId, owner, workspaceId };
      this.steps.set(key, "asking");
      const answer = this.deps.ask(question);
      this.deps.changed();
      if (!(await answer) || !this.deps.stillThere(question)) return;
      this.steps.set(key, "clearing");
      // A page the user started again meanwhile stops before the clearing too.
      await this.stopAll(moduleId, ses);
      await ses.clearStorageData();
      for (const page of this.deps.pages(moduleId, ses)) page.reload();
    } catch (error) {
      console.error("[tavora] a module's storage over the limit", error);
    } finally {
      this.steps.delete(key);
      this.deps.changed();
    }
  }

  private async stopAll(moduleId: string, ses: Session): Promise<void> {
    await Promise.all(this.deps.pages(moduleId, ses).map((page) => page.stop()));
  }
}
