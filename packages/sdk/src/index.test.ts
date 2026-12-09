import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNTS_TAVORA, LIVE_TAVORA, HELLO_MESSAGE, ITEM_CARD_TAVORA, LIMITS, OVERLAY_PICTURES_TAVORA, PORT_MESSAGE, PROTOCOL_VERSION } from "./protocol.js";

type Request = { v: number; id: number; method: string; params?: unknown };
type Responder = (request: Request) => { result: unknown } | { error: Record<string, unknown> } | undefined;

/**
 * A stand-in for the module window and the Tavora host: answers the hello
 * with a port and serves requests on it with `respond`.
 */
function fakeHost(respond: Responder, { answerHello = true } = {}) {
  const target = new EventTarget();
  const requests: Request[] = [];
  let hostPort: MessagePort | undefined;
  const fakeWindow = {
    location: { origin: "tavora-module://local.test.sdk" },
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    postMessage(data: { type?: string }) {
      if (data.type !== HELLO_MESSAGE || !answerHello) return;
      const channel = new MessageChannel();
      hostPort = channel.port1;
      hostPort.onmessage = (event: MessageEvent<Request>) => {
        requests.push(event.data);
        const answer = respond(event.data);
        if (answer) hostPort!.postMessage({ v: PROTOCOL_VERSION, id: event.data.id, ok: !("error" in answer), ...answer });
      };
      const message = new MessageEvent("message", { data: { type: PORT_MESSAGE }, ports: [channel.port2] });
      Object.defineProperty(message, "source", { value: fakeWindow });
      queueMicrotask(() => target.dispatchEvent(message));
    },
  };
  vi.stubGlobal("window", fakeWindow);
  return {
    requests,
    /** Whether the module's side let go of the port (the host's end then sees it close). */
    closed: () => new Promise<boolean>((resolve) => {
      hostPort!.addEventListener("close", () => resolve(true));
      setTimeout(() => resolve(false), 200);
    }),
    emit: (event: string, data: unknown) => hostPort!.postMessage({ v: PROTOCOL_VERSION, event, data }),
    raw: (message: unknown) => hostPort!.postMessage(message),
    close: () => hostPort?.close(),
  };
}

const handshake = {
  protocol: 1,
  host: { name: "tavora-desktop", version: "0.0.0" },
  module: { id: "local.test.sdk", version: "1.0.0" },
  capabilities: [],
};

const standard: Responder = ({ method, params }) => {
  if (method === "bridge.handshake") return { result: handshake };
  if (method === "storage.get") return { result: (params as { key: string }).key === "count" ? 3 : null };
  if (method === "documents.put") return { error: { code: "CONFLICT", message: "stale", revision: 7 } };
  return { error: { code: "UNKNOWN_METHOD", message: `unknown ${method}` } };
};

let sdk: typeof import("./index.js");
let hosts: ReturnType<typeof fakeHost>[] = [];

beforeEach(async () => {
  vi.resetModules();
  sdk = await import("./index.js");
});

