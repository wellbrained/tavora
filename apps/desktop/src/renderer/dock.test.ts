// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createDockview, Orientation, type DockviewApi } from "dockview-vue";
import { DOCK_GAP, dropAllowed, fromDockview, gapShares, groupConstraints, withGaps, heightSpans, layoutAround, leastAlong, maximizedPanel, MISSING_MODULE_SIZE, PANEL_COMPONENT, PANEL_FLOOR, panelInfo, placePanel, TAB_HEIGHT, toDockview, widthSpans, type GroupShape, type Sizes } from "./dock";
import type { HostViewState, LayoutGroup, LayoutSplit, PanelView, SavedLayout } from "../shared/host-api";
import type { Slots } from "../shared/panel-layout";

describe("what docking knows about a panel", () => {
  const panel = (moduleId: string, panelType: string | null = null): PanelView => ({ instanceId: "p", moduleId, panelType, name: "Discord", status: "unavailable", waiting: false, content: null });
  const module = { id: "a.notes", name: "Notes", minWidth: 300, minHeight: 200, panels: [{ id: "big", minWidth: 500, minHeight: 400 }] } as unknown as HostViewState["modules"][number];

  it("takes the room its module or panel type asks for, plus the card border", () => {
    expect(panelInfo(panel("a.notes"), [module])).toMatchObject({ minWidth: 302, minHeight: 202, module: { id: "a.notes", name: "Notes" } });
    expect(panelInfo(panel("a.notes", "big"), [module])).toMatchObject({ minWidth: 502, minHeight: 402 });
  });

  it("raises a minimum under Tavora's floor of 200×96, each side on its own", () => {
    const tiny = { id: "a.tiny", name: "Tiny", minWidth: 120, minHeight: 300, panels: [{ id: "dot", minWidth: 1, minHeight: 1 }, { id: "strip", minWidth: 400, minHeight: 40 }] } as unknown as HostViewState["modules"][number];
    expect(PANEL_FLOOR).toEqual({ minWidth: 200, minHeight: 96 });
    expect(panelInfo(panel("a.tiny"), [tiny])).toMatchObject({ minWidth: 202, minHeight: 302 });
    expect(panelInfo(panel("a.tiny", "dot"), [tiny])).toMatchObject({ minWidth: 202, minHeight: 98 });
    expect(panelInfo(panel("a.tiny", "strip"), [tiny])).toMatchObject({ minWidth: 402, minHeight: 98 });
    // The room kept for a module that isn't there is over the floor already.
    expect(MISSING_MODULE_SIZE.minWidth).toBeGreaterThanOrEqual(PANEL_FLOOR.minWidth);
    expect(MISSING_MODULE_SIZE.minHeight).toBeGreaterThanOrEqual(PANEL_FLOOR.minHeight);
  });

  it("still has a size when its module is not installed, so it can be docked", () => {
    expect(panelInfo(panel("wellbrained.discord"), [module])).toEqual({ title: "Discord", minWidth: MISSING_MODULE_SIZE.minWidth + 2, minHeight: MISSING_MODULE_SIZE.minHeight + 2 });
    expect(panelInfo(undefined, [module])).toBeUndefined();
  });
});
import { gridName, gridTemplate, LAYOUT_TEMPLATES, templateRects } from "../shared/layout-templates";

