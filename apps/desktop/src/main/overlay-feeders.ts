// Which panels feed an overlay: a module's overlay (over a game, on the Overlay page or in OBS) shows what one of its
// panels publishes for its key, so that panel has to run while the overlay is on screen, whichever workspace is shown.
// The panel that published a key last is remembered (in memory only); until one has, every panel of the module in that
// workspace runs, since any of them may be the one that feeds it (a module with several panel types, or two panels of one type).
import type { PanelViews } from "./panel-views";
import type { InstanceRecord } from "./workspace";

/** An overlay's key in a module and workspace (who owns the module doesn't matter here: its panels are the same). */
export interface FedKey {
  moduleId: string;
  workspaceId: string;
  key: string;
}

/** Keys remembered at most; the oldest goes first (a module can't make Tavora keep more). */
export const MAX_FEEDERS = 512;

const idOf = (fed: FedKey) => JSON.stringify([fed.moduleId, fed.workspaceId, fed.key]);

/** The panel that published each overlay key last. */
export class OverlayFeeders {
  private readonly last = new Map<string, string>();

  /** A panel published `fed`; whether that changes which panel feeds it. */
  published(fed: FedKey, instanceId: string): boolean {
    const id = idOf(fed);
    if (this.last.get(id) === instanceId) return false;
    this.last.delete(id);
    this.last.set(id, instanceId);
    if (this.last.size > MAX_FEEDERS) this.last.delete(this.last.keys().next().value!);
    return true;
  }

  /** The panel closed for good: the keys it fed are open again to any panel of their module. */
  forget(instanceId: string): void {
    for (const [id, panel] of this.last) if (panel === instanceId) this.last.delete(id);
  }

  /**
   * The panels of a workspace (`records`) that feed `fed`: the one that published it last while it is still there, else
   * every panel of the module there.
   */
  of(records: readonly InstanceRecord[], fed: FedKey): InstanceRecord[] {
    const module = records.filter((record) => record.moduleId === fed.moduleId);
    const last = this.last.get(idOf(fed));
    const one = last === undefined ? undefined : module.find((record) => record.instanceId === last);
    return one ? [one] : module;
  }
}

/** What host.ts syncOverlayPanels decides from: the panels behind each setup's items, and those feeding an overlay OBS has open. */
export interface OverlayPanelInput {
  /** The user started the overlays (Game overlays on, not hidden for now). */
  started: boolean;
  /** The setups that can show now (game-overlay-service.ts `liveSetups`). */
  live: ReadonlySet<string>;
  /** Each setup with the panels behind its items. */
  setups: readonly { id: string; panels: readonly string[] }[];
  /** The panels feeding an overlay open in OBS, whether game overlays are on or not. */
  streamed: readonly string[];
}

/**
 * Which panels run out of sight for the overlays, and which rest (their view kept, paused): once started, the panels
 * behind the items of a setup that can show now run, and those of the other setups rest; a panel in several setups runs
 * when any of them can show. A panel feeding an overlay OBS has open runs too. Stopped, none runs or rests for the game overlays.
 */
export function overlayPanelPlan(input: OverlayPanelInput): { running: Set<string>; resting: Set<string> } {
  const running = new Set(input.streamed);
  const resting = new Set<string>();
  if (input.started) {
    for (const setup of input.setups) if (input.live.has(setup.id)) for (const id of setup.panels) running.add(id);
    for (const setup of input.setups) if (!input.live.has(setup.id)) for (const id of setup.panels) if (!running.has(id)) resting.add(id);
  }
  return { running, resting };
}

/**
 * Puts a plan into Panel views: each panel gets its reason (`overlay` to run, `resting` to keep its view paused) and a
 * view when it has none (`open`), and only then do the reasons no longer wanted go, so a panel moving between running
 * and resting keeps its page. One still running with its game, shown in its workspace or over the game stays.
 */
export function applyOverlayPlan(views: Pick<PanelViews, "keepRunning" | "letGo" | "keptIds" | "has">, plan: { running: ReadonlySet<string>; resting: ReadonlySet<string> }, open: (instanceId: string) => void): void {
  const wanted = [["overlay", plan.running], ["resting", plan.resting]] as const;
  for (const [why, ids] of wanted) {
    for (const instanceId of ids) {
      views.keepRunning(instanceId, why);
      if (!views.has(instanceId)) open(instanceId);
    }
  }
  for (const [why, ids] of wanted) for (const instanceId of views.keptIds(why)) if (!ids.has(instanceId)) views.letGo(instanceId, why);
}
