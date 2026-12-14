// Where Tavora's Stream Deck plugin connects (security.md, "Stream Deck"): a Windows named pipe with a name made new at
// every start, so no web page and no other PC can reach it (a pipe has no port), and a key made new each time Stream
// Deck is turned on. Both are in stream-deck-link.json in the data folder, which only this Windows user can read, and
// which is gone while Stream Deck is off. The plugin sends the key first; a client that doesn't, or sends anything
// else first, is closed. One plugin at a time: a new one that knows the key takes over (Elgato's app restarted it).
import { randomBytes, timingSafeEqual } from "node:crypto";
import { rm } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { MAX_LINE, STREAM_DECK_PROTOCOL, protocolGap, readPluginMessage, type PluginMessage, type RefusedReason, type TavoraMessage } from "../shared/stream-deck-protocol";
import { writeFileAtomic } from "./fsutil";

export const LINK_FILE = "stream-deck-link.json";
/** How long a new client has to say who it is. */
const HELLO_MS = 3_000;
/** Most lines a client may send per second before it is closed; a real plugin sends a few. */
const MAX_LINES_PER_SECOND = 200;

export interface DeckPipeEvents {
  /** A plugin said the right key and speaks this protocol. */
  connected(plugin: { version: string; language: string }): void;
  message(message: Exclude<PluginMessage, { t: "hello" }>): void;
  /** The plugin went away (or a newer one took over: `connected` follows). */
  closed(): void;
  /** A plugin knew the key but speaks another protocol: which side has to be updated. */
  outdated?(side: "update-tavora" | "update-plugin"): void;
}

export interface DeckPipeOptions {
  userData: string;
  /** Tavora's version, told to the plugin. */
  version: string;
  /** The program that starts Tavora, so a key can start it while it is closed. */
  app: string;
  events: DeckPipeEvents;
  /** Tests: the pipe's name (`\\.\pipe\…`), instead of a new one. */
  pipeName?: string;
}

/** The pipe while it listens: what the link file says. */
interface Listening {
  server: net.Server;
  pipe: string;
  key: Buffer;
}

export class DeckPipe {
  private listening: Listening | null = null;
  private client: net.Socket | null = null;
  /** Every socket open now, said hello or not: a stop ends them all, so none outlives it. */
  private readonly sockets = new Set<net.Socket>();
  /** Starts and stops run one after the other, in the order asked. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: DeckPipeOptions) {}

  get linkFile(): string {
    return path.join(this.options.userData, LINK_FILE);
  }

  /** Whether a plugin is connected now. */
  get connected(): boolean {
    return this.client !== null;
  }

  /** Whether it listens now. */
  get listens(): boolean {
    return this.listening !== null;
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.queue.then(work, work);
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Listens and writes the link file, after any start or stop asked before. Does nothing when it listens already. */
  start(): Promise<void> {
    return this.inTurn(async () => {
      if (this.listening) return;
      const pipe = this.options.pipeName ?? `\\\\.\\pipe\\tavora-stream-deck-${randomBytes(12).toString("hex")}`;
      const key = randomBytes(32);
      const server: net.Server = net.createServer((socket) => this.accept(socket, server, key));
      server.maxConnections = 4;
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(pipe, () => {
          server.off("error", reject);
          resolve();
        });
      });
      server.on("error", (error) => console.warn("[tavora] Stream Deck pipe", error.message));
      this.listening = { server, pipe, key };
      const link = { version: 1, protocol: STREAM_DECK_PROTOCOL, pipe, key: key.toString("hex"), app: this.options.app };
      await writeFileAtomic(this.linkFile, `${JSON.stringify(link, null, 2)}\n`);
    });
  }

  /**
   * Stops listening and ends every socket, after any start or stop asked before. The link file goes too (the plugin's
   * keys say "Turn on in Tavora"), unless `keepLink` (Tavora quits: its keys say Tavora is closed, and start it from the
   * path in the file).
   */
  stop(keepLink = false): Promise<void> {
    return this.inTurn(async () => {
      const listening = this.listening;
      this.listening = null;
      this.drop();
      for (const socket of this.sockets) socket.destroy();
      this.sockets.clear();
      if (listening) await new Promise<void>((resolve) => listening.server.close(() => resolve()));
      if (keepLink) return;
      await rm(this.linkFile, { force: true }).catch((error: unknown) => console.warn("[tavora] removing the Stream Deck link failed", error));
    });
  }

  /** Sends a message to the plugin, if one is connected. */
  send(message: TavoraMessage): void {
    if (!this.client || this.client.destroyed) return;
    this.client.write(`${JSON.stringify(message)}\n`);
  }

  private drop(): void {
    const client = this.client;
    this.client = null;
    if (client) {
      client.destroy();
      this.options.events.closed();
    }
  }

  private accept(socket: net.Socket, server: net.Server, key: Buffer): void {
    // A server being stopped takes nobody new.
    if (this.listening?.server !== server) return void socket.destroy();
    this.sockets.add(socket);
    socket.setEncoding("utf8");
    let known = false;
    let buffer = "";
    let lines = 0;
    let since = Date.now();
    const hello = setTimeout(() => socket.destroy(), HELLO_MS);
    const close = () => socket.destroy();
    /** Says why, then ends the socket for good; nothing it sends after counts. */
    const refuse = (reason: RefusedReason) => {
      buffer = "";
      socket.removeAllListeners("data");
      socket.end(`${JSON.stringify({ t: "refused", reason } satisfies TavoraMessage)}\n`, () => socket.destroy());
      setTimeout(close, 1_000).unref();
    };
    socket.on("error", () => {});
    socket.on("close", () => {
      clearTimeout(hello);
      this.sockets.delete(socket);
      if (this.client === socket) {
        this.client = null;
        this.options.events.closed();
      }
    });
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.length > MAX_LINE * 2) return close();
      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const line = buffer.slice(0, end).trim();
        buffer = buffer.slice(end + 1);
        if (!line) continue;
        const now = Date.now();
        if (now - since >= 1_000) {
          since = now;
          lines = 0;
        }
        if (++lines > MAX_LINES_PER_SECOND) return close();
        const message = readPluginMessage(line);
        if (!known) {
          // Only for the server listening now: one turned off meanwhile (or off and on again) takes no plugin.
          if (message?.t !== "hello" || !sameKey(message.key, key) || this.listening?.server !== server) return refuse("key");
          clearTimeout(hello);
          const gap = protocolGap(message.protocol);
          if (gap) {
            this.options.events.outdated?.(gap);
            return refuse(gap);
          }
          known = true;
          // A plugin that knows the key replaces the one before: Elgato's app started it again.
          if (this.client && this.client !== socket) this.drop();
          this.client = socket;
          socket.write(`${JSON.stringify({ t: "welcome", tavora: this.options.version } satisfies TavoraMessage)}\n`);
          this.options.events.connected({ version: message.plugin, language: message.language });
          continue;
        }
        if (message && message.t !== "hello" && this.client === socket) this.options.events.message(message);
      }
    });
  }
}

function sameKey(sent: string, key: Buffer): boolean {
  if (!/^[0-9a-f]{64}$/.test(sent)) return false;
  return timingSafeEqual(Buffer.from(sent, "hex"), key);
}
