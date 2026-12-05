import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo, LookupFunction, Socket } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openLiveSocket, type LiveSocketEvents } from "./live-socket";
import { guardedLookup } from "./network";

// The wire of a live connection (CA8) against a small WebSocket server on this PC: no real network. The server speaks
// RFC 6455 from the service's side (unmasked frames out, masked frames in).

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

interface Frame {
  opcode: number;
  payload: Buffer;
}

/** A client frame (masked, as a client must send them). */
function readFrames(buffer: Buffer): { frames: Frame[]; rest: Buffer } {
  const frames: Frame[] = [];
  let at = 0;
  for (;;) {
    if (buffer.length - at < 2) break;
    const opcode = buffer[at]! & 0x0f;
    const masked = (buffer[at + 1]! & 0x80) !== 0;
    let length = buffer[at + 1]! & 0x7f;
    let offset = at + 2;
    if (length === 126) {
      length = buffer.readUInt16BE(offset);
      offset += 2;
    } else if (length === 127) {
      length = buffer.readUInt32BE(offset + 4);
      offset += 8;
    }
    if (!masked) throw new Error("a client frame must be masked");
    const mask = buffer.subarray(offset, offset + 4);
    offset += 4;
    if (buffer.length < offset + length) break;
    const payload = Buffer.from(buffer.subarray(offset, offset + length).map((byte, index) => byte ^ mask[index & 3]!));
    frames.push({ opcode, payload });
    at = offset + length;
  }
  return { frames, rest: buffer.subarray(at) };
}

/** A server frame: unmasked. */
function frame(opcode: number, payload: Buffer | string, fin = true): Buffer {
  const body = typeof payload === "string" ? Buffer.from(payload, "utf8") : payload;
  const length = body.length;
  const header = Buffer.alloc(length < 126 ? 2 : length < 65536 ? 4 : 10);
  header[0] = (fin ? 0x80 : 0) | opcode;
  if (length < 126) header[1] = length;
  else if (length < 65536) {
    header[1] = 126;
    header.writeUInt16BE(length, 2);
  } else {
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(length, 6);
  }
  return Buffer.concat([header, body]);
}

interface Peer {
  socket: Socket;
  headers: http.IncomingHttpHeaders;
  url: string;
  frames: Frame[];
  /** Resolves once the client sent a frame with this opcode. */
  next(opcode: number): Promise<Frame>;
}

const servers: http.Server[] = [];
const sockets: Socket[] = [];
afterEach(async () => {
  for (const socket of sockets.splice(0)) socket.destroy();
  await Promise.all(servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))));
});