describe("the maximized group", () => {
  const layout: SavedLayout = {
    width: 1000,
    height: 600,
    direction: "row",
    root: {
      kind: "split",
      size: 600,
      children: [
        { kind: "group", size: 400, panels: ["a"], active: "a" },
        { kind: "group", size: 600, panels: ["b", "c"], active: "c" },
      ],
    },
  };
  const info = () => ({ title: "x", minWidth: 0, minHeight: 0 });

  it("is marked on the group of the panel given, and found again", () => {
    const saved = fromDockview(toDockview(layout, info), "b");
    expect(saved?.root.children[1]).toMatchObject({ panels: ["b", "c"], maximized: true });
    expect(saved?.root.children[0]).not.toHaveProperty("maximized");
    expect(maximizedPanel(saved)).toBe("c");
  });

  it("is not there when no group fills the workspace", () => {
    const saved = fromDockview(toDockview(layout, info));
    expect(saved).toEqual(layout);
    expect(maximizedPanel(saved)).toBeNull();
  });

  it("keeps the group the user worked in, so new panels go there after a restart", () => {
    const focused: SavedLayout = { ...layout, root: { ...layout.root, children: [layout.root.children[0]!, { ...layout.root.children[1]!, focused: true } as SavedLayout["root"]["children"][number]] } };
    const json = toDockview(focused, info);
    expect(json.activeGroup).toBe("group-2");
    expect(fromDockview(json)).toEqual(focused);
  });
});

describe("tall and wide panels", () => {
  // A module with a layout for each shape: grid above the controls, or beside them.
  const both: Sizes = { minWidth: 320, minHeight: 440, wide: { minWidth: 500, minHeight: 300 } };
  const info = (sizes: Record<string, Sizes>) => (id: string) => (sizes[id] ? { title: id, ...sizes[id] } : undefined);
  const group = (width: number, height: number, ...ids: string[]): GroupShape => ({ width, height: height + TAB_HEIGHT, panels: ids.map((id) => ({ id })) });

  it("knows the wide minimum of a module or panel type, plus the card border", () => {
    const view = (panelType: string | null): PanelView => ({ instanceId: "p", moduleId: "a.sudoku", panelType, name: "Sudoku", status: "ready", waiting: false, content: null });
    const module = { id: "a.sudoku", name: "Sudoku", minWidth: 320, minHeight: 440, wide: { minWidth: 500, minHeight: 300 }, panels: [{ id: "small", minWidth: 200, minHeight: 200 }] } as unknown as HostViewState["modules"][number];
    expect(panelInfo(view(null), [module])).toMatchObject({ minWidth: 322, minHeight: 442, wide: { minWidth: 502, minHeight: 302 } });
    expect(panelInfo(view("small"), [module])).not.toHaveProperty("wide");
  });

  it("raises a wide minimum under the floor too", () => {
    const view: PanelView = { instanceId: "p", moduleId: "a.bar", panelType: null, name: "Bar", status: "ready", waiting: false, content: null };
    const module = { id: "a.bar", name: "Bar", minWidth: 100, minHeight: 120, wide: { minWidth: 150, minHeight: 40 }, panels: [] } as unknown as HostViewState["modules"][number];
    const sizes = panelInfo(view, [module])!;
    expect(sizes).toMatchObject({ minWidth: 202, minHeight: 122, wide: { minWidth: 202, minHeight: 98 } });
    // The raised tall minimum is wider than it is high, so a low panel only fits the wide layout.
    expect(widthSpans(sizes, 150)).toEqual([{ min: 202, max: Infinity }]);
    expect(heightSpans(sizes, 202)).toEqual([{ min: 98, max: Infinity }]);
  });

  it("lets a drag pass the square where both layouts fit", () => {
    expect(widthSpans(both, 600)).toEqual([{ min: 320, max: Infinity }]);
    expect(heightSpans(both, 600)).toEqual([{ min: 300, max: Infinity }]);
  });

  it("stops a drag at the square where the other layout doesn't fit yet", () => {
    // 450 tall: tall up to 450 wide, wide only from 500, nothing between.
    expect(widthSpans(both, 450)).toEqual([
      { min: 320, max: 450 },
      { min: 500, max: Infinity },
    ]);
    // 450 wide is too narrow for the wide layout, so the panel stays at least square.
    expect(heightSpans(both, 450)).toEqual([{ min: 450, max: Infinity }]);
  });

  it("allows only the layout whose minimum fits", () => {
    expect(widthSpans(both, 350)).toEqual([{ min: 500, max: Infinity }]);
    expect(widthSpans(both, 200)).toEqual([]);
    expect(heightSpans(both, 300)).toEqual([]);
  });

  it("keeps one minimum for any shape when a module has no wide layout", () => {
    const one: Sizes = { minWidth: 500, minHeight: 300 };
    expect(widthSpans(one, 800)).toEqual([{ min: 500, max: Infinity }]);
    expect(heightSpans(one, 500)).toEqual([{ min: 300, max: Infinity }]);
    expect(widthSpans(one, 200)).toEqual([]);
  });

  it("gives a group the stretch that holds its size, and no end where there is none", () => {
    const sizes = info({ g: both });
    expect(groupConstraints(group(400, 450, "g"), sizes)).toEqual({ minimumWidth: 320, maximumWidth: 450, minimumHeight: 440 + TAB_HEIGHT, maximumHeight: Number.MAX_SAFE_INTEGER });
    expect(groupConstraints(group(600, 450, "g"), sizes)).toEqual({ minimumWidth: 500, maximumWidth: Number.MAX_SAFE_INTEGER, minimumHeight: 300 + TAB_HEIGHT, maximumHeight: Number.MAX_SAFE_INTEGER });
  });

  it("falls back to the smallest each side could be before the group is laid out", () => {
    expect(groupConstraints(group(0, -TAB_HEIGHT, "g"), info({ g: both }))).toEqual({ minimumWidth: 320, maximumWidth: Number.MAX_SAFE_INTEGER, minimumHeight: 300 + TAB_HEIGHT, maximumHeight: Number.MAX_SAFE_INTEGER });
  });

  it("makes a group of tabs fit every panel in it", () => {
    const sizes = info({ g: both, notes: { minWidth: 400, minHeight: 200 } });
    expect(groupConstraints(group(420, 450, "g", "notes"), sizes)).toMatchObject({ minimumWidth: 400, maximumWidth: 450 });
  });

  it("finds the least room a panel needs beside or below a group", () => {
    const sizes = info({ g: both });
    // Beside a 450 tall group: tall from 320 wide.
    expect(leastAlong(["g"], true, 450 + TAB_HEIGHT, sizes)).toBe(320);
    // Beside a 350 tall one only the wide layout fits.
    expect(leastAlong(["g"], true, 350 + TAB_HEIGHT, sizes)).toBe(500);
    // Below a 600 wide group: wide from 300 tall, plus the tab bar.
    expect(leastAlong(["g"], false, 600, sizes)).toBe(300 + TAB_HEIGHT);
    expect(leastAlong(["g"], true, 200 + TAB_HEIGHT, sizes)).toBe(Infinity);
  });
});

