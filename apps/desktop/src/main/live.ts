// Live connections (docs/features/connected-accounts.md, Q15 and CA8, PR 6): WebSockets Tavora holds to a service's live
// host for a module, such as Twitch EventSub. A module reaches them through sdk.live; this file decides who may open what
// and when each closes. The wire itself is live-socket.ts.
//
// - Only `wss` to one of the preset's live hosts, on the standard port, without a user name, password or `#`; the name
//   must resolve to public addresses only, and the socket goes to the address that was checked (live-socket.ts with
//   network.ts's guarded lookup). The sign-in is never sent on it.
// - Only for an account the module's installed manifest declares, while the user is signed in, for the module's own
//   publisher and id (CA10): every call goes through `of(subject)`, never by what the page sends.
// - Shared by a key the module picks: every panel of the module that opens the same account and key, in any workspace,
//   gets the same connection and hears every message. At most the preset's number per account.
// - Text only, each message at most LIMITS.maxLiveMessageBytes; at most LIMITS.maxLiveMessagesPerSecond are passed on, the
//   rest dropped and counted to each listener with its next message (or its close).
// - It closes LIMITS.liveLingerMs after the last panel stopped listening, and at once on sign-out, when the service ended
//   the sign-in or the user signed in as someone else, and when the module is removed (`signed-out`). Tavora never opens
//   it again by itself. `reconnect` moves it to another address (Twitch's session_reconnect) for every listener, counted
//   once against the limit; the old socket goes when the service closes it, or LIMITS.liveLingerMs later.
import { randomUUID } from "node:crypto";
import { accountService, isApiKeyAccount, type ModuleAccount, type ModuleManifest } from "@tavora/module-schema";
import { LIMITS, type LiveCloseReason } from "@tavora/sdk/protocol";
import type { AccountSubject, AccountView, Accounts } from "./accounts";
import { HostError } from "./errors";
import type { LiveSocket, LiveSocketEvents } from "./live-socket";

/** The longest live address Tavora takes. */
const MAX_URL = 2048;

/** What a panel listening to a connection hears, by the id its open got. */
export interface LiveListener {
  message(id: string, text: string, dropped: number): void;
  /** Tavora closed the connection (not for the panel's own close). */
  closed(id: string, reason: LiveCloseReason, dropped: number): void;
}

/** A module's live connections as one of its panels reaches them (panel-session.ts keeps which ids are its page's). */
export interface PanelLive {
  /** Opens or joins the connection of `account` and `key`; the id this listener has on it. */
  open(account: string, url: string, key: string, listener: LiveListener): Promise<string>;
  send(id: string, text: string): void;
  reconnect(id: string, url: string): Promise<void>;
  /** The listener stops; unknown ids do nothing. */
  close(id: string): void;
}

export interface LiveConnectionsOptions {
  /** The module's manifest as installed now, while it is still `subject`'s owner's (CA10); else null. */
  manifest(subject: AccountSubject): ModuleManifest | null;
  accounts: Pick<Accounts, "list">;
  /**
   * Opens the socket (live-socket.ts `openLiveSocket` with the guarded lookup): rejects with a HostError when the name
   * points to this PC or the local network, or nothing answers.
   */
  connect(url: URL, events: LiveSocketEvents): Promise<LiveSocket>;
  /** Test runs only: hosts mapped to a local server, which may be reached over `ws` on any port. */
  testHosts?: ReadonlySet<string>;
  now?(): number;
}

/** One socket of a connection: the current one, or the old one after a reconnect, while it lasts. */
interface Slot {
  socket: LiveSocket | null;
  url: string;
  /** Ended or let go: what it still says is not passed on. */
  done: boolean;
}

interface Connection {
  subject: AccountSubject;
  account: string;
  key: string;
  /** Who it is for at the service: a sign-in as someone else closes it. */
  userId: string | undefined;
  current: Slot;
  /** Being opened, by live.open (the first) or a reconnect. */
  opening: Promise<void>;
  /** A reconnect being opened now, and its address. */
  moving: { url: string; done: Promise<void> } | null;
  /** The old socket after a reconnect, until the service closes it or LIMITS.liveLingerMs ran out. */
  previous: { slot: Slot; timer: ReturnType<typeof setTimeout> } | null;
  listeners: Map<string, { listener: LiveListener; dropped: number }>;
  /** No panel listens: it closes when this runs out. */
  linger: ReturnType<typeof setTimeout> | null;
  window: { start: number; count: number };
  closed: boolean;
  /** Why Tavora closed it; null when it was let go without a word (no listener, or it failed to open). */
  reason: LiveCloseReason | null;
}

