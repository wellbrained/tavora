import { describe, expect, it } from "vitest";
import { MAX_FEEDERS, OverlayFeeders, applyOverlayPlan, overlayPanelPlan } from "./overlay-feeders";
import { panelViewsRig } from "./panel-views.test-helper";

const live = { instanceId: "live-1", moduleId: "wellbrained.starcraft2", panelType: "live" };
const builds = { instanceId: "builds-1", moduleId: "wellbrained.starcraft2", panelType: "builds" };
const notes = { instanceId: "notes-1", moduleId: "tavora.notes" };
const records = [builds, live, notes];
const card = { moduleId: "wellbrained.starcraft2", workspaceId: "sc2", key: "build-card" };

describe("the panels that feed an overlay", () => {
  it("are every panel of its module until one has published its key, whatever comes first in the layout", () => {
    expect(new OverlayFeeders().of(records, card)).toEqual([builds, live]);
  });

  it("are the one that published its key last, once one has", () => {
    const feeders = new OverlayFeeders();
    expect(feeders.published(card, live.instanceId)).toBe(true);
    expect(feeders.published(card, live.instanceId)).toBe(false);
    expect(feeders.of(records, card)).toEqual([live]);
    // Another key, or the same key in another workspace, is its own.
    expect(feeders.of(records, { ...card, key: "timer" })).toEqual([builds, live]);
    expect(feeders.of(records, { ...card, workspaceId: "other" })).toEqual([builds, live]);
    expect(feeders.published(card, builds.instanceId)).toBe(true);
    expect(feeders.of(records, card)).toEqual([builds]);
  });

  it("are every panel of the module again once that panel is gone", () => {
    const feeders = new OverlayFeeders();
    feeders.published(card, live.instanceId);
    expect(feeders.of([builds, notes], card)).toEqual([builds]);
    feeders.forget(live.instanceId);
    expect(feeders.of(records, card)).toEqual([builds, live]);
  });

  it("keep at most MAX_FEEDERS keys, the oldest going first", () => {
    const feeders = new OverlayFeeders();
    feeders.published(card, live.instanceId);
    for (let i = 0; i < MAX_FEEDERS; i++) feeders.published({ ...card, key: `k${i}` }, live.instanceId);
    expect(feeders.of(records, card)).toEqual([builds, live]);
    expect(feeders.of(records, { ...card, key: `k${MAX_FEEDERS - 1}` })).toEqual([live]);
  });
});

describe("which panels run or rest for the overlays", () => {
  const setups = [
    { id: "$everywhere", panels: ["clock"] },
    { id: "$all", panels: ["general"] },
    { id: "elden", panels: ["builds", "shared"] },
    { id: "poe2", panels: ["map", "shared"] },
  ];
  const plan = (live: string[], extra: { started?: boolean; streamed?: string[] } = {}) => {
    const { running, resting } = overlayPanelPlan({ started: extra.started ?? true, live: new Set(live), setups, streamed: extra.streamed ?? [] });
    return { running: [...running].sort(), resting: [...resting].sort() };
  };

  it("runs Everywhere's with no game, and rests every game setup's", () => {
    expect(plan(["$everywhere"])).toEqual({ running: ["clock"], resting: ["builds", "general", "map", "shared"] });
  });

  it("runs the setup of the game that runs, and rests the others'", () => {
    expect(plan(["$everywhere", "elden"])).toEqual({ running: ["builds", "clock", "shared"], resting: ["general", "map"] });
    // Two games running: both setups run, a panel in both once.
    expect(plan(["$everywhere", "elden", "poe2"])).toEqual({ running: ["builds", "clock", "map", "shared"], resting: ["general"] });
  });

  it("runs a panel in several setups when any of them can show", () => {
    expect(plan(["$everywhere", "poe2"]).running).toContain("shared");
    expect(plan(["$everywhere", "poe2"]).resting).not.toContain("shared");
  });

  it("runs All games' for a game without a setup of its own", () => {
    expect(plan(["$everywhere", "$all"])).toEqual({ running: ["clock", "general"], resting: ["builds", "map", "shared"] });
  });

  it("runs or rests nothing for the game overlays once they are stopped, but still runs what OBS has open", () => {
    expect(plan(["$everywhere", "elden"], { started: false })).toEqual({ running: [], resting: [] });
    expect(plan(["$everywhere"], { started: false, streamed: ["map"] })).toEqual({ running: ["map"], resting: [] });
  });

  it("runs a panel OBS has open also when its setup rests", () => {
    expect(plan(["$everywhere"], { streamed: ["map"] })).toEqual({ running: ["clock", "map"], resting: ["builds", "general", "shared"] });
  });
});

describe("putting the plan into the panel views", () => {
  const A = "00000000-0000-4000-8000-000000000001";
  const B = "00000000-0000-4000-8000-000000000002";
  const apply = (rig: ReturnType<typeof panelViewsRig>, running: string[], resting: string[], opened: string[] = []) =>
    applyOverlayPlan(rig.views, { running: new Set(running), resting: new Set(resting) }, (instanceId) => {
      opened.push(instanceId);
      rig.add(instanceId);
    });

  it("starts the views it needs, runs or pauses them, and keeps a panel's page as its game starts and quits", () => {
    const rig = panelViewsRig();
    rig.world.away = new Set([A, B]);
    const opened: string[] = [];
    // Started with no game: Everywhere's panel runs, the game's rests.
    apply(rig, [A], [B], opened);
    expect(opened).toEqual([A, B]);
    const [a, b] = [rig.views.get(A) as unknown as { suspended: boolean }, rig.views.get(B) as unknown as { suspended: boolean; disposed: boolean }];
    rig.views.applyBounds();
    expect(a.suspended).toBe(false);
    expect(b.suspended).toBe(true);
    // The game starts: the same page runs, nothing new is opened.
    apply(rig, [A, B], [], opened);
    expect(opened).toEqual([A, B]);
    expect(b.suspended).toBe(false);
    // It quits: paused again, its page kept.
    apply(rig, [A], [B], opened);
    expect(b.suspended).toBe(true);
    expect(b.disposed).toBe(false);
    expect(rig.views.has(B)).toBe(true);
    // Overlays stopped: both go.
    apply(rig, [], [], opened);
    expect(rig.views.has(A)).toBe(false);
    expect(rig.views.has(B)).toBe(false);
  });
});