describe("placing a new panel", () => {
  const fake = (groups: { id: string; width: number; height: number; panels: string[] }[], active?: string) => {
    const added: unknown[] = [];
    const items = groups.map((group) => ({ ...group, panels: group.panels.map((id) => ({ id })) }));
    const api = {
      groups: items,
      activeGroup: items.find((group) => group.id === active),
      getGroup: (id: string) => items.find((group) => group.id === id),
      addPanel: (options: unknown) => added.push(options),
    } as unknown as DockviewApi;
    return { api, added };
  };
  const info = () => ({ title: "Sudoku", minWidth: 320, minHeight: 440 });

  it("goes in as a tab in the active group, so nothing else moves", () => {
    const { api, added } = fake(
      [
        { id: "left", width: 300, height: 800, panels: ["a"] },
        { id: "right", width: 1200, height: 800, panels: ["b"] },
      ],
      "left",
    );
    placePanel(api, "new", info);
    expect(added).toEqual([{ id: "new", component: PANEL_COMPONENT, title: "Sudoku", position: { referenceGroup: "left", direction: "within" } }]);
  });

  it("takes an empty slot first", () => {
    const { api, added } = fake(
      [
        { id: "left", width: 300, height: 800, panels: ["a"] },
        { id: "slot", width: 600, height: 800, panels: [] },
      ],
      "left",
    );
    placePanel(api, "new", info);
    expect(added).toMatchObject([{ position: { referenceGroup: "slot" } }]);
  });

  it("goes into the biggest group when none is active", () => {
    const { api, added } = fake([
      { id: "small", width: 300, height: 800, panels: ["a"] },
      { id: "big", width: 1200, height: 800, panels: ["b"] },
    ]);
    placePanel(api, "new", info);
    expect(added).toMatchObject([{ position: { referenceGroup: "big" } }]);
  });
});

