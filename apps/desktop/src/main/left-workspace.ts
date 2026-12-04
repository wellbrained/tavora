import type { PanelViews } from "./panel-views.js";

/** The most its panels' pages may use for the workspace just left to stay ready, paused. */
export const LEFT_CAP_BYTES = 300 * 1024 * 1024;
/** How long the workspace just left stays ready when it isn't gone back to. */
export const LEFT_KEPT_MS = 30 * 60_000;
/** How often Windows' free memory is looked at while a workspace is kept. */
export const LEFT_MEMORY_CHECK_MS = 30_000;

/** Windows runs low on memory below this much free, or a tenth of all of it when that is more. */
export const LOW_MEMORY_BYTES = 1024 * 1024 * 1024;

export function lowOnMemory(free: number, total: number): boolean {
  return free < Math.max(LOW_MEMORY_BYTES, total / 10);
}

export interface LeftWorkspaceDeps {
  panels: Pick<PanelViews, "get" | "has" | "isKept" | "isLent" | "keepRunning" | "stopKeeping" | "letGo">;
  /** What the pages of these panels use now, in bytes; null when that can't be told. */
  memoryOf(instanceIds: readonly string[]): number | null;
  /** Windows runs low on memory now. */
  lowOnMemory(): boolean;
  /** Keeping is turned off (a test of what pages do as they close). */
  off?: () => boolean;
  /** The timing log (TAVORA_TIMINGS): what was kept and why not. */
  log?: (line: string) => void;
}

interface Kept {
  workspaceId: string;
  instanceIds: string[];
  timers: ReturnType<typeof setTimeout>[];
}

/**
 * Keeps the panels of the workspace just left, hidden and paused (`left` in Panel views), so going back to it shows it at
 * once instead of starting every page again. Only one workspace is kept, and only while its pages use LEFT_CAP_BYTES at
 * most. It is let go of when another workspace is left, after LEFT_KEPT_MS, when Windows runs low on memory, when a game
 * starts (unless it is that game's workspace) and when it goes to Trash.
 */
export class LeftWorkspace {
  private kept: Kept | null = null;
  /** The kept workspace being opened again: its panels stay kept until it is shown (entered). */
  private returning: Kept | null = null;
  private games: ReadonlySet<string> = new Set();

  constructor(private readonly deps: LeftWorkspaceDeps) {}

  /**
   * A workspace is left (`from`, null from Home or another page) for `to` (null for Home or another page), before its
   * views close. `from`'s panels are kept when they fit; the workspace kept before goes, as it is no longer the one
   * just left, unless it is `to` (it is shown again; entered).
   */
  leave(from: { workspaceId: string; instanceIds: readonly string[] } | null, to: string | null): void {
    // One that was being opened again and never was (the opening stopped) goes.
    const stale = this.returning;
    this.returning = null;
    if (stale && stale.workspaceId !== to) this.release(stale);
    else if (stale) this.returning = stale;
    const before = this.kept;
    if (before && before.workspaceId === to) {
      this.stopTimers(before);
      this.returning = before;
      this.kept = null;
    }
    if (!from || from.workspaceId === to) return;
    if (this.kept) this.letGo();
    const { panels } = this.deps;
    // A panel lent to the in-game layer or kept for another reason stays anyway. Only module pages are kept: a hidden
    // Browser tab can't be paused and would go on playing.
    const instanceIds = from.instanceIds.filter((id) => panels.get(id)?.kind === "module" && !panels.isLent(id) && !panels.isKept(id));
    const why = this.deps.off?.() ? "turned off" : instanceIds.length === 0 ? "no module panel" : this.games.size > 0 ? "a game runs" : this.deps.lowOnMemory() ? "Windows is low on memory" : null;
    const bytes = why ? null : this.deps.memoryOf(instanceIds);
    const megabytes = bytes === null ? "?" : Math.round(bytes / 1048576);
    if (why || bytes === null || bytes > LEFT_CAP_BYTES) {
      this.deps.log?.(`left workspace not kept: ${why ?? `${megabytes} MB`}`);
      return;
    }
    this.deps.log?.(`left workspace kept: ${instanceIds.length} panels, ${megabytes} MB`);
    for (const id of instanceIds) panels.keepRunning(id, "left");
    const kept: Kept = { workspaceId: from.workspaceId, instanceIds, timers: [] };
    // Neither keeps Tavora from quitting.
    kept.timers.push(setTimeout(() => this.letGo(), LEFT_KEPT_MS).unref());
    kept.timers.push(
      setInterval(() => {
        if (this.deps.lowOnMemory()) this.letGo();
      }, LEFT_MEMORY_CHECK_MS).unref(),
    );
    this.kept = kept;
  }

  /** The workspace is shown now: its panels kept from before are its own again. Answers whether any were. */
  entered(workspaceId: string): boolean {
    let found = false;
    for (const kept of [this.returning, this.kept]) {
      if (kept?.workspaceId !== workspaceId) continue;
      this.stopTimers(kept);
      for (const id of kept.instanceIds) {
        // A page that started anew meanwhile (its module changed owner) has no view to give back.
        if (this.deps.panels.isKept(id, "left") && this.deps.panels.has(id)) found = true;
        this.deps.panels.stopKeeping(id, "left");
      }
    }
    if (this.returning?.workspaceId === workspaceId) this.returning = null;
    if (this.kept?.workspaceId === workspaceId) this.kept = null;
    return found;
  }

  /** The games running now: one starting lets go of the kept workspace, unless it is that game's own. */
  gamesRunning(running: ReadonlySet<string>): void {
    const started = [...running].filter((id) => !this.games.has(id));
    this.games = new Set(running);
    if (this.kept && started.length > 0 && !started.includes(this.kept.workspaceId)) this.letGo();
  }

  /** Lets go of the kept workspace when it is no longer `live` (it went to Trash or was deleted). */
  forgetGone(live: (workspaceId: string) => boolean): void {
    if (this.kept && !live(this.kept.workspaceId)) this.letGo();
  }

  /** The kept panels' views go now; they start again when their workspace is opened. */
  letGo(): void {
    const kept = this.kept;
    if (!kept) return;
    this.kept = null;
    this.release(kept);
  }

  /** The window closes or Tavora quits: every view goes anyway, so only the timers stop. */
  stop(): void {
    for (const kept of [this.kept, this.returning]) if (kept) this.stopTimers(kept);
    this.kept = null;
    this.returning = null;
  }

  private release(kept: Kept): void {
    this.stopTimers(kept);
    for (const id of kept.instanceIds) if (this.deps.panels.isKept(id, "left")) this.deps.panels.letGo(id, "left");
  }

  private stopTimers(kept: Kept): void {
    for (const timer of kept.timers) clearTimeout(timer); // clears an interval too
    kept.timers = [];
  }
}
