import { EventEmitter } from "node:events";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LIMITS, METHOD_INFO, type Capability } from "@tavora/sdk/protocol";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BridgeSession, grantedCalls, MAX_IN_FLIGHT_BYTES, newBridgeBudget, type BridgeContext } from "./bridge";
import { GATED_CALLS, grantAfterParams, type CallNeeds, type GrantedCall } from "./panel-gate";
import { HostError } from "./errors";
import { THEME } from "./games";
import { DataRegistry } from "./storage";

class FakePort extends EventEmitter {
  sent: unknown[] = [];
  closed = false;
  postMessage(message: unknown) {
    this.sent.push(message);
  }
  start() {}
  close() {
    this.closed = true;
  }
  receive(data: unknown, ports: { close(): void }[] = []) {
    this.emit("message", { data, ports });
  }
}

const INSTANCE = "123e4567-e89b-42d3-a456-426614174000";
const OTHER_INSTANCE = "123e4567-e89b-42d3-a456-426614174001";

let registry: DataRegistry;
let port: FakePort;
let context: BridgeContext;
let nextId: number;

const flush = () => new Promise((resolve) => setTimeout(resolve, 30));

const offline = () => Promise.reject(new Error("no Discord in this test"));
const noDiscord: BridgeContext["discord"] = { state: offline, connect: offline, allowControl: offline, command: offline, subscribe: offline, unsubscribe: offline, image: offline };

function makeContext(instanceId = INSTANCE, moduleId = "local.example.a"): BridgeContext {
  return {
    hostVersion: "0.0.0-test",
    moduleId,
    moduleVersion: "1.2.3",
    instanceId,
    panelType: null,
    launch: { reason: "add" },
    readOnlyFiles: { pick: async () => [], forget: async () => undefined, check: async () => ({ found: true }) as never, showInFolder: async () => undefined },
    setContent: () => {},
    openPanel: () => Promise.resolve("opened"),
    openPanels: (types) => Promise.resolve(Object.fromEntries(types.map((type) => [type, "opened" as const]))),
    navigated: () => {},
    isMaximized: () => false,
    isOverGame: () => false,
    toggleOverGame: async () => "opened",
    setMaximized: () => Promise.resolve(),
    setDialog: () => Promise.resolve(),
    setDialogTitle: () => {},
    setLive: () => {},
    ready: () => {},
    workspace: { id: "poe2", displayName: "Path of Exile 2", kind: "game" },
    data: registry.get("local", moduleId, "poe2"),
    appSettings: registry.appSettings("local", moduleId),
    appBlobs: registry.appBlobs("local", moduleId),
    aiUsage: { accounts: () => Promise.reject(new Error("no AI accounts in this test")), read: () => Promise.reject(new Error("no AI accounts in this test")) },
    systemInfo: {
      info: () => { throw new Error("no system info in this test"); },
      watch: () => { throw new Error("no system info in this test"); },
      connectionLog: () => { throw new Error("no system info in this test"); },
      clearConnectionLog: () => { throw new Error("no system info in this test"); },
      connectionSettings: () => { throw new Error("no system info in this test"); },
      setConnectionSettings: () => { throw new Error("no system info in this test"); },
      apps: () => Promise.reject(new Error("no system info in this test")),
      traffic: () => Promise.reject(new Error("no system info in this test")),
    },
    media: { watch: () => { throw new Error("no media in this test"); }, control: () => Promise.reject(new Error("no media in this test")) },
    discord: noDiscord,
    leaderboards: {
      status: () => Promise.resolve({ online: true, signedIn: true, available: true, shown: false, name: "Mara" }),
      show: () => Promise.resolve({ online: true, signedIn: true, available: true, shown: true, name: "Mara" }),
      hide: () => Promise.resolve({ online: true, signedIn: true, available: true, shown: false, name: "Mara" }),
      submit: (params) => Promise.resolve({ accepted: [(params as { results: { id: string }[] }).results[0]!.id], rejected: [] }),
      top: () => Promise.resolve({ rows: [{ rank: 1, of: 1, name: "Mara", self: true, current: 2, best: 3 }] }),
      mine: () => Promise.resolve({ boards: [{ id: "daily", name: "Daily streak", periods: { day: null, week: null, month: null, year: null, all: { rank: 1, of: 1, current: 2, best: 3 } } }] }),
    },
    panelState: registry.panelState,
    capabilities: () => new Set(),
    getViewport: () => ({ width: 400, height: 300 }),
    getTheme: () => THEME,
    getLanguage: () => "de",
    isSuspended: () => false,
    openLink: () => {},
    showMenu: () => Promise.resolve(null),
    tooltip:{show:async()=>false,move:()=>{},close:()=>{},defineSkin:async()=>{}},
    overlay: { publish: () => {}, remove: () => {}, copyLink: () => Promise.resolve("copied"), resetLink: () => {}, showOverGame: () => Promise.resolve("shown"), hideOverGame: () => {}, overGame: () => [], setSources: () => {}, preview: () => Promise.resolve(), openPage: () => Promise.resolve(), deletePicture: () => {}, clearPictures: () => {} },
    clipboard: { writeText: async () => {} },
    hotkeys: { list: () => [], set: () => Promise.resolve("cancelled"), remove: () => {} },
    fetch: () => Promise.reject(new Error("no network in this test")),
    readPage: () => Promise.reject(new Error("no pages in this test")),
  };
}

/** Sends a request and returns its response. */
async function call(target: FakePort, method: string, params?: unknown, v = 1) {
  const id = nextId++;
  target.receive({ v, id, method, params });
  const find = () => target.sent.find((m) => (m as { id?: number }).id === id) as Record<string, any>;
  // Handlers touch the disk, so how long a reply takes depends on the load: wait for it
  // rather than for a fixed time.
  for (let waited = 0; !find() && waited < 3000; waited += 10) await new Promise((resolve) => setTimeout(resolve, 10));
  await flush();
  return find();
}