/** A WebSocket server on 127.0.0.1. `hello` goes out with the handshake's answer, in the same write (as Twitch's welcome can). */
async function serve(options: { hello?: Buffer; accept?: (key: string) => string; refuse?: boolean } = {}) {
  const peers: Peer[] = [];
  let arrived: (peer: Peer) => void = () => undefined;
  const server = http.createServer((_request, response) => {
    response.writeHead(404).end();
  });
  server.on("upgrade", (request: http.IncomingMessage, socket: Socket) => {
    sockets.push(socket);
    if (options.refuse) return void socket.end(["HTTP/1.1 403 Forbidden", "Content-Length: 0", "", ""].join("\r\n"));
    const key = String(request.headers["sec-websocket-key"]);
    const accept = options.accept ? options.accept(key) : createHash("sha1").update(key + GUID).digest("base64");
    const answer = `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`;
    socket.write(Buffer.concat([Buffer.from(answer), options.hello ?? Buffer.alloc(0)]));
    const waiting: { opcode: number; resolve(frame: Frame): void }[] = [];
    let buffer: Buffer = Buffer.alloc(0);
    const peer: Peer = {
      socket,
      headers: request.headers,
      url: request.url ?? "",
      frames: [],
      next: (opcode) =>
        new Promise((resolve) => {
          const seen = peer.frames.find((item) => item.opcode === opcode);
          if (seen) return resolve(seen);
          waiting.push({ opcode, resolve });
        }),
    };
    socket.on("data", (chunk: Buffer) => {
      const read = readFrames(Buffer.concat([buffer, chunk]));
      buffer = read.rest;
      for (const item of read.frames) {
        peer.frames.push(item);
        for (const wait of waiting.filter((entry) => entry.opcode === item.opcode)) {
          waiting.splice(waiting.indexOf(wait), 1);
          wait.resolve(item);
        }
      }
    });
    socket.on("error", () => undefined);
    peers.push(peer);
    arrived(peer);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    peers,
    peer: () => (peers[0] ? Promise.resolve(peers[0]) : new Promise<Peer>((resolve) => (arrived = resolve))),
  };
}

/** The test host's name always goes to the local server: what a lookup that checked it would hand the connection. */
const toLocal: LookupFunction = (_hostname, options, callback) => {
  if (options.all) (callback as (error: null, addresses: { address: string; family: number }[]) => void)(null, [{ address: "127.0.0.1", family: 4 }]);
  else callback(null, "127.0.0.1", 4);
};

function listener() {
  const messages: string[] = [];
  const closed: string[] = [];
  let ended: () => void = () => undefined;
  const done = new Promise<void>((resolve) => (ended = resolve));
  const events: LiveSocketEvents = {
    message: (text) => void messages.push(text),
    closed: (reason) => {
      closed.push(reason);
      ended();
    },
  };
  return { events, messages, closed, done };
}

const OPTIONS = { userAgent: "Tavora/test", maxMessageBytes: 1024, timeoutMs: 5_000 };

describe("a live socket", () => {
  it("passes text both ways, answers pings and hears what came with the handshake", async () => {
    const { port, peer } = await serve({ hello: frame(0x1, '{"metadata":{"message_type":"session_welcome"}}') });
    const heard = listener();
    const socket = await openLiveSocket(new URL(`ws://eventsub.wss.twitch.tv:${port}/ws?keepalive_timeout_seconds=30`), { ...OPTIONS, lookup: toLocal }, heard.events);
    const server = await peer();
    expect(server.url).toBe("/ws?keepalive_timeout_seconds=30");
    await vi.waitFor(() => expect(heard.messages).toEqual(['{"metadata":{"message_type":"session_welcome"}}']));
    socket.send("hello ünïcode");
    expect((await server.next(0x1)).payload.toString("utf8")).toBe("hello ünïcode");
    server.socket.write(frame(0x9, "ping-data"));
    expect((await server.next(0xa)).payload.toString()).toBe("ping-data");
    // A message in two frames comes as one.
    server.socket.write(Buffer.concat([frame(0x1, "first ", false), frame(0x0, "second")]));
    await vi.waitFor(() => expect(heard.messages).toContain("first second"));
    socket.close();
    expect((await server.next(0x8)).payload.readUInt16BE(0)).toBe(1000);
    // Its own close tells nothing.
    expect(heard.closed).toEqual([]);
  });

  it("sends no sign-in, cookie or origin: only the handshake's own headers (CA8)", async () => {
    const { port, peer } = await serve();
    const heard = listener();
    const socket = await openLiveSocket(new URL(`ws://eventsub.wss.twitch.tv:${port}/ws`), { ...OPTIONS, lookup: toLocal }, heard.events);
    const { headers } = await peer();
    expect(Object.keys(headers).sort()).toEqual(["connection", "host", "sec-websocket-key", "sec-websocket-version", "upgrade", "user-agent"]);
    expect(headers["user-agent"]).toBe("Tavora/test");
    socket.close();
  });

  it("connects to the address the lookup gave, asking it once", async () => {
    const { port, peer } = await serve();
    const lookup = vi.fn(toLocal);
    const socket = await openLiveSocket(new URL(`ws://eventsub.wss.twitch.tv:${port}/ws`), { ...OPTIONS, lookup: lookup as unknown as LookupFunction }, listener().events);
    await peer();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(lookup.mock.calls[0]![0]).toBe("eventsub.wss.twitch.tv");
    socket.close();
  });

  it.each([
    ["this PC", "127.0.0.1", 4],
    ["the local network", "10.0.0.5", 4],
    ["IPv6 loopback", "::1", 6],
    ["IPv4 inside IPv6", "::ffff:192.168.1.10", 6],
  ])("refuses a name that resolves to %s (CA8, N4)", async (_what, address, family) => {
    const { peers } = await serve();
    const resolve = vi.fn((_host: string, _options: unknown, callback: (error: null, addresses: { address: string; family: number }[]) => void) => callback(null, [{ address, family }]));
    const heard = listener();
    await expect(openLiveSocket(new URL("wss://eventsub.wss.twitch.tv/ws"), { ...OPTIONS, lookup: guardedLookup(undefined, resolve as never) }, heard.events)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(peers).toEqual([]);
  });

  it("refuses a name when any one of its addresses is private", async () => {
    const resolve = vi.fn((_host: string, _options: unknown, callback: (error: null, addresses: { address: string; family: number }[]) => void) =>
      callback(null, [
        { address: "151.101.1.1", family: 4 },
        { address: "192.168.0.2", family: 4 },
      ]),
    );
    await expect(openLiveSocket(new URL("wss://eventsub.wss.twitch.tv/ws"), { ...OPTIONS, lookup: guardedLookup(undefined, resolve as never) }, listener().events)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("refuses a server that doesn't take it as asked", async () => {
    const wrong = await serve({ accept: () => "not-the-answer" });
    await expect(openLiveSocket(new URL(`ws://eventsub.wss.twitch.tv:${wrong.port}/ws`), { ...OPTIONS, lookup: toLocal }, listener().events)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    const plain = await serve({ refuse: true });
    await expect(openLiveSocket(new URL(`ws://eventsub.wss.twitch.tv:${plain.port}/ws`), { ...OPTIONS, lookup: toLocal }, listener().events)).rejects.toMatchObject({ code: "NETWORK_ERROR" });
  });

  it("closes on a message over the size limit (`limit`), also one in parts, and tells the service 1009", async () => {
    for (const big of [frame(0x1, "x".repeat(1025)), Buffer.concat([frame(0x1, "x".repeat(600), false), frame(0x0, "x".repeat(600))])]) {
      const { port, peer } = await serve();
      const heard = listener();
      await openLiveSocket(new URL(`ws://eventsub.wss.twitch.tv:${port}/ws`), { ...OPTIONS, lookup: toLocal }, heard.events);
      const server = await peer();
      server.socket.write(frame(0x1, "x".repeat(1024)));
      server.socket.write(big);
      await heard.done;
      expect(heard.messages).toEqual(["x".repeat(1024)]);
      expect(heard.closed).toEqual(["limit"]);
      expect((await server.next(0x8)).payload.readUInt16BE(0)).toBe(1009);
    }
  });

  it("closes on a binary message (`server`): only text is passed on", async () => {
    const { port, peer } = await serve();
    const heard = listener();
    await openLiveSocket(new URL(`ws://eventsub.wss.twitch.tv:${port}/ws`), { ...OPTIONS, lookup: toLocal }, heard.events);
    const server = await peer();
    server.socket.write(frame(0x2, Buffer.from([1, 2, 3])));
    await heard.done;
    expect(heard.closed).toEqual(["server"]);
    expect(heard.messages).toEqual([]);
  });

  it("tells `server` when the service closes it, and `offline` when the connection just breaks", async () => {
    const first = await serve();
    const closedByServer = listener();
    await openLiveSocket(new URL(`ws://eventsub.wss.twitch.tv:${first.port}/ws`), { ...OPTIONS, lookup: toLocal }, closedByServer.events);
    const server = await first.peer();
    const code = Buffer.alloc(2);
    code.writeUInt16BE(4004, 0);
    server.socket.write(frame(0x8, code));
    await closedByServer.done;
    expect(closedByServer.closed).toEqual(["server"]);
    // It answers the close with the service's code.
    expect((await server.next(0x8)).payload.readUInt16BE(0)).toBe(4004);

    const second = await serve();
    const broken = listener();
    await openLiveSocket(new URL(`ws://eventsub.wss.twitch.tv:${second.port}/ws`), { ...OPTIONS, lookup: toLocal }, broken.events);
    (await second.peer()).socket.destroy();
    await broken.done;
    expect(broken.closed).toEqual(["offline"]);
  });
});