describe("gridTemplate", () => {
  it("lays out even columns and rows", () => {
    expect(templateRects(gridTemplate(3, 2))).toHaveLength(6);
    expect(templateRects(gridTemplate(1, 4)).map((rect) => rect.y)).toEqual([0, 0.25, 0.5, 0.75]);
    expect([gridName(1, 1), gridName(4, 1), gridName(1, 3), gridName(3, 2)]).toEqual(["1 slot", "4 columns", "3 rows", "3 × 2 grid"]);
  });
});

describe("templateRects", () => {
  it("covers the whole area once for every template", () => {
    for (const template of [...LAYOUT_TEMPLATES, gridTemplate(3, 2), gridTemplate(1, 4), gridTemplate(5, 1)]) {
      const area = templateRects(template).reduce((sum, rect) => sum + rect.width * rect.height, 0);
      expect(area).toBeCloseTo(1);
    }
  });

  it("places a main area and two stacked beside it", () => {
    const rects = templateRects(LAYOUT_TEMPLATES.find((template) => template.id === "main-stacked")!);
    expect(rects).toEqual([
      { x: 0, y: 0, width: 0.6, height: 1 },
      { x: 0.6, y: 0, width: 0.4, height: 0.5 },
      { x: 0.6, y: 0.5, width: 0.4, height: 0.5 },
    ]);
  });
});

