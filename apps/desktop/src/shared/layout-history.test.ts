import { describe, expect, it } from "vitest";
import { LayoutHistory, type Part } from "./layout-history";

/** Setups as plain maps of item id to a number; `room`: how many items a setup may hold. */
function world(start: Record<string, Record<string, number>>, room = 10) {
  const setups = new Map(Object.entries(start).map(([id, items]) => [id, new Map(Object.entries(items))]));
  const writes: string[] = [];
  const history = new LayoutHistory<number>({
    read: (setupId, id) => setups.get(setupId)?.get(id) ?? null,
    write: (part, to) => {
      const items = setups.get(part.setupId)!;
      if (to === null) items.delete(part.id);
      else if (!items.has(part.id) && items.size >= room) return false;
      else items.set(part.id, to);
      writes.push(`${part.setupId}.${part.id}=${to}`);
      return true;
    },
    same: (a, b) => a === b,
  });
  const read = (setupId: string) => Object.fromEntries(setups.get(setupId)!);
  /** Does something and keeps it as one step, the way the layout does: read before, change, read after. */
  const act = (targets: [string, string][], change: () => void) => {
    const before = targets.map(([setupId, id]) => setups.get(setupId)!.get(id) ?? null);
    change();
    return history.record(targets.map(([setupId, id], index): Part<number> => ({ setupId, id, before: before[index]!, after: setups.get(setupId)!.get(id) ?? null })));
  };
  return { setups, history, read, act, writes };
}

describe("LayoutHistory", () => {
  it("takes a step of many items back as one, and does it again", () => {
    const { setups, history, read, act } = world({ s: { a: 1, b: 2, c: 3 } });
    act([["s", "a"], ["s", "b"]], () => {
      setups.get("s")!.set("a", 10);
      setups.get("s")!.set("b", 20);
    });
    expect(history.canUndo).toBe(true);
    expect(history.undo()?.parts).toHaveLength(2);
    expect(read("s")).toEqual({ a: 1, b: 2, c: 3 });
    expect(history).toMatchObject({ canUndo: false, canRedo: true });
    history.redo();
    expect(read("s")).toEqual({ a: 10, b: 20, c: 3 });
  });

  it("makes no step when nothing changed, and leaves out the parts that stayed", () => {
    const { setups, history, act } = world({ s: { a: 1, b: 2 } });
    expect(act([["s", "a"]], () => {})).toBe(false);
    expect(history.canUndo).toBe(false);
    act([["s", "a"], ["s", "b"]], () => setups.get("s")!.set("a", 5));
    expect(history.undo()?.parts.map((part) => part.id)).toEqual(["a"]);
  });

  it("brings a removed item back exactly, and removes it again", () => {
    const { setups, history, read, act } = world({ s: { a: 7, b: 2 } });
    act([["s", "a"], ["s", "b"]], () => {
      setups.get("s")!.delete("a");
      setups.get("s")!.delete("b");
    });
    expect(read("s")).toEqual({});
    history.undo();
    expect(read("s")).toEqual({ a: 7, b: 2 });
    history.redo();
    expect(read("s")).toEqual({});
  });

  it("undoes Move to… in both setups", () => {
    const { setups, history, read, act } = world({ from: { a: 1 }, to: {} });
    act([["from", "a"], ["to", "a"]], () => {
      setups.get("from")!.delete("a");
      setups.get("to")!.set("a", 1);
    });
    history.undo();
    expect([read("from"), read("to")]).toEqual([{ a: 1 }, {}]);
  });

  it("forgets what could be done again after something new", () => {
    const { setups, history, act } = world({ s: { a: 1 } });
    act([["s", "a"]], () => setups.get("s")!.set("a", 2));
    history.undo();
    act([["s", "a"]], () => setups.get("s")!.set("a", 3));
    expect(history.canRedo).toBe(false);
  });

  it("never writes over an item that changed since, drops that step and tries the one before", () => {
    const { setups, history, read, act } = world({ s: { a: 1, b: 1 } });
    act([["s", "a"]], () => setups.get("s")!.set("a", 2));
    act([["s", "b"]], () => setups.get("s")!.set("b", 2));
    // b is moved in the game: its step is stale.
    setups.get("s")!.set("b", 9);
    expect(history.undo()?.parts[0]?.id).toBe("a");
    expect(read("s")).toEqual({ a: 1, b: 9 });
    expect(history.canUndo).toBe(false);
  });

  it("drops a step of many when only one of them changed since", () => {
    const { setups, history, read, act } = world({ s: { a: 1, b: 1 } });
    act([["s", "a"], ["s", "b"]], () => {
      setups.get("s")!.set("a", 2);
      setups.get("s")!.set("b", 2);
    });
    setups.get("s")!.delete("b");
    expect(history.undo()).toBeNull();
    expect(read("s")).toEqual({ a: 2 });
  });

  it("lets an item leave before another comes back, so a full setup has the room", () => {
    const { setups, history, read, act, writes } = world({ s: { a: 1 } }, 1);
    // One step swaps a for b; undoing it takes b out before a comes back.
    act([["s", "a"], ["s", "b"]], () => {
      setups.get("s")!.delete("a");
      setups.get("s")!.set("b", 2);
    });
    writes.length = 0;
    history.undo();
    expect(read("s")).toEqual({ a: 1 });
    expect(writes).toEqual(["s.b=null", "s.a=1"]);
  });

  it("puts back what it wrote when a part can't be written, and drops the step", () => {
    const { setups, history, read, act } = world({ s: { a: 1, b: 1 } }, 2);
    act([["s", "a"], ["s", "b"]], () => {
      setups.get("s")!.set("a", 2);
      setups.get("s")!.delete("b");
    });
    // The setup filled up meanwhile: b can't come back.
    setups.get("s")!.set("c", 5);
    expect(history.undo()).toBeNull();
    expect(read("s")).toEqual({ a: 2, c: 5 });
    expect(history).toMatchObject({ canUndo: false, canRedo: false });
  });

  it("keeps at most its limit of steps", () => {
    const setups = { v: 0 };
    const history = new LayoutHistory<number>({ read: () => setups.v, write: (_part, to) => ((setups.v = to ?? 0), true), same: (a, b) => a === b }, 3);
    for (let value = 1; value <= 5; value++) history.record([{ setupId: "s", id: "a", before: value - 1, after: value }]), (setups.v = value);
    let undone = 0;
    while (history.undo()) undone++;
    expect(undone).toBe(3);
    expect(setups.v).toBe(2);
  });
});

