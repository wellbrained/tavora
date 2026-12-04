import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEFT_CAP_BYTES, LEFT_KEPT_MS, LEFT_MEMORY_CHECK_MS, LeftWorkspace, lowOnMemory } from "./left-workspace";
import type { KeepReason, PanelViewAdapter } from "./panel-views";

const MB = 1024 * 1024;

/** Panel views as far as the kept workspace sees them: which views there are, what keeps each, and which were let go. */
function rig() {
  const views = new Set<string>();
  const keep = new Map<string, Set<KeepReason>>();
  const lent = new Set<string>();
  const released: string[] = [];
  const browsers = new Set<string>();
  const world = { memory: 100 * MB as number | null, low: false };
  const panels = {
    get: (id: string) => (views.has(id) ? ({ kind: browsers.has(id) ? "browser" : "module" } as PanelViewAdapter) : undefined),
    has: (id: string) => views.has(id),
    isLent: (id: string) => lent.has(id),
    isKept: (id: string, why?: KeepReason) => (why ? (keep.get(id)?.has(why) ?? false) : (keep.get(id)?.size ?? 0) > 0),
    keepRunning: (id: string, why: KeepReason = "overlay") => void keep.set(id, new Set([...(keep.get(id) ?? []), why])),
    stopKeeping: (id: string, why: KeepReason = "overlay") => {
      keep.get(id)?.delete(why);
      if (keep.get(id)?.size === 0) keep.delete(id);
    },
    letGo: (id: string, why: KeepReason = "overlay") => {
      panels.stopKeeping(id, why);
      if (!keep.has(id)) {
        views.delete(id);
        released.push(id);
      }
    },
  };
  const left = new LeftWorkspace({ panels, memoryOf: () => world.memory, lowOnMemory: () => world.low });
  const open = (...ids: string[]) => ids.forEach((id) => views.add(id));
  /** Leaves `from` with these panels, as the host does: the views not kept go. */
  const leave = (from: string | null, ids: string[], to: string | null) => {
    left.leave(from === null ? null : { workspaceId: from, instanceIds: ids }, to);
    for (const id of ids) if (!keep.has(id) && !lent.has(id)) views.delete(id);
  };
  const keptLeft = () => [...keep].filter(([, why]) => why.has("left")).map(([id]) => id);
  return { left, views, keep, lent, browsers, released, world, open, leave, keptLeft };
}