describe("laying out panels opened together (panels.openMany)", () => {
  // Another module's panel "other" on the left (400 px), the clicking panel "anchor" with a second tab on the right (600 px).
  const layout: SavedLayout = {
    width: 1000,
    height: 600,
    direction: "row",
    root: {
      kind: "split",
      size: 600,
      children: [
        { kind: "group", size: 400, panels: ["other"], active: "other" },
        { kind: "group", size: 600, panels: ["anchor", "tab"], active: "anchor", focused: true },
      ],
    },
  };
  const roomy = () => ({ title: "x", minWidth: 0, minHeight: 0 });
  // These layouts have no gaps, so the sizes come out round; the gaps have their own test below.
  const around = (saved: SavedLayout, anchor: string, parts: Slots, info: Parameters<typeof layoutAround>[3]) => layoutAround(saved, anchor, parts, info, 0);
  const slots = (top: "row" | "column"): Slots => ({
    split: top,
    parts: [
      { size: 1, slots: { panel: "anchor" } },
      { size: 2, slots: { split: top === "row" ? "column" : "row", parts: [{ size: 1, slots: { panel: "map" } }, { size: 1, slots: { panel: "bosses" } }] } },
    ],
  });

  it("splits the clicking panel's group in the layout's sizes and leaves the rest as it was", () => {
    const result = around(layout, "anchor", slots("column"), roomy);
    expect(result?.placed).toEqual(["map", "bosses"]);
    expect(result?.layout.root.children[0]).toEqual(layout.root.children[0]);
    expect(result?.layout.root.children[1]).toEqual({
      kind: "split",
      size: 600,
      children: [
        { kind: "group", size: 200, panels: ["anchor", "tab"], active: "anchor", focused: true },
        {
          kind: "split",
          size: 400,
          children: [
            { kind: "group", size: 300, panels: ["map"], active: "map" },
            { kind: "group", size: 300, panels: ["bosses"], active: "bosses" },
          ],
        },
      ],
    });
  });

  it("puts the parts of a layout running the same way as the group's row into that row, sharing the group's size", () => {
    const result = around(layout, "anchor", slots("row"), roomy);
    const children = result?.layout.root.children ?? [];
    expect(children.map((child) => child.size)).toEqual([400, 200, 400]);
    expect(children[0]).toEqual(layout.root.children[0]);
    expect(children[1]).toMatchObject({ kind: "group", panels: ["anchor", "tab"] });
    // The column inside measures its parts against the group's height.
    expect(children[2]).toMatchObject({ kind: "split", children: [{ size: 300, panels: ["map"] }, { size: 300, panels: ["bosses"] }] });
  });

  it("opens a panel whose slot would be too small as a tab behind the clicking one", () => {
    // Map and Bosses need 350 px of width; their row gives each 200 of the group's 600.
    const info = (id: string) => (id === "map" || id === "bosses" ? { title: id, minWidth: 350, minHeight: 0 } : roomy());
    const result = around(layout, "anchor", slots("column"), info);
    expect(result?.placed).toEqual(["bosses", "map"]);
    // Map, laid out first, leaves first; Bosses then has the whole lower part and fits.
    expect(result?.layout.root.children[1]).toEqual({
      kind: "split",
      size: 600,
      children: [
        { kind: "group", size: 200, panels: ["anchor", "tab", "map"], active: "anchor", focused: true },
        { kind: "group", size: 400, panels: ["bosses"], active: "bosses" },
      ],
    });
  });

  it("keeps the clicking panel's slot big enough for the panels that become tabs there, so nothing outside moves", () => {
    // Map needs 350 px of width and gets 300: it would become a tab beside the anchor, whose slot is 300 too. So Bosses
    // leaves as well and everything stays in the group, which then needs no more room than it has.
    const info = (id: string) => (id === "map" ? { title: id, minWidth: 350, minHeight: 0 } : roomy());
    const result = around(layout, "anchor", { split: "row", parts: [{ size: 1, slots: { panel: "anchor" } }, { size: 1, slots: { split: "column", parts: [{ size: 1, slots: { panel: "map" } }, { size: 1, slots: { panel: "bosses" } }] } }] }, info);
    expect(result?.layout.root.children).toHaveLength(2);
    expect(result?.layout.root.children[0]).toEqual(layout.root.children[0]);
    expect(result?.layout.root.children[1]).toMatchObject({ kind: "group", size: 600, panels: ["anchor", "tab", "map", "bosses"], active: "anchor" });
  });

  it("checks the heights with the tab bar counted in", () => {
    // The lower part is 400 px tall; Map needs 380 px for its content and the tab bar on top.
    const info = (id: string) => (id === "map" ? { title: id, minWidth: 0, minHeight: 400 - TAB_HEIGHT + 1 } : roomy());
    const result = around(layout, "anchor", { split: "column", parts: [{ size: 1, slots: { panel: "anchor" } }, { size: 2, slots: { panel: "map" } }] }, info);
    expect(result?.layout.root.children[1]).toMatchObject({ kind: "group", panels: ["anchor", "tab", "map"] });
  });

  it("does nothing when the clicking panel is not docked", () => {
    expect(around(layout, "gone", slots("row"), roomy)).toBeNull();
  });

  it("no longer fills the workspace with the split group", () => {
    const maximized = structuredClone(layout);
    (maximized.root.children[1] as LayoutGroup).maximized = true;
    const result = around(maximized, "anchor", slots("column"), roomy);
    expect(maximizedPanel(result?.layout ?? null)).toBeNull();
  });

  it("finds the group inside nested splits and measures it there", () => {
    const nested: SavedLayout = {
      width: 1000,
      height: 600,
      direction: "row",
      root: {
        kind: "split",
        size: 600,
        children: [
          { kind: "group", size: 500, panels: ["other"], active: "other" },
          {
            kind: "split",
            size: 500,
            children: [
              { kind: "group", size: 200, panels: ["top"], active: "top" },
              { kind: "group", size: 400, panels: ["anchor"], active: "anchor" },
            ],
          },
        ],
      },
    };
    const result = around(nested, "anchor", { split: "row", parts: [{ size: 1, slots: { panel: "anchor" } }, { size: 4, slots: { panel: "map" } }] }, roomy);
    // The anchor's group is 500 wide: a row there splits it 100 / 400, as a new split in the column's place.
    expect((result?.layout.root.children[1] as LayoutSplit).children[1]).toEqual({
      kind: "split",
      size: 400,
      children: [
        { kind: "group", size: 100, panels: ["anchor"], active: "anchor" },
        { kind: "group", size: 400, panels: ["map"], active: "map" },
      ],
    });
    expect((result?.layout.root.children[1] as LayoutSplit).children[0]).toEqual({ kind: "group", size: 200, panels: ["top"], active: "top" });
  });
});

