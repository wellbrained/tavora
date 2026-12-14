import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STREAM_DECK_PROTOCOL, readTavoraMessage, type TavoraMessage } from "../shared/stream-deck-protocol";
import { StreamDeck } from "./stream-deck";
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
  enabled: boolean;
  front: string | null;
  shown: string | null;
  ran: unknown[];
  result: BindingPress;
  opened: string[];
  notes: string[];
  windows: number;
}

async function deck(world: Partial<World> = {}) {
  const state: World = { enabled: true, front: null, shown: "elden", ran: [], result: "done", opened: [], notes: [], windows: 0, ...world };
  let clock = 1_000;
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
    workspaceShown: () => state.shown,
    workspaceName: (id) => ({ elden: "Elden Ring", enshrouded: "Enshrouded" })[id] ?? null,
    moduleName: (id) => (id === "tavora.clock-counter" ? "Clock & Counter" : null),
    showWindow: () => void state.windows++,
    openKey: (id) => void state.opened.push(id),
    notify: (message) => void state.notes.push(message),
    language: () => "en",
    changed: () => {},
    now: () => clock++,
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
  let buffer = "";
  socket.on("data", (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const message = readTavoraMessage(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message) said.push(message);
    }
  });
  socket.on("error", () => {});
  const send = (message: unknown) => socket.write(`${JSON.stringify(message)}\n`);
  send({ t: "hello", protocol: STREAM_DECK_PROTOCOL, plugin: "1.0.0.0", key: link.key, language: "en" });
  await until(() => said.length > 0);
  return { said, send, close: () => socket.destroy() };
}

const until = async (test: () => boolean) => {
  for (let i = 0; i < 200 && !test(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(test()).toBe(true);
};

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

describe("StreamDeckStore", () => {
  it("puts keys seen together on one page, and one moved there joins it", async () => {
    const store = await StreamDeckStore.load(dir);
    const a = store.sawKey({ context: "c1", id: "a", device: "d", column: 0, row: 0 }, [], 1);
    const b = store.sawKey({ context: "c2", id: "b", device: "d", column: 1, row: 0 }, ["a"], 2);
    expect(b.page).toBe(a.page);
    // Another page.
    const c = store.sawKey({ context: "c3", id: "c", device: "d", column: 0, row: 0 }, [], 3);
    expect(c.page).not.toBe(a.page);
    // c and a show together: they were one page all along.
    store.sawKey({ context: "c3", id: "c", device: "d", column: 4, row: 2 }, ["a", "b"], 4);
    expect(new Set(store.all().map((item) => item.page))).toEqual(new Set([a.page]));
    await store.flush();
  });

  it("drops a key whose spot another key of its page took", async () => {
    const store = await StreamDeckStore.load(dir);
    store.sawKey({ context: "c1", id: "a", device: "d", column: 0, row: 0 }, [], 1);
    store.sawKey({ context: "c2", id: "b", device: "d", column: 0, row: 0 }, ["a"], 2);
    expect(store.all().map((item) => item.id)).toEqual(["b"]);
    await store.flush();
  });

  it("reads only what it understands", async () => {
    const store = await StreamDeckStore.load(dir);
    store.sawKey({ context: "c1", id: "a", device: "d", column: 0, row: 0 }, [], 1);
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