describe("LeftWorkspace", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps the workspace just left and gives its panels back when it is opened again", () => {
    const r = rig();
    r.open("a1", "a2");
    r.leave("A", ["a1", "a2"], "B");
    expect(r.keptLeft()).toEqual(["a1", "a2"]);
    expect(r.views.has("a1")).toBe(true);
    r.open("b1");
    r.leave("B", ["b1"], "A");
    // A is shown again with the same views; B is the one kept now.
    expect(r.views.has("a1")).toBe(true);
    expect(r.left.entered("A")).toBe(true);
    expect(r.keptLeft()).toEqual(["b1"]);
    expect(r.released).toEqual([]);
  });

  it("keeps only the last workspace left", () => {
    const r = rig();
    r.open("a1");
    r.leave("A", ["a1"], "B");
    r.left.entered("B");
    r.open("b1");
    r.leave("B", ["b1"], "C");
    expect(r.left.entered("C")).toBe(false);
    expect(r.released).toEqual(["a1"]);
    expect(r.keptLeft()).toEqual(["b1"]);
  });

  it("keeps it across Home, and lets it go once another workspace is left", () => {
    const r = rig();
    r.open("a1");
    r.leave("A", ["a1"], null);
    // From Home to B: A is still the one just left.
    r.leave(null, [], "B");
    expect(r.keptLeft()).toEqual(["a1"]);
    r.left.entered("B");
    r.open("b1");
    r.leave("B", ["b1"], null);
    expect(r.released).toEqual(["a1"]);
    // From Home back to B: its views are there.
    r.leave(null, [], "B");
    expect(r.left.entered("B")).toBe(true);
    expect(r.keep.size).toBe(0);
  });

  it("keeps nothing over the size cap, and the one kept before goes anyway", () => {
    const r = rig();
    r.open("a1");
    r.leave("A", ["a1"], "B");
    r.world.memory = LEFT_CAP_BYTES + 1;
    r.open("b1");
    r.leave("B", ["b1"], "C");
    expect(r.keptLeft()).toEqual([]);
    expect(r.released).toEqual(["a1"]);
    expect(r.views.has("b1")).toBe(false);
  });

  it("keeps nothing when the memory can't be told, Windows runs low or a game runs", () => {
    for (const setup of [(r: ReturnType<typeof rig>) => (r.world.memory = null), (r: ReturnType<typeof rig>) => (r.world.low = true), (r: ReturnType<typeof rig>) => r.left.gamesRunning(new Set(["g"]))]) {
      const r = rig();
      setup(r);
      r.open("a1");
      r.leave("A", ["a1"], "B");
      expect(r.keptLeft()).toEqual([]);
    }
  });

  it("leaves panels lent to the game or kept for the overlays as they are", () => {
    const r = rig();
    r.open("a1", "a2", "a3");
    r.lent.add("a1");
    r.keep.set("a2", new Set(["overlay"]));
    r.leave("A", ["a1", "a2", "a3"], "B");
    expect(r.keptLeft()).toEqual(["a3"]);
    r.leave(null, [], "C");
    r.left.letGo();
    expect(r.released).toEqual(["a3"]);
    expect(r.keep.get("a2")).toEqual(new Set(["overlay"]));
  });

  it("keeps no Browser tab: hidden, it would go on playing", () => {
    const r = rig();
    r.open("a1", "web");
    r.browsers.add("web");
    r.leave("A", ["a1", "web"], "B");
    expect(r.keptLeft()).toEqual(["a1"]);
    expect(r.views.has("web")).toBe(false);
  });

  it("gives back nothing for a page that started anew while kept", () => {
    const r = rig();
    r.open("a1");
    r.leave("A", ["a1"], "B");
    // Its module changed owner: the view went, its keep reason stayed (PanelViews.restart).
    r.views.delete("a1");
    r.leave("B", [], "A");
    expect(r.left.entered("A")).toBe(false);
    expect(r.keep.size).toBe(0);
  });

  it("lets go after a while unused", () => {
    const r = rig();
    r.open("a1");
    r.leave("A", ["a1"], "B");
    vi.advanceTimersByTime(LEFT_KEPT_MS - 1);
    expect(r.released).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(r.released).toEqual(["a1"]);
  });

  it("stops counting once it is opened again", () => {
    const r = rig();
    r.open("a1");
    r.leave("A", ["a1"], "B");
    r.leave("B", [], "A");
    r.left.entered("A");
    vi.advanceTimersByTime(LEFT_KEPT_MS * 2);
    expect(r.released).toEqual([]);
  });

  it("lets go when Windows runs low on memory", () => {
    const r = rig();
    r.open("a1");
    r.leave("A", ["a1"], "B");
    vi.advanceTimersByTime(LEFT_MEMORY_CHECK_MS);
    expect(r.released).toEqual([]);
    r.world.low = true;
    vi.advanceTimersByTime(LEFT_MEMORY_CHECK_MS);
    expect(r.released).toEqual(["a1"]);
  });

  it("lets go when a game starts, unless it is the kept workspace's own game", () => {
    const r = rig();
    r.open("a1");
    r.leave("game-a", ["a1"], "B");
    r.left.gamesRunning(new Set(["game-a"]));
    expect(r.released).toEqual([]);
    // Still running: nothing new started.
    r.left.gamesRunning(new Set(["game-a"]));
    expect(r.released).toEqual([]);
    r.left.gamesRunning(new Set(["game-a", "game-b"]));
    expect(r.released).toEqual(["a1"]);
  });

  it("lets go when its workspace goes to Trash", () => {
    const r = rig();
    r.open("a1");
    r.leave("A", ["a1"], "B");
    r.left.forgetGone((id) => id !== "B");
    expect(r.released).toEqual([]);
    r.left.forgetGone((id) => id !== "A");
    expect(r.released).toEqual(["a1"]);
  });

  it("lets go of one being opened again when the opening goes elsewhere", () => {
    const r = rig();
    r.open("a1");
    r.leave("A", ["a1"], "B");
    // Opening A starts, but another workspace is opened before A was shown.
    r.leave("B", [], "A");
    r.leave(null, [], "C");
    expect(r.released).toEqual(["a1"]);
  });

  it("stops its timers when Tavora quits", () => {
    const r = rig();
    r.open("a1");
    r.leave("A", ["a1"], "B");
    r.left.stop();
    vi.advanceTimersByTime(LEFT_KEPT_MS);
    expect(r.released).toEqual([]);
  });
});

describe("lowOnMemory", () => {
  it("is low below 1 GB free, or a tenth of all memory when that is more", () => {
    expect(lowOnMemory(900 * MB, 4096 * MB)).toBe(true);
    expect(lowOnMemory(1100 * MB, 4096 * MB)).toBe(false);
    expect(lowOnMemory(1500 * MB, 32768 * MB)).toBe(true);
    expect(lowOnMemory(4000 * MB, 32768 * MB)).toBe(false);
  });
});
