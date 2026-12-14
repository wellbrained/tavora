// The plugin's line to Tavora: reads the link file, connects to the named pipe in it, says the key and the protocol, and
// keeps trying while it can't. What the keys show while there is no line comes from the status:
// - `off`: no link file, so Stream Deck is off in Tavora ("Turn on in Tavora");
// - `closed`: a link file, but nothing answers (Tavora isn't running; a press starts it);
// - `connected`: Tavora draws the keys;
// - `update-tavora` / `update-plugin`: the two speak different protocols (Tavora says so, and hears it too);
// - `starting`: not looked yet; keys are left as they are.
// A key Tavora refused means the link file is old: the next try reads it again. While Tavora is closed, tries come
// less often (up to every 10 s); the link file's folder is watched, so turning Stream Deck on is seen at once.
import { watch, type FSWatcher } from "node:fs";
import net from "node:net";
import path from "node:path";
import { MAX_LINE, STREAM_DECK_PROTOCOL, readTavoraMessage, type PluginMessage, type TavoraMessage } from "../../../apps/desktop/src/shared/stream-deck-protocol";
import { readLink, type Link } from "./link";

export type BridgeStatus = "starting" | "off" | "closed" | "connected" | "update-tavora" | "update-plugin";

/** How long Tavora has to answer the hello. */
const WELCOME_MS = 5_000;
/** The longest wait between tries while Tavora is closed. */
const MAX_RETRY_MS = 10_000;

export interface BridgeOptions {
  linkFile: string;
  /** The plugin's version (manifest). */
  version: string;
  language(): string;
  /** The status changed; `connected` comes after Tavora's welcome, so the plugin can tell it what shows now. */
  status(status: BridgeStatus): void;
  message(message: Exclude<TavoraMessage, { t: "welcome" | "refused" }>): void;
  /** Tests: how to open the pipe, and how long to wait between tries. */
  connect?(pipe: string): net.Socket;
  retryMs?: number;
  /** How long to wait when the protocols differ (someone has to update first). */
  outdatedRetryMs?: number;
}

export class Bridge {
  private socket: net.Socket | null = null;
  private current: BridgeStatus | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private watcher: FSWatcher | null = null;
  private stopped = false;
  private link: Link | null = null;
  /** Counts tries, so an answer to an older one is dropped. */
  private attempt = 0;
  /** Tries in a row that found Tavora closed, for the wait before the next. */
  private misses = 0;

  constructor(private readonly options: BridgeOptions) {}

  get status(): BridgeStatus {
    return this.current ?? "starting";
  }

  /** Tavora's program as the last link file named it, to start it from a key. */
  get app(): string | null {
    return this.link?.app ?? null;
  }

  start(): void {
    this.stopped = false;
    this.watchLink();
    void this.tryNow();
  }

  stop(): void {
    this.stopped = true;
    this.attempt++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.watcher?.close();
    this.watcher = null;
    this.socket?.destroy();
    this.socket = null;
  }

  /** Tries again at once (the computer woke up, a key was pressed). */
  wake(): void {
    if (!this.stopped && this.current !== "connected") void this.tryNow();
  }

  send(message: PluginMessage): boolean {
    if (this.current !== "connected" || !this.socket || this.socket.destroyed) return false;
    this.socket.write(`${JSON.stringify(message)}\n`);
    return true;
  }

  private setStatus(status: BridgeStatus): void {
    if (status === this.current) return;
    this.current = status;
    this.options.status(status);
  }

  /** The link file's folder changes when Tavora turns Stream Deck on or off: try again then, not only on the timer. */
  private watchLink(): void {
    try {
      this.watcher = watch(path.dirname(this.options.linkFile), (_event, name) => {
        if (name === null || name === path.basename(this.options.linkFile)) this.wake();
      });
      this.watcher.on("error", () => {
        this.watcher?.close();
        this.watcher = null;
      });
    } catch {
      // No data folder yet (Tavora never ran): the timer tries.
      this.watcher = null;
    }
  }

  private later(ms: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.tryNow(), ms);
  }

  private async tryNow(): Promise<void> {
    if (this.stopped || this.current === "connected") return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.watcher) this.watchLink();
    const attempt = ++this.attempt;
    this.socket?.destroy();
    this.socket = null;
    const link = await readLink(this.options.linkFile);
    if (attempt !== this.attempt || this.stopped) return;
    const retry = this.options.retryMs ?? 2_000;
    if (!link) {
      // Keep the program's path from before: a press on "Turn on in Tavora" still opens Tavora.
      this.setStatus("off");
      return this.later(retry * 5);
    }
    this.link = link;
    const socket = this.options.connect?.(link.pipe) ?? net.connect(link.pipe);
    this.socket = socket;
    socket.setEncoding("utf8");
    let buffer = "";
    let welcomed = false;
    const welcome = setTimeout(() => socket.destroy(), WELCOME_MS);
    welcome.unref();
    const ended = () => {
      clearTimeout(welcome);
      if (this.socket !== socket) return;
      this.socket = null;
      if (welcomed) {
        // Tavora went (it quit, or Stream Deck was turned off): look again at once, the link file says which.
        this.misses = 0;
        this.setStatus("closed");
        return this.later(0);
      }
      // Nobody answers. A link file of another protocol tells which side to update even while Tavora is closed.
      this.setStatus(link.protocol === STREAM_DECK_PROTOCOL ? "closed" : link.protocol > STREAM_DECK_PROTOCOL ? "update-plugin" : "update-tavora");
      this.later(Math.min(retry * 2 ** this.misses++, MAX_RETRY_MS));
    };
    socket.on("error", () => {});
    socket.on("close", ended);
    socket.on("connect", () => {
      // Always the hello, also with a link of another protocol: Tavora tells, and shows, which side to update.
      socket.write(`${JSON.stringify({ t: "hello", protocol: STREAM_DECK_PROTOCOL, plugin: this.options.version, key: link.key, language: this.options.language() } satisfies PluginMessage)}\n`);
    });
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.length > MAX_LINE * 2) return void socket.destroy();
      for (let end = buffer.indexOf("\n"); end >= 0; end = buffer.indexOf("\n")) {
        const message = readTavoraMessage(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (!message || this.socket !== socket) continue;
        if (message.t === "welcome") {
          clearTimeout(welcome);
          welcomed = true;
          this.misses = 0;
          this.setStatus("connected");
        } else if (message.t === "refused") {
          clearTimeout(welcome);
          socket.removeAllListeners("close");
          socket.destroy();
          this.socket = null;
          // An old key: the link file is read again at the next try. Another protocol: someone has to update.
          this.setStatus(message.reason === "key" ? "closed" : message.reason);
          this.later(message.reason === "key" ? retry : (this.options.outdatedRetryMs ?? 60_000));
          return;
        } else if (this.current === "connected") this.options.message(message);
      }
    });
  }
}