afterEach(() => {
  hosts.forEach((host) => host.close());
  hosts = [];
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("connect", () => {
  it("reports current suspension to late listeners without replaying it after resume", async () => {
    const host = fakeHost(standard);
    hosts.push(host);
    const tavora = await sdk.connect();
    host.emit("lifecycle.suspend", null);
    await tavora.storage.get("count"); // ordered port barrier
    const suspended = vi.fn();
    tavora.lifecycle.onSuspend(suspended);
    expect(suspended).toHaveBeenCalledOnce();
    host.emit("lifecycle.resume", null);
    await tavora.storage.get("count");
    const late = vi.fn();
    tavora.lifecycle.onSuspend(late);
    expect(late).not.toHaveBeenCalled();
  });

  it("tells onBehindChange about the window going behind the game and back, and a late listener about a window that is behind", async () => {
    const host = fakeHost(standard);
    hosts.push(host);
    const tavora = await sdk.connect();
    const seen: boolean[] = [];
    tavora.lifecycle.onBehindChange((behind) => seen.push(behind));
    host.emit("lifecycle.behind", { behind: true });
    await tavora.storage.get("count"); // ordered port barrier
    host.emit("lifecycle.behind", { behind: false });
    await tavora.storage.get("count");
    expect(seen).toEqual([true, false]);

    host.emit("lifecycle.behind", { behind: true });
    await tavora.storage.get("count");
    const late = vi.fn();
    tavora.lifecycle.onBehindChange(late);
    expect(late).toHaveBeenCalledOnce();
    expect(late).toHaveBeenCalledWith(true);
    host.emit("lifecycle.behind", { behind: false });
    await tavora.storage.get("count");
    const after = vi.fn();
    tavora.lifecycle.onBehindChange(after);
    expect(after).not.toHaveBeenCalled();
  });

  it("performs the handshake first and reports what the host sent", async () => {
    const host = fakeHost(standard);
    hosts.push(host);
    const tavora = await sdk.connect();
    expect(tavora.host).toEqual(handshake);
    expect(host.requests[0]).toEqual({
      v: 1,
      id: 1,
      method: "bridge.handshake",
      params: { protocol: 1, sdkVersion: sdk.SDK_VERSION },
    });
    expect(await tavora.storage.get("count")).toBe(3);
  });

  it("returns the same connection when called again", async () => {
    hosts.push(fakeHost(standard));
    const [a, b] = await Promise.all([sdk.connect(), sdk.connect()]);
    expect(a).toBe(b);
    expect(await sdk.connect()).toBe(a);
  });

  it("rejects with INCOMPATIBLE when the host does not speak this protocol", async () => {
    hosts.push(
      fakeHost(({ method }) =>
        method === "bridge.handshake"
          ? { error: { code: "INCOMPATIBLE", message: "nope", supported: [2] } }
          : undefined,
      ),
    );
    await expect(sdk.connect()).rejects.toMatchObject({ name: "TavoraError", code: "INCOMPATIBLE" });
  });

  it("lets go of the port when the handshake fails", async () => {
    const host = fakeHost(({ method }) => (method === "bridge.handshake" ? { error: { code: "INCOMPATIBLE", message: "nope" } } : undefined));
    hosts.push(host);
    await expect(sdk.connect()).rejects.toMatchObject({ code: "INCOMPATIBLE" });
    expect(await host.closed()).toBe(true);
  });

  it("rejects with HOST_UNAVAILABLE outside Tavora, and can be retried", async () => {
    hosts.push(fakeHost(standard, { answerHello: false }));
    await expect(sdk.connect({ connectTimeoutMs: 20 })).rejects.toMatchObject({ code: "HOST_UNAVAILABLE" });
    vi.unstubAllGlobals();
    hosts.push(fakeHost(standard));
    await expect(sdk.connect()).resolves.toBeDefined();
  });
});

describe("requests", () => {
  it("rejects at once, without a pending call, when the request can't be sent", async () => {
    vi.useFakeTimers();
    hosts.push(fakeHost(standard));
    const connecting = sdk.connect();
    await vi.advanceTimersByTimeAsync(10);
    const tavora = await connecting;
    // A function can't be copied to the host, so postMessage throws.
    const error = await tavora.storage.set("k", (() => 1) as unknown as never).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(sdk.TavoraError);
    expect(error).toMatchObject({ code: "INTERNAL" });
    expect((error as Error).message).toMatch(/could not be sent/);
    // No timer is left waiting for an answer that will never come.
    expect(vi.getTimerCount()).toBe(0);
  });

  it("turns host errors into TavoraError with their details", async () => {
    hosts.push(fakeHost(standard));
    const tavora = await sdk.connect();
    const error = await tavora.documents.put({ id: "a", title: "A", data: 1, ifRevision: 2 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(sdk.TavoraError);
    expect(error).toMatchObject({ code: "CONFLICT", revision: 7, message: "stale" });
  });

  it("times out requests the host never answers", async () => {
    hosts.push(fakeHost((request) => (request.method === "bridge.handshake" ? { result: handshake } : undefined)));
    const tavora = await sdk.connect({ requestTimeoutMs: 20 });
    await expect(tavora.workspace.getCurrent()).rejects.toMatchObject({ code: "TIMEOUT" });
  });

  it("sends network.fetch with the address and options, and waits longer than for other calls", async () => {
    const answer = { status: 200, url: "https://api.example.com/v1", headers: {}, body: "{}" };
    let reply: (() => void) | undefined;
    const host = fakeHost((request) => {
      if (request.method === "bridge.handshake") return { result: handshake };
      reply = () => host.raw({ v: PROTOCOL_VERSION, id: request.id, ok: true, result: answer });
      return undefined;
    });
    hosts.push(host);
    // The handshake runs on real time with plenty of room; only the wait for the fetch's answer runs on a fake clock.
    const tavora = await sdk.connect({ requestTimeoutMs: 5000 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const pending = tavora.network.fetch("https://api.example.com/v1", { method: "POST", body: "{}", responseType: "text" });
      await vi.waitFor(() => expect(reply).toBeDefined());
      // Past the ordinary request timeout, a network request is still waiting for its answer.
      await vi.advanceTimersByTimeAsync(6000);
      reply!();
      await expect(pending).resolves.toEqual(answer);
    } finally {
      vi.useRealTimers();
    }
    expect(host.requests.at(-1)).toMatchObject({ method: "network.fetch", params: { url: "https://api.example.com/v1", method: "POST", body: "{}", responseType: "text" } });
  });

  it("holds a burst of network.fetch back to Tavora's limit, so all 20 succeed in order", async () => {
    let running = 0;
    let most = 0;
    const host = fakeHost((request) => {
      if (request.method === "bridge.handshake") return { result: handshake };
      if (running >= 6) return { error: { code: "BAD_REQUEST", message: "at most 6 network requests at once" } };
      running++;
      most = Math.max(most, running);
      const { url } = request.params as { url: string };
      setTimeout(() => {
        running--;
        host.raw({ v: PROTOCOL_VERSION, id: request.id, ok: true, result: { status: 200, url, headers: {}, body: url } });
      }, 5);
      return undefined;
    });
    hosts.push(host);
    const tavora = await sdk.connect();
    const urls = Array.from({ length: 20 }, (_, i) => `https://api.example.com/${i}`);
    const answers = await Promise.all(urls.map((url, i) => tavora.network.fetch(url, i === 3 ? { signal: new AbortController().signal } : {})));
    expect(answers.map((answer) => answer.body)).toEqual(urls);
    const sent = host.requests.filter((request) => request.method === "network.fetch");
    expect(sent.map((request) => (request.params as { url: string }).url)).toEqual(urls);
    // The signal stays in the page: it can't be sent, and Tavora doesn't take it.
    expect(sent[3]!.params).toEqual({ url: urls[3] });
    expect(most).toBe(6);
  });

  it("sends the accounts calls with their params, and network.fetch with an account", async () => {
    const twitch = { id: "twitch", service: "twitch", kind: "oauth", status: "signed-in", name: "nik_streams", userId: "1", scopes: ["user:read:chat"], can: ["read chat messages"] };
    const host = fakeHost(({ method }) => {
      if (method === "bridge.handshake") return { result: { ...handshake, host: { ...handshake.host, version: ACCOUNTS_TAVORA } } };
      if (method === "accounts.list") return { result: [twitch] };
      if (method === "accounts.signIn") return { result: twitch };
      if (method === "accounts.signOut") return { result: true };
      if (method === "accounts.forgotten") return { result: null };
      if (method === "network.fetch") return { result: { status: 200, url: "https://api.twitch.tv/helix/users", headers: {}, body: "{}" } };
      return { error: { code: "UNKNOWN_METHOD", message: method } };
    });
    hosts.push(host);
    const tavora = await sdk.connect();
    expect(tavora.supports("accounts.list")).toBe(true);
    expect(await tavora.accounts.list()).toEqual([twitch]);
    expect(await tavora.accounts.signIn("twitch", { scopes: ["user:read:chat"] })).toEqual(twitch);
    expect(host.requests.at(-1)).toMatchObject({ method: "accounts.signIn", params: { account: "twitch", scopes: ["user:read:chat"] } });
    await tavora.accounts.signIn("twitch");
    expect(host.requests.at(-1)!.params).toEqual({ account: "twitch" });
    expect(await tavora.accounts.signOut("twitch")).toBe(true);
    expect(host.requests.at(-1)).toMatchObject({ method: "accounts.signOut", params: { account: "twitch" } });
    await tavora.accounts.forgotten("f1");
    expect(host.requests.at(-1)).toMatchObject({ method: "accounts.forgotten", params: { id: "f1" } });
    await tavora.network.fetch("https://api.twitch.tv/helix/users", { account: "twitch" });
    expect(host.requests.at(-1)).toMatchObject({ method: "network.fetch", params: { url: "https://api.twitch.tv/helix/users", account: "twitch" } });
    const changed = vi.fn();
    tavora.accounts.onChange(changed);
    host.emit("accounts.changed", { accounts: [twitch] });
    await tavora.accounts.list();
    expect(changed).toHaveBeenCalledWith([twitch]);
  });

  it("replays the open forget requests to each new listener, then each new one once", async () => {
    const open = [{ id: "f1", account: "twitch", userId: "1", at: "2026-12-05T10:00:00.000Z" }];
    const host = fakeHost(({ method }) => {
      if (method === "bridge.handshake") return { result: { ...handshake, host: { ...handshake.host, version: ACCOUNTS_TAVORA } } };
      if (method === "accounts.forgets") return { result: open };
      if (method === "accounts.list") return { result: [] };
      return { error: { code: "UNKNOWN_METHOD", message: method } };
    });
    hosts.push(host);
    const tavora = await sdk.connect();
    const first = vi.fn();
    tavora.accounts.onForget(first);
    // Arrives before the replay is answered: delivered once all the same.
    host.emit("accounts.forget", open[0]);
    await tavora.accounts.list();
    await tavora.accounts.list();
    expect(first.mock.calls).toEqual([[open[0]]]);
    host.emit("accounts.forget", { id: "f2", account: "twitch", userId: "1", at: "2026-12-05T11:00:00.000Z" });
    await tavora.accounts.list();
    expect(first.mock.calls.map(([request]) => request.id)).toEqual(["f1", "f2"]);
    // A listener that starts later hears the open ones too.
    const second = vi.fn();
    const stop = tavora.accounts.onForget(second);
    await tavora.accounts.list();
    expect(second.mock.calls.map(([request]) => request.id)).toEqual(["f1"]);
    stop();
    host.emit("accounts.forget", { id: "f3", account: "twitch", userId: "1", at: "2026-12-05T12:00:00.000Z" });
    await tavora.accounts.list();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("refuses network.fetch with an account on a Tavora without accounts, sending nothing", async () => {
    const host = fakeHost(standard);
    hosts.push(host);
    const tavora = await sdk.connect();
    expect(tavora.supports("network.fetch.account")).toBe(false);
    await expect(tavora.network.fetch("https://api.twitch.tv/helix/users", { account: "twitch" })).rejects.toMatchObject({ code: "UNKNOWN_METHOD" });
    expect(host.requests.some((request) => request.method === "network.fetch")).toBe(false);
    // No replay asked of a Tavora that has none.
    tavora.accounts.onForget(() => undefined);
    await tavora.storage.get("count");
    expect(host.requests.some((request) => request.method === "accounts.forgets")).toBe(false);
  });

  it("opens a live connection: what comes before the answer and before onMessage is kept, and the close says why", async () => {
    let host!: ReturnType<typeof fakeHost>;
    host = fakeHost(({ method }) => {
      if (method === "bridge.handshake") return { result: { ...handshake, host: { ...handshake.host, version: LIVE_TAVORA } } };
      if (method === "live.open") {
        // Twitch's welcome can reach the page before the answer to live.open does.
        host.emit("live.message", { id: "l1", text: "welcome", dropped: 0 });
        return { result: { id: "l1" } };
      }
      if (method === "live.send" || method === "live.reconnect" || method === "live.close") return { result: null };
      return { error: { code: "UNKNOWN_METHOD", message: method } };
    });
    hosts.push(host);
    const tavora = await sdk.connect();
    expect(tavora.supports("live.open")).toBe(true);
    const connection = await tavora.live.open("twitch", "wss://eventsub.wss.twitch.tv/ws", { key: "events" });
    expect(host.requests.at(-1)).toMatchObject({ method: "live.open", params: { account: "twitch", url: "wss://eventsub.wss.twitch.tv/ws", key: "events" } });
    expect(connection).toMatchObject({ account: "twitch", key: "events", closed: null });
    host.emit("live.message", { id: "l1", text: "keepalive", dropped: 4 });
    // Another panel's id is none of this one's.
    host.emit("live.message", { id: "l2", text: "not mine", dropped: 0 });
    await connection.send("first");
    const heard: [string, number][] = [];
    connection.onMessage((text, { dropped }) => void heard.push([text, dropped]));
    expect(heard).toEqual([["welcome", 0], ["keepalive", 4]]);
    await connection.send("hello");
    expect(host.requests.at(-1)).toMatchObject({ method: "live.send", params: { id: "l1", text: "hello" } });
    await connection.reconnect("wss://eventsub.wss.twitch.tv/ws?id=2");
    expect(host.requests.at(-1)).toMatchObject({ method: "live.reconnect", params: { id: "l1", url: "wss://eventsub.wss.twitch.tv/ws?id=2" } });
    const closed = vi.fn();
    connection.onClose(closed);
    host.emit("live.closed", { id: "l1", reason: "signed-out", dropped: 1 });
    await connection.send("ping").catch(() => undefined);
    expect(closed).toHaveBeenCalledWith("signed-out", { dropped: 1 });
    expect(connection.closed).toBe("signed-out");
    // A listener that comes later hears it too, and nothing more is passed on.
    const late = vi.fn();
    connection.onClose(late);
    expect(late).toHaveBeenCalledWith("signed-out", { dropped: 1 });
    host.emit("live.message", { id: "l1", text: "after", dropped: 0 });
    await connection.send("ping").catch(() => undefined);
    expect(heard.map(([text]) => text)).not.toContain("after");
  });

  it("closes a live connection when the panel says so, hearing nothing after", async () => {
    const host = fakeHost(({ method }) => {
      if (method === "bridge.handshake") return { result: { ...handshake, host: { ...handshake.host, version: LIVE_TAVORA } } };
      if (method === "live.open") return { result: { id: "l1" } };
      return { result: null };
    });
    hosts.push(host);
    const tavora = await sdk.connect();
    const connection = await tavora.live.open("twitch", "wss://eventsub.wss.twitch.tv/ws", { key: "events" });
    const closed = vi.fn();
    connection.onClose(closed);
    await connection.close();
    expect(host.requests.at(-1)).toMatchObject({ method: "live.close", params: { id: "l1" } });
    expect(connection.closed).toBe("closed");
    host.emit("live.closed", { id: "l1", reason: "server", dropped: 0 });
    await connection.close();
    expect(closed).not.toHaveBeenCalled();
    expect(host.requests.filter((request) => request.method === "live.close")).toHaveLength(1);
  });

  it("refuses live.open on a Tavora without live connections, sending nothing", async () => {
    const old = fakeHost(standard);
    hosts.push(old);
    const older = await sdk.connect();
    expect(older.supports("live.open")).toBe(false);
    await expect(older.live.open("twitch", "wss://eventsub.wss.twitch.tv/ws", { key: "events" })).rejects.toMatchObject({ code: "UNKNOWN_METHOD" });
    expect(old.requests.some((request) => request.method === "live.open")).toBe(false);
  });

  it("sends a page URL without scripts or browser options", async () => {
    const answer = {status:200,url:"https://public.example/guide",title:"Guide",html:"<main>Guide</main>"};
    const host=fakeHost(request=>request.method==="bridge.handshake"?{result:handshake}:request.method==="network.readPage"?{result:answer}:undefined);
    hosts.push(host);const tavora=await sdk.connect();
    await expect(tavora.network.readPage(answer.url)).resolves.toEqual(answer);
    expect(host.requests.at(-1)).toMatchObject({method:"network.readPage",params:{url:answer.url}});
  });

  it("sends compareAndSet and the leaderboard calls with their params", async () => {
    const host = fakeHost((request) => (request.method === "bridge.handshake" ? { result: handshake } : { result: request.method.startsWith("storage.") ? true : null }));
    hosts.push(host);
    const tavora = await sdk.connect();
    await expect(tavora.storage.compareAndSet("run", null, 1)).resolves.toBe(true);
    await tavora.storage.app.compareAndSet("run", { n: 1 }, { n: 2 });
    await tavora.leaderboards.status();
    await tavora.leaderboards.show();
    await tavora.leaderboards.hide();
    // A result without a day gets the local day of its time: noon on 2026-10-28 is that day everywhere.
    const noon = new Date(2026, 9, 28, 12).getTime();
    await tavora.leaderboards.submit("daily", [{ id: "a", outcome: "won", at: 1, day: "2026-10-28" }, { id: "b", value: 83, at: noon }]);
    await tavora.leaderboards.top("daily", { day: "2026-10-28", limit: 5 });
    await tavora.leaderboards.top("fastest", { period: "week" });
    await tavora.leaderboards.mine();
    await tavora.leaderboards.mine({ day: "2026-10-28" });
    expect(host.requests.slice(1).map((request) => [request.method, request.params])).toEqual([
      ["storage.compareAndSet", { key: "run", expected: null, value: 1 }],
      ["storage.app.compareAndSet", { key: "run", expected: { n: 1 }, value: { n: 2 } }],
      ["leaderboards.status", undefined],
      ["leaderboards.show", undefined],
      ["leaderboards.hide", undefined],
      ["leaderboards.submit", { board: "daily", results: [{ id: "a", outcome: "won", at: 1, day: "2026-10-28" }, { id: "b", value: 83, at: noon, day: "2026-10-28" }] }],
      ["leaderboards.top", { board: "daily", day: "2026-10-28", limit: 5 }],
      ["leaderboards.top", { board: "fastest", period: "week" }],
      ["leaderboards.mine", {}],
      ["leaderboards.mine", { day: "2026-10-28" }],
    ]);
  });

  it("ignores messages for another protocol version", async () => {
    const host = fakeHost(standard);
    hosts.push(host);
    const tavora = await sdk.connect();
    const seen = vi.fn();
    tavora.ui.onThemeChange(seen);
    host.raw({ v: 0, event: "ui.theme", data: { mode: "old" } });
    host.raw("not an object");
    host.emit("ui.theme", { mode: "dark" });
    await vi.waitFor(() => expect(seen).toHaveBeenCalled());
    expect(seen.mock.calls).toEqual([[{ mode: "dark" }]]);
  });
});

describe("overlay pictures", () => {
  const ID = "0123456789abcdef0123456789abcdef";

  /** A Tavora of `version` whose page address answers the picture's POST with `answer`; the requests it got. */
  async function picturesHost(version: string, answer: () => Response) {
    const host = fakeHost((request) => (request.method === "bridge.handshake" ? { result: { ...handshake, host: { ...handshake.host, version } } } : { result: null }));
    hosts.push(host);
    const posts: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: URL, init: RequestInit) => (posts.push({ url: String(url), init }), answer())));
    (window as unknown as { location: { href: string } }).location.href = "tavora-module://local.test.sdk/index.html";
    return { host, posts, tavora: await sdk.connect() };
  }

  it("hands the bytes to the page's own address and gives back the id and size", async () => {
    const { posts, tavora } = await picturesHost(OVERLAY_PICTURES_TAVORA, () => Response.json({ id: ID, width: 28, height: 28 }, { status: 201 }));
    expect(tavora.supports("overlay.pictures")).toBe(true);
    await expect(tavora.overlay.pictures.put(new Uint8Array([1, 2, 3]))).resolves.toEqual({ id: ID, width: 28, height: 28 });
    await tavora.overlay.pictures.put(new Blob([new Uint8Array([4])]));
    await tavora.overlay.pictures.put(new Uint8Array([5, 6]).buffer);
    expect(posts.map((post) => [post.url, post.init.method])).toEqual(Array(3).fill(["tavora-module://local.test.sdk/_overlay-pictures/", "POST"]));
    expect(new Uint8Array(await (posts[0]!.init.body as Blob).arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("passes Tavora's refusal on", async () => {
    const { tavora } = await picturesHost(OVERLAY_PICTURES_TAVORA, () => Response.json({ error: { code: "INVALID_PARAMS", message: "only pictures" } }, { status: 415 }));
    await expect(tavora.overlay.pictures.put(new Uint8Array([1]))).rejects.toMatchObject({ code: "INVALID_PARAMS", message: "only pictures" });
  });

  it("refuses a picture over the limit, or that is no bytes, without sending it", async () => {
    const { posts, tavora } = await picturesHost(OVERLAY_PICTURES_TAVORA, () => Response.json({ id: ID, width: 1, height: 1 }));
    await expect(tavora.overlay.pictures.put(new Uint8Array(LIMITS.maxOverlayPictureBytes + 1))).rejects.toMatchObject({ code: "QUOTA_EXCEEDED" });
    await expect(tavora.overlay.pictures.put("picture" as unknown as Blob)).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    expect(posts).toEqual([]);
  });

  it("fails with UNKNOWN_METHOD on an older Tavora, sending nothing", async () => {
    const { host, posts, tavora } = await picturesHost("1.0.66", () => Response.json({ id: ID, width: 1, height: 1 }));
    expect(tavora.supports("overlay.pictures")).toBe(false);
    await expect(tavora.overlay.pictures.put(new Uint8Array([1]))).rejects.toMatchObject({ code: "UNKNOWN_METHOD" });
    expect(posts).toEqual([]);
    expect(host.requests.map((request) => request.method)).toEqual(["bridge.handshake"]);
  });

  it("sends delete and clear over the bridge", async () => {
    const { host, tavora } = await picturesHost(OVERLAY_PICTURES_TAVORA, () => Response.json({}));
    await tavora.overlay.pictures.delete(ID);
    await tavora.overlay.pictures.clear();
    expect(host.requests.slice(1)).toMatchObject([{ method: "overlay.deletePicture", params: { id: ID } }, { method: "overlay.clearPictures" }]);
  });

  it("gives an overlay page the relative address of a picture, and refuses what is no id", () => {
    expect(sdk.overlayPicture(ID)).toBe(`_pictures/${ID}`);
    for (const bad of ["", "../state", `${ID}/x`, ID.toUpperCase(), "javascript:alert(1)", 5 as unknown as string]) expect(() => sdk.overlayPicture(bad), String(bad)).toThrow(TypeError);
  });
});

describe("language", () => {
  it("asks the host and hears when it changes", async () => {
    const host = fakeHost((request) => (request.method === "ui.getLanguage" ? { result: "de" } : standard(request)));
    hosts.push(host);
    const tavora = await sdk.connect();
    expect(await tavora.ui.getLanguage()).toBe("de");
    const seen = vi.fn();
    tavora.ui.onLanguageChange(seen);
    host.emit("ui.language", "en");
    await vi.waitFor(() => expect(seen).toHaveBeenCalledWith("en"));
  });
});

describe("events", () => {
  it("asks the host for the workspace", async () => {
    const current = fakeHost(({ method }) => (method === "workspace.getCurrent" ? { result: { id: "local-notes", displayName: "Notes", kind: "personal" } } : standard({ v: 1, id: 0, method })));
    hosts.push(current);
    await expect((await sdk.connect()).workspace.getCurrent()).resolves.toEqual({ id: "local-notes", displayName: "Notes", kind: "personal" });
  });

  it("passes on the errors of workspace.getCurrent as they are", async () => {
    const host = fakeHost((request) => (request.method === "workspace.getCurrent" ? { error: { code: "INTERNAL", message: "broken" } } : standard(request)));
    hosts.push(host);
    await expect((await sdk.connect()).workspace.getCurrent()).rejects.toMatchObject({ code: "INTERNAL" });
  });

  it("delivers events to listeners until they unsubscribe", async () => {
    const host = fakeHost(standard);
    hosts.push(host);
    const tavora = await sdk.connect();
    const changes: unknown[] = [];
    const off = tavora.documents.onChange((change) => changes.push(change));
    const suspended = vi.fn();
    tavora.lifecycle.onSuspend(suspended);

    host.emit("documents.changed", { id: "a", revision: 2, deleted: false });
    host.emit("lifecycle.suspend", null);
    await vi.waitFor(() => expect(suspended).toHaveBeenCalled());
    off();
    host.emit("documents.changed", { id: "a", revision: 3, deleted: false });
    host.emit("lifecycle.suspend", null);
    await vi.waitFor(() => expect(suspended).toHaveBeenCalledTimes(2));
    expect(changes).toEqual([{ id: "a", revision: 2, deleted: false }]);
  });

  it("keeps other listeners running when one throws", async () => {
    const host = fakeHost(standard);
    hosts.push(host);
    const tavora = await sdk.connect();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const second = vi.fn();
    tavora.lifecycle.onResume(() => {
      throw new Error("boom");
    });
    tavora.lifecycle.onResume(second);
    host.emit("lifecycle.resume", null);
    await vi.waitFor(() => expect(second).toHaveBeenCalled());
    expect(error).toHaveBeenCalled();
  });
});

it("SDK_VERSION matches the package version", async () => {
  const { default: pkg } = await import("../package.json", { with: { type: "json" } });
  expect(sdk.SDK_VERSION).toBe(pkg.version);
});

it("marshals the shared tooltip lifecycle and close events",async()=>{
 const host=fakeHost(req=>req.method==="bridge.handshake"?{result:handshake}:{result:req.method==="ui.tooltip.show"?true:null});hosts.push(host);
 const api=await sdk.connect();const closed:string[]=[];const off=api.ui.tooltip.onClose(e=>closed.push(e.id));
 expect(await api.ui.tooltip.show({id:"item:1",at:{x:10,y:20},content:{title:"Item"},pinned:true})).toBe(true);
 await api.ui.tooltip.move({id:"item:1",at:{x:30,y:40}});await api.ui.tooltip.hide("item:1");await api.ui.tooltip.close("item:1");
 host.emit("ui.tooltipClosed",{id:"item:1"});await new Promise(r=>setTimeout(r,20));expect(closed).toEqual(["item:1"]);off();
 expect(host.requests.filter(r=>r.method.startsWith("ui.tooltip")).map(r=>r.method)).toEqual(["ui.tooltip.show","ui.tooltip.move","ui.tooltip.hide","ui.tooltip.close"]);
});

it("sends the card's layout, effect and skin only to a Tavora that has skins, and defines a skin only there",async()=>{
 const run=async(version:string)=>{vi.resetModules();sdk=await import("./index.js");const host=fakeHost(req=>req.method==="bridge.handshake"?{result:{...handshake,host:{...handshake.host,version}}}:{result:req.method==="ui.tooltip.show"?true:null});hosts.push(host);const api=await sdk.connect();
  const content={title:"Archer",layout:"card" as const,effect:[{text:"Deals "},{text:"12",accent:true}],skin:"progress",badges:["Tower"]};
  await api.ui.tooltip.show({id:"a",at:{x:1,y:2},content});await api.ui.tooltip.defineSkin("progress",{colors:{surface:"#101010",text:"#f0f0f0"}});
  expect(content.layout).toBe("card");
  return {shown:host.requests.filter(r=>r.method==="ui.tooltip.show").map(r=>(r.params as {content:Record<string,unknown>}).content),skins:host.requests.filter(r=>r.method==="ui.tooltip.defineSkin").map(r=>r.params),supports:api.supports("ui.tooltip.skin")};};
 const [major,minor,patch]=ITEM_CARD_TAVORA.split(".").map(Number);const now=await run(ITEM_CARD_TAVORA);expect(now.supports).toBe(true);expect(now.shown[0]).toMatchObject({layout:"card",skin:"progress",effect:[{text:"Deals "},{text:"12",accent:true}]});expect(now.skins).toEqual([{name:"progress",skin:{colors:{surface:"#101010",text:"#f0f0f0"}}}]);
 const old=await run(patch?`${major}.${minor}.${patch-1}`:`${major}.${minor!-1}.999`);expect(old.supports).toBe(false);expect(old.shown[0]).toEqual({title:"Archer",badges:["Tower"],sections:[{rows:[{text:"Deals 12"}]}]});expect(old.skins).toEqual([]);
});

it("sends pinnable only to a Tavora that knows it, and refuses a pin on a card that can't pin",async()=>{
 const run=async(version:string)=>{vi.resetModules();sdk=await import("./index.js");const host=fakeHost(req=>req.method==="bridge.handshake"?{result:{...handshake,host:{...handshake.host,version}}}:{result:true});hosts.push(host);const api=await sdk.connect();
  await api.ui.tooltip.show({id:"a",at:{x:1,y:2},content:{title:"A"},pinnable:false});await api.ui.tooltip.show({id:"b",at:{x:1,y:2},content:{title:"B"}});
  return host.requests.filter(r=>r.method==="ui.tooltip.show").map(r=>r.params as Record<string,unknown>);};
 const [a,b]=await run("0.23.91");expect(a!.pinnable).toBe(false);expect("pinnable" in b!).toBe(false);
 const [oldA]=await run("0.23.90");expect("pinnable" in oldA!).toBe(false);expect(oldA!.id).toBe("a");
 const host=fakeHost(req=>req.method==="bridge.handshake"?{result:handshake}:{result:true});hosts.push(host);const api=await sdk.connect();
 await expect(api.ui.tooltip.show({id:"c",at:{x:1,y:2},content:{title:"C"},pinnable:false,pinned:true})).rejects.toMatchObject({code:"INVALID_PARAMS"});
 expect(host.requests.some(r=>r.method==="ui.tooltip.show")).toBe(false);
});

it('exports JSON through the module origin and reports host errors',async()=>{const host=fakeHost(standard);hosts.push(host);Object.assign(window.location,{href:'tavora-module://local.test.sdk/dist/index.html'});const fetchMock=vi.fn().mockResolvedValue(new Response(JSON.stringify({fileName:'Build.json'})));vi.stubGlobal('fetch',fetchMock);const api=await sdk.connect();await expect(api.files.exportJson({skills:['2']},'../Build')).resolves.toEqual({fileName:'Build.json'});expect(String(fetchMock.mock.calls[0]![0])).toContain('tavora-module://local.test.sdk/_exports/json/');expect(fetchMock.mock.calls[0]![1].body).toBe('{"skills":["2"]}');fetchMock.mockResolvedValue(new Response(JSON.stringify({error:{code:'PERMISSION_DENIED',message:'click first'}}),{status:403}));await expect(api.files.exportJson({})).rejects.toMatchObject({code:'PERMISSION_DENIED'});await expect(api.files.exportJson('x'.repeat(8*1024*1024))).rejects.toMatchObject({code:'QUOTA_EXCEEDED'});expect(fetchMock).toHaveBeenCalledTimes(2);});
it('saves and opens JSON through the module origin and reports host errors',async()=>{const host=fakeHost(standard);hosts.push(host);Object.assign(window.location,{href:'tavora-module://local.test.sdk/dist/index.html'});const fetchMock=vi.fn().mockResolvedValue(new Response(JSON.stringify({fileName:'Build.json'})));vi.stubGlobal('fetch',fetchMock);const api=await sdk.connect();await expect(api.files.saveJson({skills:['2']},'../Build')).resolves.toEqual({fileName:'Build.json'});expect(String(fetchMock.mock.calls[0]![0])).toContain('tavora-module://local.test.sdk/_files/json/save/');expect(fetchMock.mock.calls[0]![1].body).toBe('{"skills":["2"]}');fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({fileName:null})));await expect(api.files.saveJson({})).resolves.toBeNull();fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({error:{code:'PERMISSION_DENIED',message:'click first'}}),{status:403}));await expect(api.files.saveJson({})).rejects.toMatchObject({code:'PERMISSION_DENIED'});await expect(api.files.saveJson('x'.repeat(8*1024*1024))).rejects.toMatchObject({code:'QUOTA_EXCEEDED'});expect(fetchMock).toHaveBeenCalledTimes(3);fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({fileName:'a.json',value:{x:1}})));await expect(api.files.openJson()).resolves.toEqual({fileName:'a.json',value:{x:1}});expect(String(fetchMock.mock.calls[3]![0])).toContain('/_files/json/open/');fetchMock.mockResolvedValueOnce(new Response('null'));await expect(api.files.openJson()).resolves.toBeNull();fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({error:{code:'INVALID_PARAMS',message:'a.json is not valid JSON'}}),{status:415}));await expect(api.files.openJson()).rejects.toMatchObject({code:'INVALID_PARAMS'});});
it('saves and opens csv and xlsx files through the module origin and reports host errors',async()=>{const host=fakeHost(standard);hosts.push(host);Object.assign(window.location,{href:'tavora-module://local.test.sdk/dist/index.html'});const fetchMock=vi.fn().mockResolvedValue(new Response(JSON.stringify({fileName:'Farm.csv'})));vi.stubGlobal('fetch',fetchMock);const api=await sdk.connect();await expect(api.files.save('a,b\n1,2\n',{type:'csv',name:'Farm'})).resolves.toEqual({fileName:'Farm.csv'});const first=new URL(String(fetchMock.mock.calls[0]![0]));expect(first.pathname).toBe('/_files/save/');expect(first.searchParams.get('type')).toBe('csv');expect(first.searchParams.get('name')).toBe('Farm');expect(new TextDecoder().decode(fetchMock.mock.calls[0]![1].body)).toBe('a,b\n1,2\n');fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({fileName:null})));await expect(api.files.save(new Uint8Array([0x50,0x4b,3,4]),{type:'xlsx'})).resolves.toBeNull();fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({error:{code:'PERMISSION_DENIED',message:'click first'}}),{status:403}));await expect(api.files.save('x',{type:'csv'})).rejects.toMatchObject({code:'PERMISSION_DENIED'});await expect(api.files.save('x',{type:'pdf' as never})).rejects.toMatchObject({code:'INVALID_PARAMS'});await expect(api.files.save(new Uint8Array(1),{type:'csv'})).rejects.toMatchObject({code:'INVALID_PARAMS'});await expect(api.files.save('x',{type:'xlsx'})).rejects.toMatchObject({code:'INVALID_PARAMS'});await expect(api.files.save('x'.repeat(8*1024*1024+1),{type:'csv'})).rejects.toMatchObject({code:'QUOTA_EXCEEDED'});expect(fetchMock).toHaveBeenCalledTimes(3);fetchMock.mockResolvedValueOnce(new Response(new TextEncoder().encode('a;b\n1;2\n'),{headers:{'X-Tavora-File-Name':encodeURIComponent('Größe.csv'),'X-Tavora-File-Kind':'csv'}}));await expect(api.files.open({types:['csv']})).resolves.toEqual({fileName:'Größe.csv',type:'csv',text:'a;b\n1;2\n'});const opened=new URL(String(fetchMock.mock.calls[3]![0]));expect(opened.pathname).toBe('/_files/open/');expect(opened.searchParams.get('types')).toBe('csv');fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([0x50,0x4b,3,4]),{headers:{'X-Tavora-File-Name':'Book.xlsx','X-Tavora-File-Kind':'xlsx'}}));const book=await api.files.open();expect(book).toMatchObject({fileName:'Book.xlsx',type:'xlsx'});expect(new URL(String(fetchMock.mock.calls[4]![0])).searchParams.get('types')).toBe('csv,xlsx');expect([...(book as {bytes:Uint8Array}).bytes]).toEqual([0x50,0x4b,3,4]);fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([0x4d,0xfc,0x6c,0x6c,0x65,0x72]),{headers:{'X-Tavora-File-Name':'a.csv','X-Tavora-File-Kind':'csv'}}));await expect(api.files.open()).resolves.toMatchObject({text:'Müller'});fetchMock.mockResolvedValueOnce(new Response('null'));await expect(api.files.open()).resolves.toBeNull();fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({error:{code:'QUOTA_EXCEEDED',message:'too big'}}),{status:413}));await expect(api.files.open()).rejects.toMatchObject({code:'QUOTA_EXCEEDED'});fetchMock.mockResolvedValueOnce(new Response('Method not allowed',{status:405}));await expect(api.files.open()).rejects.toMatchObject({code:'UNKNOWN_METHOD'});await expect(api.files.open({types:['json' as never]})).rejects.toMatchObject({code:'INVALID_PARAMS'});await expect(api.files.open({types:[]})).rejects.toMatchObject({code:'INVALID_PARAMS'});});

