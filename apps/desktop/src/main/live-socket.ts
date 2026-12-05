// The wire of a live connection (docs/features/connected-accounts.md, Q15, CA8): a WebSocket client (RFC 6455) for text
// messages only, small on purpose. It connects through Node's http(s) client with the network fetch's guarded lookup
// (network.ts, N4), so the name is resolved once, every address it gives must be public, and the socket goes to the
// address that was checked. It sends nothing but the handshake's own headers: no cookie, no Authorization, no sign-in
// of any kind (Twitch subscribes through a Helix request instead). It offers no extensions or subprotocols, answers
// pings, and closes on anything it doesn't pass on: a binary message (`server`) or one over the size limit (`limit`).
// What a connection is shared with, and when it closes, is live.ts's.
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import https from "node:https";
import type { LookupFunction, Socket } from "node:net";
import type { LiveCloseReason } from "@tavora/sdk/protocol";
import { HostError } from "./errors";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
/** How long a close waits for the service's own close before the socket is let go. */
const CLOSE_WAIT_MS = 2_000;

/** What the socket tells its owner. */
export interface LiveSocketEvents {
  message(text: string): void;
  /** It ended without its owner asking (`close()` tells nothing): why. Called once. */
  closed(reason: LiveCloseReason): void;
}

/** An open live socket. */
export interface LiveSocket {
  /** Sends one text message. Throws once it is closed. */
  send(text: string): void;
  /** Closes it (a normal close to the service); its owner hears nothing more. */
  close(): void;
}

export interface LiveSocketOptions {
  /** The guarded lookup (network.ts `guardedLookup`): only public addresses, used for the connection itself. */
  lookup: LookupFunction;
  userAgent: string;
  /** The largest message passed on, as UTF-8; a larger one closes the socket (`limit`). */
  maxMessageBytes: number;
  /** How long connecting and the handshake may take. */
  timeoutMs: number;
}

/**
 * Opens a WebSocket to `url` (`wss:`, or `ws:` only for a test host the caller allowed). Rejects with
 * PERMISSION_DENIED when the name points to this PC or the local network, NETWORK_ERROR when it can't connect or the
 * service doesn't take the connection.
 */
export function openLiveSocket(url: URL, options: LiveSocketOptions, events: LiveSocketEvents): Promise<LiveSocket> {
  return new Promise((resolve, reject) => {
    const secure = url.protocol === "wss:";
    const key = randomBytes(16).toString("base64");
    const host = url.hostname;
    let settled = false;
    const refuse = (error: HostError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      request.destroy();
      reject(error);
    };
    const request = (secure ? https : http).request({
      protocol: secure ? "https:" : "http:",
      hostname: host,
      port: url.port || (secure ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: "GET",
      // Only what the handshake needs: nothing of the user's, and no sign-in.
      headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-key": key, "sec-websocket-version": "13", "user-agent": options.userAgent },
      lookup: options.lookup,
      agent: false,
    });
    const timer = setTimeout(() => refuse(new HostError("NETWORK_ERROR", `${host} did not answer within ${options.timeoutMs / 1000} seconds`)), options.timeoutMs);
    request.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "TAVORA_PRIVATE") refuse(new HostError("PERMISSION_DENIED", error.message));
      else refuse(new HostError("NETWORK_ERROR", `could not reach ${host}`));
    });
    request.on("response", (response) => {
      response.resume();
      refuse(new HostError("NETWORK_ERROR", `${host} didn't take the live connection (${response.statusCode ?? 0})`));
    });
    request.on("upgrade", (response, socket: Socket, head: Buffer) => {
      const accept = createHash("sha1").update(key + GUID).digest("base64");
      const headers = response.headers;
      if (
        settled ||
        response.statusCode !== 101 ||
        String(headers.upgrade ?? "").toLowerCase() !== "websocket" ||
        headers["sec-websocket-accept"] !== accept ||
        headers["sec-websocket-extensions"] !== undefined ||
        headers["sec-websocket-protocol"] !== undefined
      ) {
        socket.destroy();
        return refuse(new HostError("NETWORK_ERROR", `${host} didn't take the live connection as asked`));
      }
      settled = true;
      clearTimeout(timer);
      resolve(new Wire(socket, head, options.maxMessageBytes, events));
    });
    request.end();
  });
}

/** Opcodes (RFC 6455, 5.2). */
const CONTINUATION = 0x0;
const TEXT = 0x1;
const BINARY = 0x2;
const CLOSE = 0x8;
const PING = 0x9;
const PONG = 0xa;

/** One open WebSocket: frames in and out, text only. */
class Wire implements LiveSocket {
  private buffer: Buffer = Buffer.alloc(0);
  /** The parts of a message that came in several frames, while they come. */
  private parts: Buffer[] = [];
  private partBytes = 0;
  private partKind: number | null = null;
  private ended = false;
  private readonly decoder = new TextDecoder("utf-8", { fatal: true });

