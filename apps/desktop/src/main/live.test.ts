import type { ModuleManifest } from "@tavora/module-schema";
import { checkLiveText, LIMITS, type LiveCloseReason } from "@tavora/sdk/protocol";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Accounts, type AccountSubject } from "./accounts";
import type { AccountsData } from "./accounts-store";
import { LiveConnections, type LiveListener } from "./live";
import type { LiveSocketEvents } from "./live-socket";

// Live connections (PR 6, CA8): who may open what, sharing by key, the limits, and when each closes. The sockets are
// fakes handed in through `connect` (live-socket.test.ts tests the wire and the DNS check); the accounts are the real
// core (accounts.ts) over stored sign-ins whose tokens are marked SECRET, so one reaching a socket shows up.

const CLIENT = "abcdefghij0123456789abcdef";
const SUITE: AccountSubject = { owner: "official", moduleId: "wellbrained.streamsuite" };
/** Another publisher's copy under the same id (CA10). */
const OTHER: AccountSubject = { owner: "a1b2c3d4e5f60718", moduleId: "wellbrained.streamsuite" };
const URL_WS = "wss://eventsub.wss.twitch.tv/ws";

const MANIFEST = {
  id: "wellbrained.streamsuite",
  name: "Stream Suite",
  accounts: [
    { id: "twitch", service: "twitch", clientId: CLIENT, scopes: ["user:read:chat"] },
    { id: "alt", service: "twitch", clientId: CLIENT, scopes: ["user:read:chat"] },
    { id: "faceit", kind: "api-key", name: "FACEIT", hosts: ["open.faceit.com"], key: { header: "X-Api-Key" } },
  ],
} as unknown as ModuleManifest;

const NOW = 1_000_000_000;
const signIn = (userId: string) => ({ kind: "oauth" as const, service: "twitch", clientId: CLIENT, userId, name: `user_${userId}`, scopes: ["user:read:chat"], accessToken: "ACCESS-SECRET", refreshToken: "REFRESH-SECRET", expiresAt: NOW + 4 * 3_600_000, signedInAt: "2026-12-05T10:00:00.000Z" });
// "twitch" is signed in, "alt" is not.
const DATA: AccountsData = {
  accounts: { official: { "wellbrained.streamsuite": { twitch: signIn("141981764"), faceit: { kind: "api-key", key: "FACEIT-KEY-SECRET", signedInAt: "2026-12-05T10:00:00.000Z" } } } },
  forgets: [],
  revokeLater: [],
};

interface FakeSocket {
  url: string;
  events: LiveSocketEvents;
  sent: string[];
  closed: boolean;
  send(text: string): void;
  close(): void;
}

function setup(options: { hello?: string; fail?: Error } = {}) {
  const fetch = vi.fn(async () => new Response("{}", { status: 404 }));
  let now = NOW;
  let live!: LiveConnections;
  const accounts = new Accounts({
    load: async () => structuredClone(DATA),
    save: async () => undefined,
    fetch: fetch as unknown as typeof globalThis.fetch,
    now: () => NOW,
    // As host.ts: a change of a module's accounts reaches its live connections.
    onChange: (subject) => void live.changed(subject),
  });
  const authorize = vi.spyOn(accounts, "authorize");
  const sockets: FakeSocket[] = [];
  const connect = vi.fn(async (url: URL, events: LiveSocketEvents) => {
    if (options.fail) throw options.fail;
    const socket: FakeSocket = {
      url: url.href,
      events,
      sent: [],
      closed: false,
      send(text) {
        this.sent.push(text);
      },
      close() {
        this.closed = true;
      },
    };
    sockets.push(socket);
    // What the service sends at once (Twitch's welcome) comes before the socket is handed over.
    if (options.hello) events.message(options.hello);
    return socket;
  });
  live = new LiveConnections({
    manifest: (subject) => (subject.owner === SUITE.owner && subject.moduleId === SUITE.moduleId ? MANIFEST : null),
    accounts,
    connect,
    now: () => now,
  });
  return { live, accounts, authorize, connect, sockets, tick: (ms: number) => (now += ms), fetch };
}

