import { describe, expect, it } from "vitest";
import type { ModulePermissions } from "./host-api";
import { asksMore, checkSummary, updateAllPlan, waitingUpdates, type WaitingUpdate } from "./module-updates";

const none = { network: [], connectors: [], folders: [] };
const module = (id: string, name: string, asks: ModulePermissions | null): WaitingUpdate => ({
  id,
  name,
  update: asks ? { version: "2.0.0", asks } : null,
});

describe("module updates", () => {
  const modules = [
    module("b.hosts", "Beta", { network: ["api.example.com"], connectors: [], folders: [] }),
    module("a.plain", "Alpha", none),
    module("c.idle", "Gamma", null),
    module("d.connector", "Delta", { network: [], connectors: ["discord"], folders: [] }),
    module("e.plain", "Epsilon", none),
  ];

  it("lists only modules with an update, by name", () => {
    expect(waitingUpdates(modules).map((item) => item.id)).toEqual(["a.plain", "b.hosts", "d.connector", "e.plain"]);
  });

  it("tells updates that need a yes from those that do not", () => {
    expect(asksMore({ asks: none })).toBe(false);
    expect(asksMore({ asks: { network: ["api.example.com"], connectors: [], folders: [] } })).toBe(true);
    expect(asksMore({ asks: { network: [], connectors: ["discord"], folders: [] } })).toBe(true);
    expect(asksMore({ asks: { network: [], connectors: [], folders: ["Documents/Game|sav|"] } })).toBe(true);
    expect(asksMore({ asks: { ...none, withGame: true } })).toBe(true);
  });

  it("updates the plain ones first, then asks for each of the others in list order", () => {
    expect(updateAllPlan(modules)).toEqual({ now: ["a.plain", "e.plain"], ask: ["b.hosts", "d.connector"] });
    expect(updateAllPlan([])).toEqual({ now: [], ask: [] });
  });
});

describe("what Check for updates says", () => {
  const plain = { network: [], connectors: [], folders: [] };
  const waiting = (id: string): WaitingUpdate => ({ id, name: id, update: { version: "2.0.0", asks: plain } });
  const blocked = (id: string, needs: string): WaitingUpdate => ({ id, name: id, update: null, updateNeedsNewer: { version: "2.0.0", needs } });
  const current = (id: string): WaitingUpdate => ({ id, name: id, update: null });

  it("puts updates waiting first, then the ones it installed, then the ones that need a newer Tavora", () => {
    expect(checkSummary(1, [waiting("a"), waiting("b"), blocked("c", "1.0.48")])).toEqual({ kind: "found", count: 2 });
    expect(checkSummary(1, [current("a"), blocked("c", "1.0.48")])).toEqual({ kind: "updated", count: 1 });
    expect(checkSummary(0, [current("a"), blocked("c", "1.0.48")])).toEqual({ kind: "needs-newer", count: 1, needs: "1.0.48" });
    expect(checkSummary(0, [current("a")])).toEqual({ kind: "current" });
  });

  it("names the Tavora version only when every blocked update needs the same one", () => {
    expect(checkSummary(0, [blocked("a", "1.0.48"), blocked("b", "1.0.48")])).toEqual({ kind: "needs-newer", count: 2, needs: "1.0.48" });
    expect(checkSummary(0, [blocked("a", "1.0.48"), blocked("b", "1.0.50")])).toEqual({ kind: "needs-newer", count: 2, needs: null });
  });
});
