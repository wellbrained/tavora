import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { STREAM_DECK_PROTOCOL, readTavoraMessage, type PluginMessage, type TavoraMessage } from "../shared/stream-deck-protocol";
import { DeckPipe, LINK_FILE } from "./stream-deck-pipe";

let dir: string;
const pipes: DeckPipe[] = [];

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "tavora-stream-deck-"));
});

afterEach(async () => {
  await Promise.all(pipes.splice(0).map((pipe) => pipe.stop()));
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

function open(events: string[] = []) {
  const heard: PluginMessage[] = [];
  const pipe = new DeckPipe({
    userData: dir,
    version: "1.0.87",
    app: "C:/Tavora/Tavora.exe",
    events: {
      connected: (plugin) => void events.push(`connected ${plugin.version}`),
      message: (message) => void heard.push(message),
      closed: () => void events.push("closed"),
      outdated: (side) => void events.push(side),
    },
  });
  pipes.push(pipe);
  return { pipe, heard, events };
}

const link = async () => JSON.parse(await readFile(path.join(dir, LINK_FILE), "utf8")) as { pipe: string; key: string; app: string; protocol: number };

/** A plugin: connects, sends lines, collects what Tavora says until it closes. */
async function plugin(pipe: string) {
  const socket = net.connect(pipe);
  socket.setEncoding("utf8");
  await new Promise<void>((resolve, reject) => socket.once("connect", resolve).once("error", reject));
  const said: TavoraMessage[] = [];
  let buffer = "";
  const ended = new Promise<void>((resolve) => socket.on("close", () => resolve()));
  socket.on("data", (chunk: string) => {
    buffer += chunk;
    for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
      const message = readTavoraMessage(buffer.slice(0, end));
      buffer = buffer.slice(end + 1);
      if (message) said.push(message);
    }
  });
  socket.on("error", () => {});
  return {
    said,
    ended,
    send: (message: unknown) => socket.write(`${typeof message === "string" ? message : JSON.stringify(message)}\n`),
    close: () => socket.destroy(),
  };
}

const until = async (test: () => boolean) => {
  for (let i = 0; i < 200 && !test(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(test()).toBe(true);
};

const hello = (key: string, protocol = STREAM_DECK_PROTOCOL) => ({ t: "hello", protocol, plugin: "1.0.0.0", key, language: "en" });

describe.runIf(process.platform === "win32")("DeckPipe", () => {
  it("writes where to connect, with a new key, and removes it when stopped", async () => {
    const { pipe } = open();
    await pipe.start();
    const first = await link();
    expect(first).toMatchObject({ protocol: STREAM_DECK_PROTOCOL, app: "C:/Tavora/Tavora.exe" });
    expect(first.pipe).toMatch(/^\\\\\.\\pipe\\tavora-stream-deck-[0-9a-f]{24}$/);
    expect(first.key).toMatch(/^[0-9a-f]{64}$/);
    await pipe.stop();
    await expect(stat(path.join(dir, LINK_FILE))).rejects.toThrow();
    await pipe.start();
    expect((await link()).key).not.toBe(first.key);
  });

  it("talks only to a plugin that knows the key", async () => {
    const { pipe, heard, events } = open();
    await pipe.start();
    const { pipe: name, key } = await link();

    const stranger = await plugin(name);
    stranger.send(hello("0".repeat(64)));
    stranger.send({ t: "press", context: "a" });
    await stranger.ended;
    expect(stranger.said).toEqual([{ t: "refused", reason: "key" }]);
    expect(heard).toEqual([]);

    const real = await plugin(name);
    real.send(hello(key));
    real.send({ t: "press", context: "a" });
    real.send("not json");
    real.send({ t: "press" });
    await until(() => heard.length === 1);
    expect(real.said).toEqual([{ t: "welcome", tavora: "1.0.87" }]);
    expect(heard).toEqual([{ t: "press", context: "a" }]);
    expect(events).toEqual(["connected 1.0.0.0"]);
    expect(pipe.connected).toBe(true);
    real.close();
    await until(() => events.includes("closed"));
    expect(pipe.connected).toBe(false);
  });

  it("closes a client that says nothing else first", async () => {
    const { pipe } = open();
    await pipe.start();
    const client = await plugin((await link()).pipe);
    client.send({ t: "press", context: "a" });
    await client.ended;
    expect(client.said).toEqual([{ t: "refused", reason: "key" }]);
  });

  it("says which side to update when the protocols differ", async () => {
    const { pipe, events } = open();
    await pipe.start();
    const { pipe: name, key } = await link();
    const older = await plugin(name);
    older.send(hello(key, STREAM_DECK_PROTOCOL - 1));
    await older.ended;
    const newer = await plugin(name);
    newer.send(hello(key, STREAM_DECK_PROTOCOL + 1));
    await newer.ended;
    expect([...older.said, ...newer.said]).toEqual([
      { t: "refused", reason: "update-plugin" },
      { t: "refused", reason: "update-tavora" },
    ]);
    expect(events).toEqual(["update-plugin", "update-tavora"]);
  });

  it("lets a new plugin take over from the one before", async () => {
    const { pipe, heard, events } = open();
    await pipe.start();
    const { pipe: name, key } = await link();
    const first = await plugin(name);
    first.send(hello(key));
    await until(() => events.length === 1);
    const second = await plugin(name);
    second.send(hello(key));
    await first.ended;
    second.send({ t: "show" });
    await until(() => heard.length === 1);
    expect(events).toEqual(["connected 1.0.0.0", "closed", "connected 1.0.0.0"]);
    pipe.send({ t: "alert", context: "a" });
    await until(() => second.said.length === 2);
    expect(second.said[1]).toEqual({ t: "alert", context: "a" });
  });

  it("ends every connection when stopped, and a stopped server takes no hello", async () => {
    const { pipe, events } = open();
    await pipe.start();
    const { pipe: name, key } = await link();
    const waiting = await plugin(name);
    await pipe.stop();
    await waiting.ended;
    await pipe.start();
    const late = await plugin((await link()).pipe);
    late.send(hello(key));
    await late.ended;
    expect(late.said).toEqual([{ t: "refused", reason: "key" }]);
    expect(events).toEqual([]);
  });

  it("runs starts and stops in the order asked", async () => {
    const { pipe } = open();
    const first = pipe.start();
    const stopped = pipe.stop();
    await Promise.all([first, stopped]);
    expect(pipe.listens).toBe(false);
    await expect(stat(path.join(dir, LINK_FILE))).rejects.toThrow();
    await Promise.all([pipe.stop(), pipe.start()]);
    expect(pipe.listens).toBe(true);
    expect((await link()).key).toMatch(/^[0-9a-f]{64}$/);
  });

  it("closes a client that sends too much", async () => {
    const { pipe } = open();
    await pipe.start();
    const client = await plugin((await link()).pipe);
    client.send("x".repeat(600 * 1024));
    await client.ended;
  });

  it("lets the plugin go when stopped", async () => {
    const { pipe, events } = open();
    await pipe.start();
    const { pipe: name, key } = await link();
    const client = await plugin(name);
    client.send(hello(key));
    await until(() => pipe.connected);
    await pipe.stop();
    await client.ended;
    expect(events).toEqual(["connected 1.0.0.0", "closed"]);
  });
});