const same = (a: AccountSubject, b: AccountSubject) => a.owner === b.owner && a.moduleId === b.moduleId;
const keyOf = (subject: AccountSubject, account: string, key: string) => JSON.stringify([subject.owner, subject.moduleId, account, key]);

/** Whether a view still stands for the sign-in a connection was opened with. */
const signedIn = (view: AccountView | undefined): view is AccountView => view?.status === "signed-in" || (view?.status === "signing-in" && view.name !== undefined);

/** Every module's live connections. One per Tavora. */
export class LiveConnections {
  private readonly connections = new Map<string, Connection>();
  /** Every listener id, to its connection. */
  private readonly byId = new Map<string, Connection>();
  /** How often each module's accounts changed: an open whose sign-in check overlapped a change checks again. */
  private readonly changes = new Map<string, number>();
  private readonly now: () => number;

  constructor(private readonly options: LiveConnectionsOptions) {
    this.now = options.now ?? Date.now;
  }

  /** The live connections of a module as one of its panels reaches them. */
  of(subject: AccountSubject): PanelLive {
    return {
      open: (account, url, key, listener) => this.open(subject, account, url, key, listener),
      send: (id, text) => {
        const connection = this.connectionOf(subject, id);
        if (!connection.current.socket) throw new HostError("BAD_REQUEST", "this live connection is still opening");
        connection.current.socket.send(text);
      },
      reconnect: async (id, url) => this.reconnect(subject, this.connectionOf(subject, id), url),
      close: (id) => {
        const connection = this.byId.get(id);
        if (!connection || !same(connection.subject, subject)) return;
        this.byId.delete(id);
        connection.listeners.delete(id);
        this.lingerIfQuiet(connection);
      },
    };
  }

  /**
   * The accounts of a module changed (Accounts' onChange): a connection whose account is signed out, ended by the
   * service, signed in as someone else, or no longer in the manifest closes at once (`signed-out`).
   */
  async changed(subject: AccountSubject): Promise<void> {
    const module = keyOf(subject, "", "");
    this.changes.set(module, (this.changes.get(module) ?? 0) + 1);
    const open = [...this.connections.values()].filter((connection) => same(connection.subject, subject));
    if (open.length === 0) return;
    const declarations = this.options.manifest(subject)?.accounts ?? [];
    const views = await this.options.accounts.list(subject, declarations).catch(() => [] as AccountView[]);
    for (const connection of open) {
      const view = views.find((item) => item.id === connection.account);
      if (!signedIn(view) || view.userId !== connection.userId) this.finish(connection, "signed-out");
    }
  }

  /** The module was removed: its connections close at once (`signed-out`), whatever its accounts say. */
  removeModule(subject: AccountSubject): void {
    for (const connection of [...this.connections.values()]) if (same(connection.subject, subject)) this.finish(connection, "signed-out");
  }

  /** How many connections are open now (tests, and diagnostics). */
  get size(): number {
    return this.connections.size;
  }

  private async open(subject: AccountSubject, account: string, url: string, key: string, listener: LiveListener): Promise<string> {
    const declaration = this.declared(subject, account);
    const target = this.checkUrl(declaration, url);
    // A sign-out while the check ran may have been looked at before this connection existed: then it checks again.
    const module = keyOf(subject, "", "");
    let view: AccountView;
    for (;;) {
      const seen = this.changes.get(module) ?? 0;
      view = await this.signedInView(subject, declaration);
      if ((this.changes.get(module) ?? 0) === seen) break;
    }
    const name = keyOf(subject, account, key);
    let connection = this.connections.get(name);
    const fresh = !connection;
    if (!connection) {
      this.makeRoom(subject, account, declaration);
      connection = this.create(subject, account, key, view.userId, target);
    }
    const id = randomUUID();
    connection.listeners.set(id, { listener, dropped: 0 });
    this.byId.set(id, connection);
    if (connection.linger) clearTimeout(connection.linger);
    connection.linger = null;
    // Listening before it connects: what the service sends at once (Twitch's welcome) reaches this panel.
    if (fresh) this.begin(connection, target);
    try {
      await connection.opening;
    } catch (error) {
      this.byId.delete(id);
      throw error;
    }
    // Signed out, the module removed, or the service closed it at once, while it opened: its listeners heard so already.
    if (connection.closed) {
      this.byId.delete(id);
      throw connection.reason === "signed-out" ? new HostError("PERMISSION_DENIED", `the user isn't signed in to the ${account} account`) : new HostError("NETWORK_ERROR", `${target.hostname} closed the live connection at once`);
    }
    return id;
  }