async function connected(ctx = makeContext()) {
  const p = new FakePort();
  new BridgeSession(p, ctx);
  expect(await call(p, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" })).toMatchObject({ ok: true });
  return p;
}

beforeEach(async () => {
  registry = new DataRegistry(await mkdtemp(path.join(tmpdir(), "tavora-bridge-")));
  nextId = 1;
  context = makeContext();
  port = await connected(context);
});

describe("handshake", () => {
  it("reports host, module and granted capabilities", async () => {
    const p = new FakePort();
    new BridgeSession(p, context);
    expect(await call(p, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" })).toEqual({
      v: 1,
      id: expect.any(Number),
      ok: true,
      result: {
        protocol: 1,
        host: { name: "tavora-desktop", version: "0.0.0-test" },
        module: { id: "local.example.a", version: "1.2.3" },
        capabilities: [],
        panel: { type: null },
      },
    });
  });

  it("tells the page which panel type it runs as", async () => {
    const p = new FakePort();
    new BridgeSession(p, { ...context, panelType: "planner" });
    expect(await call(p, "bridge.handshake", { protocol: 1, sdkVersion: "0.2.2" })).toMatchObject({ ok: true, result: { panel: { type: "planner" } } });
  });

  it("rejects an incompatible SDK with the supported versions", async () => {
    const p = new FakePort();
    new BridgeSession(p, context);
    expect(await call(p, "bridge.handshake", { protocol: 2, sdkVersion: "9.0.0" })).toMatchObject({
      ok: false,
      error: { code: "INCOMPATIBLE", supported: [1] },
    });
    expect(await call(p, "workspace.getCurrent")).toMatchObject({ ok: false, error: { code: "BAD_REQUEST" } });
  });

  it("refuses other calls and events before the handshake", async () => {
    const p = new FakePort();
    const session = new BridgeSession(p, context);
    session.emit("workspace.resize", { width: 1, height: 1 });
    expect(await call(p, "workspace.getCurrent")).toMatchObject({ ok: false, error: { code: "BAD_REQUEST" } });
    expect(p.sent.some((m) => "event" in (m as object))).toBe(false);
  });

  it("tells a panel that connects while the window is behind the game that it is", async () => {
    const p = new FakePort();
    new BridgeSession(p, { ...context, isBehind: () => true });
    await call(p, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" });
    expect(p.sent).toEqual([expect.objectContaining({ ok: true }), { v: 1, event: "lifecycle.behind", data: { behind: true } }]);
  });

  it("says nothing about the window to a panel that connects while it is in front", async () => {
    const p = new FakePort();
    new BridgeSession(p, { ...context, isBehind: () => false });
    await call(p, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" });
    expect(p.sent).toEqual([expect.objectContaining({ ok: true })]);
  });

  it("tells a panel that connects while hidden that it is suspended", async () => {
    const p = new FakePort();
    new BridgeSession(p, { ...context, isSuspended: () => true });
    await call(p, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" });
    expect(p.sent).toEqual([expect.objectContaining({ ok: true }), { v: 1, event: "lifecycle.suspend", data: null }]);
  });
});

describe("identity", () => {
  it("tells the module the language of Tavora's texts", async () => {
    expect(await call(port, "ui.getLanguage")).toMatchObject({ ok: true, result: "de" });
    expect(await call(port, "ui.getLanguage", { x: 1 })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });

  it("answers with the bound workspace, ignoring anything the module claims", async () => {
    expect(await call(port, "workspace.getCurrent")).toEqual({
      v: 1,
      id: expect.any(Number),
      ok: true,
      result: { id: "poe2", displayName: "Path of Exile 2", kind: "game" },
    });
    expect(await call(port, "workspace.getCurrent", { workspaceId: "satisfactory" })).toMatchObject({
      ok: false,
      error: { code: "INVALID_PARAMS" },
    });
  });

  it("answers a personal workspace as personal, and no longer knows game.getCurrent", async () => {
    const personal = await connected({ ...makeContext(OTHER_INSTANCE), workspace: { id: "local-notes", displayName: "Notes", kind: "personal" }, data: registry.get("local", "local.example.a", "local-notes") });
    expect(await call(personal, "workspace.getCurrent")).toMatchObject({ ok: true, result: { id: "local-notes", displayName: "Notes", kind: "personal" } });
    expect(await call(port, "game.getCurrent")).toMatchObject({ ok: false, error: { code: "UNKNOWN_METHOD" } });
  });

  it("reads and writes only the bound settings", async () => {
    await context.data.settings.set("count", 5);
    expect(await call(port, "storage.get", { key: "count", moduleId: "local.example.b" })).toMatchObject({ result: 5 });
    expect(await call(port, "storage.set", { key: "n", value: [1, 2] })).toMatchObject({ ok: true, result: null });
    expect(await call(port, "storage.set", { key: "n" })).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    expect(await call(port, "storage.keys")).toMatchObject({ result: ["count", "n"] });
    expect(await registry.get("local", "local.example.b", "poe2").settings.get("n")).toBeNull();
  });

  it("answers a write with another module's id, in a store that never saved, at once, and every write after it", async () => {
    // The hostile module of isolation.spec.ts, in its order: nothing of the store is on disk yet.
    const timed = async (method: string, params: unknown) => {
      const started = Date.now();
      const answer = await call(port, method, params);
      return { answer, ms: Date.now() - started };
    };
    const read = await timed("storage.get", { key: "count", moduleId: "local.example.b", gameId: "poe2", workspaceId: "poe2" });
    expect(read.answer).toMatchObject({ ok: true, result: null });
    const write = await timed("storage.set", { key: "count", value: 999, moduleId: "local.example.b" });
    expect(write.answer).toMatchObject({ ok: true });
    // Answered by the store, not by the 3 s the module gives up after.
    expect(write.ms).toBeLessThan(1500);
    expect(await call(port, "storage.set", { key: "d", value: new Date() })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(await call(port, "storage.set", { key: "big", value: "x".repeat(LIMITS.maxStoreBytes) })).toMatchObject({ ok: false, error: { code: "QUOTA_EXCEEDED" } });
    expect(await call(port, "storage.set", { key: "../../../escape", value: 1 })).toMatchObject({ ok: true });
    // The store goes on: what it took is there, the other module's is untouched.
    expect(await call(port, "storage.keys")).toMatchObject({ ok: true, result: ["../../../escape", "count"] });
    expect(await registry.get("local", "local.example.b", "poe2").settings.get("count")).toBeNull();
  });

  it("keeps panel state per panel", async () => {
    const other = await connected(makeContext(OTHER_INSTANCE));
    expect(await call(port, "panel.setState", { value: { tab: "gear" } })).toMatchObject({ ok: true });
    expect(await call(port, "panel.getState")).toMatchObject({ result: { tab: "gear" } });
    expect(await call(other, "panel.getState")).toMatchObject({ result: null });
    expect(await call(port, "panel.setState", { value: null })).toMatchObject({ ok: true });
    expect(await call(port, "panel.getState")).toMatchObject({ result: null });
  });
});

describe("panel content", () => {
  it("says why the page is loading, the same on every call", async () => {
    const restored = await connected({ ...makeContext(), launch: { reason: "restore", content: { id: "b1", title: "Ice Shot" } } });
    expect(await call(port, "panel.getLaunch")).toMatchObject({ ok: true, result: { reason: "add" } });
    expect(await call(restored, "panel.getLaunch")).toMatchObject({ result: { reason: "restore", content: { id: "b1", title: "Ice Shot" } } });
    expect(await call(restored, "panel.getLaunch")).toMatchObject({ result: { reason: "restore", content: { id: "b1", title: "Ice Shot" } } });
    expect(await call(port, "panel.getLaunch", {})).toMatchObject({ error: { code: "INVALID_PARAMS" } });
  });

  it("passes on what the panel shows, on one line, and refuses anything else", async () => {
    const shown: unknown[] = [];
    const p = await connected({ ...makeContext(), setContent: (content) => shown.push(content) });
    expect(await call(p, "panel.setContent", { content: { id: "b1", title: "  0.5 Ice Shot\nDeadeye  " } })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "panel.setContent", { content: null })).toMatchObject({ ok: true });
    for (const content of [undefined, "b1", { id: "", title: "x" }, { id: "b1", title: " \n " }, { id: "b1" }, { id: "x".repeat(201), title: "x" }, { id: "b1", title: "x".repeat(201) }]) {
      expect(await call(p, "panel.setContent", content === undefined ? {} : { content })).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    }
    expect(shown).toEqual([{ id: "b1", title: "0.5 Ice Shot Deadeye" }, null]);
  });

  it("passes panels.open on with a checked type and content, and refuses anything else", async () => {
    const asked: unknown[] = [];
    const p = await connected({ ...makeContext(), openPanel: (type, content) => (asked.push([type, content]), Promise.resolve("switched")) });
    expect(await call(p, "panels.open", { type: "planner", content: { id: "b1", title: "Ice\tShot" } })).toMatchObject({ ok: true, result: "switched" });
    expect(await call(p, "panels.open", { type: "gear" })).toMatchObject({ ok: true });
    for (const params of [{}, { type: "../x" }, { type: "Planner" }, { type: "planner", content: null }, { type: "planner", content: { id: "b1" } }]) {
      expect(await call(p, "panels.open", params)).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    }
    expect(asked).toEqual([
      ["planner", { id: "b1", title: "Ice Shot" }],
      ["gear", null],
    ]);
  });

  it("passes panels.openMany on with distinct, checked types, and refuses anything else", async () => {
    const asked: string[][] = [];
    const p = await connected({ ...makeContext(), openPanels: (types) => (asked.push(types), Promise.resolve({ map: "opened", bosses: "shown" })) });
    expect(await call(p, "panels.openMany", { types: ["map", "bosses"] })).toMatchObject({ ok: true, result: { map: "opened", bosses: "shown" } });
    const tooMany = Array.from({ length: 17 }, (_, i) => `t${i}`);
    for (const params of [{}, { types: "map" }, { types: [] }, { types: ["map", "map"] }, { types: ["Map"] }, { types: ["map", 3] }, { types: tooMany }]) {
      expect(await call(p, "panels.openMany", params)).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    }
    expect(asked).toEqual([["map", "bosses"]]);
  });

  it("says whether the panel fills the workspace and passes on a checked request to change it", async () => {
    const asked: boolean[] = [];
    const p = await connected({ ...makeContext(), isMaximized: () => true, setMaximized: (maximized) => (asked.push(maximized), Promise.resolve()) });
    expect(await call(p, "panel.isMaximized")).toMatchObject({ ok: true, result: true });
    expect(await call(p, "panel.setMaximized", { maximized: true })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "panel.setMaximized", { maximized: false })).toMatchObject({ ok: true, result: null });
    for (const params of [{}, { maximized: "yes" }, { maximized: null }]) {
      expect(await call(p, "panel.setMaximized", params)).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    }
    expect(asked).toEqual([true, false]);
  });

  it("says whether the panel is over the game, and takes no params for it", async () => {
    let over = false;
    const p = await connected({ ...makeContext(), isOverGame: () => over });
    expect(await call(p, "panel.isOverGame")).toMatchObject({ ok: true, result: false });
    over = true;
    expect(await call(p, "panel.isOverGame")).toMatchObject({ ok: true, result: true });
    expect(await call(p, "panel.isOverGame", { over: true })).toMatchObject({ error: { code: "INVALID_PARAMS" } });
  });

  it("hands panel.toggleOverGame to the panel, which takes the hotkey press, and refuses params", async () => {
    const toggle = vi.fn(async () => "closed" as const);
    const p = await connected({ ...makeContext(), toggleOverGame: toggle });
    expect(await call(p, "panel.toggleOverGame")).toMatchObject({ ok: true, result: "closed" });
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(await call(p, "panel.toggleOverGame", { open: true })).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it("says whether one of the module's games runs, checking the id, and is unknown to a host without it", async () => {
    const asked: string[] = [];
    const p = await connected({ ...makeContext(), gameRunning: (game: string) => (asked.push(game), game === "starcraft2") });
    expect(await call(p, "game.running", { game: "starcraft2" })).toMatchObject({ ok: true, result: true });
    expect(await call(p, "game.running", { game: "valheim" })).toMatchObject({ ok: true, result: false });
    for (const params of [undefined, {}, { game: 7 }, { game: "" }]) expect(await call(p, "game.running", params), JSON.stringify(params)).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    expect(asked).toEqual(["starcraft2", "valheim"]);
    const old = await connected(makeContext());
    expect(await call(old, "game.running", { game: "starcraft2" })).toMatchObject({ error: { code: "UNKNOWN_METHOD" } });
  });

  it("serves the module's accounts with their params checked, and is unknown to a host without them", async () => {
    const asked: unknown[] = [];
    const accounts: NonNullable<BridgeContext["accounts"]> = {
      list: async () => (asked.push("list"), []),
      signIn: async (account, scopes) => (asked.push(["signIn", account, scopes]), null),
      signOut: async (account) => (asked.push(["signOut", account]), false),
      forgets: async () => (asked.push("forgets"), [{ id: "f1", account: "twitch", userId: "1", at: "2026-12-05T10:00:00.000Z" }]),
      forgotten: async (id) => void asked.push(["forgotten", id]),
    };
    const p = await connected({ ...makeContext(), accounts });
    expect(await call(p, "accounts.list")).toMatchObject({ ok: true, result: [] });
    expect(await call(p, "accounts.signIn", { account: "twitch", scopes: ["user:read:chat", "user:read:chat"] })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "accounts.signIn", { account: "twitch" })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "accounts.signOut", { account: "twitch" })).toMatchObject({ ok: true, result: false });
    expect(await call(p, "accounts.forgets")).toMatchObject({ ok: true, result: [{ id: "f1" }] });
    expect(await call(p, "accounts.forgotten", { id: "f1" })).toMatchObject({ ok: true, result: null });
    for (const [method, params] of [
      ["accounts.list", {}],
      ["accounts.signIn", undefined],
      ["accounts.signIn", { account: "Twitch" }],
      ["accounts.signIn", { account: "twitch", scopes: "user:read:chat" }],
      ["accounts.signIn", { account: "twitch", scopes: [7] }],
      ["accounts.signIn", { account: "twitch", scopes: Array.from({ length: 33 }, (_, i) => `s${i}`) }],
      ["accounts.signOut", { account: "__proto__" }],
      ["accounts.forgets", { all: true }],
      ["accounts.forgotten", { id: "" }],
    ] as const) {
      expect(await call(p, method, params), `${method} ${JSON.stringify(params)}`).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    }
    expect(asked).toEqual(["list", ["signIn", "twitch", ["user:read:chat"]], ["signIn", "twitch", []], ["signOut", "twitch"], "forgets", ["forgotten", "f1"]]);
    const old = await connected(makeContext());
    expect(await call(old, "accounts.list")).toMatchObject({ error: { code: "UNKNOWN_METHOD" } });
  });

  it("serves live connections with their params checked, a message at most 1 MB, and is unknown to a host without them", async () => {
    const asked: unknown[] = [];
    const live: NonNullable<BridgeContext["live"]> = {
      open: async (account, url, key) => (asked.push(["open", account, url, key]), { id: "l1" }),
      send: (id, text) => void asked.push(["send", id, text.length]),
      reconnect: async (id, url) => void asked.push(["reconnect", id, url]),
      close: (id) => void asked.push(["close", id]),
    };
    const p = await connected({ ...makeContext(), live });
    const url = "wss://eventsub.wss.twitch.tv/ws";
    expect(await call(p, "live.open", { account: "twitch", url, key: "events" })).toMatchObject({ ok: true, result: { id: "l1" } });
    expect(await call(p, "live.send", { id: "l1", text: "x".repeat(LIMITS.maxLiveMessageBytes) })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "live.send", { id: "l1", text: "x".repeat(LIMITS.maxLiveMessageBytes + 1) })).toMatchObject({ error: { code: "QUOTA_EXCEEDED" } });
    expect(await call(p, "live.reconnect", { id: "l1", url: `${url}?id=2` })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "live.close", { id: "l1" })).toMatchObject({ ok: true, result: null });
    for (const [method, params] of [
      ["live.open", undefined],
      ["live.open", { account: "Twitch", url, key: "events" }],
      ["live.open", { account: "twitch", url: 7, key: "events" }],
      ["live.open", { account: "twitch", url: "", key: "events" }],
      ["live.open", { account: "twitch", url, key: "" }],
      ["live.open", { account: "twitch", url, key: "has space" }],
      ["live.open", { account: "twitch", url, key: "k".repeat(65) }],
      ["live.send", { id: "l1", text: 7 }],
      ["live.send", { id: "", text: "hi" }],
      ["live.reconnect", { id: "l1" }],
      ["live.close", {}],
    ] as const) {
      expect(await call(p, method, params), `${method} ${JSON.stringify(params)}`).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    }
    expect(asked).toEqual([["open", "twitch", url, "events"], ["send", "l1", LIMITS.maxLiveMessageBytes], ["reconnect", "l1", `${url}?id=2`], ["close", "l1"]]);
    const old = await connected(makeContext());
    expect(await call(old, "live.open", { account: "twitch", url, key: "events" })).toMatchObject({ error: { code: "UNKNOWN_METHOD" } });
  });

  it("passes on a checked title for the dialog's frame, trimmed, and null for the module's name", async () => {
    const titles: (string | null)[] = [];
    const p = await connected({ ...makeContext(), setDialogTitle: (title) => titles.push(title) });
    expect(await call(p, "panel.setDialogTitle", { title: "  Countdown " })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "panel.setDialogTitle", { title: null })).toMatchObject({ ok: true, result: null });
    for (const params of [{}, { title: "" }, { title: "   " }, { title: 3 }, { title: "x".repeat(LIMITS.maxTitleLength + 1) }]) {
      expect(await call(p, "panel.setDialogTitle", params)).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    }
    expect(titles).toEqual(["Countdown", null]);
  });

  it("passes on that the page is ready, which needs no click", async () => {
    let ready = 0;
    const p = await connected({ ...makeContext(), ready: () => void ready++ });
    expect(await call(p, "panel.ready")).toMatchObject({ ok: true, result: null });
    expect(ready).toBe(1);
  });

  it("passes on a live view's state when it is small enough, and refuses a big or missing one", async () => {
    const states: unknown[] = [];
    const p = await connected({ ...makeContext(), setLive: (state) => states.push(state) });
    expect(await call(p, "panel.setLive", { state: { hp: 3 } })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "panel.setLive", { state: null })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "panel.setLive", { state: "x".repeat(LIMITS.maxOverlayStateBytes) })).toMatchObject({ error: { code: "QUOTA_EXCEEDED" } });
    // The limit counts bytes, not characters.
    expect(await call(p, "panel.setLive", { state: "é".repeat(LIMITS.maxOverlayStateBytes / 2) })).toMatchObject({ error: { code: "QUOTA_EXCEEDED" } });
    expect(await call(p, "panel.setLive", {})).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    expect(states).toEqual([{ hp: 3 }, null]);
  });

  it("passes on the page's answer to panel.navigate", async () => {
    const answers: unknown[] = [];
    const p = await connected({ ...makeContext(), navigated: (...answer) => answers.push(answer) });
    expect(await call(p, "panel.navigated", { requestId: 3, handled: true, ok: false })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "panel.navigated", { requestId: 3, handled: "yes", ok: true })).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    expect(answers).toEqual([[3, true, false]]);
  });
});