/** A panel listening: what it heard, by its id. */
function panel() {
  const messages: { id: string; text: string; dropped: number }[] = [];
  const closed: { id: string; reason: LiveCloseReason; dropped: number }[] = [];
  const listener: LiveListener = {
    message: (id, text, dropped) => void messages.push({ id, text, dropped }),
    closed: (id, reason, dropped) => void closed.push({ id, reason, dropped }),
  };
  return { listener, messages, closed };
}

afterEach(() => vi.useRealTimers());

describe("live.open refuses (CA8)", () => {
  it.each([
    ["a host outside the preset", "wss://evil.example.com/ws"],
    ["the preset's API host", "wss://api.twitch.tv/ws"],
    ["a look-alike host", "wss://eventsub.wss.twitch.tv.evil.example/ws"],
    ["plain ws", "ws://eventsub.wss.twitch.tv/ws"],
    ["https", "https://eventsub.wss.twitch.tv/ws"],
    ["another port", "wss://eventsub.wss.twitch.tv:8443/ws"],
    ["a user name and password", "wss://nik:pw@eventsub.wss.twitch.tv/ws"],
    ["a user name", "wss://nik@eventsub.wss.twitch.tv/ws"],
    ["a #", "wss://eventsub.wss.twitch.tv/ws#x"],
  ])("%s, before connecting", async (_what, url) => {
    const { live, connect } = setup();
    await expect(live.of(SUITE).open("twitch", url, "events", panel().listener)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(connect).not.toHaveBeenCalled();
  });

  it("what isn't an address", async () => {
    const { live, connect } = setup();
    await expect(live.of(SUITE).open("twitch", "eventsub.wss.twitch.tv", "events", panel().listener)).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    await expect(live.of(SUITE).open("twitch", `wss://eventsub.wss.twitch.tv/${"a".repeat(2100)}`, "events", panel().listener)).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    expect(connect).not.toHaveBeenCalled();
  });

  it("an account the manifest doesn't declare, and an API key, which has no live hosts", async () => {
    const { live, connect } = setup();
    await expect(live.of(SUITE).open("youtube", URL_WS, "events", panel().listener)).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    await expect(live.of(SUITE).open("faceit", "wss://open.faceit.com/ws", "events", panel().listener)).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    expect(connect).not.toHaveBeenCalled();
  });

  it("an account the user isn't signed in to", async () => {
    const { live, connect } = setup();
    await expect(live.of(SUITE).open("alt", URL_WS, "events", panel().listener)).rejects.toMatchObject({ code: "PERMISSION_DENIED", message: expect.stringContaining("isn't signed in") });
    expect(connect).not.toHaveBeenCalled();
  });

  it("the address on the preset's host is taken in any case of letters", async () => {
    const { live, connect } = setup();
    await live.of(SUITE).open("twitch", "wss://EventSub.WSS.Twitch.tv/ws?keepalive_timeout_seconds=30", "events", panel().listener);
    expect(connect.mock.calls[0]![0].href).toBe("wss://eventsub.wss.twitch.tv/ws?keepalive_timeout_seconds=30");
  });

  it("passes on what the socket couldn't do, and holds nothing after", async () => {
    const { live } = setup({ fail: Object.assign(new Error("private"), { code: "PERMISSION_DENIED" }) });
    await expect(live.of(SUITE).open("twitch", URL_WS, "events", panel().listener)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(live.size).toBe(0);
  });
});

describe("the sign-in and the socket (CA8)", () => {
  it("never puts the sign-in on the socket or uses it to open one", async () => {
    const { live, authorize, connect, sockets } = setup();
    const id = await live.of(SUITE).open("twitch", URL_WS, "events", panel().listener);
    live.of(SUITE).send(id, '{"type":"PING"}');
    expect(authorize).not.toHaveBeenCalled();
    // The socket gets the address and the module's own text, nothing else.
    expect(connect.mock.calls[0]!.length).toBe(2);
    expect(JSON.stringify({ url: sockets[0]!.url, sent: sockets[0]!.sent })).not.toMatch(/SECRET/);
    expect(sockets[0]!.sent).toEqual(['{"type":"PING"}']);
  });

  it("caps what a module sends at 1 MB", () => {
    expect(checkLiveText("x".repeat(LIMITS.maxLiveMessageBytes))).toMatchObject({ ok: true });
    expect(checkLiveText("x".repeat(LIMITS.maxLiveMessageBytes + 1))).toMatchObject({ ok: false, code: "QUOTA_EXCEEDED" });
    // Counted as UTF-8: three bytes each.
    expect(checkLiveText("€".repeat(Math.floor(LIMITS.maxLiveMessageBytes / 3) + 1))).toMatchObject({ ok: false, code: "QUOTA_EXCEEDED" });
    expect(checkLiveText(42)).toMatchObject({ ok: false, code: "INVALID_PARAMS" });
  });
});

describe("sharing by key", () => {
  it("gives every panel that opens the same account and key the same connection, and each hears every message", async () => {
    const { live, connect, sockets } = setup({ hello: "welcome" });
    const first = panel();
    const second = panel();
    // Two panels, in two workspaces: the same module and owner.
    const a = await live.of(SUITE).open("twitch", URL_WS, "events", first.listener);
    const b = await live.of(SUITE).open("twitch", "wss://eventsub.wss.twitch.tv/other", "events", second.listener);
    expect(a).not.toBe(b);
    expect(connect).toHaveBeenCalledTimes(1);
    // What came first (the welcome) reached the panel that opened it.
    expect(first.messages).toEqual([{ id: a, text: "welcome", dropped: 0 }]);
    sockets[0]!.events.message("notification");
    expect(first.messages.at(-1)).toEqual({ id: a, text: "notification", dropped: 0 });
    expect(second.messages).toEqual([{ id: b, text: "notification", dropped: 0 }]);
    // Either may send on it.
    live.of(SUITE).send(b, "from b");
    expect(sockets[0]!.sent).toEqual(["from b"]);
  });

  it("opens one per key, at most 3 per account, and refuses one more with QUOTA_EXCEEDED", async () => {
    const { live, connect } = setup();
    const panelLive = live.of(SUITE);
    for (const key of ["one", "two", "three"]) await panelLive.open("twitch", URL_WS, key, panel().listener);
    expect(connect).toHaveBeenCalledTimes(3);
    await expect(panelLive.open("twitch", URL_WS, "four", panel().listener)).rejects.toMatchObject({ code: "QUOTA_EXCEEDED", message: expect.stringContaining("at most 3") });
    // Joining one that is open still works.
    await expect(panelLive.open("twitch", URL_WS, "two", panel().listener)).resolves.toEqual(expect.any(String));
    expect(connect).toHaveBeenCalledTimes(3);
  });

  it("lets one nobody listens to make room for a new key", async () => {
    vi.useFakeTimers();
    const { live, sockets } = setup();
    const panelLive = live.of(SUITE);
    const ids = [];
    for (const key of ["one", "two", "three"]) ids.push(await panelLive.open("twitch", URL_WS, key, panel().listener));
    panelLive.close(ids[0]!);
    await panelLive.open("twitch", URL_WS, "four", panel().listener);
    expect(sockets[0]!.closed).toBe(true);
    expect(live.size).toBe(3);
  });
});

describe("the rate and the size", () => {
  it("passes on at most 100 messages a second and tells each listener how many it dropped, with its next one", async () => {
    const { live, sockets, tick } = setup();
    const heard = panel();
    const id = await live.of(SUITE).open("twitch", URL_WS, "events", heard.listener);
    for (let index = 0; index < 150; index++) sockets[0]!.events.message(`m${index}`);
    expect(heard.messages).toHaveLength(LIMITS.maxLiveMessagesPerSecond);
    expect(heard.messages.every((message) => message.dropped === 0)).toBe(true);
    tick(1000);
    sockets[0]!.events.message("after");
    expect(heard.messages.at(-1)).toEqual({ id, text: "after", dropped: 50 });
    sockets[0]!.events.message("next");
    expect(heard.messages.at(-1)).toEqual({ id, text: "next", dropped: 0 });
  });

  it("counts what was dropped in the close, when no message came after", async () => {
    const { live, sockets } = setup();
    const heard = panel();
    const id = await live.of(SUITE).open("twitch", URL_WS, "events", heard.listener);
    for (let index = 0; index < 103; index++) sockets[0]!.events.message("x");
    // A message over 1 MB closes it on the wire (live-socket.test.ts): `limit`.
    sockets[0]!.events.closed("limit");
    expect(heard.closed).toEqual([{ id, reason: "limit", dropped: 3 }]);
    expect(live.size).toBe(0);
  });
});

describe("closing", () => {
  it("closes 30 seconds after the last panel stopped listening, and not while one comes back", async () => {
    vi.useFakeTimers();
    const { live, sockets, connect } = setup();
    const a = await live.of(SUITE).open("twitch", URL_WS, "events", panel().listener);
    const b = await live.of(SUITE).open("twitch", URL_WS, "events", panel().listener);
    live.of(SUITE).close(a);
    vi.advanceTimersByTime(LIMITS.liveLingerMs * 2);
    expect(sockets[0]!.closed).toBe(false);
    live.of(SUITE).close(b);
    vi.advanceTimersByTime(LIMITS.liveLingerMs - 1);
    expect(sockets[0]!.closed).toBe(false);
    // A reload opens it again in time: the same connection, and the wait starts over once it goes again.
    const c = await live.of(SUITE).open("twitch", URL_WS, "events", panel().listener);
    expect(connect).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(LIMITS.liveLingerMs * 2);
    expect(sockets[0]!.closed).toBe(false);
    live.of(SUITE).close(c);
    vi.advanceTimersByTime(LIMITS.liveLingerMs);
    expect(sockets[0]!.closed).toBe(true);
    expect(live.size).toBe(0);
  });

  it("closes at once on sign-out, with `signed-out`, and opens no more", async () => {
    const { live, accounts, sockets } = setup();
    const heard = panel();
    const id = await live.of(SUITE).open("twitch", URL_WS, "events", heard.listener);
    await accounts.signOut(SUITE, "twitch");
    await vi.waitFor(() => expect(heard.closed).toEqual([{ id, reason: "signed-out", dropped: 0 }]));
    expect(sockets[0]!.closed).toBe(true);
    expect(() => live.of(SUITE).send(id, "late")).toThrowError(expect.objectContaining({ code: "INVALID_PARAMS" }));
    await expect(live.of(SUITE).open("twitch", URL_WS, "events", panel().listener)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("doesn't open on a sign-in check that a sign-out overtook", async () => {
    const { live, accounts, connect } = setup();
    const list = accounts.list.bind(accounts);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    // The first check reads "signed in", but answers only after the sign-out was looked at.
    vi.spyOn(accounts, "list").mockImplementationOnce(async (...args) => {
      const stale = await list(...args);
      await gate;
      return stale;
    });
    const opening = live.of(SUITE).open("twitch", URL_WS, "events", panel().listener);
    await vi.waitFor(() => expect(accounts.list).toHaveBeenCalled());
    await accounts.signOut(SUITE, "twitch");
    release();
    await expect(opening).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(connect).not.toHaveBeenCalled();
    expect(live.size).toBe(0);
  });

  it("closes at once when the module is removed, with `signed-out`", async () => {
    const { live, sockets } = setup();
    const heard = panel();
    const id = await live.of(SUITE).open("twitch", URL_WS, "events", heard.listener);
    live.removeModule(SUITE);
    expect(heard.closed).toEqual([{ id, reason: "signed-out", dropped: 0 }]);
    expect(sockets[0]!.closed).toBe(true);
  });

  it("closes when the service ended the sign-in, or the user signed in as someone else", async () => {
    for (const change of ["ended", "someone-else"] as const) {
      const { live, accounts, sockets } = setup();
      const heard = panel();
      await live.of(SUITE).open("twitch", URL_WS, "events", heard.listener);
      const data = (accounts as unknown as { data: AccountsData }).data;
      const stored = data.accounts.official!["wellbrained.streamsuite"]!.twitch as ReturnType<typeof signIn>;
      if (change === "ended") Object.assign(stored, { ended: true });
      else Object.assign(stored, { userId: "222", name: "someone_else" });
      await live.changed(SUITE);
      expect(heard.closed.map((item) => item.reason), change).toEqual(["signed-out"]);
      expect(sockets[0]!.closed, change).toBe(true);
    }
  });

  it("keeps it while the account just changes its permissions", async () => {
    const { live, sockets } = setup();
    const heard = panel();
    await live.of(SUITE).open("twitch", URL_WS, "events", heard.listener);
    await live.changed(SUITE);
    expect(heard.closed).toEqual([]);
    expect(sockets[0]!.closed).toBe(false);
  });

  it("tells each listener when the service closed it or the connection broke, and never opens it again by itself", async () => {
    for (const reason of ["server", "offline"] as const) {
      const { live, sockets, connect } = setup();
      const heard = panel();
      const id = await live.of(SUITE).open("twitch", URL_WS, "events", heard.listener);
      sockets[0]!.events.closed(reason);
      expect(heard.closed).toEqual([{ id, reason, dropped: 0 }]);
      expect(connect).toHaveBeenCalledTimes(1);
      expect(live.size).toBe(0);
    }
  });
});

describe("reconnect (Twitch's session_reconnect)", () => {
  const RECONNECT = "wss://eventsub.wss.twitch.tv/ws?id=reconnect-123";

  it("moves the connection to the new address for every listener, counted once against the limit", async () => {
    vi.useFakeTimers();
    const { live, sockets, connect } = setup();
    const first = panel();
    const second = panel();
    const a = await live.of(SUITE).open("twitch", URL_WS, "events", first.listener);
    const b = await live.of(SUITE).open("twitch", URL_WS, "events", second.listener);
    await live.of(SUITE).open("twitch", URL_WS, "chat", panel().listener);
    await live.of(SUITE).open("twitch", URL_WS, "mod", panel().listener);
    await live.of(SUITE).reconnect(a, RECONNECT);
    // The other panel asking for the same address joins the move, it doesn't start another.
    await live.of(SUITE).reconnect(b, RECONNECT);
    expect(connect).toHaveBeenCalledTimes(4);
    expect(sockets[3]!.url).toBe(RECONNECT);
    // Both hear the new socket, and send on it.
    sockets[3]!.events.message("welcome again");
    expect(first.messages.at(-1)).toEqual({ id: a, text: "welcome again", dropped: 0 });
    expect(second.messages.at(-1)).toEqual({ id: b, text: "welcome again", dropped: 0 });
    live.of(SUITE).send(b, "hi");
    expect(sockets[3]!.sent).toEqual(["hi"]);
    // Still three for the account: a fourth key is refused.
    await expect(live.of(SUITE).open("twitch", URL_WS, "four", panel().listener)).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
    // The service closes the old one, as Twitch does: nobody is told.
    sockets[0]!.events.closed("server");
    expect(first.closed).toEqual([]);
    expect(second.closed).toEqual([]);
    expect(live.size).toBe(3);
  });

  it("lets the old socket go after a while when the service doesn't", async () => {
    vi.useFakeTimers();
    const { live, sockets } = setup();
    const heard = panel();
    const id = await live.of(SUITE).open("twitch", URL_WS, "events", heard.listener);
    await live.of(SUITE).reconnect(id, RECONNECT);
    // Until then, what the old one still says is passed on too.
    sockets[0]!.events.message("last on the old one");
    expect(heard.messages.at(-1)?.text).toBe("last on the old one");
    vi.advanceTimersByTime(LIMITS.liveLingerMs);
    expect(sockets[0]!.closed).toBe(true);
    expect(sockets[1]!.closed).toBe(false);
    expect(heard.closed).toEqual([]);
  });

  it("takes only an address on the same rules", async () => {
    const { live, connect } = setup();
    const id = await live.of(SUITE).open("twitch", URL_WS, "events", panel().listener);
    await expect(live.of(SUITE).reconnect(id, "wss://evil.example.com/ws?id=1")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(live.of(SUITE).reconnect(id, "ws://eventsub.wss.twitch.tv/ws?id=1")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(connect).toHaveBeenCalledTimes(1);
  });
});

describe("another owner (CA10)", () => {
  it("gets nothing: no account, no connection of the module's, and its removal closes none of them", async () => {
    const { live, connect, sockets } = setup();
    const heard = panel();
    const id = await live.of(SUITE).open("twitch", URL_WS, "events", heard.listener);
    await expect(live.of(OTHER).open("twitch", URL_WS, "events", panel().listener)).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    expect(() => live.of(OTHER).send(id, "hijack")).toThrowError(expect.objectContaining({ code: "INVALID_PARAMS" }));
    await expect(live.of(OTHER).reconnect(id, URL_WS)).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    live.of(OTHER).close(id);
    live.removeModule(OTHER);
    await live.changed(OTHER);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(sockets[0]!.sent).toEqual([]);
    expect(sockets[0]!.closed).toBe(false);
    sockets[0]!.events.message("still mine");
    expect(heard.messages.at(-1)?.text).toBe("still mine");
  });
});