describe("the gaps between cards", () => {
  const leaf = (id: string, visible?: boolean) => ({ type: "leaf" as const, data: { id, views: [id] }, ...(visible === undefined ? {} : { visible }) });
  const split = (...data: unknown[]) => ({ type: "branch" as const, data });
  const grid = (root: unknown) => ({ root, width: 1000, height: 600, orientation: Orientation.HORIZONTAL }) as unknown as Parameters<typeof gapShares>[0];

  it("are shared by the groups of a row or column, with what the splits around them are short", () => {
    // a | ( (b | d) over c )
    const shares = gapShares(grid(split(leaf("a"), split(split(leaf("b"), leaf("d")), leaf("c")))), 8);
    expect(shares.get("a")).toEqual({ width: 4, height: 0 });
    expect(shares.get("b")).toEqual({ width: 6, height: 4 });
    expect(shares.get("d")).toEqual({ width: 6, height: 4 });
    expect(shares.get("c")).toEqual({ width: 4, height: 4 });
  });

  it("count only the groups shown", () => {
    const shares = gapShares(grid(split(leaf("a"), leaf("b"), leaf("c", false))), 8);
    expect(shares.get("a")).toEqual({ width: 4, height: 0 });
  });

  it("go on both ends of a group's constraints", () => {
    const own = { minimumWidth: 202, maximumWidth: 400, minimumHeight: 134, maximumHeight: Number.MAX_SAFE_INTEGER };
    expect(withGaps(own, { width: 6, height: 4 })).toEqual({ minimumWidth: 208, maximumWidth: 406, minimumHeight: 138, maximumHeight: Number.MAX_SAFE_INTEGER });
    expect(withGaps(own, undefined)).toEqual(own);
  });

  it("never let a group be drawn below its minimum, however far it is dragged", () => {
    globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
    const element = document.createElement("div");
    document.body.append(element);
    const api = createDockview(element, { createComponent: () => ({ element: document.createElement("div"), init() {} }), theme: { name: "t", className: "t", gap: DOCK_GAP } });
    api.layout(1000, 600);
    api.addPanel({ id: "a", component: "x" });
    api.addPanel({ id: "b", component: "x", position: { direction: "right" } });
    api.addPanel({ id: "c", component: "x", position: { referencePanel: "b", direction: "below" } });
    api.addPanel({ id: "d", component: "x", position: { referencePanel: "b", direction: "right" } });
    const info = (id: string) => ({ title: id, minWidth: 200, minHeight: 100 });
    const shares = gapShares(api.toJSON().grid);
    for (const group of api.groups) group.api.setConstraints(withGaps(groupConstraints(group, info), shares.get(group.id)));
    for (const group of [...api.groups]) group.api.setSize({ width: 1, height: 1 });
    for (const group of api.groups) {
      expect(group.width).toBeGreaterThanOrEqual(200);
      expect(group.height).toBeGreaterThanOrEqual(100 + TAB_HEIGHT);
    }
    api.dispose();
    element.remove();
  });

  it("are left out of the slots for panels opened together, so a slot too small becomes a tab", () => {
    const saved: SavedLayout = { width: 408, height: 400, direction: "row", root: { kind: "split", size: 400, children: [{ kind: "group", size: 408, panels: ["a"], active: "a" }] } };
    const info = (id: string) => ({ title: id, minWidth: 202, minHeight: 100 });
    const side: Slots = { split: "row", parts: [{ size: 1, slots: { panel: "a" } }, { size: 1, slots: { panel: "b" } }] };
    // 408 px hold two of 200, not of 202 with the 8 px gap between them.
    expect(layoutAround(saved, "a", side, info)?.layout.root.children).toEqual([expect.objectContaining({ panels: ["a", "b"] })]);
    const wider = layoutAround({ ...saved, width: 412, root: { ...saved.root, children: [{ kind: "group", size: 412, panels: ["a"], active: "a" }] } }, "a", side, info);
    expect(wider?.layout.root.children.map((child) => child.size)).toEqual([202, 202]);
  });

  it("take room a drop needs", () => {
    const info = (id: string) => ({ title: id, minWidth: 300, minHeight: 100 });
    const group = { id: "g", width: 600, height: 400, panels: [{ id: "a" }, { id: "b" }] };
    const api = { toJSON: () => ({ grid: grid(split({ ...leaf("g"), size: 600 })) }), getGroup: () => group } as unknown as DockviewApi;
    const drop = (gap: number) => dropAllowed(api, info, { groupId: "g", panelId: "b" } as never, group as never, "right", gap);
    expect(drop(0)).toBe(true);
    expect(drop(8)).toBe(false);
  });
});

