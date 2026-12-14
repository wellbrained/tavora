import { mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DeckPipe, LINK_FILE } from "../../../apps/desktop/src/main/stream-deck-pipe";
import { STREAM_DECK_PROTOCOL, type PluginMessage } from "../../../apps/desktop/src/shared/stream-deck-protocol";
import { Bridge, type BridgeStatus } from "./bridge";
import { linkFile, readLink } from "./link";

let dir: string;
const stops: (() => unknown)[] = [];

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "tavora-deck-plugin-"));
});

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

const until = async (test: () => boolean) => {
  for (let i = 0; i < 300 && !test(); i++) await new Promise((resolve) => setTimeout(resolve, 10));
  expect(test()).toBe(true);
};

/** Tavora's side, as it is: the pipe and its link file. */
function tavora() {
  const heard: PluginMessage[] = [];
  const pipe = new DeckPipe({ userData: dir, version: "1.0.88", app: "C:/Tavora/Tavora.exe", events: { connected: () => {}, closed: () => {}, message: (message) => void heard.push(message) } });
  stops.push(() => pipe.stop());
  return { pipe, heard };
}

function plugin() {
  const statuses: BridgeStatus[] = [];
  const messages: unknown[] = [];
  const bridge = new Bridge({
    linkFile: path.join(dir, LINK_FILE),
    version: "1.0.0.0",
    language: () => "de",
    status: (status) => void statuses.push(status),
    message: (message) => void messages.push(message),
    retryMs: 20,
    outdatedRetryMs: 50,
  });
  stops.push(() => bridge.stop());
  return { bridge, statuses, messages };
}

describe("the link file", () => {
  it("is in Tavora's data folder, the development one for a development build", () => {
    expect(linkFile({ APPDATA: "C:/Users/a/AppData/Roaming" }, false)).toBe(path.join("C:/Users/a/AppData/Roaming", "@tavora", "desktop", "stream-deck-link.json"));
    expect(linkFile({ APPDATA: "C:/x" }, true)).toBe(path.join("C:/x", "@tavora", "desktop-dev", "stream-deck-link.json"));
    // Only a development build takes another place.
    expect(linkFile({ TAVORA_STREAM_DECK_LINK: "D:/link.json" }, true)).toBe("D:/link.json");
    expect(linkFile({ TAVORA_STREAM_DECK_LINK: "D:/link.json", APPDATA: "C:/x" }, false)).toBe(path.join("C:/x", "@tavora", "desktop", "stream-deck-link.json"));
  });

  it("is read only when it is one", async () => {
    const file = path.join(dir, "link.json");
    expect(await readLink(file)).toBeNull();
    await writeFile(file, JSON.stringify({ pipe: "\\\\.\\pipe\\other", key: "a".repeat(64), protocol: 1, app: "x" }));
    expect(await readLink(file)).toBeNull();
    await writeFile(file, JSON.stringify({ pipe: "\\\\.\\pipe\\tavora-stream-deck-0a", key: "a".repeat(64), protocol: 1, app: "C:/T/Tavora.exe" }));
    expect(await readLink(file)).toEqual({ pipe: "\\\\.\\pipe\\tavora-stream-deck-0a", key: "a".repeat(64), protocol: 1, app: "C:/T/Tavora.exe" });
  });
});

describe.runIf(process.platform === "win32")("the bridge to Tavora", () => {
  it("says off without a link file, and connects once Tavora turns Stream Deck on", async () => {
    const { bridge, statuses } = plugin();
    bridge.start();
    await until(() => statuses.includes("off"));
    const { pipe, heard } = tavora();
    await pipe.start();
    bridge.wake();
    await until(() => bridge.status === "connected");
    expect(bridge.app).toBe("C:/Tavora/Tavora.exe");
    expect(bridge.send({ t: "show" })).toBe(true);
    await until(() => heard.length === 1);
    expect(heard).toEqual([{ t: "show" }]);
  });

  it("says closed when Tavora quits, and connects again when it is back", async () => {
    const { pipe } = tavora();
    await pipe.start();
    const { bridge, statuses } = plugin();
    bridge.start();
    await until(() => bridge.status === "connected");
    await pipe.stop(true);
    await until(() => bridge.status === "closed");
    expect(bridge.send({ t: "show" })).toBe(false);
    await pipe.start();
    await until(() => bridge.status === "connected");
    expect(statuses).toEqual(["connected", "closed", "connected"]);
  });

  it("says off once Tavora turns Stream Deck off", async () => {
    const { pipe } = tavora();
    await pipe.start();
    const { bridge } = plugin();
    bridge.start();
    await until(() => bridge.status === "connected");
    await pipe.stop();
    await until(() => bridge.status === "off");
    // The program's path stays, so a key can still open Tavora.
    expect(bridge.app).toBe("C:/Tavora/Tavora.exe");
  });

  it("says which side to update when the protocols differ and Tavora is closed", async () => {
    await writeFile(path.join(dir, LINK_FILE), JSON.stringify({ pipe: "\\\\.\\pipe\\tavora-stream-deck-0b", key: "a".repeat(64), protocol: STREAM_DECK_PROTOCOL + 1, app: "C:/T/Tavora.exe" }));
    const { bridge } = plugin();
    bridge.start();
    await until(() => bridge.status === "update-plugin");
  });

  it("hears from Tavora which side to update", async () => {
    // A Tavora of another protocol: it refuses the hello with the side to update.
    const pipeName = "\\\\.\\pipe\\tavora-stream-deck-0c";
    const server = net.createServer((socket) => socket.once("data", () => socket.end(`${JSON.stringify({ t: "refused", reason: "update-tavora" })}\n`)));
    await new Promise<void>((resolve) => server.listen(pipeName, resolve));
    stops.push(() => new Promise((resolve) => server.close(resolve)));
    await writeFile(path.join(dir, LINK_FILE), JSON.stringify({ pipe: pipeName, key: "a".repeat(64), protocol: STREAM_DECK_PROTOCOL, app: "C:/T/Tavora.exe" }));
    const { bridge } = plugin();
    bridge.start();
    await until(() => bridge.status === "update-tavora");
  });

  it("starts as not looked yet", () => {
    const { bridge } = plugin();
    expect(bridge.status).toBe("starting");
  });

  it("passes on what Tavora draws", async () => {
    const { pipe } = tavora();
    await pipe.start();
    const { bridge, messages } = plugin();
    bridge.start();
    await until(() => bridge.status === "connected");
    pipe.send({ t: "picture", context: "c1", svg: "<svg/>" });
    pipe.send({ t: "alert", context: "c1" });
    await until(() => messages.length === 2);
    expect(messages).toEqual([
      { t: "picture", context: "c1", svg: "<svg/>" },
      { t: "alert", context: "c1" },
    ]);
  });
});