  /** A new connection, not open yet: every listener added before it opens waits for it (`begin`). */
  private create(subject: AccountSubject, account: string, key: string, userId: string | undefined, target: URL): Connection {
    const slot: Slot = { socket: null, url: target.href, done: false };
    const connection: Connection = {
      subject,
      account,
      key,
      userId,
      current: slot,
      opening: Promise.resolve(),
      moving: null,
      previous: null,
      listeners: new Map(),
      linger: null,
      window: { start: 0, count: 0 },
      closed: false,
      reason: null,
    };
    this.connections.set(keyOf(subject, account, key), connection);
    return connection;
  }

  /** Opens a new connection's socket. */
  private begin(connection: Connection, target: URL): void {
    const slot = connection.current;
    connection.opening = this.options.connect(target, this.eventsFor(connection, slot)).then(
      (socket) => {
        if (connection.closed || slot.done) return socket.close();
        slot.socket = socket;
      },
      (error: unknown) => {
        // Nobody else got it: every waiting open fails with the same error.
        slot.done = true;
        this.drop(connection);
        throw error;
      },
    );
  }

  private async reconnect(subject: AccountSubject, connection: Connection, url: string): Promise<void> {
    const declaration = this.declared(subject, connection.account);
    const target = this.checkUrl(declaration, url);
    await this.signedInView(subject, declaration);
    if (connection.closed) throw new HostError("BAD_REQUEST", "this live connection is closed");
    if (connection.current.url === target.href && connection.current.socket) return;
    if (connection.moving?.url === target.href) return connection.moving.done;
    if (!connection.current.socket) throw new HostError("BAD_REQUEST", "this live connection is still opening");
    const slot: Slot = { socket: null, url: target.href, done: false };
    const done = this.options.connect(target, this.eventsFor(connection, slot)).then((socket) => {
      if (connection.moving?.done === done) connection.moving = null;
      if (connection.closed || slot.done) {
        slot.done = true;
        socket.close();
        throw connection.closed ? new HostError("BAD_REQUEST", "this live connection is closed") : new HostError("NETWORK_ERROR", `${target.hostname} closed the live connection at once`);
      }
      slot.socket = socket;
      // The old one stays until the service closes it (Twitch does, once the new one is welcomed), at most a while.
      this.dropPrevious(connection);
      const old = connection.current;
      connection.current = slot;
      connection.previous = { slot: old, timer: setTimeout(() => this.dropPrevious(connection), LIMITS.liveLingerMs) };
    });
    connection.moving = { url: target.href, done };
    try {
      await done;
    } catch (error) {
      if (connection.moving?.done === done) connection.moving = null;
      slot.done = true;
      throw error;
    }
  }

  /** What one socket of a connection says: passed on while it is the connection's (the current one or the old one). */
  private eventsFor(connection: Connection, slot: Slot): LiveSocketEvents {
    return {
      message: (text) => {
        if (slot.done || connection.closed) return;
        this.pass(connection, text);
      },
      closed: (reason) => {
        if (slot.done || connection.closed) return;
        slot.done = true;
        if (connection.previous?.slot === slot) {
          // The old socket after a reconnect: the service let it go, as it should.
          clearTimeout(connection.previous.timer);
          connection.previous = null;
          return;
        }
        // Still opening: live.open answers with what it failed with, or the socket came and went at once.
        if (connection.current === slot) this.finish(connection, reason);
      },
    };
  }

  /** A message to every listener, within the rate (dropped ones are counted to each listener, for its next message). */
  private pass(connection: Connection, text: string): void {
    const now = this.now();
    if (now - connection.window.start >= 1000) connection.window = { start: now, count: 0 };
    if (connection.window.count >= LIMITS.maxLiveMessagesPerSecond) {
      for (const entry of connection.listeners.values()) entry.dropped++;
      return;
    }
    connection.window.count++;
    for (const [id, entry] of [...connection.listeners]) {
      const dropped = entry.dropped;
      entry.dropped = 0;
      try {
        entry.listener.message(id, text, dropped);
      } catch (error) {
        console.error("[tavora] live listener failed", error);
      }
    }
  }

  /** Closes a connection and tells every listener why. */
  private finish(connection: Connection, reason: LiveCloseReason): void {
    if (connection.closed) return;
    const listeners = [...connection.listeners];
    this.drop(connection);
    connection.reason = reason;
    for (const [id, entry] of listeners) {
      try {
        entry.listener.closed(id, reason, entry.dropped);
      } catch (error) {
        console.error("[tavora] live listener failed", error);
      }
    }
  }

