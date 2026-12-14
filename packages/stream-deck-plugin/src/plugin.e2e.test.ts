// The built plugin as Elgato's app runs it: started with its registration arguments, talking to a stand-in for Elgato's
// app (a WebSocket server speaking its events) on one side and to Tavora's real pipe (stream-deck-pipe.ts) on the other.
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { DeckPipe } from "../../../apps/desktop/src/main/stream-deck-pipe";
import type { PluginMessage } from "../../../apps/desktop/src/shared/stream-deck-protocol";

const root = fileURLToPath(new URL("..", import.meta.url));
let folder: string;

let dir: string;
let child: ChildProcess | null = null;
let server: WebSocketServer;
let pipe: DeckPipe;
const heard: PluginMessage[] = [];
const fromPlugin: Record<string, unknown>[] = [];
let socket: WebSocket | null = null;

const until = async (test: () => boolean, ms = 8_000) => {
  for (const start = Date.now(); !test() && Date.now() - start < ms; ) await new Promise((resolve) => setTimeout(resolve, 20));
  expect(test()).toBe(true);
};
const toPlugin = (event: Record<string, unknown>) => socket!.send(JSON.stringify(event));

describe.runIf(process.platform === "win32")("the built plugin", { timeout: 15_000 }, () => {
  beforeAll(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "tavora-deck-e2e-"));
    execFileSync(process.execPath, [path.join(root, "build.mjs"), "--dev", "--out", path.join(dir, "build")], { stdio: "ignore" });
    folder = path.join(dir, "build", "app.mytavora.tavora.sdPlugin");
    pipe = new DeckPipe({ userData: dir, version: "1.0.88", app: "C:/Tavora/Tavora.exe", events: { connected: () => {}, closed: () => {}, message: (message) => void heard.push(message) } });
    await pipe.start();
    server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
    server.on("connection", (ws) => {
      socket = ws;
      ws.on("message", (data) => fromPlugin.push(JSON.parse(String(data)) as Record<string, unknown>));
    });
    await new Promise((resolve) => server.once("listening", resolve));
    const port = (server.address() as { port: number }).port;
    const info = {
      application: { font: "Segoe UI", language: "de", platform: "windows", platformVersion: "10.0.26100", version: "7.1.0.0" },
      plugin: { uuid: "app.mytavora.tavora", version: "1.0.0.0" },
      devicePixelRatio: 2,
      colors: {},
      devices: [{ id: "dev1", name: "Stream Deck MK.2", size: { columns: 5, rows: 3 }, type: 0 }],
    };
    child = spawn(process.execPath, ["bin/plugin.js", "-port", String(port), "-pluginUUID", "plugin-uuid", "-registerEvent", "registerPlugin", "-info", JSON.stringify(info)], {
      cwd: folder,
      env: { ...process.env, TAVORA_STREAM_DECK_LINK: path.join(dir, "stream-deck-link.json") },
      stdio: "ignore",
    });
    await until(() => fromPlugin.some((event) => event.event === "registerPlugin"));
  }, 30_000);

  afterAll(async () => {
    child?.kill();
    await pipe.stop();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("tells Tavora about its keys, gives a new key an id, and sends presses", async () => {
    toPlugin({ event: "willAppear", action: "app.mytavora.tavora.key", context: "ctx1", device: "dev1", payload: { settings: {}, coordinates: { column: 3, row: 0 }, controller: "Keypad", isInMultiAction: false } });
    await until(() => heard.some((message) => message.t === "appear"));
    const appear = heard.find((message) => message.t === "appear") as Extract<PluginMessage, { t: "appear" }>;
    expect(appear.key).toMatchObject({ context: "ctx1", device: "dev1", column: 3, row: 0 });
    expect(heard.find((message) => message.t === "devices")).toMatchObject({ devices: [{ id: "dev1", columns: 5, rows: 3, type: 0 }] });
    await until(() => fromPlugin.some((event) => event.event === "setSettings"));
    expect(fromPlugin.find((event) => event.event === "setSettings")).toMatchObject({ context: "ctx1", payload: { id: appear.key.id } });

    toPlugin({ event: "keyDown", action: "app.mytavora.tavora.key", context: "ctx1", device: "dev1", payload: { settings: { id: appear.key.id }, coordinates: { column: 3, row: 0 }, isInMultiAction: false } });
    await until(() => heard.some((message) => message.t === "press"));
    expect(heard.find((message) => message.t === "press")).toEqual({ t: "press", context: "ctx1" });
  });

  it("shows what Tavora draws, and its alerts", async () => {
    pipe.send({ t: "picture", context: "ctx1", svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    pipe.send({ t: "alert", context: "ctx1" });
    await until(() => fromPlugin.some((event) => event.event === "setImage") && fromPlugin.some((event) => event.event === "showAlert"));
    const image = fromPlugin.find((event) => event.event === "setImage") as { context: string; payload: { image: string } };
    expect(image.context).toBe("ctx1");
    expect(decodeURIComponent(image.payload.image)).toBe('data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>');
  });

  it("sends the Open Tavora key to Tavora", async () => {
    toPlugin({ event: "willAppear", action: "app.mytavora.tavora.open", context: "ctx2", device: "dev1", payload: { settings: {}, coordinates: { column: 0, row: 0 }, controller: "Keypad", isInMultiAction: false } });
    toPlugin({ event: "keyDown", action: "app.mytavora.tavora.open", context: "ctx2", device: "dev1", payload: { settings: {}, coordinates: { column: 0, row: 0 }, isInMultiAction: false } });
    await until(() => heard.some((message) => message.t === "show"));
  });

  it("tells Tavora when a key goes", async () => {
    toPlugin({ event: "willDisappear", action: "app.mytavora.tavora.key", context: "ctx1", device: "dev1", payload: { settings: {}, coordinates: { column: 3, row: 0 }, controller: "Keypad", isInMultiAction: false } });
    await until(() => heard.some((message) => message.t === "disappear"));
  });
});
