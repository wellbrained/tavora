import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request, type IncomingMessage } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HotkeyBinding } from "@tavora/sdk/protocol";
import type { ShortcutRegistry } from "./hotkeys";
import { ConnectorQuestions } from "./panel-gate";
import { Streaming, type GrantedModule, type HotkeyListener } from "./streaming";

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "tavora-streaming-"));
});

afterEach(async () => {
  // Saves run in the background; let the last one land first.
  await new Promise((resolve) => setTimeout(resolve, 50));
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

const MODULE: GrantedModule = {
  owner: "official",
  root: "/nowhere",
  manifest: {
    id: "tavora.clock-counter",
    version: "1.0.0",
    name: "Clock & Counter",
    overlay: "dist/overlay.html",
    actions: [{ id: "start-pause", name: "Start/Pause" }, { id: "reset", name: "Reset" }],
    permissions: { network: [], connectors: ["stream-overlay"], onRequest: ["stream-overlay"] },
  },
};

async function setup({ held = [] as string[], published = [] as unknown[] } = {}) {
  const registered = new Map<string, () => void>();
  const shortcuts: ShortcutRegistry = {
    register: (accelerator, callback) => {
      if (held.includes(accelerator) || registered.has(accelerator)) return false;
      registered.set(accelerator, callback);
      return true;
    },
    unregister: (accelerator) => void registered.delete(accelerator),
  };
  const heard: HotkeyBinding[] = [];
  const panel: HotkeyListener = { moduleId: MODULE.manifest.id, usedAt: 1, hotkeyPressed: (binding) => heard.push(binding) };
  const world = { workspaceId: "poe2" as string | null, panels: [panel], clipboard: "", opened: [] as string[], settings: { streamOverlays: false, overlayPort: 47820 }, granted: true, asked: 0, answer: true, module: MODULE as GrantedModule | undefined, streamChanges: 0 };
  const streaming = await Streaming.create({
    userData: dir,
    pictures: { get: () => null },
    settings: () => world.settings,
    saveSettings: (next) => Object.assign(world.settings, next),
    installed: { shown: (id) => (id === world.module?.manifest.id ? world.module : undefined), get: (id) => (id === world.module?.manifest.id ? world.module : undefined) },
    grants: { allowed: () => ({ network: [], connectors: world.granted ? ["stream-overlay"] : [], folders: [] }) },
    // The gate's connector questions, with a user who answers at once (`world.answer`).
    askConnector: (module, connector, call) =>
      new ConnectorQuestions({
        questions: {
          ask: () => {
            world.asked++;
            world.granted = world.answer;
            return { id: world.asked, answer: Promise.resolve(world.answer) };
          },
          peek: () => undefined,
          answer: () => false,
          cancel: () => 0,
        } as never,
        installed: { modules: new Map() },
        grants: { grant: async () => undefined },
        changed: () => undefined,
      }).ask(module, connector, call),
    workspaceId: () => world.workspaceId,
    workspaces: { name: (id) => (id === "poe2" ? "Path of Exile 2" : null) },
    panels: { adapters: () => world.panels.map((hotkeys) => ({ hotkeys })) },
    shortcuts,
    writeClipboard: (text) => (world.clipboard = text),
    shell: { openSetting: (setting) => void world.opened.push(setting), focus: () => {} },
    language: () => "en",
    changed: () => {},
    streamsChanged: () => void world.streamChanges++,
    published: (subject, state) => void published.push([subject.key, state]),
  });
  return { streaming, registered, heard, world, hotkeys: streaming.hotkeysFor(MODULE, "poe2"), overlay: streaming.overlayFor(MODULE, "poe2") };
}

describe("the hotkey dialog", () => {
  it("sets a key, which then reaches the module's panels in that workspace", async () => {
    const { streaming, registered, heard, hotkeys } = await setup();
    const asked = hotkeys.set("start-pause", "item-1", "Boss timer");
    const request = streaming.request()!;
    expect(request).toMatchObject({ moduleName: "Clock & Counter", actionName: "Start/Pause", label: "Boss timer", current: null, error: null });
    streaming.answer(request.id, "set", "Ctrl+Alt+1");
    expect(await asked).toBe("set");
    expect(streaming.request()).toBeNull();
    expect(hotkeys.list()).toEqual([{ action: "start-pause", target: "item-1" }]);
    streaming.sync();
    registered.get("Ctrl+Alt+1")!();
    expect(heard).toEqual([{ action: "start-pause", target: "item-1" }]);
  });

  it("hands its action to a Stream Deck key, then closes as cancelled with the module's keys as they were", async () => {
    const { streaming, hotkeys } = await setup();
    expect(streaming.asked()).toBeNull();
    const asked = hotkeys.set("start-pause", "item-1", "Boss timer");
    expect(streaming.asked()).toEqual({ binding: { owner: MODULE.owner, moduleId: MODULE.manifest.id, workspaceId: "poe2", action: "start-pause", target: "item-1" }, label: "Boss timer" });
    streaming.answeredOnDeck();
    expect(await asked).toBe("cancelled");
    expect(streaming.request()).toBeNull();
    expect(hotkeys.list()).toEqual([]);
  });

  it("sends a press to one panel only, the one used last", async () => {
    const { streaming, registered, heard, world, hotkeys } = await setup();
    const other: HotkeyBinding[] = [];
    world.panels.push({ moduleId: MODULE.manifest.id, usedAt: 5, hotkeyPressed: (binding) => other.push(binding) });
    const asked = hotkeys.set("reset", "item-1", "Deaths");
    streaming.answer(streaming.request()!.id, "set", "F7");
    await asked;
    streaming.sync();
    registered.get("F7")!();
    expect(other).toEqual([{ action: "reset", target: "item-1" }]);
    expect(heard).toEqual([]);
  });

  it("sends a press to a panel in sight before one running out of sight with its game, though that was used later", async () => {
    const { streaming, registered, heard, world, hotkeys } = await setup();
    const hidden: HotkeyBinding[] = [];
    world.panels.push({ moduleId: MODULE.manifest.id, usedAt: 5, inSight: () => false, hotkeyPressed: (binding) => hidden.push(binding) });
    const asked = hotkeys.set("next", "item-1", "Next song");
    streaming.answer(streaming.request()!.id, "set", "F8");
    await asked;
    streaming.sync();
    registered.get("F8")!();
    expect(heard).toEqual([{ action: "next", target: "item-1" }]);
    expect(hidden).toEqual([]);
    // With only that one, it still hears it (and the gate refuses what needs the user).
    world.panels = [world.panels[1]!];
    registered.get("F8")!();
    expect(hidden).toEqual([{ action: "next", target: "item-1" }]);
  });

  it("sends a press to a panel of the workspace shown before one of another workspace in sight, though that was used later", async () => {
    const { streaming, registered, heard, world, hotkeys } = await setup();
    world.panels[0] = { ...world.panels[0]!, workspaceId: "poe2" };
    // Lent to the game layer from another workspace: in sight, and used last.
    const lent: HotkeyBinding[] = [];
    world.panels.push({ moduleId: MODULE.manifest.id, workspaceId: "elden-ring", usedAt: 9, inSight: () => true, hotkeyPressed: (binding) => lent.push(binding) });
    const asked = hotkeys.set("next", "item-1", "Next song");
    streaming.answer(streaming.request()!.id, "set", "F8");
    await asked;
    streaming.sync();
    registered.get("F8")!();
    expect(heard).toEqual([{ action: "next", target: "item-1" }]);
    expect(lent).toEqual([]);
  });

  it("takes no key for a panel kept hidden from the workspace just left, and sends it no press (security audit 2026-12-04)", async () => {
    const { streaming, registered, heard, world } = await setup();
    // elden-ring has a key for the module, set while it had a panel of it.
    world.workspaceId = "elden-ring";
    world.panels[0] = { ...world.panels[0]!, workspaceId: "elden-ring" };
    const asked = streaming.hotkeysFor(MODULE, "elden-ring").set("next", "item-1", "Next song");
    streaming.answer(streaming.request()!.id, "set", "F7");
    await asked;
    streaming.sync();
    expect(registered.has("F7")).toBe(true);
    // That panel is closed; the module's panel of poe2, the workspace just left, stays, hidden.
    const kept: HotkeyBinding[] = [];
    world.panels = [{ moduleId: MODULE.manifest.id, workspaceId: "poe2", usedAt: 9, inSight: () => false, hotkeyPressed: (binding) => kept.push(binding) }];
    streaming.sync();
    expect(registered.has("F7")).toBe(false);
    // A press that comes anyway (taken a moment before) reaches nothing.
    (streaming as unknown as { pressed: (record: object) => void }).pressed({ owner: MODULE.owner, moduleId: MODULE.manifest.id, workspaceId: "elden-ring", action: "next", target: "item-1", accelerator: "F7" });
    expect(kept).toEqual([]);
    expect(heard).toEqual([]);
  });

  it("refuses a key used in the same workspace and keeps the dialog open", async () => {
    const { streaming, hotkeys } = await setup();
    const first = hotkeys.set("start-pause", "item-1", "Boss timer");
    streaming.answer(streaming.request()!.id, "set", "F9");
    await first;
    void hotkeys.set("reset", "item-2", "Deaths");
    const { id } = streaming.request()!;
    streaming.answer(id, "set", "F9");
    expect(streaming.request()).toMatchObject({ id, error: "Already used for Boss timer (Start/Pause) in this workspace." });
  });

  it("refuses a key another program holds", async () => {
    const { streaming, hotkeys } = await setup({ held: ["F8"] });
    void hotkeys.set("start-pause", "item-1", "Boss timer");
    streaming.answer(streaming.request()!.id, "set", "F8");
    expect(streaming.request()?.error).toBe("Another app uses this key. Pick another one.");
  });

  it("frees every key while it is open, so a key set already can be pressed again", async () => {
    const { streaming, registered, hotkeys } = await setup();
    const first = hotkeys.set("start-pause", "item-1", "Boss timer");
    streaming.answer(streaming.request()!.id, "set", "F9");
    await first;
    streaming.sync();
    expect(registered.has("F9")).toBe(true);
    const again = hotkeys.set("start-pause", "item-1", "Boss timer");
    expect(registered.size).toBe(0);
    expect(streaming.request()?.current).toBe("F9");
    streaming.answer(streaming.request()!.id, "remove");
    expect(await again).toBe("removed");
    expect(hotkeys.list()).toEqual([]);
  });

  it("closes when the user leaves the workspace", async () => {
    const { streaming, world, hotkeys } = await setup();
    const asked = hotkeys.set("start-pause", "item-1", "Boss timer");
    world.workspaceId = "elden-ring";
    streaming.sync();
    expect(await asked).toBe("cancelled");
  });

  it("only opens for the workspace shown now", async () => {
    const { streaming, world } = await setup();
    world.workspaceId = "elden-ring";
    expect(() => streaming.hotkeysFor(MODULE, "poe2").set("reset", "item-1", "X")).toThrow(expect.objectContaining({ code: "PERMISSION_DENIED" }));
  });
});

describe("removing a hotkey in Settings", () => {
  const binding = { owner: MODULE.owner, moduleId: MODULE.manifest.id, workspaceId: "poe2", action: "start-pause", target: "item-1" };

  async function withKey() {
    const set = await setup();
    const asked = set.hotkeys.set("start-pause", "item-1", "Boss timer");
    set.streaming.answer(set.streaming.request()!.id, "set", "F9");
    await asked;
    return set;
  }

  it("can be put back once", async () => {
    const { streaming } = await withKey();
    const restore = streaming.removeHotkey(binding)!;
    expect(streaming.keyOf(binding)).toBeNull();
    expect(restore()).toBe(true);
    expect(streaming.keyOf(binding)?.accelerator).toBe("F9");
    expect(restore()).toBe(false);
    expect(streaming.removeHotkey({ ...binding, target: "none" })).toBeNull();
  });

  it("brings nothing back once the module removed the item's key itself", async () => {
    const { streaming, hotkeys } = await withKey();
    const restore = streaming.removeHotkey(binding)!;
    hotkeys.remove("item-1", null);
    expect(restore()).toBe(false);
    expect(streaming.keyOf(binding)).toBeNull();
  });

  it("stays removed once its workspace is gone", async () => {
    const { streaming } = await withKey();
    const restore = streaming.removeHotkey(binding)!;
    streaming.forgetWorkspace("poe2");
    expect(restore()).toBe(false);
    expect(streaming.keyOf(binding)).toBeNull();
  });
});

describe("which hotkeys work", () => {
  it("only the workspace shown now's, while the module has a panel there", async () => {
    const { streaming, registered, world, hotkeys } = await setup();
    const asked = hotkeys.set("start-pause", "item-1", "Boss timer");
    streaming.answer(streaming.request()!.id, "set", "F9");
    await asked;
    streaming.sync();
    expect(registered.has("F9")).toBe(true);
    world.panels = [];
    streaming.sync();
    expect(registered.has("F9")).toBe(false);
    world.panels = [{ moduleId: MODULE.manifest.id, usedAt: 2, hotkeyPressed: () => {} }];
    world.workspaceId = "elden-ring";
    streaming.sync();
    expect(registered.has("F9")).toBe(false);
  });

  it("also a workspace's not shown, while its module's item is on screen and a panel of that workspace runs for it", async () => {
    const { streaming, registered, world, hotkeys } = await setup();
    const asked = hotkeys.set("start-pause", "item-1", "Boss timer");
    streaming.answer(streaming.request()!.id, "set", "F9");
    await asked;
    let onScreen = true;
    streaming.useOverlayKeys({ showing: () => true, wants: () => false, has: () => false, pressed: () => {}, general: () => false, moduleShowing: (module) => onScreen && module.workspaceId === "poe2" });
    const own: HotkeyBinding[] = [];
    const other: HotkeyBinding[] = [];
    const ownPanel: HotkeyListener = { moduleId: MODULE.manifest.id, usedAt: 1, workspaceId: "poe2", hotkeyPressed: (binding) => own.push(binding) };
    const otherPanel: HotkeyListener = { moduleId: MODULE.manifest.id, usedAt: 5, workspaceId: "elden", hotkeyPressed: (binding) => other.push(binding) };
    world.panels = [ownPanel, otherPanel];
    // Home is shown in Tavora, the overlay is on the game.
    world.workspaceId = null;
    streaming.sync();
    expect(registered.has("F9")).toBe(true);
    registered.get("F9")!();
    // To the panel of its own workspace, though another of the module was used later.
    expect(own).toEqual([{ action: "start-pause", target: "item-1" }]);
    expect(other).toEqual([]);
    onScreen = false;
    streaming.sync();
    expect(registered.has("F9")).toBe(false);
    // Nothing of its workspace runs: no key.
    onScreen = true;
    world.panels = [otherPanel];
    streaming.sync();
    expect(registered.has("F9")).toBe(false);
  });

  it("let the workspace shown keep a key that an overlay's module of another workspace has too", async () => {
    const { streaming, registered, world, hotkeys } = await setup();
    const asked = hotkeys.set("start-pause", "item-1", "Boss timer");
    streaming.answer(streaming.request()!.id, "set", "F9");
    await asked;
    world.workspaceId = "elden";
    const elden = streaming.hotkeysFor(MODULE, "elden");
    const askedThere = elden.set("reset", "item-2", "Deaths");
    streaming.answer(streaming.request()!.id, "set", "F9");
    expect(await askedThere).toBe("set");
    streaming.useOverlayKeys({ showing: () => true, wants: () => false, has: () => false, pressed: () => {}, general: () => false, moduleShowing: (module) => module.workspaceId === "poe2" });
    const heard: string[] = [];
    world.panels = [
      { moduleId: MODULE.manifest.id, usedAt: 1, workspaceId: "poe2", hotkeyPressed: (binding) => void heard.push(`poe2 ${binding.action}`) },
      { moduleId: MODULE.manifest.id, usedAt: 1, workspaceId: "elden", hotkeyPressed: (binding) => void heard.push(`elden ${binding.action}`) },
    ];
    streaming.sync();
    registered.get("F9")!();
    expect(heard).toEqual(["elden reset"]);
  });

  it("go with their workspace", async () => {
    const { streaming, hotkeys } = await setup();
    const asked = hotkeys.set("start-pause", "item-1", "Boss timer");
    streaming.answer(streaming.request()!.id, "set", "F9");
    await asked;
    streaming.forgetWorkspace("poe2");
    expect(hotkeys.list()).toEqual([]);
  });
});

describe("overlay links", () => {
  it("ask for stream overlays on the first copy when the module asks for them on request", async () => {
    const { overlay, world } = await setup();
    world.granted = false;
    world.answer = false;
    expect(await overlay.copyLink("item-1")).toBe("denied");
    expect(world.asked).toBe(1);
    world.answer = true;
    expect(await overlay.copyLink("item-1")).toBe("off");
    expect(await overlay.copyLink("item-1")).toBe("off");
    expect(world.asked).toBe(2);
  });

  it("refuse a module that asks for them up front and wasn't granted them", async () => {
    const { streaming, world } = await setup();
    world.granted = false;
    const upFront = { ...MODULE, manifest: { ...MODULE.manifest, permissions: { network: [], connectors: ["stream-overlay" as const] } } };
    await expect(streaming.overlayFor(upFront, "poe2").copyLink("item-1")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(world.asked).toBe(0);
  });

  it("open the setting while Stream overlays are off, and copy the link once they are on", async () => {
    const { streaming, overlay, world } = await setup();
    expect(await overlay.copyLink("item-1")).toBe("off");
    expect(world.opened).toEqual(["stream-overlays"]);
    let port = 48100 + Math.floor(Math.random() * 500);
    for (world.settings.overlayPort = port; (await streaming.setOverlays(true), streaming.view().overlays.status) !== "running"; ) await streaming.setPort(++port);
    try {
      expect(await overlay.copyLink("item-1")).toBe("copied");
      expect(world.clipboard).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/overlay/[0-9a-f]{32}/$`));
    } finally {
      await streaming.shutdown();
    }
  });

  it("keep the overlay server running when the cloud copy saves before a sync", async () => {
    const { streaming, world } = await setup();
    let port = 48600 + Math.floor(Math.random() * 300);
    for (world.settings.overlayPort = port; (await streaming.setOverlays(true), streaming.view().overlays.status) !== "running"; ) await streaming.setPort(++port);
    try {
      await streaming.save();
      expect(streaming.view().overlays.status).toBe("running");
    } finally {
      await streaming.shutdown();
    }
  });
});

describe("publishing without the connector", () => {
  const stored = (streaming: Streaming, key: string) => streaming.overlayStore.peek({ owner: "official", moduleId: MODULE.manifest.id, workspaceId: "poe2", key });

  it("stores nothing for a key without a game overlay or a link, and resolves", async () => {
    const { streaming, overlay, world } = await setup();
    world.granted = false;
    overlay.publish("item-1", { value: 1 });
    expect(stored(streaming, "item-1")).toBeNull();
    overlay.remove("item-1");
  });

  it("keeps state for a key that has a game overlay", async () => {
    const { streaming, overlay, world } = await setup();
    world.granted = false;
    streaming.useOverlayKeys({ showing: () => false, wants: () => false, has: (subject) => subject.key === "item-2", pressed: () => {}, general: () => false , moduleShowing: () => false });
    overlay.publish("item-2", { value: 2 });
    expect(stored(streaming, "item-2")?.state).toEqual({ value: 2 });
  });

  it("stores nothing new for an OBS link made before the connector was taken back", async () => {
    const { streaming, overlay, world } = await setup();
    overlay.publish("item-3", { value: 1 });
    world.granted = false;
    overlay.publish("item-3", { value: 3 });
    expect(stored(streaming, "item-3")?.state).toEqual({ value: 1 });
  });

  it("removes what was published for a game overlay, with or without the connector", async () => {
    const { streaming, overlay, world } = await setup();
    world.granted = false;
    streaming.useOverlayKeys({ showing: () => false, wants: () => false, has: () => true, pressed: () => {}, general: () => false , moduleShowing: () => false });
    overlay.publish("item-1", { value: 4 });
    expect(stored(streaming, "item-1")?.state).toEqual({ value: 4 });
    overlay.remove("item-1");
    expect(stored(streaming, "item-1")?.state).toBeNull();
  });

  it("is unchanged with the connector", async () => {
    const { streaming, overlay } = await setup();
    overlay.publish("item-1", { value: 1 });
    expect(stored(streaming, "item-1")?.state).toEqual({ value: 1 });
  });

  it("doesn't count the grant of another owner's copy installed under the same id", async () => {
    const { streaming, overlay, world } = await setup();
    // A development folder now loads the module as owner local, and the user granted that copy the connector.
    world.module = { ...MODULE, owner: "local" };
    overlay.publish("item-1", { value: 1 });
    expect(stored(streaming, "item-1")).toBeNull();
    expect(overlay.copyNeedsWindow()).toBe(true);
  });
});

describe("keys of game overlays", () => {
  const toggle = { owner: "official", moduleId: MODULE.manifest.id, workspaceId: "elden", action: "$overlay", target: "item-1" };
  const layer = { owner: "tavora", moduleId: "tavora", workspaceId: "$all", action: "$layer", target: "layer" };
  const words = { module: "Elden Ring", action: "Show or hide" };

  async function withKeys() {
    const made = await setup();
    const heard: string[] = [];
    let front: string | null = null;
    // As the service decides: the keys work while something shows; the layer key over any game in front, a toggle key over its own.
    made.streaming.useOverlayKeys({ showing: () => front !== null, wants: (record) => record.workspaceId === "$all" || record.workspaceId === front, has: () => false, pressed: (record) => void heard.push(`${record.action}:${record.target}`), general: (binding) => binding.workspaceId === "$all" , moduleShowing: () => false });
    return { ...made, heard, front: (id: string | null) => (front = id) };
  }

  it("opens the dialog for a workspace that isn't the one shown, with the words of overlays", async () => {
    const { streaming } = await withKeys();
    const asked = streaming.askOverlayKey(toggle, "Clock & Counter", words);
    expect(streaming.request()).toMatchObject({ moduleName: "Elden Ring", actionName: "Show or hide", label: "Clock & Counter", current: null });
    streaming.answer(streaming.request()!.id, "set", "F8");
    expect(await asked).toBe("set");
    expect(streaming.keyOf(toggle)).toEqual({ accelerator: "F8", taken: false });
  });

  it("keeps the user's overlay keys out of the module's hotkeys.list and hotkeys.remove", async () => {
    const { streaming, hotkeys } = await withKeys();
    const mine = { ...toggle, workspaceId: "poe2" };
    const asked = streaming.askOverlayKey(mine, "Clock & Counter", words);
    streaming.answer(streaming.request()!.id, "set", "F8");
    await asked;
    const own = hotkeys.set("reset", "item-1", "Reset");
    streaming.answer(streaming.request()!.id, "set", "F7");
    await own;
    expect(hotkeys.list()).toEqual([{ action: "reset", target: "item-1" }]);
    hotkeys.remove("item-1", null);
    expect(hotkeys.list()).toEqual([]);
    expect(streaming.keyOf(mine)).toEqual({ accelerator: "F8", taken: false });
  });

  it("stays open when the workspace shown changes, unlike a module's own dialog", async () => {
    const { streaming, world } = await withKeys();
    void streaming.askOverlayKey(layer, "Tavora over game", words);
    world.workspaceId = "elsewhere";
    world.panels.length = 0;
    streaming.sync();
    expect(streaming.request()).not.toBeNull();
  });

  it("registers a key only while its game is in front, and a press goes to game overlays", async () => {
    const { streaming, registered, heard, front } = await withKeys();
    const asked = streaming.askOverlayKey(toggle, "Clock & Counter", words);
    streaming.answer(streaming.request()!.id, "set", "F8");
    await asked;
    streaming.sync();
    expect(registered.has("F8")).toBe(false);
    front("elden");
    streaming.sync();
    registered.get("F8")!();
    expect(heard).toEqual(["$overlay:item-1"]);
    front("other");
    streaming.sync();
    expect(registered.has("F8")).toBe(false);
  });

  it("shares the keys of game overlays with module hotkeys, so one key can't do both", async () => {
    const { streaming, world } = await withKeys();
    world.workspaceId = "elden";
    const asked = streaming.askOverlayKey(layer, "Tavora over game", { module: "Tavora", action: "Open or close" });
    streaming.answer(streaming.request()!.id, "set", "F9");
    await asked;
    const other = streaming.askOverlayKey(toggle, "Clock & Counter", words);
    streaming.answer(streaming.request()!.id, "set", "F9");
    expect(streaming.request()!.error).toContain("Open or close");
    streaming.answer(streaming.request()!.id, "cancel");
    expect(await other).toBe("cancelled");
  });

  it("gives a key shared with another workspace's module to the game overlay, never to both", async () => {
    const { streaming, registered, world, hotkeys } = await setup();
    const heard: string[] = [];
    streaming.useOverlayKeys({ showing: () => true, wants: (record) => record.workspaceId === "elden", has: () => false, pressed: (record) => void heard.push(`overlay ${record.target}`), general: () => false, moduleShowing: (module) => module.workspaceId === "poe2" });
    // A timer in one workspace and an overlay's toggle key in another: setting them doesn't collide.
    const timer = hotkeys.set("start-pause", "item-1", "Boss timer");
    streaming.answer(streaming.request()!.id, "set", "F9");
    await timer;
    const toggle = { owner: "official", moduleId: MODULE.manifest.id, workspaceId: "elden", action: "$overlay", target: "item-9" };
    const overlayKey = streaming.askOverlayKey(toggle, "Clock & Counter", { module: "Elden Ring", action: "Show or hide" });
    streaming.answer(streaming.request()!.id, "set", "F9");
    expect(await overlayKey).toBe("set");
    world.workspaceId = "elden";
    world.panels = [{ moduleId: MODULE.manifest.id, usedAt: 1, workspaceId: "poe2", hotkeyPressed: (binding) => void heard.push(`module ${binding.action}`) }];
    streaming.sync();
    registered.get("F9")!();
    expect(heard).toEqual(["overlay item-9"]);
  });

  it("lets a general overlay's key collide with the keys of every game", async () => {
    const made = await setup();
    made.streaming.useOverlayKeys({ showing: () => false, wants: () => false, has: () => false, pressed: () => {}, general: (binding) => binding.workspaceId === "personal" || binding.workspaceId === "$all" , moduleShowing: () => false });
    const wide = { ...toggle, workspaceId: "personal" };
    const asked = made.streaming.askOverlayKey(wide, "Clock", words);
    made.streaming.answer(made.streaming.request()!.id, "set", "F6");
    await asked;
    const other = made.streaming.askOverlayKey(toggle, "Clock & Counter", words);
    made.streaming.answer(made.streaming.request()!.id, "set", "F6");
    expect(made.streaming.request()!.error).toBeTruthy();
    made.streaming.answer(made.streaming.request()!.id, "cancel");
    expect(await other).toBe("cancelled");
  });

  it("moves the key set last to the layer key, and drops the rest", async () => {
    const { streaming } = await withKeys();
    const arrange = (workspaceId: string) => ({ owner: "tavora", moduleId: "tavora", workspaceId, action: "$arrange", target: "arrange" });
    for (const [workspaceId, accelerator] of [["elden", "F3"], ["other", "F4"]] as const) {
      const asked = streaming.askOverlayKey(arrange(workspaceId), "Arrange", words);
      streaming.answer(streaming.request()!.id, "set", accelerator);
      await asked;
    }
    streaming.moveKey((record) => record.action === "$arrange", layer);
    expect(streaming.keyOf(layer)).toEqual({ accelerator: "F4", taken: false });
    expect(streaming.keyOf(arrange("elden"))).toBeNull();
    expect(streaming.keyOf(arrange("other"))).toBeNull();
    // With a layer key already, the old ones just go.
    const asked = streaming.askOverlayKey(arrange("elden"), "Arrange", words);
    streaming.answer(streaming.request()!.id, "set", "F5");
    await asked;
    streaming.moveKey((record) => record.action === "$arrange", layer);
    expect(streaming.keyOf(layer)).toEqual({ accelerator: "F4", taken: false });
    expect(streaming.keyOf(arrange("elden"))).toBeNull();
  });

  it("leaves them out of the hotkeys Settings > Streaming lists, and takes them away on request", async () => {
    const { streaming } = await withKeys();
    const asked = streaming.askOverlayKey(toggle, "Clock & Counter", words);
    streaming.answer(streaming.request()!.id, "set", "F8");
    await asked;
    expect(streaming.view().hotkeys).toEqual([]);
    streaming.removeKeys((record) => record.action === "$overlay");
    expect(streaming.keyOf(toggle)).toBeNull();
  });

  it("go with their game, but the layer key (for every game) stays", async () => {
    const { streaming } = await withKeys();
    for (const binding of [toggle, layer]) {
      const asked = streaming.askOverlayKey(binding, "Overlays", words);
      streaming.answer(streaming.request()!.id, "set", binding === layer ? "F7" : "F8");
      await asked;
    }
    streaming.forgetWorkspace("elden");
    expect(streaming.keyOf(toggle)).toBeNull();
    expect(streaming.keyOf(layer)).toEqual({ accelerator: "F7", taken: false });
  });

  it("registers the layer key for whichever game is in front", async () => {
    const { streaming, registered, heard, front } = await withKeys();
    const asked = streaming.askOverlayKey(layer, "Tavora over game", words);
    streaming.answer(streaming.request()!.id, "set", "F7");
    await asked;
    streaming.sync();
    expect(registered.has("F7")).toBe(false);
    front("elden");
    streaming.sync();
    registered.get("F7")!();
    front("other");
    streaming.sync();
    expect(registered.has("F7")).toBe(true);
    expect(heard).toEqual(["$layer:layer"]);
  });
});

describe("open Stream overlay pages", () => {
  let root: string;

  beforeEach(async () => {
    root = path.join(dir, "module");
    await mkdir(path.join(root, "dist"), { recursive: true });
    await writeFile(path.join(root, "dist", "overlay.html"), "<!doctype html><p>overlay</p>");
  });

  /** Streaming with the overlay server running and a link copied for item-1; the module is served from `root`. */
  async function running() {
    const parts = await setup();
    parts.world.module = { ...MODULE, root };
    let port = 49000 + Math.floor(Math.random() * 500);
    for (parts.world.settings.overlayPort = port; (await parts.streaming.setOverlays(true), parts.streaming.view().overlays.status) !== "running"; ) await parts.streaming.setPort(++port);
    expect(await parts.overlay.copyLink("item-1")).toBe("copied");
    const token = /\/overlay\/([0-9a-f]{32})\//.exec(parts.world.clipboard)![1]!;
    return { ...parts, port, token };
  }

  function get(port: number, pathname: string, host = `127.0.0.1:${port}`): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: pathname, headers: { host } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on("error", reject);
      req.end();
    });
  }

  /** Opens the live stream on the link's own origin, as its page does, and waits for its first event; `ended` settles when the server closes it. */
  function open(port: number, token: string): Promise<{ ended: Promise<void> }> {
    return new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/_state", headers: { host: `${token}.localhost:${port}` } }, (res: IncomingMessage) => {
        const ended = new Promise<void>((done) => res.on("end", () => done()));
        res.setEncoding("utf8");
        res.once("data", () => resolve({ ended }));
      });
      req.on("error", reject);
      req.end();
    });
  }

  /** Well under the 15 s ping that used to be the only thing ending a stream. */
  const ended = (stream: { ended: Promise<void> }) =>
    Promise.race([stream.ended, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("the stream stayed open")), 1_000))]);

  it("count as streamed while open and a while after they closed, so the panel feeding them keeps running", async () => {
    const { streaming, port, token, world } = await running();
    const item = { owner: MODULE.owner, moduleId: MODULE.manifest.id, workspaceId: "poe2", key: "item-1" };
    try {
      expect(streaming.streamedSubjects()).toEqual([]);
      const first = await open(port, token);
      expect(streaming.streamedSubjects()).toEqual([item]);
      expect(world.streamChanges).toBe(1);
      // A second source of the same link changes nothing.
      const second = await open(port, token);
      expect(world.streamChanges).toBe(1);
      world.granted = false;
      streaming.recheckStreams();
      await ended(first);
      await ended(second);
      await new Promise((resolve) => setTimeout(resolve, 20));
      // OBS refreshing a source opens it again right away: it still counts.
      expect(streaming.streamedSubjects()).toEqual([item]);
      expect(world.streamChanges).toBe(1);
    } finally {
      await streaming.shutdown();
    }
    expect(streaming.streamedSubjects()).toEqual([]);
    expect(world.streamChanges).toBe(2);
  });

  it("end at once when the module loses the connector, and the link is gone for a new page", async () => {
    const { streaming, port, token, world } = await running();
    try {
      const stream = await open(port, token);
      world.granted = false;
      streaming.recheckStreams();
      await ended(stream);
      expect(await get(port, "/_state", `${token}.localhost:${port}`)).toBe(404);
      expect(await get(port, `/overlay/${token}/`)).toBe(404);
    } finally {
      await streaming.shutdown();
    }
  });

  it("end at once when the module is removed", async () => {
    const { streaming, port, token, world } = await running();
    try {
      const stream = await open(port, token);
      world.module = undefined;
      streaming.recheckStreams();
      await ended(stream);
      expect(await get(port, "/_state", `${token}.localhost:${port}`)).toBe(404);
    } finally {
      await streaming.shutdown();
    }
  });

  it("end at once when another publisher's module takes its place", async () => {
    const { streaming, port, token, world } = await running();
    try {
      const stream = await open(port, token);
      world.module = { ...MODULE, root, owner: "someone-else" };
      streaming.recheckStreams();
      await ended(stream);
      expect(await get(port, "/_state", `${token}.localhost:${port}`)).toBe(404);
    } finally {
      await streaming.shutdown();
    }
  });

  it("stay open while the module may still serve them", async () => {
    const { streaming, port, token } = await running();
    try {
      const stream = await open(port, token);
      streaming.recheckStreams();
      await expect(ended(stream)).rejects.toThrow("stayed open");
    } finally {
      await streaming.shutdown();
    }
  });

  it("are served only to the owner, with the connector, while the module has an overlay page", async () => {
    const { streaming, port, token, world } = await running();
    try {
      expect(await get(port, `/overlay/${token}/`)).toBe(302);
      world.module = { ...MODULE, root, owner: "someone-else" };
      expect(await get(port, `/overlay/${token}/`)).toBe(404);
      const { overlay: _overlay, ...withoutOverlay } = MODULE.manifest;
      world.module = { ...MODULE, root, manifest: withoutOverlay };
      expect(await get(port, `/overlay/${token}/`)).toBe(404);
      world.module = { ...MODULE, root };
      world.granted = false;
      expect(await get(port, `/overlay/${token}/`)).toBe(404);
      expect(streaming.view().links).toEqual([]);
      world.granted = true;
      expect(await get(port, `/overlay/${token}/`)).toBe(302);
      expect(streaming.view().links).toHaveLength(1);
    } finally {
      await streaming.shutdown();
    }
  });
});

describe("the start or stop key", () => {
  const start = { owner: "tavora", moduleId: "tavora", workspaceId: "$all", action: "$start-stop", target: "start-stop" };

  it("is registered while nothing shows over a game, and stays out of the module hotkeys in Settings", async () => {
    const { streaming, registered } = await setup();
    const heard: string[] = [];
    streaming.useOverlayKeys({ showing: () => false, wants: (record) => record.action === "$start-stop", has: () => false, pressed: (record) => void heard.push(record.action), general: () => true, moduleShowing: () => false });
    const asked = streaming.askOverlayKey(start, "Overlays", { module: "Tavora", action: "Start or stop" });
    streaming.answer(streaming.request()!.id, "set", "Ctrl+Shift+O");
    expect(await asked).toBe("set");
    streaming.sync();
    registered.get("Ctrl+Shift+O")!();
    expect(heard).toEqual(["$start-stop"]);
    expect(streaming.keyOf(start)).toEqual({ accelerator: "Ctrl+Shift+O", taken: false });
    expect(streaming.view().hotkeys).toEqual([]);
  });

  it("says when another app holds it", async () => {
    const { streaming } = await setup({ held: ["F8"] });
    streaming.useOverlayKeys({ showing: () => false, wants: () => true, has: () => false, pressed: () => {}, general: () => true, moduleShowing: () => false });
    streaming.restoreKey({ ...start, label: "Overlays", accelerator: "F8" });
    streaming.sync();
    expect(streaming.keyOf(start)).toEqual({ accelerator: "F8", taken: true });
  });
});

describe("what modules tell their items' overlays", () => {
  it("reaches Stream Deck keys whatever the grants, and a removed item too", async () => {
    const published: unknown[] = [];
    const { overlay, world } = await setup({ published });
    world.granted = false;
    overlay.publish("deaths", { kind: "counter", value: 2 });
    overlay.remove("deaths");
    expect(published).toEqual([
      ["deaths", { kind: "counter", value: 2 }],
      ["deaths", null],
    ]);
  });
});

describe("a binding run from a Stream Deck key", () => {
  const binding = { owner: "official", moduleId: MODULE.manifest.id, workspaceId: "poe2", action: "reset", target: "item-1" };

  it("reaches the module's panel as its hotkey would, without a key of the keyboard", async () => {
    const { streaming, heard } = await setup();
    expect(streaming.runBinding(binding)).toBe("done");
    expect(heard).toEqual([{ action: "reset", target: "item-1" }]);
  });

  it("says why when it can't", async () => {
    const { streaming, heard, world } = await setup();
    // The workspace isn't shown and nothing of the module is on screen.
    world.workspaceId = "elden";
    expect(streaming.runBinding(binding)).toBe("module-not-running");
    world.workspaceId = "poe2";
    world.panels = [];
    expect(streaming.runBinding(binding)).toBe("module-not-running");
    expect(streaming.runBinding({ ...binding, action: "unknown" })).toBe("action-missing");
    expect(streaming.runBinding({ ...binding, owner: "someone" })).toBe("module-missing");
    world.module = undefined;
    expect(streaming.runBinding(binding)).toBe("module-missing");
    expect(heard).toEqual([]);
  });

  it("leaves a key of game overlays to them", async () => {
    const { streaming } = await setup();
    expect(streaming.runBinding({ owner: "tavora", moduleId: "tavora", workspaceId: "$all", action: "$layer", target: "layer" })).toBe("overlays-off");
    const tried: string[] = [];
    streaming.useOverlayKeys({ showing: () => true, wants: () => true, has: () => false, pressed: () => {}, general: () => true, moduleShowing: () => false, tryPress: (record) => (tried.push(record.action), "nothing-shows") });
    expect(streaming.runBinding({ owner: "tavora", moduleId: "tavora", workspaceId: "$all", action: "$layer", target: "layer" })).toBe("nothing-shows");
    expect(tried).toEqual(["$layer"]);
  });
});
