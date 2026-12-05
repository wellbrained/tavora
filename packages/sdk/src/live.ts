// sdk.live (docs/features/connected-accounts.md, Q15): the module's side of a live connection Tavora holds. The real
// client (index.ts) and the memory host (testing.ts) both build it from their own `call` and `on`, so a module behaves the
// same against either.
import type { Events, LiveCloseReason, LiveMessage, Methods } from "./protocol.js";

/** What a live connection passes along with a message or its close. */
export interface LiveInfo {
  /** How many messages Tavora dropped right before this, because more than `LIMITS.maxLiveMessagesPerSecond` came. */
  dropped: number;
}

/** A live connection as one panel holds it (sdk.live.open). */
export interface LiveConnection {
  /** The account and key it was opened with. */
  readonly account: string;
  readonly key: string;
  /** Why Tavora closed it, `"closed"` once the panel closed it itself, or null while it is open. */
  readonly closed: LiveCloseReason | "closed" | null;
  /** Sends a text message (at most `LIMITS.maxLiveMessageBytes` as UTF-8). */
  send(text: string): Promise<void>;
  /**
   * Moves the connection to another address of the same service (Twitch's `session_reconnect`), for every panel that
   * shares it. Keep this object: it goes on with the new address.
   */
  reconnect(url: string): Promise<void>;
  /** This panel stops listening. Tavora closes the connection itself once no panel has listened for 30 seconds. */
  close(): Promise<void>;
  /**
   * Calls `fn` for each text message. Messages that came before the first `fn` (such as Twitch's welcome, right after
   * opening) go to it first. Returns a function that stops it.
   */
  onMessage(fn: (text: string, info: LiveInfo) => void): () => void;
  /**
   * Calls `fn` once when Tavora closed the connection, with why (`offline`, `server`, `limit`, `signed-out`); at once
   * when it is closed already. Tavora never opens it again by itself: open it again when it makes sense. Not called for
   * the panel's own `close()`.
   */
  onClose(fn: (reason: LiveCloseReason, info: LiveInfo) => void): () => void;
}

export interface LiveApi {
  /**
   * Opens a live connection for one of the module's accounts, such as Twitch EventSub (`wss://eventsub.wss.twitch.tv/ws`).
   * Panels of the module that open the same account and `key` share one connection. See the protocol's `live.open`.
   */
  open(account: string, url: string, options: { key: string }): Promise<LiveConnection>;
}

type LiveCall = "live.open" | "live.send" | "live.reconnect" | "live.close";

export interface LiveDeps {
  call<M extends LiveCall>(method: M, params: Methods[M]["params"], timeoutMs?: number): Promise<Methods[M]["result"]>;
  on<E extends "live.message" | "live.closed">(event: E, fn: (data: Events[E]) => void): () => void;
  /** Whether the host has live connections; when not, `open` throws `unsupported()` without asking it. */
  supported(): boolean;
  unsupported(): Error;
  /** How long live.open and live.reconnect may take. */
  timeoutMs?: number;
}

/** Messages kept for a connection until its first onMessage. Past it they count as dropped. */
const BACKLOG = 100;
/** Events kept for ids live.open hasn't answered yet: the host may send them before its answer arrives. */
const EARLY = 1000;

type LiveEvent = { kind: "message"; data: LiveMessage } | { kind: "closed"; data: Events["live.closed"] };

export function liveApi(deps: LiveDeps): LiveApi {
  const connections = new Map<string, Connection>();
  const early = new Map<string, LiveEvent[]>();
  let earlyCount = 0;
  let opening = 0;
  let listening = false;

  const route = (id: string, event: LiveEvent) => {
    const connection = connections.get(id);
    if (connection) return connection.take(event);
    // Only while an open is waiting for its answer: a message for its id may come first.
    if (opening === 0 || earlyCount >= EARLY) return;
    let list = early.get(id);
    if (!list) early.set(id, (list = []));
    list.push(event);
    earlyCount++;
  };

  const listen = () => {
    if (listening) return;
    listening = true;
    deps.on("live.message", (data) => route(data.id, { kind: "message", data }));
    deps.on("live.closed", (data) => route(data.id, { kind: "closed", data }));
  };

  class Connection implements LiveConnection {
    closed: LiveCloseReason | "closed" | null = null;
    private readonly messageFns = new Set<(text: string, info: LiveInfo) => void>();
    private readonly closeFns = new Set<(reason: LiveCloseReason, info: LiveInfo) => void>();
    private backlog: { text: string; dropped: number }[] = [];
    /** Dropped here (the backlog was full), added to the next message passed on. */
    private dropped = 0;
    private closeInfo: LiveInfo = { dropped: 0 };

    constructor(
      private readonly id: string,
      readonly account: string,
      readonly key: string,
    ) {}

    take(event: LiveEvent): void {
      if (this.closed !== null) return;
      if (event.kind === "closed") {
        this.closed = event.data.reason;
        connections.delete(this.id);
        this.closeInfo = { dropped: event.data.dropped + this.dropped };
        for (const fn of [...this.closeFns]) this.safely(() => fn(event.data.reason, { ...this.closeInfo }));
        return;
      }
      const dropped = event.data.dropped + this.dropped;
      this.dropped = 0;
      if (this.messageFns.size === 0) {
        // Kept for the first onMessage; past BACKLOG this one is dropped too, and counted with the next.
        if (this.backlog.length < BACKLOG) this.backlog.push({ text: event.data.text, dropped });
        else this.dropped = dropped + 1;
        return;
      }
      for (const fn of [...this.messageFns]) this.safely(() => fn(event.data.text, { dropped }));
    }

    send(text: string): Promise<void> {
      return deps.call("live.send", { id: this.id, text }).then(() => undefined);
    }

    reconnect(url: string): Promise<void> {
      return deps.call("live.reconnect", { id: this.id, url }, deps.timeoutMs).then(() => undefined);
    }

    async close(): Promise<void> {
      if (this.closed !== null) return;
      this.closed = "closed";
      connections.delete(this.id);
      await deps.call("live.close", { id: this.id });
    }

    onMessage(fn: (text: string, info: LiveInfo) => void): () => void {
      this.messageFns.add(fn);
      const backlog = this.backlog;
      this.backlog = [];
      for (const message of backlog) this.safely(() => fn(message.text, { dropped: message.dropped }));
      return () => void this.messageFns.delete(fn);
    }

    onClose(fn: (reason: LiveCloseReason, info: LiveInfo) => void): () => void {
      this.closeFns.add(fn);
      const reason = this.closed;
      if (reason !== null && reason !== "closed") this.safely(() => fn(reason, { ...this.closeInfo }));
      return () => void this.closeFns.delete(fn);
    }

    private safely(run: () => void): void {
      try {
        run();
      } catch (error) {
        console.error("[tavora] live listener failed", error);
      }
    }
  }

  return {
    open: async (account, url, options) => {
      if (!deps.supported()) throw deps.unsupported();
      // Checked by Tavora: a missing key is refused there (INVALID_PARAMS).
      const key = (options as { key: string } | undefined)?.key as string;
      listen();
      opening++;
      try {
        const { id } = await deps.call("live.open", { account, url, key }, deps.timeoutMs);
        const connection = new Connection(id, account, key);
        connections.set(id, connection);
        const before = early.get(id) ?? [];
        early.delete(id);
        earlyCount -= before.length;
        for (const event of before) connection.take(event);
        return connection;
      } finally {
        if (--opening === 0) {
          early.clear();
          earlyCount = 0;
        }
      }
    },
  };
}