  /** Lets a connection go without a word to anyone: its sockets close and its listeners are forgotten. */
  private drop(connection: Connection): void {
    if (connection.closed) return;
    connection.closed = true;
    if (this.connections.get(keyOf(connection.subject, connection.account, connection.key)) === connection) {
      this.connections.delete(keyOf(connection.subject, connection.account, connection.key));
    }
    for (const id of connection.listeners.keys()) this.byId.delete(id);
    connection.listeners.clear();
    if (connection.linger) clearTimeout(connection.linger);
    connection.linger = null;
    connection.current.done = true;
    connection.current.socket?.close();
    this.dropPrevious(connection);
  }

  private dropPrevious(connection: Connection): void {
    const previous = connection.previous;
    if (!previous) return;
    connection.previous = null;
    clearTimeout(previous.timer);
    previous.slot.done = true;
    previous.slot.socket?.close();
  }

  /** No panel listens any more: it closes once nobody came back for LIMITS.liveLingerMs. */
  private lingerIfQuiet(connection: Connection): void {
    if (connection.closed || connection.listeners.size > 0 || connection.linger) return;
    connection.linger = setTimeout(() => {
      connection.linger = null;
      if (connection.listeners.size === 0) this.drop(connection);
    }, LIMITS.liveLingerMs);
  }

  /** At most the preset's number per account: one nobody listens to makes room, else QUOTA_EXCEEDED. */
  private makeRoom(subject: AccountSubject, account: string, declaration: ModuleAccount): void {
    const limit = isApiKeyAccount(declaration) ? 0 : (accountService(declaration.service)?.liveLimit ?? 0);
    const mine = () => [...this.connections.values()].filter((item) => same(item.subject, subject) && item.account === account);
    if (mine().length < limit) return;
    const quiet = mine().find((item) => item.listeners.size === 0);
    if (quiet) this.drop(quiet);
    if (mine().length >= limit) throw new HostError("QUOTA_EXCEEDED", `at most ${limit} live connections per ${account} account at once`);
  }

  /** The connection a panel's id is for, only within the module (INVALID_PARAMS otherwise). */
  private connectionOf(subject: AccountSubject, id: string): Connection {
    const connection = this.byId.get(id);
    if (!connection || !same(connection.subject, subject) || connection.closed) throw new HostError("INVALID_PARAMS", "params.id must be a live connection this panel opened");
    return connection;
  }

  /** The manifest's declaration of an account with live hosts; INVALID_PARAMS otherwise. */
  private declared(subject: AccountSubject, account: string): ModuleAccount {
    const declaration = this.options.manifest(subject)?.accounts?.find((item) => item.id === account);
    if (!declaration) throw new HostError("INVALID_PARAMS", `this module has no account "${account}" in its manifest`);
    if (isApiKeyAccount(declaration) || (accountService(declaration.service)?.liveHosts.length ?? 0) === 0) {
      throw new HostError("INVALID_PARAMS", `the ${account} account has no live connections`);
    }
    return declaration;
  }

  /**
   * A live address as CA8 takes it: `wss`, one of the service's live hosts, the standard port, no user name, password or
   * `#`. PERMISSION_DENIED otherwise (INVALID_PARAMS for what isn't an address).
   */
  private checkUrl(declaration: ModuleAccount, raw: string): URL {
    let url: URL;
    try {
      if (raw.length > MAX_URL) throw new Error("too long");
      url = new URL(raw);
    } catch {
      throw new HostError("INVALID_PARAMS", "params.url must be a wss address");
    }
    const host = url.hostname.toLowerCase();
    const test = this.options.testHosts?.has(host) === true;
    const deny = (why: string) => new HostError("PERMISSION_DENIED", why);
    if (url.protocol !== "wss:" && !(test && url.protocol === "ws:")) throw deny("a live connection only uses wss addresses");
    if (url.username || url.password) throw deny("a live address cannot carry a user name or password");
    if (url.hash || raw.includes("#")) throw deny("a live address has no #");
    const hosts = isApiKeyAccount(declaration) ? [] : (accountService(declaration.service)?.liveHosts ?? []);
    if (!hosts.includes(host)) throw deny(`the ${declaration.id} account's live connections only go to ${hosts.join(", ")}, not ${host}`);
    if (url.port && !test) throw deny("a live connection only uses the standard port");
    return url;
  }

  /** The account as it is now, if the user is signed in to it; PERMISSION_DENIED otherwise. */
  private async signedInView(subject: AccountSubject, declaration: ModuleAccount): Promise<AccountView> {
    const [view] = await this.options.accounts.list(subject, [declaration]);
    if (!signedIn(view)) throw new HostError("PERMISSION_DENIED", `the user isn't signed in to the ${declaration.id} account`);
    return view;
  }
}