describe("documents", () => {
  it("creates, revises and conflicts", async () => {
    const created = await call(port, "documents.put", { title: "Build A", data: { stage: 1 } });
    expect(created).toMatchObject({ ok: true, result: { title: "Build A", revision: 1 } });
    const id = created.result.id as string;

    expect(await call(port, "documents.put", { id, title: "Build A", data: { stage: 2 }, ifRevision: 1 })).toMatchObject({
      result: { revision: 2 },
    });
    expect(await call(port, "documents.put", { id, title: "Stale", data: {}, ifRevision: 1 })).toMatchObject({
      ok: false,
      error: { code: "CONFLICT", revision: 2 },
    });
    expect(await call(port, "documents.get", { id })).toMatchObject({ result: { data: { stage: 2 }, revision: 2 } });
    expect(await call(port, "documents.list")).toMatchObject({ result: [{ id, title: "Build A" }] });
  });

  it("notifies other panels of the same module, not the writer or other modules", async () => {
    const sibling = await connected(makeContext(OTHER_INSTANCE));
    const stranger = await connected(makeContext(OTHER_INSTANCE, "local.example.b"));
    await call(port, "documents.put", { id: "plan", title: "Plan", data: [] });
    await call(port, "documents.delete", { id: "plan" });

    const events = (p: FakePort) => p.sent.filter((m) => "event" in (m as object));
    expect(events(sibling)).toEqual([
      { v: 1, event: "documents.changed", data: { id: "plan", revision: 1, deleted: false } },
      { v: 1, event: "documents.changed", data: { id: "plan", revision: 1, deleted: true } },
    ]);
    expect(events(port)).toEqual([]);
    expect(events(stranger)).toEqual([]);
  });

  it("stops notifying a closed session", async () => {
    const sibling = new FakePort();
    const session = new BridgeSession(sibling, makeContext(OTHER_INSTANCE));
    await call(sibling, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" });
    session.close();
    await call(port, "documents.put", { id: "x", title: "x", data: 1 });
    expect(sibling.sent.filter((m) => "event" in (m as object))).toEqual([]);
    expect(context.data.documents.listenerCount("change")).toBe(1);
  });
});

describe("overlay methods", () => {
  it("lets a module without the overlay capability publish, remove and show over the game", async () => {
    const seen: string[] = [];
    const p = await connected({
      ...makeContext(),
      overlay: {
        publish: (key, state) => void seen.push(`publish ${key} ${JSON.stringify(state)}`),
        remove: (key) => void seen.push(`remove ${key}`),
        copyLink: () => Promise.resolve("copied"),
        resetLink: () => {},
        showOverGame: async (key) => (seen.push(`show ${key}`), "full"),
        hideOverGame: (key) => void seen.push(`hide ${key}`),
        overGame: () => ["a", "b"],
        setSources: (sources) => void seen.push(`sources ${JSON.stringify(sources)}`),
        preview: async (key) => void seen.push(`preview ${key}`),
        openPage: async () => void seen.push("page"),
        deletePicture: () => {},
        clearPictures: () => {},
      },
    });
    expect(await call(p, "overlay.publish", { key: "item-1", state: { n: 1 } })).toMatchObject({ ok: true });
    expect(await call(p, "overlay.remove", { key: "item-1" })).toMatchObject({ ok: true });
    expect(await call(p, "overlay.showOverGame", { key: "item-1" })).toMatchObject({ ok: true, result: "full" });
    expect(await call(p, "overlay.preview", { key: "item-1" })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "overlay.hideOverGame", { key: "item-1" })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "overlay.overGame", undefined)).toMatchObject({ ok: true, result: ["a", "b"] });
    // The list of what the panel can show: checked, cleaned, and needs no click and no capability.
    expect(await call(p, "overlay.setSources", { sources: [{ key: "a", name: " Countdown\n", size: { width: 120.4, height: 60 } }, { key: "g-1", name: "7 Deaths", group: true }] })).toMatchObject({ ok: true, result: null });
    expect(seen.at(-1)).toBe('sources [{"key":"a","name":"Countdown","size":{"width":120,"height":60}},{"key":"g-1","name":"7 Deaths","group":true}]');
    for (const bad of ["nope", [{ key: "a b", name: "x" }], [{ key: "a", name: "" }], [{ key: "a", name: "x".repeat(101) }], [{ key: "a", name: "x" }, { key: "a", name: "y" }], [{ key: "a", name: "x", group: 1 }], [{ key: "a", name: "x", size: { width: 0, height: 5 } }], [{ key: "a", name: "x", size: { width: 5, height: Number.POSITIVE_INFINITY } }]]) {
      expect(await call(p, "overlay.setSources", { sources: bad })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    }
    expect(await call(p, "overlay.setSources", { sources: Array.from({ length: 65 }, (_, index) => ({ key: `k${index}`, name: "x" })) })).toMatchObject({ ok: false, error: { code: "QUOTA_EXCEEDED" } });
    // A sample goes along as plain JSON, at most 16 KB each and 64 KB for the list.
    expect(await call(p, "overlay.setSources", { sources: [{ key: "a", name: "Card", sample: { mode: "build", time: 70 } }] })).toMatchObject({ ok: true });
    expect(seen.at(-1)).toBe('sources [{"key":"a","name":"Card","sample":{"mode":"build","time":70}}]');
    expect(await call(p, "overlay.setSources", { sources: [{ key: "a", name: "Card", sample: "x".repeat(16 * 1024) }] })).toMatchObject({ ok: false, error: { code: "QUOTA_EXCEEDED" } });
    const big = "x".repeat(15 * 1024);
    expect(await call(p, "overlay.setSources", { sources: Array.from({ length: 5 }, (_, index) => ({ key: `k${index}`, name: "x", sample: big })) })).toMatchObject({ ok: false, error: { code: "QUOTA_EXCEEDED" } });
    expect(await call(port, "overlay.hideOverGame", { key: "no spaces" })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(seen).toEqual(['publish item-1 {"n":1}', "remove item-1", "show item-1", "preview item-1", "hide item-1", expect.stringMatching(/^sources /), expect.stringMatching(/^sources /)]);
  });

  it("drops overlay pictures with no click and no capability, checking the id", async () => {
    const seen: string[] = [];
    const p = await connected({ ...makeContext(), overlay: { ...makeContext().overlay, deletePicture: (id) => void seen.push(`delete ${id}`), clearPictures: () => void seen.push("clear") } });
    const id = "0123456789abcdef0123456789abcdef";
    expect(await call(p, "overlay.deletePicture", { id })).toMatchObject({ ok: true, result: null });
    expect(await call(p, "overlay.clearPictures", undefined)).toMatchObject({ ok: true, result: null });
    for (const bad of [{}, { id: "nope" }, { id: id.toUpperCase() }, { id: `${id}0` }, { id: 5 }]) expect(await call(p, "overlay.deletePicture", bad)).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(await call(p, "overlay.clearPictures", { all: true })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(seen).toEqual([`delete ${id}`, "clear"]);
  });

  it("still needs the overlay capability to reset a link", async () => {
    expect(await call(port, "overlay.resetLink", { key: "item-1" })).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED", capability: "overlay" } });
  });

  it("refuses a bad key for showOverGame", async () => {
    expect(await call(port, "overlay.showOverGame", { key: "no spaces" })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(await call(port, "overlay.showOverGame", {})).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });

  it("shows the Overlay page for a panel, with no params and no capability, and passes on a refusal when it had no click", async () => {
    const seen: string[] = [];
    const p = await connected({ ...makeContext(), overlay: { ...makeContext().overlay, openPage: async () => void seen.push("page") } });
    expect(await call(p, "overlay.openPage", undefined)).toMatchObject({ ok: true, result: null });
    expect(seen).toEqual(["page"]);
    const refused = await connected({ ...makeContext(), overlay: { ...makeContext().overlay, openPage: () => Promise.reject(new HostError("PERMISSION_DENIED", "no click")) } });
    expect(await call(refused, "overlay.openPage", undefined)).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
  });

  it("refuses a bad key for preview, and passes on a refusal", async () => {
    expect(await call(port, "overlay.preview", { key: "no spaces" })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    const p = await connected({ ...makeContext(), overlay: { ...makeContext().overlay, preview: () => Promise.reject(new HostError("PERMISSION_DENIED", "no click")) } });
    expect(await call(p, "overlay.preview", { key: "item-1" })).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
  });

  it("passes on the refusal when the panel had no click", async () => {
    const p = await connected({ ...makeContext(), overlay: { ...makeContext().overlay, showOverGame: () => Promise.reject(new HostError("PERMISSION_DENIED", "no click")) } });
    expect(await call(p, "overlay.showOverGame", { key: "item-1" })).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
  });
});

describe("denied and malformed calls", () => {
  it.each([
    ["network.fetch", "network"],
    ["network.readPage", "network"],
    ["clipboard.readText", "clipboard"],
    ["sharedData.read", "sharedData"],
  ])("denies %s with the capability it needs", async (method, capability) => {
    expect(await call(port, method, { url: "https://example.com" })).toMatchObject({
      ok: false,
      error: { code: "PERMISSION_DENIED", capability },
    });
  });

  it.each([
    [{ method: "toString" }, "UNKNOWN_METHOD"],
    [{ method: "hasOwnProperty" }, "UNKNOWN_METHOD"],
    [{ method: "__proto__" }, "UNKNOWN_METHOD"],
    [{ method: 42 }, "UNKNOWN_METHOD"],
    // files.open and files.save are module addresses, not bridge calls (like files.saveJson).
    [{ method: "files.open" }, "UNKNOWN_METHOD"],
    [{ method: "files.save" }, "UNKNOWN_METHOD"],
    [{ method: "storage.get", params: null }, "INVALID_PARAMS"],
    [{ method: "storage.get", params: [] }, "INVALID_PARAMS"],
    [{ method: "storage.get", params: { key: 7 } }, "INVALID_PARAMS"],
    [{ method: "documents.get", params: { id: "../x" } }, "INVALID_PARAMS"],
    [{ method: "storage.set", params: { key: "k", value: "x".repeat(LIMITS.maxMessageBytes) } }, "BAD_REQUEST"],
  ])("rejects %j with %s", async (message, code) => {
    const { method, params } = message as { method: string; params?: unknown };
    expect(await call(port, method, params)).toMatchObject({ ok: false, error: { code } });
  });

  it("rejects other protocol versions and lists the supported one", async () => {
    expect(await call(port, "workspace.getCurrent", undefined, 0)).toMatchObject({
      ok: false,
      error: { code: "BAD_REQUEST", supported: [1] },
    });
  });

  it("ignores messages it cannot answer", async () => {
    const before = port.sent.length;
    for (const data of [null, "hello", 42, { v: 1, method: "workspace.getCurrent" }, { v: 1, id: -1 }, { v: 1, id: 1.5 }]) {
      port.receive(data);
    }
    await flush();
    expect(port.sent.length).toBe(before);
  });

  it("closes ports a module tries to hand to the host", () => {
    const extra = { close: vi.fn() };
    port.receive({ v: 1, id: 99, method: "workspace.getCurrent" }, [extra]);
    expect(extra.close).toHaveBeenCalled();
  });

  it("limits concurrent requests", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    context.data.settings.get = vi.fn(async () => {
      await gate;
      return null;
    });
    const first = nextId;
    for (let i = 0; i <= LIMITS.maxInFlight; i++) {
      port.receive({ v: 1, id: nextId++, method: "storage.get", params: { key: "k" } });
    }
    await flush();
    const response = (id: number) => port.sent.find((m) => (m as { id?: number }).id === id);
    expect(response(first + LIMITS.maxInFlight)).toMatchObject({ ok: false, error: { code: "BAD_REQUEST" } });
    release();
    await flush();
    expect(response(first)).toMatchObject({ ok: true });
  });

  it("hides internal errors from the module", async () => {
    context.data.settings.get = vi.fn(async () => {
      throw new Error("disk path /home/user/secret");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await call(port, "storage.get", { key: "k" })).toEqual({
      v: 1,
      id: expect.any(Number),
      ok: false,
      error: { code: "INTERNAL", message: "internal error" },
    });
  });
});

describe("clipboard.writeText", () => {
  it("copies plain text with no capability, and passes on a refusal when the panel had no click", async () => {
    const copied: string[] = [];
    const p = await connected({ ...makeContext(), clipboard: { writeText: async (text) => void copied.push(text) } });
    const text = "Hello ⚔️\nline two";
    expect(await call(p, "clipboard.writeText", { text })).toMatchObject({ ok: true, result: null });
    expect(copied).toEqual([text]);
    const refused = await connected({ ...makeContext(), clipboard: { writeText: () => Promise.reject(new HostError("PERMISSION_DENIED", "no click")) } });
    expect(await call(refused, "clipboard.writeText", { text: "hi" })).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
  });

  it("refuses empty text, text that isn't a string, and more than 1 MiB, before it copies", async () => {
    const copied: string[] = [];
    const p = await connected({ ...makeContext(), clipboard: { writeText: async (text) => void copied.push(text) } });
    expect(await call(p, "clipboard.writeText", { text: "" })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(await call(p, "clipboard.writeText", { text: 42 })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(await call(p, "clipboard.writeText", {})).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    // 1 MiB exactly is fine; one byte more (a two-byte letter at the end) is not.
    expect(await call(p, "clipboard.writeText", { text: "a".repeat(1024 * 1024) })).toMatchObject({ ok: true });
    expect(await call(p, "clipboard.writeText", { text: "a".repeat(1024 * 1024 - 1) + "é" })).toMatchObject({ ok: false, error: { code: "QUOTA_EXCEEDED" } });
    expect(copied).toHaveLength(1);
  });
});

describe("onBusy", () => {
  it("reports when requests start and finish, counting the handshake apart", async () => {
    const events: [boolean, number][] = [];
    const ctx = { ...makeContext(), onBusy: (busy: boolean, served: number) => void events.push([busy, served]) };
    const p = await connected(ctx);
    expect(events).toEqual([
      [true, 0],
      [false, 0],
    ]);
    events.length = 0;
    await call(p, "workspace.getCurrent");
    expect(events).toEqual([
      [true, 0],
      [false, 1],
    ]);
  });
});

describe("links.open", () => {
  it("hands a web address to the host and answers with null", async () => {
    const opened: string[] = [];
    const p = await connected({ ...makeContext(), openLink: (url) => void opened.push(url) });
    expect(await call(p, "links.open", { url: "https://poe2db.tw/us" })).toMatchObject({ ok: true, result: null });
    expect(opened).toEqual(["https://poe2db.tw/us"]);
  });

  it("refuses anything but a non-empty string of reasonable length", async () => {
    const opened: string[] = [];
    const p = await connected({ ...makeContext(), openLink: (url) => void opened.push(url) });
    for (const params of [undefined, {}, { url: 4 }, { url: "" }, { url: "x".repeat(2049) }]) {
      expect(await call(p, "links.open", params)).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    }
    expect(opened).toEqual([]);
  });

  it("passes on the host's refusal", async () => {
    const p = await connected({
      ...makeContext(),
      openLink: () => {
        throw new HostError("PERMISSION_DENIED", "no click");
      },
    });
    expect(await call(p, "links.open", { url: "https://example.com" })).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
  });
});

describe("network.fetch", () => {
  const ANSWER = { status: 200, url: "https://api.example.com/", headers: {}, body: "ok" };

  it("reports the network capability in the handshake once a host is granted", async () => {
    const p = new FakePort();
    new BridgeSession(p, { ...makeContext(), capabilities: () => new Set(["network"] as const) });
    expect(await call(p, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" })).toMatchObject({ ok: true, result: { capabilities: ["network"] } });
  });

  it("hands the request to the host and answers with what came back", async () => {
    const asked: unknown[] = [];
    const p = await connected({ ...makeContext(), capabilities: () => new Set(["network"] as const), fetch: async (params) => (asked.push(params), ANSWER) });
    expect(await call(p, "network.fetch", { url: "https://api.example.com/" })).toMatchObject({ ok: true, result: ANSWER });
    expect(asked).toEqual([{ url: "https://api.example.com/" }]);
  });

  it("asks for the grant on every call, so a revoke takes effect at once", async () => {
    let granted = true;
    const p = await connected({ ...makeContext(), capabilities: () => new Set(granted ? (["network"] as const) : []), fetch: async () => ANSWER });
    expect(await call(p, "network.fetch", { url: "https://api.example.com/" })).toMatchObject({ ok: true });
    granted = false;
    expect(await call(p, "network.fetch", { url: "https://api.example.com/" })).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED", capability: "network" } });
  });

  it("passes on the host's refusals and failures", async () => {
    const p = await connected({
      ...makeContext(),
      capabilities: () => new Set(["network"] as const),
      fetch: async () => {
        throw new HostError("NETWORK_ERROR", "could not reach api.example.com");
      },
    });
    expect(await call(p, "network.fetch", { url: "https://api.example.com/" })).toMatchObject({ ok: false, error: { code: "NETWORK_ERROR", message: "could not reach api.example.com" } });
  });

  it("lets one panel run only a few requests at once", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const p = await connected({ ...makeContext(), capabilities: () => new Set(["network"] as const), fetch: async () => (await gate, ANSWER) });
    const first = nextId;
    for (let i = 0; i <= LIMITS.maxNetworkInFlight; i++) p.receive({ v: 1, id: nextId++, method: "network.fetch", params: { url: "https://api.example.com/" } });
    await flush();
    const response = (id: number) => p.sent.find((m) => (m as { id?: number }).id === id);
    // The SDK's queue (packages/sdk/src/fetch-queue.ts) knows this refusal by its words: keep them.
    expect(response(first + LIMITS.maxNetworkInFlight)).toMatchObject({ ok: false, error: { code: "BAD_REQUEST", message: "at most 6 network requests at once" } });
    release();
    await flush();
    expect(response(first)).toMatchObject({ ok: true });
    // The slots are free again.
    expect(await call(p, "network.fetch", { url: "https://api.example.com/" })).toMatchObject({ ok: true });
  });
});

describe("asking for a new port", () => {
  const ANSWER = { status: 200, url: "https://api.example.com/", headers: {}, body: "ok" };
  const response = (p: FakePort, id: number) => p.sent.find((m) => (m as { id?: number }).id === id) as Record<string, any> | undefined;

  it("resets no limit: the new port starts with the network requests the old one still runs", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const budget = newBridgeBudget();
    const ctx = { ...makeContext(), budget, capabilities: () => new Set(["network"] as const), fetch: async () => (await gate, ANSWER) };
    const old = new FakePort();
    const oldSession = new BridgeSession(old, ctx);
    expect(await call(old, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" })).toMatchObject({ ok: true });
    for (let i = 0; i < LIMITS.maxNetworkInFlight; i++) old.receive({ v: 1, id: nextId++, method: "network.fetch", params: { url: "https://api.example.com/" } });
    await flush();
    // The page posts tavora:hello again and gets a new port; the old one closes, its requests still running.
    oldSession.close();
    const next = await connected(ctx);
    const refused = nextId;
    next.receive({ v: 1, id: nextId++, method: "network.fetch", params: { url: "https://api.example.com/" } });
    await flush();
    expect(response(next, refused)).toMatchObject({ ok: false, error: { code: "BAD_REQUEST" } });
    release();
    await flush();
    expect(budget.networkInFlight).toBe(0);
    expect(await call(next, "network.fetch", { url: "https://api.example.com/" })).toMatchObject({ ok: true });
  });

  it("resets no limit: the requests and bytes the old port still holds count for the new one", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const budget = newBridgeBudget();
    const ctx = { ...makeContext(), budget, capabilities: () => new Set(["network"] as const), fetch: async () => (await gate, ANSWER) };
    const old = new FakePort();
    const oldSession = new BridgeSession(old, ctx);
    expect(await call(old, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" })).toMatchObject({ ok: true });
    // Two requests just under the message limit fill what the panel may have in the main process.
    const big = "x".repeat(LIMITS.maxMessageBytes - 1024);
    for (let i = 0; i < 2; i++) old.receive({ v: 1, id: nextId++, method: "network.fetch", params: { url: "https://api.example.com/", body: big } });
    await flush();
    expect(budget.bytes).toBeGreaterThan(MAX_IN_FLIGHT_BYTES - 4096);
    oldSession.close();
    const next = await connected({ ...ctx, budget });
    const refused = nextId;
    next.receive({ v: 1, id: nextId++, method: "network.fetch", params: { url: "https://api.example.com/", body: "x".repeat(8192) } });
    await flush();
    expect(response(next, refused)).toMatchObject({ ok: false, error: { code: "BAD_REQUEST", message: "too many concurrent requests" } });
    release();
    await flush();
    expect(budget).toEqual({ inFlight: 0, networkInFlight: 0, bytes: 0 });
  });

  it("starts nothing that arrives on a port that closed", async () => {
    const asked: unknown[] = [];
    const p = new FakePort();
    const session = new BridgeSession(p, { ...makeContext(), capabilities: () => new Set(["network"] as const), fetch: async (params) => (asked.push(params), ANSWER) });
    expect(await call(p, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" })).toMatchObject({ ok: true });
    session.close();
    p.receive({ v: 1, id: nextId++, method: "network.fetch", params: { url: "https://api.example.com/" } });
    await flush();
    expect(asked).toEqual([]);
    expect(session.budget.inFlight).toBe(0);
  });
});

describe("organize", () => {
  const FOLDER = "Documents/StarCraft II";
  const FILES = [{ path: "Replays/Multiplayer/a.SC2Replay", name: "b", folders: ["1v1"] }];
  /** A panel whose organizing records every call, granted or not. */
  const organizing = (calls: unknown[][], granted = true) =>
    connected({
      ...makeContext(),
      capabilities: () => new Set(granted ? (["organize"] as const) : []),
      organize: {
        state: async (...args) => (calls.push(["state", ...args]), { allowed: granted, automatic: false, undo: [] }),
        run: async (...args) => (calls.push(["run", ...args]), []),
        runNew: async (...args) => (calls.push(["runNew", ...args]), []),
        setAutomatic: async (...args) => (calls.push(["setAutomatic", ...args]), args[1]),
      },
    });

  it("has a handler for every organize call the SDK knows", async () => {
    const calls: unknown[][] = [];
    const p = await organizing(calls);
    const params: Record<string, unknown> = {
      "organize.state": { folder: FOLDER },
      "organize.run": { folder: FOLDER, files: FILES },
      "organize.runNew": { folder: FOLDER, files: FILES },
      "organize.setAutomatic": { folder: FOLDER, on: false },
    };
    const names = Object.keys(METHOD_INFO).filter((name) => name.startsWith("organize."));
    expect(names.sort()).toEqual(Object.keys(params).sort());
    for (const name of names) expect(await call(p, name, params[name]), name).toMatchObject({ ok: true });
    expect(calls.map(([what]) => what).sort()).toEqual(["run", "runNew", "setAutomatic", "state"]);
  });

  it("answers whether it may without the grant, and moves nothing without it", async () => {
    const calls: unknown[][] = [];
    const p = await organizing(calls, false);
    expect(await call(p, "organize.state", { folder: FOLDER })).toMatchObject({ ok: true, result: { allowed: false } });
    expect(await call(p, "organize.run", { folder: FOLDER, files: FILES })).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
    expect(calls.map(([what]) => what)).toEqual(["state"]);
  });

  it("refuses a folder that is not a manifest path, before the host hears of it", async () => {
    const calls: unknown[][] = [];
    const p = await organizing(calls);
    for (const name of ["organize.state", "organize.run", "organize.runNew", "organize.setAutomatic"]) {
      expect(await call(p, name, { folder: "C:/Users", files: FILES, on: false }), name).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    }
    expect(calls).toEqual([]);
  });
});

describe("folders.showInFolder", () => {
  const folders = (shown: unknown[][], granted = true) =>
    connected({
      ...makeContext(),
      capabilities: () => new Set(granted ? (["folders"] as const) : []),
      folders: {
        state: async () => ({ found: true }),
        list: async () => ({ files: [], truncated: false }),
        watch: async () => undefined,
        choose: async () => false,
        showInFolder: async (...args) => void shown.push(args),
      },
    });

  it("hands the folder and the path to the host and answers null", async () => {
    const shown: unknown[][] = [];
    const p = await folders(shown);
    expect(await call(p, "folders.showInFolder", { folder: "Documents/StarCraft II", path: "Accounts/1/Replays/Ladder.SC2Replay" })).toMatchObject({ ok: true, result: null });
    expect(shown).toEqual([["Documents/StarCraft II", "Accounts/1/Replays/Ladder.SC2Replay"]]);
  });

  it("needs the folders permission, asked on every call", async () => {
    const shown: unknown[][] = [];
    const p = await folders(shown, false);
    expect(await call(p, "folders.showInFolder", { folder: "Documents/StarCraft II", path: "x.SC2Replay" })).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED", capability: "folders" } });
    expect(shown).toEqual([]);
  });

  it("refuses a folder that is not a manifest path and a path that is not text, before the host hears of it", async () => {
    const shown: unknown[][] = [];
    const p = await folders(shown);
    for (const params of [
      { folder: "C:/Users", path: "x.SC2Replay" },
      { folder: "../Documents/Game", path: "x.SC2Replay" },
      { folder: "Documents/Game" },
      { folder: "Documents/Game", path: "" },
      { folder: "Documents/Game", path: 7 },
      { folder: "Documents/Game", path: "x".repeat(2601) },
    ]) {
      expect(await call(p, "folders.showInFolder", params), JSON.stringify(params)).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    }
    expect(shown).toEqual([]);
  });

  it("says so on a host that has no folders", async () => {
    const p = await connected({ ...makeContext(), capabilities: () => new Set(["folders"] as const) });
    expect(await call(p, "folders.showInFolder", { folder: "Documents/Game", path: "x.SC2Replay" })).toMatchObject({ ok: false, error: { code: "UNKNOWN_METHOD" } });
  });
});

describe("storage.app", () => {
  it("shares a module's settings across workspaces, apart from each workspace's own", async () => {
    expect(await call(port, "storage.app.set", { key: "style", value: "used" })).toMatchObject({ ok: true, result: null });
    expect(await call(port, "storage.get", { key: "style" })).toMatchObject({ ok: true, result: null });
    const otherGame = await connected({ ...makeContext(OTHER_INSTANCE), workspace: { id: "wow", displayName: "World of Warcraft", kind: "game" }, data: registry.get("local", "local.example.a", "wow") });
    expect(await call(otherGame, "storage.app.get", { key: "style" })).toMatchObject({ ok: true, result: "used" });
    expect(await call(otherGame, "storage.app.keys")).toMatchObject({ ok: true, result: ["style"] });
    expect(await call(otherGame, "storage.app.delete", { key: "style" })).toMatchObject({ ok: true, result: null });
    expect(await call(port, "storage.app.get", { key: "style" })).toMatchObject({ ok: true, result: null });
  });

  it("keeps another module's settings apart", async () => {
    await call(port, "storage.app.set", { key: "style", value: "used" });
    const other = await connected(makeContext(OTHER_INSTANCE, "local.example.b"));
    expect(await call(other, "storage.app.get", { key: "style" })).toMatchObject({ ok: true, result: null });
  });

  it("checks keys and values like storage.set", async () => {
    expect(await call(port, "storage.app.set", { key: 7, value: 1 })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(await call(port, "storage.app.set", { key: "k" })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });
});

describe("compareAndSet", () => {
  it("sets a workspace or shared setting only while it holds what was expected", async () => {
    expect(await call(port, "storage.compareAndSet", { key: "run", expected: null, value: 1 })).toMatchObject({ ok: true, result: true });
    expect(await call(port, "storage.compareAndSet", { key: "run", expected: null, value: 2 })).toMatchObject({ ok: true, result: false });
    expect(await call(port, "storage.get", { key: "run" })).toMatchObject({ ok: true, result: 1 });
    expect(await call(port, "storage.app.compareAndSet", { key: "run", expected: null, value: { n: 1 } })).toMatchObject({ ok: true, result: true });
    expect(await call(port, "storage.app.compareAndSet", { key: "run", expected: { n: 1 }, value: { n: 2 } })).toMatchObject({ ok: true, result: true });
    expect(await call(port, "storage.app.get", { key: "run" })).toMatchObject({ ok: true, result: { n: 2 } });
  });

  it("needs expected and value", async () => {
    expect(await call(port, "storage.compareAndSet", { key: "run", value: 1 })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(await call(port, "storage.app.compareAndSet", { key: "run", expected: null })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });
});

describe("leaderboards", () => {
  const granted = () => connected({ ...makeContext(), capabilities: () => new Set(["leaderboards"] as const) });

  it.each(["leaderboards.status", "leaderboards.show", "leaderboards.hide", "leaderboards.submit", "leaderboards.top", "leaderboards.mine"])("denies %s without the leaderboards connector", async (method) => {
    const params = method === "leaderboards.submit" || method === "leaderboards.top" ? { board: "daily", results: [] } : undefined;
    expect(await call(port, method, params)).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED", capability: "leaderboards" } });
  });

  it("passes a granted module's calls to the connector", async () => {
    const p = await granted();
    expect(await call(p, "leaderboards.status")).toMatchObject({ ok: true, result: { signedIn: true, shown: false, name: "Mara" } });
    expect(await call(p, "leaderboards.show")).toMatchObject({ ok: true, result: { shown: true } });
    expect(await call(p, "leaderboards.submit", { board: "daily", results: [{ id: "a" }] })).toMatchObject({ ok: true, result: { accepted: ["a"], rejected: [] } });
    expect(await call(p, "leaderboards.top", { board: "daily" })).toMatchObject({ ok: true, result: { rows: [{ rank: 1, self: true }] } });
    expect(await call(p, "leaderboards.mine", {})).toMatchObject({ ok: true, result: { boards: [{ id: "daily", periods: { all: { rank: 1 } } }] } });
    expect(await call(p, "leaderboards.status", { extra: 1 })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(await call(p, "leaderboards.top", "daily")).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });
});

describe("aiUsage", () => {
  const ACCOUNT = { id: "a1", provider: "claude" as const, label: "Work", plan: "Max 5×" };
  const READING = { status: "ok" as const, retryAfterMs: null, answer: { limits: [] }, email: "me@example.com", plan: "Max 5×", readAt: "2026-10-17T10:00:00.000Z" };
  const granted = (extra: Partial<BridgeContext> = {}) =>
    connected({ ...makeContext(), capabilities: () => new Set(["aiUsage"] as const), aiUsage: { accounts: async () => [ACCOUNT], read: async () => READING }, ...extra });

  it.each(["aiUsage.accounts", "aiUsage.read"])("denies %s without the ai-usage connector", async (method) => {
    expect(await call(port, method, method === "aiUsage.read" ? { accountId: "a1" } : undefined)).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED", capability: "aiUsage" } });
  });

  it("lists the accounts and reads one for a granted module", async () => {
    const asked: string[] = [];
    const p = await granted({ aiUsage: { accounts: async () => [ACCOUNT], read: async (id) => (asked.push(id), READING) } });
    expect(await call(p, "aiUsage.accounts")).toMatchObject({ ok: true, result: [ACCOUNT] });
    expect(await call(p, "aiUsage.read", { accountId: "a1" })).toMatchObject({ ok: true, result: READING });
    expect(asked).toEqual(["a1"]);
  });

  it.each([{}, { accountId: 7 }, { accountId: "" }, { accountId: "x".repeat(65) }])("refuses %j as an account id", async (params) => {
    const p = await granted();
    expect(await call(p, "aiUsage.read", params)).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });

  it("passes on that an account does not exist", async () => {
    const p = await granted({ aiUsage: { accounts: async () => [], read: async () => Promise.reject(new HostError("INVALID_PARAMS", "there is no AI account with that id")) } });
    expect(await call(p, "aiUsage.read", { accountId: "gone" })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });
});

describe("media", () => {
  const STATE = { state: "ready" as const, sessions: [] };
  const calls: unknown[] = [];
  const granted = () =>
    connected({
      ...makeContext(),
      capabilities: () => new Set(["media"] as const),
      media: {
        watch: (on) => (calls.push(["watch", on]), on ? STATE : null),
        control: async (session, action) => (calls.push(["control", session, action]), true),
      },
    });

  it.each([
    ["media.watch", { on: true }],
    ["media.control", { session: "Spotify.exe#0", action: "next" }],
  ])("denies %s without the media connector", async (method, params) => {
    expect(await call(port, method, params)).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED", capability: "media" } });
  });

  it("starts and ends a watch", async () => {
    calls.length = 0;
    const p = await granted();
    expect(await call(p, "media.watch", { on: true })).toMatchObject({ ok: true, result: STATE });
    expect(await call(p, "media.watch", { on: false })).toMatchObject({ ok: true, result: null });
    expect(calls).toEqual([["watch", true], ["watch", false]]);
  });

  it("passes a checked control on", async () => {
    calls.length = 0;
    const p = await granted();
    expect(await call(p, "media.control", { session: "Spotify.exe#0", action: "playPause" })).toMatchObject({ ok: true, result: true });
    expect(calls).toEqual([["control", "Spotify.exe#0", "playPause"]]);
  });

  it.each([
    ["media.watch", undefined],
    ["media.watch", {}],
    ["media.watch", { on: 1 }],
    ["media.watch", { on: true, extra: 1 }],
    ["media.control", undefined],
    ["media.control", { session: "", action: "next" }],
    ["media.control", { session: "a", action: "seek" }],
    ["media.control", { session: 1, action: "next" }],
    ["media.control", { session: "a", action: "next", extra: 1 }],
  ])("refuses %s with %j", async (method, params) => {
    calls.length = 0;
    const p = await granted();
    expect(await call(p, method, params)).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(calls).toEqual([]);
  });
});

describe("systemInfo", () => {
  const INFO = { cpu: { model: "Test CPU", threads: 8 }, ramBytes: 16e9, gpus: [], drives: [{ id: "C:", label: "", kind: "internal" as const, totalBytes: 1e12 }] };
  const APPS = { apps: [{ name: "Firefox", memoryBytes: 6.8e9, cpu: 1.2, windows: false }], usedBytes: 20e9 };
  const PERIOD = { start: 1, end: 2, downBytes: 3e9, upBytes: 1e8, countedFrom: 1 };
  const TRAFFIC = { week: PERIOD, months: [PERIOD, PERIOD, PERIOD, PERIOD] };
  const watching: unknown[] = [];
  const settings = { enabled: true, target: "1.1.1.1" };
  const cleared: number[] = [];
  const changed: unknown[] = [];
  const granted = (extra: Partial<BridgeContext> = {}) =>
    connected({
      ...makeContext(),
      capabilities: () => new Set(["systemInfo"] as const),
      systemInfo: {
        info: () => INFO,
        watch: (request) => void watching.push(request),
        connectionLog: () => ({ outages: [{ start: 1, end: 2, kind: "offline" as const, durationMs: 1 }] }),
        clearConnectionLog: () => void cleared.push(1),
        connectionSettings: () => settings,
        setConnectionSettings: (change) => (changed.push(change), { ...settings, ...change }),
        apps: async () => APPS,
        traffic: async () => TRAFFIC,
      },
      ...extra,
    });
  const request = { blocks: { cpu: true, drives: ["C:", "D:"] }, intervalMs: 1000 };

  it.each([
    ["systemInfo.info", undefined],
    ["systemInfo.watch", request],
    ["systemInfo.connectionLog", undefined],
    ["systemInfo.clearConnectionLog", undefined],
    ["systemInfo.connectionSettings", undefined],
    ["systemInfo.setConnectionSettings", { enabled: false }],
    ["systemInfo.apps", undefined],
    ["systemInfo.traffic", undefined],
  ])("denies %s without the system-info connector", async (method, params) => {
    expect(await call(port, method, params)).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED", capability: "systemInfo" } });
  });

  it("answers info and passes on a checked watch", async () => {
    watching.length = 0;
    const p = await granted();
    expect(await call(p, "systemInfo.info")).toMatchObject({ ok: true, result: INFO });
    expect(await call(p, "systemInfo.watch", request)).toMatchObject({ ok: true, result: null });
    expect(watching).toEqual([{ blocks: { cpu: true, gpu: false, ram: false, drives: ["C:", "D:"], tavora: false, connection: false }, intervalMs: 1000 }]);
  });

  it("takes no params for info", async () => {
    const p = await granted();
    expect(await call(p, "systemInfo.info", {})).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });

  it("answers the apps, without params", async () => {
    const p = await granted();
    expect(await call(p, "systemInfo.apps")).toMatchObject({ ok: true, result: APPS });
    expect(await call(p, "systemInfo.apps", {})).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });

  it("answers the traffic, without params", async () => {
    const p = await granted();
    expect(await call(p, "systemInfo.traffic")).toMatchObject({ ok: true, result: TRAFFIC });
    expect(await call(p, "systemInfo.traffic", {})).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });

  it.each([
    [undefined],
    [{}],
    [{ blocks: {}, intervalMs: 3000 }],
    [{ blocks: { cpu: true } }],
    [{ blocks: { cpu: true }, intervalMs: "1000" }],
    [{ blocks: { cpu: 1 }, intervalMs: 1000 }],
    [{ blocks: { temperature: true }, intervalMs: 1000 }],
    [{ blocks: { drives: "C:" }, intervalMs: 1000 }],
    [{ blocks: { drives: ["c:"] }, intervalMs: 1000 }],
    [{ blocks: { drives: ["C:\\"] }, intervalMs: 1000 }],
    [{ blocks: { drives: Array.from({ length: 27 }, () => "C:") }, intervalMs: 1000 }],
    [{ blocks: { cpu: true }, intervalMs: 1000, extra: 1 }],
    [{ blocks: [], intervalMs: 1000 }],
  ])("refuses %j as a watch", async (params) => {
    watching.length = 0;
    const p = await granted();
    expect(await call(p, "systemInfo.watch", params)).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(watching).toEqual([]);
  });

  it("reads and clears the log of drops and reads the settings", async () => {
    cleared.length = 0;
    const p = await granted();
    expect(await call(p, "systemInfo.connectionLog")).toMatchObject({ ok: true, result: { outages: [{ kind: "offline" }] } });
    expect(await call(p, "systemInfo.clearConnectionLog")).toMatchObject({ ok: true, result: null });
    expect(cleared).toEqual([1]);
    expect(await call(p, "systemInfo.connectionSettings")).toMatchObject({ ok: true, result: settings });
    expect(await call(p, "systemInfo.connectionLog", {})).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });

  it("changes the settings after checking them", async () => {
    changed.length = 0;
    const p = await granted();
    expect(await call(p, "systemInfo.setConnectionSettings", { enabled: false, target: "Example.com" })).toMatchObject({ ok: true, result: { enabled: false, target: "example.com" } });
    expect(changed).toEqual([{ enabled: false, target: "example.com" }]);
    for (const bad of [undefined, { target: "http://example.com" }, { target: 5 }, { enabled: "no" }, { other: true }]) {
      expect(await call(p, "systemInfo.setConnectionSettings", bad)).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    }
    expect(changed).toHaveLength(1);
  });

  it("takes empty blocks as stopping", async () => {
    watching.length = 0;
    const p = await granted();
    expect(await call(p, "systemInfo.watch", { blocks: {}, intervalMs: 60000 })).toMatchObject({ ok: true });
    expect(watching).toEqual([{ blocks: { cpu: false, gpu: false, ram: false, drives: [], tavora: false, connection: false }, intervalMs: 60000 }]);
  });
});

describe("ui.showMenu", () => {
  const menu = { items: [{ type: "item", id: "rename", label: "Rename" }], at: { x: 1, y: 2 } };

  it("hands the checked menu to the host and answers with the chosen id", async () => {
    const shown: unknown[] = [];
    const p = await connected({ ...makeContext(), showMenu: async (checked) => (shown.push(checked.request), "rename") });
    expect(await call(p, "ui.showMenu", menu)).toMatchObject({ ok: true, result: "rename" });
    expect(shown).toEqual([menu]);
  });

  it("passes on why an entry is off, and refuses a reason on more than one line or on an entry that is on", async () => {
    const shown: unknown[] = [];
    const p = await connected({ ...makeContext(), showMenu: async (checked) => (shown.push(checked.request), null) });
    const off = { type: "item", id: "coal", label: "Coal", radio: true, checked: false, disabled: true, disabledReason: "Already used by another line." };
    expect(await call(p, "ui.showMenu", { ...menu, items: [off] })).toMatchObject({ ok: true, result: null });
    expect(shown).toEqual([{ ...menu, items: [off] }]);
    expect(await call(p, "ui.showMenu", { ...menu, items: [{ ...off, disabledReason: "Two\nlines" }] })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(await call(p, "ui.showMenu", { ...menu, items: [{ ...off, disabled: undefined }] })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(shown).toHaveLength(1);
  });

  it("refuses a menu that is not well formed before the host sees it", async () => {
    const shown: unknown[] = [];
    const p = await connected({ ...makeContext(), showMenu: async (checked) => (shown.push(checked), null) });
    expect(await call(p, "ui.showMenu", { ...menu, items: [{ type: "item", id: "x", label: "<b>X</b>", html: true }] })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(shown).toEqual([]);
  });

  it("passes on that the panel did not just get a click", async () => {
    const p = await connected({ ...makeContext(), showMenu: () => Promise.reject(new HostError("PERMISSION_DENIED", "ui.showMenu must be called right after a click or key press")) });
    expect(await call(p, "ui.showMenu", menu)).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
  });
});

describe("discord", () => {
  const STATE = { status: "connected" as const, error: null, user: { id: "1", name: "Alex" }, canControl: true, canSaveSignIn: true };
  function granted() {
    const sent: unknown[][] = [];
    const discord: BridgeContext["discord"] = {
      state: async () => STATE,
      connect: async () => void sent.push(["connect"]),
      allowControl: async () => void sent.push(["allowControl"]),
      command: async (command, args) => (sent.push([command, args]), { ok: true, data: { id: "10" } }),
      subscribe: async (event, channelId) => void sent.push(["subscribe", event, channelId]),
      unsubscribe: async (event, channelId) => void sent.push(["unsubscribe", event, channelId]),
      image: async (url) => (sent.push(["image", url]), null),
    };
    return { sent, port: connected({ ...makeContext(), capabilities: () => new Set(["discord"] as const), discord }) };
  }

  it.each(["discord.state", "discord.connect", "discord.allowControl", "discord.command", "discord.subscribe", "discord.unsubscribe", "discord.image"])("denies %s without the discord connector", async (method) => {
    expect(await call(port, method, method === "discord.command" ? { command: "GET_GUILDS" } : undefined)).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED", capability: "discord" } });
  });

  it("passes checked commands, subscriptions and pictures on to the connector", async () => {
    const { sent, port: p } = granted();
    const target = await p;
    expect(await call(target, "discord.state")).toMatchObject({ ok: true, result: STATE });
    expect(await call(target, "discord.command", { command: "GET_CHANNEL", args: { channel_id: "10" } })).toMatchObject({ ok: true, result: { ok: true, data: { id: "10" } } });
    expect(await call(target, "discord.command", { command: "GET_GUILDS" })).toMatchObject({ ok: true });
    expect(await call(target, "discord.command", { command: "SET_USER_VOICE_SETTINGS", args: { user_id: "2", volume: 150 } })).toMatchObject({ ok: true });
    expect(await call(target, "discord.subscribe", { event: "SPEAKING_START", channelId: "10" })).toMatchObject({ ok: true, result: null });
    expect(await call(target, "discord.subscribe", { event: "VOICE_CHANNEL_SELECT" })).toMatchObject({ ok: true, result: null });
    expect(await call(target, "discord.image", { url: "https://cdn.discordapp.com/avatars/1/x.png" })).toMatchObject({ ok: true, result: null });
    expect(sent).toEqual([
      ["GET_CHANNEL", { channel_id: "10" }],
      ["GET_GUILDS", {}],
      ["SET_USER_VOICE_SETTINGS", { user_id: "2", volume: 150 }],
      ["subscribe", "SPEAKING_START", "10"],
      ["subscribe", "VOICE_CHANNEL_SELECT", null],
      ["image", "https://cdn.discordapp.com/avatars/1/x.png"],
    ]);
  });

  it.each([
    { command: "AUTHORIZE", args: {} },
    { command: "GET_CHANNEL", args: { channel_id: "general" } },
    { command: "GET_CHANNEL", args: { channel_id: "10", extra: true } },
    { command: "GET_GUILDS", args: { guild_id: "1" } },
    { command: "SELECT_VOICE_CHANNEL", args: {} },
    { command: "SET_VOICE_SETTINGS", args: {} },
    { command: "SET_VOICE_SETTINGS", args: { mute: "yes" } },
    { command: "SET_VOICE_SETTINGS", args: { input: { volume: 0 } } },
    { command: "SET_USER_VOICE_SETTINGS", args: { user_id: "2", volume: 201 } },
    { command: "SET_USER_VOICE_SETTINGS", args: { user_id: "2", volume: 50.5 } },
    { command: "SET_USER_VOICE_SETTINGS", args: { user_id: "2" } },
    { command: "GET_CHANNEL", args: [] },
  ])("refuses %j", async (params) => {
    const { sent, port: p } = granted();
    expect(await call(await p, "discord.command", params)).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(sent).toEqual([]);
  });

  it.each([{ event: "MESSAGE_CREATE", channelId: "10" }, { event: "SPEAKING_START" }, { event: "VOICE_CHANNEL_SELECT", channelId: "10" }, { event: "SPEAKING_START", channelId: "x" }])("refuses the subscription %j", async (params) => {
    const { sent, port: p } = granted();
    expect(await call(await p, "discord.subscribe", params)).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    expect(sent).toEqual([]);
  });
});

describe("blobs", () => {
  it("lists nothing, reports the limits, and ignores a missing file", async () => {
    expect(await call(port, "blobs.list")).toMatchObject({ ok: true, result: [] });
    expect(await call(port, "blobs.usage")).toMatchObject({ ok: true, result: { bytes: 0, count: 0, maxBytes: LIMITS.maxBlobsBytes, maxFileBytes: LIMITS.maxBlobBytes } });
    expect(await call(port, "blobs.delete", { id: "0".repeat(32) })).toMatchObject({ ok: true, result: null });
  });

  it("refuses ids that are not ones the host made, and params where none belong", async () => {
    for (const params of [undefined, {}, { id: 4 }, { id: "../etc/passwd" }, { id: "A".repeat(32) }]) {
      expect(await call(port, "blobs.delete", params)).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
    }
    expect(await call(port, "blobs.list", {})).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });

  it("answers the same for the files of every workspace (blobs.app)", async () => {
    expect(await call(port, "blobs.app.list")).toMatchObject({ ok: true, result: [] });
    expect(await call(port, "blobs.app.usage")).toMatchObject({ ok: true, result: { bytes: 0, count: 0, maxBytes: LIMITS.maxBlobsBytes } });
    expect(await call(port, "blobs.app.delete", { id: "0".repeat(32) })).toMatchObject({ ok: true, result: null });
    expect(await call(port, "blobs.app.delete", { id: "../etc/passwd" })).toMatchObject({ ok: false, error: { code: "INVALID_PARAMS" } });
  });
});

describe("shared tooltips",()=>{
 it("forwards checked show/move/hide/close with the bound context",async()=>{
  const calls:unknown[]=[];const p=await connected({...makeContext(),tooltip:{show:async r=>(calls.push(r),true),move:a=>{calls.push(a);},close:(id,hover)=>{calls.push({id,hover});},defineSkin:async()=>{}}});
  const request={id:"item:1",at:{x:12,y:34},content:{title:"Item"},pinned:true};
  expect(await call(p,"ui.tooltip.show",request)).toMatchObject({ok:true,result:true});
  expect(await call(p,"ui.tooltip.move",{id:"item:1",at:{x:20,y:40}})).toMatchObject({ok:true,result:null});
  await call(p,"ui.tooltip.hide",{id:"item:1"});await call(p,"ui.tooltip.close",{id:"item:1"});
  expect(calls).toEqual([request,{id:"item:1",at:{x:20,y:40}},{id:"item:1",hover:true},{id:"item:1",hover:false}]);
 });
 it("rejects HTML and lets gesture denial propagate",async()=>{
  const p=await connected({...makeContext(),tooltip:{show:async()=>{throw new HostError("PERMISSION_DENIED","real click required");},move:()=>{},close:()=>{},defineSkin:async()=>{}}});
  expect(await call(p,"ui.tooltip.show",{id:"x",at:{x:0,y:0},content:{title:"x",html:"x"}})).toMatchObject({ok:false,error:{code:"INVALID_PARAMS"}});
  expect(await call(p,"ui.tooltip.show",{id:"x",at:{x:0,y:0},content:{title:"x"},pinned:true})).toMatchObject({ok:false,error:{code:"PERMISSION_DENIED"}});
 });
 it("checks a skin's shape before the host reads its files, and passes the host's refusal on",async()=>{
  const skins:unknown[]=[];const p=await connected({...makeContext(),tooltip:{show:async()=>true,move:()=>{},close:()=>{},defineSkin:async(name,skin)=>{if(name==="broken")throw new HostError("INVALID_PARAMS","ui.tooltip.defineSkin: font isn't a WOFF2 font");skins.push({name,skin});}}});
  expect(await call(p,"ui.tooltip.defineSkin",{name:"progress",skin:{colors:{surface:"#101010",text:"#F0F0F0"},titleCaps:true}})).toMatchObject({ok:true,result:null});
  expect(skins).toEqual([{name:"progress",skin:{colors:{surface:"#101010",text:"#f0f0f0"},titleCaps:true}}]);
  expect(await call(p,"ui.tooltip.defineSkin",{name:"Bad Name",skin:{}})).toMatchObject({ok:false,error:{code:"INVALID_PARAMS"}});
  expect(await call(p,"ui.tooltip.defineSkin",{name:"x",skin:{css:"body{}"}})).toMatchObject({ok:false,error:{code:"INVALID_PARAMS"}});
  expect(await call(p,"ui.tooltip.defineSkin",{name:"broken",skin:{font:"dist/a.woff2"}})).toMatchObject({ok:false,error:{code:"INVALID_PARAMS",message:"ui.tooltip.defineSkin: font isn't a WOFF2 font"}});
  expect(skins).toHaveLength(1);
 });
});

describe("a panel that closes", () => {
  it("still answers its saves, and nothing else", async () => {
    const opened: unknown[] = [];
    const p = new FakePort();
    const session = new BridgeSession(p, { ...makeContext(), showMenu: (menu) => (opened.push(menu), Promise.resolve(null)) });
    expect(await call(p, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" })).toMatchObject({ ok: true });
    session.closing();
    expect(await call(p, "storage.set", { key: "note", value: "last words" })).toMatchObject({ ok: true });
    expect(await call(p, "storage.get", { key: "note" })).toMatchObject({ ok: true, result: "last words" });
    expect(await call(p, "documents.put", { title: "Note", data: { text: "hi" } })).toMatchObject({ ok: true });
    expect(await call(p, "panel.setState", { value: { scroll: 3 } })).toMatchObject({ ok: true });
    expect(await call(p, "ui.showMenu", { items: [{ id: "a", label: "A" }] })).toMatchObject({ ok: false, error: { code: "BAD_REQUEST" } });
    expect(await call(p, "panels.open", { type: "x" })).toMatchObject({ ok: false, error: { code: "BAD_REQUEST" } });
    expect(opened).toEqual([]);
    // Until the host closes the port.
    session.close();
    expect(p.closed).toBe(true);
    expect(session.ready).toBe(false);
  });

  it("says whether requests are still running", async () => {
    const p = new FakePort();
    const session = new BridgeSession(p, makeContext());
    expect(session.busy).toBe(false);
    expect(await call(p, "bridge.handshake", { protocol: 1, sdkVersion: "0.1.0" })).toMatchObject({ ok: true });
    expect(session.busy).toBe(false);
  });
});

describe("calls the user grants (panel-gate.ts GATED_CALLS)", () => {
  const ALL: Capability[] = ["network", "aiUsage", "systemInfo", "media", "leaderboards", "discord", "overlay", "folders"];
  /** Params with a good folder name, which is checked before the grant. */
  const NAMED = { folder: "Documents/Game", on: true, path: "x.txt" };

  it("asks the grant of exactly the calls the gate's table names", () => {
    const named = Object.entries(GATED_CALLS).flatMap(([name, needs]) => ("grant" in needs ? [name] : []));
    expect(grantedCalls().sort()).toEqual(named.sort());
  });

  it.each(grantedCalls())("%s is refused without its grant, before its context hears of it", async (method) => {
    const capability = (GATED_CALLS[method as GrantedCall] as CallNeeds).grant!;
    // Every other capability granted: only its own counts. The contexts' fakes throw (INTERNAL) if reached.
    const p = await connected({ ...makeContext(), capabilities: () => new Set(ALL.filter((other) => other !== capability)) });
    const params = grantAfterParams(method as GrantedCall) ? NAMED : undefined;
    expect(await call(p, method, params)).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED", capability } });
  });

  it.each(grantedCalls())("%s checks its grant before its params, or a folder's name first", async (method) => {
    const expected = grantAfterParams(method as GrantedCall) ? { code: "INVALID_PARAMS" } : { code: "PERMISSION_DENIED" };
    expect(await call(port, method, { bogus: 1 })).toMatchObject({ ok: false, error: expected });
  });

  it("asks the grant again on every call, so a revoke takes effect at once", async () => {
    let granted = new Set<Capability>(["aiUsage"]);
    const p = await connected({ ...makeContext(), capabilities: () => granted, aiUsage: { accounts: async () => [], read: async () => Promise.reject(new Error("unused")) } });
    expect(await call(p, "aiUsage.accounts")).toMatchObject({ ok: true, result: [] });
    granted = new Set();
    expect(await call(p, "aiUsage.accounts")).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED", capability: "aiUsage" } });
  });
});