it('reads linked files up to 50 MiB, as Tavora serves them, and reports any error as a TavoraError',async()=>{
  const host=fakeHost(standard);hosts.push(host);
  Object.assign(window.location,{href:'tavora-module://local.test.sdk/dist/index.html'});
  const id='a'.repeat(32);
  const fetchMock=vi.fn().mockResolvedValueOnce(new Response(new Uint8Array(40*1024*1024)));
  vi.stubGlobal('fetch',fetchMock);
  const api=await sdk.connect();
  await expect(api.files.read(id)).resolves.toHaveLength(40*1024*1024);
  expect(String(fetchMock.mock.calls[0]![0])).toContain('/_read-only-files/'+id);
  fetchMock.mockResolvedValueOnce(new Response(new Uint8Array(50*1024*1024+1)));
  await expect(api.files.read(id)).rejects.toMatchObject({code:'QUOTA_EXCEEDED'});
  // An answer that isn't JSON (an older Tavora without the address) is still a TavoraError, not a SyntaxError.
  fetchMock.mockResolvedValueOnce(new Response('Not found',{status:404}));
  const error=await api.files.read(id).catch((reason:unknown)=>reason);
  expect(error).toBeInstanceOf(sdk.TavoraError);
  expect(error).toMatchObject({code:'INTERNAL'});
  fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await expect(api.files.read(id)).rejects.toBeInstanceOf(sdk.TavoraError);
  await expect(api.files.read('not-a-reference')).rejects.toMatchObject({code:'INVALID_PARAMS'});
  expect(fetchMock).toHaveBeenCalledTimes(4);
});
