// Module updates that wait for the user (HostViewState.modules[].update). An update that asks for
// nothing new needs no question; one that asks for network hosts, connectors, folders or to organize files goes through the
// consent dialog first. Update all uses this order: the first group right away, then one dialog each.
import type { ModulePermissions } from "./host-api";

export interface WaitingUpdate {
  id: string;
  name: string;
  update: { version: string; asks: ModulePermissions } | null;
  /** A newer version that needs a newer Tavora (only shown, never installed). */
  updateNeedsNewer?: { version: string; needs: string };
}

/** The modules whose newer version needs a newer Tavora, by name. They list in Updates, marked, but are not waiting and not counted. */
export function needsNewerUpdates<T extends WaitingUpdate>(modules: readonly T[]): T[] {
  return modules.filter((module) => module.update === null && module.updateNeedsNewer !== undefined).sort((a, b) => a.name.localeCompare(b.name));
}

/** The modules with an update waiting, by name. */
export function waitingUpdates<T extends WaitingUpdate>(modules: readonly T[]): T[] {
  return modules.filter((module) => module.update !== null).sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether installing the update needs the user's yes to new access first. */
export function asksMore(update: { asks: ModulePermissions }): boolean {
  return update.asks.network.length > 0 || update.asks.connectors.length > 0 || update.asks.folders.length > 0 || (update.asks.organize?.length ?? 0) > 0 || update.asks.withGame === true;
}

/** Update all: the ids that install at once, then the ids that each get a consent dialog, in the order the list shows. */
export function updateAllPlan(modules: readonly WaitingUpdate[]): { now: string[]; ask: string[] } {
  const waiting = waitingUpdates(modules);
  return {
    now: waiting.filter((module) => !asksMore(module.update!)).map((module) => module.id),
    ask: waiting.filter((module) => asksMore(module.update!)).map((module) => module.id),
  };
}

/**
 * What a Check for updates the user pressed found, as its button says it: updates waiting first, then the ones the check
 * installed itself (`updated`), then the ones that need a newer Tavora, else up to date. Waiting and needing a newer
 * Tavora are read from the modules now, so the button follows an Update all.
 */
export type CheckSummary =
  | { kind: "found"; count: number }
  | { kind: "updated"; count: number }
  /** `needs` is the Tavora version when they all need the same one, else null. */
  | { kind: "needs-newer"; count: number; needs: string | null }
  | { kind: "current" };

/** Check for updates on its button: not pressed yet, its answer (how many it installed itself), or failed. */
export type CheckState = { status: "idle" } | { status: "done"; updated: number } | { status: "failed" };

export function checkSummary(updated: number, modules: readonly WaitingUpdate[]): CheckSummary {
  const waiting = waitingUpdates(modules).length;
  if (waiting > 0) return { kind: "found", count: waiting };
  if (updated > 0) return { kind: "updated", count: updated };
  const blocked = needsNewerUpdates(modules);
  if (blocked.length > 0) {
    const versions = new Set(blocked.map((module) => module.updateNeedsNewer!.needs));
    return { kind: "needs-newer", count: blocked.length, needs: versions.size === 1 ? [...versions][0]! : null };
  }
  return { kind: "current" };
}