  constructor(
    private readonly socket: Socket,
    head: Buffer,
    private readonly maxBytes: number,
    private readonly events: LiveSocketEvents,
  ) {
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 30_000);
    socket.on("data", (chunk: Buffer) => this.receive(chunk));
    socket.on("error", () => this.end("offline"));
    socket.on("close", () => this.end("offline"));
    if (head.length > 0) queueMicrotask(() => this.receive(head));
  }

  send(text: string): void {
    if (this.ended) throw new HostError("BAD_REQUEST", "this live connection is closed");
    this.write(TEXT, Buffer.from(text, "utf8"));
  }

  close(): void {
    if (this.ended) return;
    this.ended = true;
    this.shut(1000);
  }

  private receive(chunk: Buffer): void {
    if (this.ended) return;
    this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    while (!this.ended) {
      const frame = this.nextFrame();
      if (!frame) return;
      this.handle(frame.fin, frame.opcode, frame.payload);
    }
  }

  /** The next whole frame in the buffer, or null until it is all there. Fails the connection on a bad or too large one. */
  private nextFrame(): { fin: boolean; opcode: number; payload: Buffer } | null {
    const buffer = this.buffer;
    if (buffer.length < 2) return null;
    const fin = (buffer[0]! & 0x80) !== 0;
    const opcode = buffer[0]! & 0x0f;
    let length = buffer[1]! & 0x7f;
    let offset = 2;
    // A service never masks its frames and Tavora asked for no extension.
    if ((buffer[0]! & 0x70) !== 0 || (buffer[1]! & 0x80) !== 0) return this.fail(1002, "server");
    if (length === 126) {
      if (buffer.length < 4) return null;
      length = buffer.readUInt16BE(2);
      offset = 4;
    } else if (length === 127) {
      if (buffer.length < 10) return null;
      if (buffer.readUInt32BE(2) !== 0) return this.fail(1009, "limit");
      length = buffer.readUInt32BE(6);
      offset = 10;
    }
    const control = opcode >= 0x8;
    if (control && (!fin || length > 125)) return this.fail(1002, "server");
    // Known as soon as the header is in: a message that can't fit isn't waited for.
    if (!control && this.partBytes + length > this.maxBytes) return this.fail(1009, "limit");
    if (buffer.length < offset + length) return null;
    const payload = buffer.subarray(offset, offset + length);
    this.buffer = buffer.subarray(offset + length);
    return { fin, opcode, payload };
  }

  private handle(fin: boolean, opcode: number, payload: Buffer): void {
    switch (opcode) {
      case TEXT:
      case BINARY:
        if (this.partKind !== null) return void this.fail(1002, "server");
        if (fin) return this.message(opcode, payload);
        this.partKind = opcode;
        this.parts = [payload];
        this.partBytes = payload.length;
        return;
      case CONTINUATION: {
        if (this.partKind === null) return void this.fail(1002, "server");
        this.parts.push(payload);
        this.partBytes += payload.length;
        if (!fin) return;
        const kind = this.partKind;
        const whole = Buffer.concat(this.parts);
        this.partKind = null;
        this.parts = [];
        this.partBytes = 0;
        return this.message(kind, whole);
      }
      case PING:
        return this.write(PONG, payload);
      case PONG:
        return;
      case CLOSE: {
        // The service closes: answer with its code, as the protocol asks, and tell the owner.
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1000;
        this.ended = true;
        this.shut(code >= 1000 && code < 5000 && code !== 1005 && code !== 1006 && code !== 1015 ? code : 1000);
        this.events.closed("server");
        return;
      }
      default:
        return void this.fail(1002, "server");
    }
  }

  private message(kind: number, payload: Buffer): void {
    // Text only: a binary message closes the connection (1003, "cannot accept data of this type").
    if (kind !== TEXT) return void this.fail(1003, "server");
    let text: string;
    try {
      text = this.decoder.decode(payload);
    } catch {
      return void this.fail(1007, "server");
    }
    this.events.message(text);
  }

  /** Closes with `code` and tells the owner why. Returns null, for nextFrame. */
  private fail(code: number, reason: LiveCloseReason): null {
    if (this.ended) return null;
    this.ended = true;
    this.shut(code);
    this.events.closed(reason);
    return null;
  }

  /** The socket ended on its own (the network, or the service went without a close). */
  private end(reason: LiveCloseReason): void {
    if (this.ended) return;
    this.ended = true;
    this.socket.destroy();
    this.events.closed(reason);
  }

  /** Sends a close frame and lets the socket go, at the latest after CLOSE_WAIT_MS. */
  private shut(code: number): void {
    const body = Buffer.alloc(2);
    body.writeUInt16BE(code, 0);
    this.write(CLOSE, body);
    this.socket.end();
    setTimeout(() => this.socket.destroy(), CLOSE_WAIT_MS).unref();
  }

  /** One frame from the client, masked as RFC 6455 asks of a client. */
  private write(opcode: number, payload: Buffer): void {
    if (this.socket.destroyed || !this.socket.writable) return;
    const length = payload.length;
    const header = Buffer.alloc(length < 126 ? 2 : length < 65536 ? 4 : 10);
    header[0] = 0x80 | opcode;
    if (length < 126) header[1] = 0x80 | length;
    else if (length < 65536) {
      header[1] = 0x80 | 126;
      header.writeUInt16BE(length, 2);
    } else {
      header[1] = 0x80 | 127;
      header.writeUInt32BE(0, 2);
      header.writeUInt32BE(length, 6);
    }
    const mask = randomBytes(4);
    const masked = Buffer.alloc(length);
    for (let index = 0; index < length; index++) masked[index] = payload[index]! ^ mask[index & 3]!;
    this.socket.write(Buffer.concat([header, mask, masked]));
  }
}