// The Undo on a remove's toast (renderer/components/layout/removal-undo.ts) takes back one step by its id.
describe("LayoutHistory.undoStep", () => {
  /** Removes an item as one step tagged "remove", and answers with that step's id. */
  function removing(setups: Map<string, Map<string, number>>, history: LayoutHistory<number>, setupId: string, id: string): number {
    const before = setups.get(setupId)!.get(id)!;
    setups.get(setupId)!.delete(id);
    history.record([{ setupId, id, before, after: null }], "remove");
    return history.steps("remove").at(-1)!.id;
  }

  it("takes back an older remove only, leaving the changes made after it", () => {
    const { setups, history, read, act } = world({ s: { a: 1, b: 2 } });
    const step = removing(setups, history, "s", "a");
    act([["s", "b"]], () => setups.get("s")!.set("b", 20));
    expect(history.undoStep(step)?.id).toBe(step);
    expect(read("s")).toEqual({ a: 1, b: 20 });
    expect(history.steps("remove")).toEqual([]);
    // Ctrl+Z still takes back the newer change; the remove is not on redo, as later steps came after it.
    history.undo();
    expect(read("s")).toEqual({ a: 1, b: 2 });
    history.redo();
    expect(read("s")).toEqual({ a: 1, b: 20 });
  });

  it("undoes the newest step like Ctrl+Z, so it can be done again", () => {
    const { setups, history, read } = world({ s: { a: 1 } });
    const step = removing(setups, history, "s", "a");
    history.undoStep(step);
    expect(history).toMatchObject({ canUndo: false, canRedo: true });
    history.redo();
    expect(read("s")).toEqual({});
  });

  it("never takes a step back twice: after Ctrl+Z took it, the toast finds nothing", () => {
    const { setups, history, read, writes } = world({ s: { a: 1, b: 2 } });
    const first = removing(setups, history, "s", "a");
    const second = removing(setups, history, "s", "b");
    history.undo();
    expect(read("s")).toEqual({ b: 2 });
    expect(history.undoStep(second)).toBeNull();
    expect(read("s")).toEqual({ b: 2 });
    // Each remove has its own: undoing the first doesn't bring back the second's item, nor break it.
    const writesBefore = writes.length;
    expect(history.undoStep(first)?.id).toBe(first);
    expect(read("s")).toEqual({ a: 1, b: 2 });
    expect(writes.length).toBe(writesBefore + 1);
  });

  it("drops a remove whose item came back some other way (made again with the same id)", () => {
    const { setups, history, read } = world({ s: { a: 1 } });
    const step = removing(setups, history, "s", "a");
    setups.get("s")!.set("a", 7);
    expect(history.undoStep(step)).toBeNull();
    expect(read("s")).toEqual({ a: 7 });
    expect(history.steps()).toEqual([]);
  });

  it("drops a remove that can't be written back (the setup is full now)", () => {
    const { setups, history, read } = world({ s: { a: 1, b: 2 } }, 2);
    const step = removing(setups, history, "s", "a");
    setups.get("s")!.set("c", 3);
    expect(history.undoStep(step)).toBeNull();
    expect(read("s")).toEqual({ b: 2, c: 3 });
  });

  it("gives every step its own id, across histories", () => {
    const one = world({ s: { a: 1 } });
    const two = world({ s: { a: 1 } });
    const a = removing(one.setups, one.history, "s", "a");
    const b = removing(two.setups, two.history, "s", "a");
    expect(a).not.toBe(b);
    expect(two.history.undoStep(a)).toBeNull();
  });
});

describe("a step that made a setup", () => {
  const rig = (there: "made" | "there" | "no") => {
    const items = new Map<string, number>([["a", 1]]);
    const calls: string[] = [];
    const history = new LayoutHistory<number>({
      read: (_setup, id) => items.get(id) ?? null,
      write: (part, to) => {
        calls.push(`write ${to}`);
        if (to === null) items.delete(part.id);
        else items.set(part.id, to);
        return true;
      },
      same: (a, b) => a === b,
      make: (setup) => (calls.push(`make ${setup}`), there),
      drop: (setup) => void calls.push(`drop ${setup}`),
    });
    history.record([{ setupId: "s", id: "a", before: null, after: 1 }], undefined, "s");
    return { history, calls };
  };

  it("drops it after undo and makes it before redo", () => {
    const { history, calls } = rig("made");
    history.undo();
    history.redo();
    expect(calls).toEqual(["write null", "drop s", "make s", "write 1"]);
  });

  it("leaves alone a setup someone else made meanwhile", () => {
    const { history, calls } = rig("there");
    history.undo();
    history.redo();
    calls.length = 0;
    history.undo();
    expect(calls).toEqual(["write null"]);
  });

  it("is dropped when the setup can't be made", () => {
    const { history } = rig("no");
    history.undo();
    expect(history.redo()).toBeNull();
    expect(history.canRedo).toBe(false);
  });
});