describe("dropAllowed at the dock's outer edge", () => {
  const sizes: Record<string, number> = { a: 300, b: 300, c: 500 };
  const info = (id: string) => ({ title: id, minWidth: sizes[id] ?? 200, minHeight: 100 });
  const dock = (width: number, groups: Record<string, string[]>) => {
    const found = Object.fromEntries(Object.entries(groups).map(([id, views]) => [id, { id, width: 400, height: 500, panels: views.map((view) => ({ id: view })) }]));
    const leaves = Object.entries(groups).map(([id, views]) => ({ type: "leaf", data: { id, views }, size: 400 }));
    // dockview's own minimum: the groups' minimums side by side, with the gaps between them.
    const minimumWidth = Object.values(groups).reduce((sum, views) => sum + Math.max(...views.map((view) => info(view).minWidth)), DOCK_GAP * (leaves.length - 1));
    return {
      width,
      height: 500,
      minimumWidth,
      minimumHeight: 100 + TAB_HEIGHT,
      toJSON: () => ({ grid: { root: { type: "branch", data: leaves }, width, height: 500, orientation: Orientation.HORIZONTAL } }),
      getGroup: (id: string) => found[id],
    } as unknown as DockviewApi;
  };

  it("counts the room a group gives back when its only panel leaves it", () => {
    // a and b side by side take 608 px; with a moved to the right edge they still do.
    const api = dock(700, { g1: ["a"], g2: ["b"] });
    expect(dropAllowed(api, info, { groupId: "g1", panelId: "a" } as never, undefined, "right")).toBe(true);
    expect(dropAllowed(api, info, { groupId: "g1" } as never, undefined, "right")).toBe(true);
  });

  it("counts the room a group gives back when a wide tab leaves it", () => {
    // g2 needs 500 for c; without it, 300. a, b and c then take 300 + 300 + 500 + 2 gaps = 1116 px.
    expect(dropAllowed(dock(1200, { g1: ["a"], g2: ["b", "c"] }), info, { groupId: "g2", panelId: "c" } as never, undefined, "right")).toBe(true);
    expect(dropAllowed(dock(1100, { g1: ["a"], g2: ["b", "c"] }), info, { groupId: "g2", panelId: "c" } as never, undefined, "right")).toBe(false);
  });
});
