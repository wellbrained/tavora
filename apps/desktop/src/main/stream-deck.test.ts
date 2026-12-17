import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { READY_KEYS, STREAM_DECK_PROTOCOL, readTavoraMessage, type TavoraMessage } from "../shared/stream-deck-protocol";
import { PICTURE_MS, StreamDeck, deckActionFor, liveFace, setStreamDeckProfilesOn, streamDeckProfilesOn, type KeyFace } from "./stream-deck";
import { LINK_FILE } from "./stream-deck-pipe";
import { StreamDeckStore } from "./stream-deck-store";
import type { BindingPress } from "./streaming";

let dir: string;
const decks: StreamDeck[] = [];

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "tavora-stream-deck-"));
});

afterEach(async () => {
  await Promise.all(decks.splice(0).map((deck) => deck.shutdown()));
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

interface World {
  /** What the overlay keys stand for now. */
  overlaysOn: boolean;
  enabled: boolean;
  front: string | null;
  running: Set<string>;
  shown: string | null;
  ran: unknown[];
  result: BindingPress;
  opened: string[];
  notes: string[];
  windows: number;
}

async function deck(world: Partial<World> = {}, extra: Partial<Parameters<typeof StreamDeck.create>[0]> = {}) {
  let clock = 1_000;
  const state: World = { overlaysOn: true, enabled: true, front: null, running: new Set(), shown: "elden", ran: [], result: "done", opened: [], notes: [], windows: 0, ...world };
  const created = await StreamDeck.create({
    userData: dir,
    version: "1.0.87",
    app: "C:/Tavora/Tavora.exe",
    enabled: () => state.enabled,
    saveEnabled: (on) => void (state.enabled = on),
    streaming: {
      runBinding: (binding) => {
        state.ran.push(binding);
        return state.result;
      },
    },
    gameInFront: () => state.front,
    gamesRunning: () => state.running,
    workspaceShown: () => state.shown,
    workspaceName: (id) => ({ elden: "Elden Ring", enshrouded: "Enshrouded" })[id] ?? null,
    moduleName: (id) => (id === "tavora.clock-counter" ? "Clock & Counter" : null),
    showWindow: () => void state.windows++,
    openKey: (id) => void state.opened.push(id),
    notify: (message) => void state.notes.push(message),
    language: () => "en",
    changed: () => {},
    face: (action) => (action.type === "start-stop" ? { kind: "overlays", on: state.overlaysOn } : { kind: "open" }),
    paint: (face: KeyFace) => `<svg>${JSON.stringify(face)}</svg>`,
    now: () => clock++,
    ...extra,
  });
  decks.push(created);
  return { deck: created, state };
}

async function plugin() {
  const link = JSON.parse(await readFile(path.join(dir, LINK_FILE), "utf8")) as { pipe: string; key: string };
  const socket = net.connect(link.pipe);
  socket.setEncoding("utf8");
  await new Promise<void>((resolve) => socket.once("connect", resolve));
  const said: TavoraMessage[] = [];
  /** The pictures Tavora sent, apart from what it said. */
  const drawn: string[] = [];
  let buffer = "";
  socket.on("data", (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const message = readTavoraMessage(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message?.t === "picture") drawn.push(message.svg);
      else if (message) said.push(message);
    }
  });
  socket.on("error", () => {});
  const send = (message: unknown) => socket.write(`${JSON.stringify(message)}\n`);
  send({ t: "hello", protocol: STREAM_DECK_PROTOCOL, plugin: "1.0.0.0", key: link.key, language: "en" });
  await until(() => said.length > 0);
  return { said, drawn, send, close: () => socket.destroy() };
}

const until = async (test: () => boolean) => {
  for (let i = 0; i < 200 && !test(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(test()).toBe(true);
};

/** How long a game starting or ending has to hold in these tests (the real wait is PROFILE_DEBOUNCE_MS). */
const DELAY = 60;

const key = (context: string, id: string, column = 0, row = 0) => ({ t: "appear", key: { context, id, device: "dev-1", column, row } });

describe.runIf(process.platform === "win32")("StreamDeck", () => {
  it("listens only while on", async () => {
    const { deck: created, state } = await deck({ enabled: false });
    await expect(stat(path.join(dir, LINK_FILE))).rejects.toThrow();
    expect(created.view().status).toBe("off");
    await created.setEnabled(true);
    expect(state.enabled).toBe(true);
    expect(created.view().status).toBe("waiting");
    const client = await plugin();
    expect(client.said[0]).toEqual({ t: "welcome", tavora: "1.0.87" });
    expect(created.view()).toMatchObject({ status: "connected", plugin: "1.0.0.0" });
    await created.setEnabled(false);
    await expect(stat(path.join(dir, LINK_FILE))).rejects.toThrow();
    expect(created.view().status).toBe("off");
  });

  it("keeps where to connect when Tavora quits, so a key can start it", async () => {
    const { deck: created } = await deck();
    await created.shutdown();
    expect(JSON.parse(await readFile(path.join(dir, LINK_FILE), "utf8"))).toMatchObject({ app: "C:/Tavora/Tavora.exe" });
  });

  it("opens Tavora at a key that does nothing yet", async () => {
    const { deck: created, state } = await deck();
    const client = await plugin();
    client.send(key("c1", "key1"));
    client.send({ t: "press", context: "c1" });
    await until(() => state.opened.length === 1);
    expect(state.opened).toEqual(["key1"]);
    expect(created.view().keys).toMatchObject([{ id: "key1", device: "dev-1", showing: true }]);
  });

  it("runs the action for the game played, else the workspace shown, else everywhere", async () => {
    const { deck: created, state } = await deck({ front: "enshrouded" });
    const client = await plugin();
    client.send(key("c1", "key1"));
    await until(() => created.store.key("key1") !== undefined);
    created.assign("key1", null, { type: "start-stop" });
    created.assign("key1", "elden", { type: "layer" });
    created.assign("key1", "enshrouded", { type: "module", owner: "official", moduleId: "tavora.clock-counter", workspaceId: "enshrouded", action: "up", target: "deaths", label: "Deaths" });
    client.send({ t: "press", context: "c1" });
    await until(() => state.ran.length === 1);
    state.front = null;
    client.send({ t: "press", context: "c1" });
    await until(() => state.ran.length === 2);
    state.shown = null;
    client.send({ t: "press", context: "c1" });
    await until(() => state.ran.length === 3);
    expect(state.ran).toEqual([
      { owner: "official", moduleId: "tavora.clock-counter", workspaceId: "enshrouded", action: "up", target: "deaths" },
      { owner: "tavora", moduleId: "tavora", workspaceId: "$all", action: "$layer", target: "layer" },
      { owner: "tavora", moduleId: "tavora", workspaceId: "$all", action: "$start-stop", target: "start-stop" },
    ]);
    expect(client.said).toEqual([{ t: "welcome", tavora: "1.0.87" }]);
  });

  it("takes the action of Tavora's open hotkey dialog when a key is pressed, instead of doing its own", async () => {
    const module = { owner: "official", moduleId: "tavora.clock-counter", workspaceId: "enshrouded", action: "up", target: "deaths" };
    let asked: { binding: typeof module; label: string } | null = { binding: module, label: "Deaths" };
    let answered = 0;
    let workspaces = new Set(["elden"]);
    const { deck: created, state } = await deck(
      {},
      {
        isWorkspace: (id) => workspaces.has(id),
        streaming: {
          runBinding: (binding) => {
            state.ran.push(binding);
            return "done";
          },
          asked: () => asked,
          answeredOnDeck: () => {
            answered++;
            asked = null;
          },
        },
      },
    );
    expect(created.takesDialogKey()).toBe(false);
    const client = await plugin();
    client.send(key("c1", "key1"));
    await until(() => created.store.key("key1") !== undefined);
    created.assign("key1", null, { type: "layer" });
    // Not a workspace of the library (gone while the dialog was open): the key can't take it.
    expect(created.takesDialogKey()).toBe(false);
    workspaces = new Set(["elden", "enshrouded"]);
    expect(created.takesDialogKey()).toBe(true);
    client.send({ t: "press", context: "c1" });
    await until(() => answered === 1);
    expect(state.ran).toEqual([]);
    expect(created.store.key("key1")).toMatchObject({ everywhere: { type: "layer" }, games: { enshrouded: { type: "module", ...module, label: "Deaths" } } });
    expect(created.takesDialogKey()).toBe(false);
    // The dialog is closed: the next press does what the key does.
    client.send({ t: "press", context: "c1" });
    await until(() => state.ran.length === 1);
  });

  it("alerts and says why when a press can't do anything", async () => {
    const { deck: created, state } = await deck({ shown: null, result: "module-not-running" });
    const client = await plugin();
    client.send(key("c1", "key1"));
    await until(() => created.store.key("key1") !== undefined);
    created.assign("key1", null, { type: "module", owner: "official", moduleId: "tavora.clock-counter", workspaceId: "enshrouded", action: "up", target: "deaths", label: "Deaths" });
    client.send({ t: "press", context: "c1" });
    await until(() => client.said.length === 2);
    expect(client.said[1]).toEqual({ t: "alert", context: "c1" });
    expect(state.notes).toEqual(["Open Clock & Counter in Enshrouded first, then press the key again."]);
  });

  it("gives a copied key an id of its own, with the actions of the one it was copied from", async () => {
    const { deck: created } = await deck();
    const client = await plugin();
    client.send(key("c1", "key1"));
    await until(() => created.store.key("key1") !== undefined);
    created.assign("key1", "elden", { type: "layer" });
    client.send(key("c2", "key1", 1, 0));
    await until(() => client.said.length === 2);
    const renamed = client.said[1] as Extract<TavoraMessage, { t: "new-id" }>;
    expect(renamed).toMatchObject({ t: "new-id", context: "c2" });
    expect(created.store.key(renamed.id)).toMatchObject({ column: 1, games: { elden: { type: "layer" } } });
    expect(created.store.key("key1")).toMatchObject({ column: 0 });
  });

  it("uses the game running when game overlays don't see one in front", async () => {
    const { deck: created, state } = await deck({ shown: "elden" });
    state.running = new Set(["enshrouded"]);
    expect(created.currentGame()).toBe("enshrouded");
    state.running = new Set(["enshrouded", "elden"]);
    expect(created.currentGame()).toBe("elden");
    state.running = new Set(["enshrouded", "poe2"]);
    expect(created.currentGame()).toBe("elden");
    state.front = "poe2";
    expect(created.currentGame()).toBe("poe2");
  });

  it("says a key copied to another page is a copy once both have shown", async () => {
    const { deck: created } = await deck();
    const client = await plugin();
    client.send(key("c1", "key1"));
    await until(() => created.store.key("key1") !== undefined);
    created.assign("key1", null, { type: "start-stop" });
    client.send({ t: "disappear", context: "c1" });
    client.send(key("c2", "key1"));
    await until(() => client.said.length === 2);
    const renamed = client.said[1] as Extract<TavoraMessage, { t: "new-id" }>;
    expect(created.store.key(renamed.id)?.everywhere).toEqual({ type: "start-stop" });
  });

  it("settles a device's shown keys into one page", async () => {
    const { deck: created } = await deck();
    const client = await plugin();
    client.send(key("c1", "key1"));
    client.send(key("c2", "key2", 1, 0));
    await until(() => created.store.all().length === 2 && created.store.all().every((item) => item.page !== ""));
    expect(new Set(created.store.all().map((item) => item.page)).size).toBe(1);
  });

  it("needs the game watcher only while on with a key for one game", async () => {
    const { deck: created, state } = await deck();
    const client = await plugin();
    client.send(key("c1", "key1"));
    await until(() => created.store.key("key1") !== undefined);
    expect(created.needsWatcher()).toBe(false);
    created.assign("key1", "elden", { type: "layer" });
    expect(created.needsWatcher()).toBe(true);
    state.enabled = false;
    expect(created.needsWatcher()).toBe(false);
  });

  it("draws a key when it shows and when what it shows changes, at most once a second", async () => {
    const { deck: created, state } = await deck();
    const client = await plugin();
    const pictures = () => client.drawn;
    client.send(key("c1", "key1"));
    await until(() => pictures().length === 1);
    expect(pictures()[0]).toBe('<svg>{"kind":"set-up"}</svg>');
    created.assign("key1", null, { type: "start-stop" });
    // Changed right after the first picture: it waits for the second to be over, then shows where it ended up.
    state.overlaysOn = false;
    created.refresh();
    await new Promise((resolve) => setTimeout(resolve, PICTURE_MS / 2));
    expect(pictures()).toHaveLength(1);
    await until(() => pictures().length === 2);
    expect(pictures()[1]).toBe('<svg>{"kind":"overlays","on":false}</svg>');
    // Nothing changed: nothing is sent.
    await new Promise((resolve) => setTimeout(resolve, PICTURE_MS + 100));
    created.refresh();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(pictures()).toHaveLength(2);
  }, 10_000);

  it("draws a key again in another language, and lets a picture that fails go without a fuss", async () => {
    let language: "en" | "de" = "en";
    let broken = false;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { deck: created } = await deck({}, {
      language: () => language,
      paint: (face, lang) => {
        if (broken) throw new Error("no");
        return `<svg>${lang} ${face.kind}</svg>`;
      },
    });
    const client = await plugin();
    client.send(key("c1", "key1"));
    await until(() => client.drawn.length === 1);
    language = "de";
    await new Promise((resolve) => setTimeout(resolve, PICTURE_MS + 50));
    created.refresh();
    await until(() => client.drawn.length === 2);
    expect(client.drawn).toEqual(["<svg>en set-up</svg>", "<svg>de set-up</svg>"]);
    broken = true;
    language = "en";
    await new Promise((resolve) => setTimeout(resolve, PICTURE_MS + 50));
    expect(() => created.refresh()).not.toThrow();
    created.refresh();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  }, 10_000);

  it("draws only once drawing is prepared", async () => {
    let done!: () => void;
    const prepared = new Promise<void>((resolve) => (done = resolve));
    await deck({}, { prepare: () => prepared, paint: () => "<svg/>" });
    const client = await plugin();
    client.send(key("c1", "key1"));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(client.drawn).toEqual([]);
    done();
    await until(() => client.drawn.length === 1);
  });

  it("keeps what Clock & Counter tells its items' overlays, for keys only", async () => {
    const { deck: created } = await deck();
    const item = { owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", key: "deaths" };
    created.published(item, { kind: "counter", label: "Deaths", value: 3, goal: null });
    created.published({ ...item, moduleId: "community.other" }, { kind: "counter", value: 1 });
    expect(created.stateOf(item)).toMatchObject({ value: 3 });
    expect(created.stateOf({ ...item, moduleId: "community.other" })).toBeUndefined();
    created.published(item, null);
    expect(created.stateOf(item)).toBeUndefined();
    // A workspace or module that goes takes its items' states along.
    created.published(item, { kind: "counter", label: "Deaths", value: 3, goal: null });
    created.forgetWorkspace("elden");
    expect(created.stateOf(item)).toBeUndefined();
    created.published(item, { kind: "counter", label: "Deaths", value: 3, goal: null });
    created.forgetModule("official", "tavora.clock-counter");
    expect(created.stateOf(item)).toBeUndefined();
  });

  it("starts the clock's tick when its key shows while it runs", async () => {
    let created!: StreamDeck;
    ({ deck: created } = await deck({}, {
      face: (action) => liveFace(action, { keyState: () => null, overlayName: () => "", actionName: () => "Start/Pause", published: (subject) => created.stateOf(subject), now: Date.now }),
      paint: (face) => JSON.stringify(face),
    }));
    const run = { owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", key: "run" };
    created.published(run, { kind: "clock", label: "Run", look: {}, clock: { kind: "stopwatch", format: "m:ss", since: Date.now(), counted: 0, duration: 0, repeat: false, doneText: "" }, lastLap: null });
    const client = await plugin();
    client.send(key("c1", "key1"));
    await until(() => created.store.key("key1") !== undefined);
    created.assign("key1", null, { type: "module", owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", action: "start-pause", target: "run", label: "Run" });
    // Another page and back: the key shows again, still running.
    client.send({ t: "disappear", context: "c1" });
    client.send(key("c1", "key1"));
    const shown = client.drawn.length;
    await until(() => client.drawn.length >= shown + 2);
  }, 10_000);

  it("draws a running clock every second, and stops when it stops", async () => {
    // The clock's seconds are fake time (only the interval and Date, and the wait between pictures is a clock the test
    // moves), so nothing depends on the real clock; the pipe and `until` keep real timers.
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      let at = 0;
      const second = () => {
        at += PICTURE_MS;
        vi.advanceTimersByTime(PICTURE_MS);
      };
      let created!: StreamDeck;
      ({ deck: created } = await deck({}, {
        clock: () => at,
        face: (action) => liveFace(action, { keyState: () => null, overlayName: () => "", actionName: () => "Start/Pause", published: (subject) => created.stateOf(subject), now: () => Date.now() }),
        paint: (face) => JSON.stringify(face),
      }));
      const client = await plugin();
      client.send(key("c1", "key1"));
      await until(() => client.drawn.length === 1);
      const run = { owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", key: "run" };
      const stopwatch = (since: number | null) => ({ kind: "clock", label: "Run", look: {}, clock: { kind: "stopwatch", format: "m:ss", since, counted: 0, duration: 0, repeat: false, doneText: "" }, lastLap: null });
      created.published(run, stopwatch(Date.now() - 5_000));
      await Promise.resolve();
      // A picture waits PICTURE_MS since the last: the key gets its action once that has passed.
      second();
      created.assign("key1", null, { type: "module", owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", action: "start-pause", target: "run", label: "Run" });
      await until(() => client.drawn.length === 2);
      expect(client.drawn.at(-1)).toContain('"running":true');
      for (let seconds = 1; seconds <= 2; seconds++) {
        second();
        await until(() => client.drawn.length === 2 + seconds);
        expect(client.drawn.at(-1)).toContain('"running":true');
      }
      at += PICTURE_MS;
      created.published(run, stopwatch(null));
      await until(() => client.drawn.length === 5);
      expect(client.drawn.at(-1)).toContain('"running":false');
      // Stopped: no more ticks.
      for (let seconds = 0; seconds < 3; seconds++) second();
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(client.drawn.length).toBe(5);
    } finally {
      vi.useRealTimers();
    }
  }, 15_000);

  it("tells the plugin to show the Tavora profile while a game runs, if the switch is on", async () => {
    let playing = false;
    let switchOn = true;
    const { deck: created } = await deck({}, { profileSwitch: () => switchOn, saveProfileSwitch: (on) => void (switchOn = on), gamePlaying: () => playing, profileDelay: DELAY });
    const client = await plugin();
    const profiles = () => client.said.filter((message) => message.t === "profile");
    // No game: nothing to say (the plugin shows the user's own profile).
    created.refresh();
    expect(profiles()).toEqual([]);
    playing = true;
    created.refresh();
    await until(() => profiles().length === 1);
    expect(profiles()[0]).toEqual({ t: "profile", show: true });
    // Nothing changed: nothing more is said.
    created.refresh();
    created.setProfileSwitch(false);
    await until(() => profiles().length === 2);
    expect(profiles()[1]).toEqual({ t: "profile", show: false });
    expect(switchOn).toBe(false);
    expect(created.needsWatcher()).toBe(false);
    created.setProfileSwitch(true);
    expect(created.needsWatcher()).toBe(true);
    await until(() => profiles().length === 3);
    // Turned off while the Tavora profile shows: back to the user's own first.
    await created.setEnabled(false);
    expect(profiles().at(-1)).toEqual({ t: "profile", show: false });
  });

  describe("the Tavora profile moves once per game", () => {
    async function setup() {
      const world = { playing: false };
      const { deck: created } = await deck({}, { profileSwitch: () => true, gamePlaying: () => world.playing, profileDelay: DELAY });
      const client = await plugin();
      return { created, world, client, profiles: () => client.said.filter((message) => message.t === "profile") };
    }
    const settled = () => new Promise((resolve) => setTimeout(resolve, DELAY * 4));

    it("sends show once when a game starts and hide once when it ends", async () => {
      const { created, world, profiles } = await setup();
      world.playing = true;
      created.refresh();
      created.refresh();
      await settled();
      created.refresh();
      expect(profiles()).toEqual([{ t: "profile", show: true }]);
      world.playing = false;
      created.refresh();
      await settled();
      created.refresh();
      expect(profiles()).toEqual([{ t: "profile", show: true }, { t: "profile", show: false }]);
    });

    it("leaves a flicker of a game running inside the delay alone, both ways", async () => {
      const { created, world, profiles } = await setup();
      world.playing = true;
      created.refresh();
      world.playing = false;
      created.refresh();
      await settled();
      expect(profiles()).toEqual([]);
      world.playing = true;
      created.refresh();
      await settled();
      world.playing = false;
      created.refresh();
      world.playing = true;
      created.refresh();
      await settled();
      created.refresh();
      expect(profiles()).toEqual([{ t: "profile", show: true }]);
    });

    it("says nothing again when the plugin reconnects during the same game", async () => {
      const { created, world, client, profiles } = await setup();
      world.playing = true;
      created.refresh();
      await until(() => profiles().length === 1);
      client.close();
      await until(() => created.view().status === "waiting");
      const again = await plugin();
      await until(() => created.view().status === "connected");
      await settled();
      created.refresh();
      expect(again.said.filter((message) => message.t === "profile")).toEqual([]);
      expect(profiles()).toHaveLength(1);
    });

    it("says nothing to a plugin that connects with no game running", async () => {
      const { created, client } = await setup();
      client.close();
      await until(() => created.view().status === "waiting");
      const again = await plugin();
      await settled();
      created.refresh();
      expect(again.said.filter((message) => message.t === "profile")).toEqual([]);
    });

    it("tells a plugin that connects again about a game that ended while it was away", async () => {
      const { created, world, client, profiles } = await setup();
      world.playing = true;
      created.refresh();
      await until(() => profiles().length === 1);
      client.close();
      await until(() => created.view().status === "waiting");
      world.playing = false;
      created.refresh();
      await settled();
      const again = await plugin();
      await until(() => again.said.some((message) => message.t === "profile"));
      expect(again.said.filter((message) => message.t === "profile")).toEqual([{ t: "profile", show: false }]);
    });
  });

  it("gives Settings the devices, keys, actions and a key to open at", async () => {
    const options = [{ value: '{"type":"layer"}', action: { type: "layer" } as const, label: "Tavora over game", group: "Tavora", workspaceId: null }];
    const { deck: created, state } = await deck({}, { actionOptions: () => options, paint: (face) => `<svg>${face.kind}</svg>` });
    const client = await plugin();
    client.send({ t: "devices", devices: [{ id: "dev-1", name: "Stream Deck MK.2", type: 0, columns: 5, rows: 3, connected: true }] });
    client.send(key("c1", "key1", 2, 1));
    await until(() => created.view().keys.length === 1);
    const view = created.view();
    expect(view).toMatchObject({ enabled: true, status: "connected", plugin: "1.0.0.0", actions: options, focus: null });
    expect(view.devices).toEqual([{ id: "dev-1", name: "Stream Deck MK.2", type: 0, columns: 5, rows: 3, connected: true }]);
    expect(view.keys[0]).toMatchObject({ id: "key1", column: 2, row: 1, showing: true, everywhere: null, games: {} });
    expect(created.pictures("dev-1")).toEqual({ key1: "<svg>set-up</svg>", $guide: "<svg>guide</svg>" });
    // A device without keys still gets the guide's picture.
    expect(created.pictures("other")).toEqual({ $guide: "<svg>guide</svg>" });
    created.focusKey("key1");
    created.focusKey("key1");
    expect(created.view().focus).toEqual({ keyId: "key1", seq: 2 });
    // Unplugged: it stays listed, not connected; off, no actions are offered.
    client.send({ t: "devices", devices: [] });
    await until(() => created.view().devices[0]?.connected === false);
    state.enabled = false;
    expect(created.view().actions).toEqual([]);
  });

  it("names devices by their model, and numbers a second one of the same model", async () => {
    const { deck: created } = await deck();
    const client = await plugin();
    const seen = (id: string, name: string, type: number, connected = true) => ({ id, name, type, columns: 5, rows: 3, connected });
    client.send({ t: "devices", devices: [seen("a", "Stream Deck", 0), seen("b", "Stream Deck 2", 0), seen("c", "Stream Deck Neo", 9), seen("d", "Foo Pad", 99)] });
    await until(() => created.view().devices.length === 4);
    expect(created.view().devices.map((device) => device.name)).toEqual(["Stream Deck MK.2", "Stream Deck MK.2 (2)", "Stream Deck Neo", "Foo Pad"]);
  });

  it("keeps each deck's name when the first of two of the same model is unplugged", async () => {
    const { deck: created } = await deck();
    const client = await plugin();
    const mk2 = (id: string, connected: boolean) => ({ id, name: "Stream Deck", type: 0, columns: 5, rows: 3, connected });
    client.send({ t: "devices", devices: [mk2("a", true), mk2("b", true)] });
    await until(() => created.view().devices.length === 2);
    const names = () => Object.fromEntries(created.view().devices.map((device) => [device.id, device.name]));
    expect(names()).toEqual({ a: "Stream Deck MK.2", b: "Stream Deck MK.2 (2)" });
    // The first one goes: it is listed after the other now, but nothing is renamed.
    client.send({ t: "devices", devices: [mk2("a", false), mk2("b", true)] });
    await until(() => created.view().devices[0]?.id === "b");
    expect(names()).toEqual({ a: "Stream Deck MK.2", b: "Stream Deck MK.2 (2)" });
  });

  it("switches a device to its ready-made profile when the user asks, once and for good", async () => {
    const { deck: created } = await deck();
    const client = await plugin();
    client.send({ t: "devices", devices: [{ id: "dev-1", name: "Stream Deck", type: 0, columns: 5, rows: 3, connected: true }, { id: "pedal", name: "Pedal", type: 5, columns: 3, rows: 1, connected: true }] });
    await until(() => created.view().devices.length === 2);
    const said = () => client.said.filter((message) => message.t === "use-profile");
    expect(created.useProfile("pedal")).toBe(false);
    expect(created.useProfile("nope")).toBe(false);
    expect(created.useProfile("dev-1")).toBe(true);
    await until(() => said().length === 1);
    expect(said()[0]).toEqual({ t: "use-profile", device: "dev-1" });
    // Not the same as the game switch: nothing goes back by itself.
    expect(client.said.filter((message) => message.t === "profile")).toEqual([]);
  });

  it("brings Tavora to the front from the Open Tavora key", async () => {
    const { state } = await deck();
    const client = await plugin();
    client.send({ t: "show" });
    await until(() => state.windows === 1);
  });

  it("keeps keys and their actions for the next start", async () => {
    const { deck: created } = await deck();
    const client = await plugin();
    client.send(key("c1", "key1", 2, 1));
    await until(() => created.store.key("key1") !== undefined);
    created.assign("key1", "elden", { type: "overlay", owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", target: "deaths" });
    await created.store.flush();
    const again = await StreamDeckStore.load(dir);
    expect(again.all()).toMatchObject([{ id: "key1", column: 2, row: 1, games: { elden: { type: "overlay", target: "deaths" } } }]);
  });
});

describe("the switch to the Tavora profile in games", () => {
  it("is off until the user turns it on, and an old off stays off", () => {
    const library = { pc: {} as Record<string, string> };
    expect(streamDeckProfilesOn(library)).toBe(false);
    setStreamDeckProfilesOn(library, true);
    expect(streamDeckProfilesOn(library)).toBe(true);
    setStreamDeckProfilesOn(library, false);
    expect(streamDeckProfilesOn(library)).toBe(false);
    expect(library.pc).toEqual({});
    expect(streamDeckProfilesOn({ pc: { streamDeckProfiles: "off" } })).toBe(false);
  });
});

describe("a key pressed while the hotkey dialog is open", () => {
  it("takes Tavora's own keys everywhere, an overlay's or a module's for its workspace, and nothing else of Tavora's", () => {
    const tavora = { owner: "tavora", moduleId: "tavora", workspaceId: "$all" };
    expect(deckActionFor({ ...tavora, action: "$start-stop", target: "start-stop" }, "")).toEqual({ action: { type: "start-stop" }, workspace: null });
    expect(deckActionFor({ ...tavora, action: "$layer", target: "layer" }, "")).toEqual({ action: { type: "layer" }, workspace: null });
    const item = { owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden" };
    expect(deckActionFor({ ...item, action: "$overlay", target: "k1" }, "Deaths")).toEqual({ action: { type: "overlay", ...item, target: "k1" }, workspace: "elden" });
    expect(deckActionFor({ ...item, action: "up", target: "deaths" }, "Deaths")).toEqual({ action: { type: "module", ...item, action: "up", target: "deaths", label: "Deaths" }, workspace: "elden" });
    expect(deckActionFor({ ...tavora, action: "$arrange", target: "x" }, "")).toBeNull();
  });
});

describe("what a key shows", () => {
  const sources = {
    keyState: (binding: { action: string }) => (binding.action === "$overlay" ? null : { on: binding.action === "$start-stop" }),
    overlayName: () => "Deaths",
    actionName: (owner: string) => (owner === "official" ? "Count up" : null),
  };

  it("shows what Tavora's overlay keys stand for now, and a module action's name", () => {
    expect(liveFace(null, sources)).toEqual({ kind: "set-up" });
    expect(liveFace({ type: "start-stop" }, sources)).toEqual({ kind: "overlays", on: true });
    expect(liveFace({ type: "layer" }, sources)).toEqual({ kind: "layer", on: false });
    // A key that can't act now says so (null), as an overlay that isn't on a key here.
    expect(liveFace({ type: "start-stop" }, { ...sources, keyState: () => null })).toEqual({ kind: "overlays", on: null });
    expect(liveFace({ type: "overlay", owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", target: "deaths" }, sources)).toEqual({ kind: "overlay", label: "Deaths", on: null, icon: null });
    const module = { type: "module", owner: "official", moduleId: "tavora.clock-counter", workspaceId: "elden", action: "up", target: "deaths", label: "Deaths" } as const;
    expect(liveFace(module, sources)).toEqual({ kind: "module", owner: "official", moduleId: "tavora.clock-counter", action: "Count up", label: "Deaths", icon: null });
    expect(liveFace({ ...module, owner: "someone" }, sources)).toMatchObject({ action: "up" });
  });
});

describe("StreamDeckStore", () => {
  const at = (id: string, column = 0, row = 0) => ({ context: `c-${id}`, id, device: "d", column, row });

  it("puts keys shown together on one page, and a key moved there joins it", async () => {
    const store = await StreamDeckStore.load(dir);
    for (const id of ["a", "b"]) store.sawKey(at(id, id === "a" ? 0 : 1), 1);
    store.settlePage(["a", "b"]);
    const page = store.key("a")!.page;
    expect(page).not.toBe("");
    expect(store.key("b")!.page).toBe(page);
    // Another page: c alone.
    store.sawKey(at("c"), 2);
    store.settlePage(["c"]);
    expect(store.key("c")!.page).not.toBe(page);
    // c moved to a's page: the page most of them were on wins, also when c showed first.
    store.sawKey(at("c", 4, 2), 3);
    store.settlePage(["c", "a", "b"]);
    expect(new Set(store.all().map((item) => item.page))).toEqual(new Set([page]));
    await store.flush();
  });

  it("drops a key that did nothing when another key of its page took its spot, and keeps one that did something", async () => {
    const store = await StreamDeckStore.load(dir);
    store.sawKey(at("a"), 1);
    store.sawKey(at("b", 1), 1);
    store.settlePage(["a", "b"]);
    store.assign("b", null, { type: "layer" });
    // a is replaced by x on the same page (b shows with it), then b by y.
    store.sawKey(at("x"), 2);
    store.settlePage(["x", "b"]);
    store.sawKey(at("y", 1), 3);
    store.settlePage(["x", "y"]);
    expect(store.all().map((item) => item.id).sort()).toEqual(["b", "x", "y"]);
    expect(store.key("b")).toBeDefined();
    await store.flush();
  });

  it("sets up the ready-made profiles' Overlays and In game keys the first time it sees them, and only then", async () => {
    const store = await StreamDeckStore.load(dir);
    store.sawKey(at(READY_KEYS.overlays), 1);
    store.sawKey(at(READY_KEYS.inGame, 1), 1);
    store.sawKey(at("plain", 2), 1);
    expect(store.key(READY_KEYS.overlays)!.everywhere).toEqual({ type: "start-stop" });
    expect(store.key(READY_KEYS.inGame)!.everywhere).toEqual({ type: "layer" });
    expect(store.key("plain")!.everywhere).toBeNull();
    // The user changed it: it stays changed.
    store.assign(READY_KEYS.overlays, null, null);
    store.sawKey(at(READY_KEYS.overlays), 2);
    expect(store.key(READY_KEYS.overlays)!.everywhere).toBeNull();
    await store.flush();
  });

  it("writes nothing when a key only showed again", async () => {
    const store = await StreamDeckStore.load(dir);
    store.sawKey(at("a"), 1);
    store.settlePage(["a"]);
    await store.flush();
    const file = path.join(dir, "stream-deck.json");
    const before = (await stat(file)).mtimeMs;
    await new Promise((resolve) => setTimeout(resolve, 30));
    store.sawKey(at("a"), 5);
    store.settlePage(["a"]);
    await store.flush();
    expect((await stat(file)).mtimeMs).toBe(before);
  });

  it("never keeps a game under a name every object has", async () => {
    const store = await StreamDeckStore.load(dir);
    store.sawKey(at("a"), 1);
    expect(store.assign("a", "__proto__", { type: "layer" })).toBe(false);
    expect(Object.keys(store.key("a")!.games)).toEqual([]);
    await store.flush();
  });

  it("reads only what it understands", async () => {
    const store = await StreamDeckStore.load(dir);
    store.sawKey(at("a"), 1);
    expect(store.assign("a", "elden", { type: "layer" })).toBe(true);
    expect(store.assign("missing", null, { type: "layer" })).toBe(false);
    await store.flush();
    const file = path.join(dir, "stream-deck.json");
    const saved = JSON.parse(await readFile(file, "utf8")) as { keys: Record<string, unknown>[] };
    saved.keys[0]!.games = { elden: { type: "layer" }, other: { type: "nope" } };
    saved.keys.push({ id: "", device: "d" });
    const { writeFile } = await import("node:fs/promises");
    await writeFile(file, JSON.stringify(saved));
    expect((await StreamDeckStore.load(dir)).all()).toMatchObject([{ id: "a", games: { elden: { type: "layer" } } }]);
  });
});
