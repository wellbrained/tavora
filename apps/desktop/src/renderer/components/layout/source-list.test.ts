import { describe, expect, it } from "vitest";
import type { LayoutItemView, LayoutSourceChild, LayoutSourceView } from "../../../shared/layout-view";
import { addedRows, searchRows, sourceRows, sourceSections, whereLine } from "./source-list";

const child = (key: string, extra: Partial<LayoutSourceChild> = {}): LayoutSourceChild => ({ key, name: key, group: false, item: null, block: null, ...extra });
const source = (id: string, name: string, moduleId: string, workspaceId: string, extra: Partial<LayoutSourceView> = {}): LayoutSourceView => ({ id, name, moduleId, workspaceId, from: workspaceId, game: null, block: null, children: null, ...extra });
const item = (id: string, name: string, moduleId: string, target: LayoutItemView["target"], from = "Personal") =>
  ({ id, name, moduleId, target, from, keyTarget: { owner: "", moduleId, workspaceId: from, key: "" } }) as LayoutItemView;
const names: Record<string, string> = { clocks: "Clock & Counter", todos: "To-Dos", sc2: "SC2 Companion" };
const moduleName = (id: string) => names[id];

const sources = [
  source("t", "To-Dos", "todos", "Personal"),
  source("c", "Clock & Counter", "clocks", "Personal", { children: [child("live", { item: "i1", block: "in-setup" }), child("pair", { group: true }), child("gone", { block: "full" })] }),
  source("s", "Live", "sc2", "StarCraft II", { children: [child("card")] }),
  source("c2", "Second", "clocks", "Personal", { children: [child("cd")] }),
  source("x", "Not here", "todos", "Personal", { block: "game-only" }),
];
const view = { sources, items: [item("i2", "Old frame", "clocks", { kind: "panel", instanceId: "c" }), item("i1", "live", "clocks", { kind: "overlay", owner: "", moduleId: "clocks", workspaceId: "Personal", key: "live" })] };

describe("the Sources list", () => {
  const rows = sourceRows(view, moduleName);

  it("lists what is in the setup or can be added, never a listing panel as a whole", () => {
    expect(rows.map((row) => row.key)).toEqual(["t", "c:live", "c:pair", "s:card", "c2:cd"]);
    expect(rows[0]).toMatchObject({ whole: true, add: { id: "t" } });
    expect(rows[1]).toMatchObject({ item: "i1", add: null });
    expect(rows[2]).toMatchObject({ group: true, add: { id: "c", key: "pair" } });
  });

  it("keeps the setup's own order on top, with items no row stands for", () => {
    const added = addedRows(view, rows, moduleName);
    expect(added.map((row) => [row.item, row.name, row.panel])).toEqual([["i2", "Old frame", "Clock & Counter"], ["i1", "live", "Clock & Counter"]]);
  });

  it("names the module only where the panel is named differently", () => {
    expect(whereLine(rows[1]!)).toBe("Personal › Clock & Counter");
    expect(whereLine(rows[3]!)).toBe("StarCraft II › SC2 Companion: Live");
  });

  it("groups by workspace, and a module's things under one line", () => {
    const sections = sourceSections(rows);
    expect(sections.map((section) => section.name)).toEqual(["Personal", "StarCraft II"]);
    expect(sections[0]!.entries.map((entry) => (entry.module === null ? [entry.row.key] : entry.rows.map((row) => row.key)))).toEqual([["t"], ["c:live", "c:pair", "c2:cd"]]);
  });

  it("keeps two workspaces of the same name apart", () => {
    const twins = sourceRows({ items: [], sources: [source("a", "To-Dos", "todos", "w1", { from: "Same" }), source("b", "To-Dos", "todos", "w2", { from: "Same" })] }, moduleName);
    expect(sourceSections(twins)).toHaveLength(2);
  });

  it("searches names, panels, modules, workspaces and linked groups", () => {
    const keys = (query: string) => searchRows(rows, query, "Linked group").map((row) => row.key);
    expect(keys("starcraft")).toEqual(["s:card"]);
    expect(keys("companion")).toEqual(["s:card"]);
    expect(keys("second")).toEqual(["c2:cd"]);
    expect(keys("linked")).toEqual(["c:pair"]);
    expect(keys("zzz")).toEqual([]);
  });
});
