import { describe, expect, it, vi } from "vitest";

/** What the network calls were given: the port's signal must reach them, so a port that closes ends its requests. */
const network = vi.hoisted(() => ({ fetch: [] as { signal?: AbortSignal }[], readPage: [] as AbortSignal[] }));
vi.mock("./network", () => ({ moduleFetch: async (_params: unknown, policy: { signal?: AbortSignal }) => (network.fetch.push(policy), { status: 200 }) }));
vi.mock("./page-import", () => ({ moduleReadPage: async (_params: unknown, _policy: unknown, _module: string, cancelled: AbortSignal) => (network.readPage.push(cancelled), { status: 200 }) }));
import type { PickNearFolder } from "@tavora/sdk/protocol";
import { HostError } from "./errors";
import type { AccountsListener, PanelAccounts } from "./module-accounts";
import type { LiveListener, PanelLive } from "./live";
import type { GatePage } from "./panel-gate";
import { PanelSession, type PanelConnectors } from "./panel-session";
import type { ReadOnlyFiles } from "./read-only-files";
import type { InstalledModule } from "./registry";

const module = { owner: "official", root: "/nowhere", manifest: { id: "tavora.planner", version: "1.0.0", entry: "index.html", permissions: {} } } as unknown as InstalledModule;
const page: GatePage = { emit: () => undefined };

/** A session of a panel that was just clicked in, whose linked files and open dialog note what they were asked. */
function session(options: { picked?: string[]; near?: string; last?: string; failOn?: string; locate?: Promise<string>; folders?: { pickerStart(near: PickNearFolder): () => Promise<string | undefined> }; accounts?: PanelAccounts; live?: PanelLive } = {}) {
  const notes: string[] = [];
  const port = new AbortController();
  let live: GatePage | undefined = page;
  const files = {
    directoryNear: async (id: string, up: number) => (notes.push(`near ${id} ${up}`), options.near),
    lastPickedDirectory: async () => (notes.push("last"), options.last),
    remember: async (path: string) => {
      if (path === options.failOn) throw new Error("gone");
      notes.push(`remember ${path}`);
      return { id: path, name: path };
    },
    forget: async (id: string) => void notes.push(`forget ${id}`),
    locate: (id: string) => (notes.push(`locate ${id}`), options.locate ?? Promise.resolve(`/files/${id}`)),
  };
  const panel = new PanelSession({
    instanceId: "p1",
    module: () => module,
    workspace: { id: "w1", displayName: "Planner", kind: "personal" } as never,
    hostVersion: "0.0.0",
    connectors: { networkHosts: () => new Set(), connectors: () => new Set(), discord: { release: () => undefined }, clipboard: { writeText: (text: string) => void notes.push(`copy ${text}`) }, ...(options.folders ? { folders: { ...options.folders, granted: () => false } } : {}), ...(options.accounts ? { accounts: options.accounts } : {}), ...(options.live ? { live: options.live } : {}) } as unknown as PanelConnectors,
    pickReadOnly: async (request) => (notes.push(`dialog ${JSON.stringify(request)}`), options.picked ?? []),
    pickGame: () => "tavora-test-game",
    readOnlyFiles: () => files as unknown as ReadOnlyFiles,
    showItemInFolder: (place) => void notes.push(`show ${place}`),
    suspended: () => false,
    page: () => live,
    runsOnlyWithGame: () => false,
    overGame: () => false,
    onNeedsTavora: () => undefined,
  });
  panel.gate.notePress();
  const context = panel.connect(() => page, port.signal);
  return { panel, context, notes, port, leave: () => (live = undefined) };
}

describe("PanelSession: linking files (files.pickReadOnly)", () => {
  it("opens next to a linked file when asked to, else where the user last linked one", async () => {
    const near = session({ near: "/saves", picked: [] });
    await near.context.readOnlyFiles!.pick(["sav"], false, { file: "a".repeat(32), up: 1 });
    // Next to a linked file, the usual place isn't looked up once that folder is found.
    expect(near.notes).toEqual([`near ${"a".repeat(32)} 1`, 'dialog {"extensions":["sav"],"multiple":false,"start":"/saves"}']);

    const last = session({ last: "/last", picked: [] });
    await last.context.readOnlyFiles!.pick(["sav"], true);
    expect(last.notes).toEqual(["last", 'dialog {"extensions":["sav"],"multiple":true,"start":"/last"}']);

    // Nothing to start from (and a game without known save folders): the system's dialog chooses.
    const none = session({ picked: [] });
    await none.context.readOnlyFiles!.pick(["sav"], false, { file: "b".repeat(32), up: 0 });
    expect(none.notes).toEqual([`near ${"b".repeat(32)} 0`, "last", 'dialog {"extensions":["sav"],"multiple":false}']);
  });

  it("opens in one of the manifest's folders, looked up only once the click was taken, else in the usual place", async () => {
    const asked: string[] = [];
    const folders = (start?: string) => ({
      pickerStart: ({ folder, path }: PickNearFolder) => {
        if (folder !== "Documents/Game") throw new HostError("BAD_REQUEST", "not listed");
        asked.push(`listed ${path}`);
        return async () => (asked.push("looked up"), start);
      },
    });
    const there = session({ last: "/last", folders: folders("/docs/game/saves") });
    await there.context.readOnlyFiles!.pick(["sav"], false, { folder: "Documents/Game", path: "saves" });
    // The usual place is looked up either way, so the time until the dialog opens says nothing either.
    expect(there.notes).toEqual(["last", 'dialog {"extensions":["sav"],"multiple":false,"start":"/docs/game/saves"}']);
    expect(asked).toEqual(["listed saves", "looked up"]);

    // Without a press nothing is looked up, so the time the refusal takes says nothing about the folder.
    asked.length = 0;
    await expect(there.context.readOnlyFiles!.pick(["sav"], false, { folder: "Documents/Game" })).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(asked).toEqual(["listed undefined"]);

    const missing = session({ last: "/last", folders: folders() });
    expect(await missing.context.readOnlyFiles!.pick(["sav"], false, { folder: "Documents/Game" })).toEqual([]);
    expect(missing.notes).toEqual(["last", 'dialog {"extensions":["sav"],"multiple":false,"start":"/last"}']);

    // One the manifest doesn't list is refused, and the press is still there for the next call.
    for (const refusing of [session({ folders: folders("/x") }), session()]) {
      await expect(refusing.context.readOnlyFiles!.pick(["sav"], false, { folder: "Documents/Other" })).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(refusing.notes).toEqual([]);
      await refusing.context.readOnlyFiles!.pick(["sav"], false);
      expect(refusing.notes).toContain('dialog {"extensions":["sav"],"multiple":false}');
    }
  });

  it("links every chosen file, or none when one fails, and none once the page that asked has gone", async () => {
    const all = session({ picked: ["/a.sav", "/b.sav"] });
    expect(await all.context.readOnlyFiles!.pick(["sav"], true)).toEqual([
      { id: "/a.sav", name: "/a.sav" },
      { id: "/b.sav", name: "/b.sav" },
    ]);

    const broken = session({ picked: ["/a.sav", "/b.sav"], failOn: "/b.sav" });
    await expect(broken.context.readOnlyFiles!.pick(["sav"], true)).rejects.toThrow("gone");
    expect(broken.notes.slice(-2)).toEqual(["remember /a.sav", "forget /a.sav"]);

    const gone = session({ picked: ["/a.sav"] });
    gone.leave();
    expect(await gone.context.readOnlyFiles!.pick(["sav"], false)).toEqual([]);
    expect(gone.notes.some((note) => note.startsWith("remember"))).toBe(false);
  });

  it("needs a press for every pick, and opens no dialog without one", async () => {
    const { context, notes } = session({ picked: ["/a.sav"] });
    await context.readOnlyFiles!.pick(["sav"], false);
    await expect(context.readOnlyFiles!.pick(["sav"], false)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(notes.filter((note) => note.startsWith("dialog"))).toHaveLength(1);
  });
});

describe("PanelSession: clipboard.writeText", () => {
  it("copies once per press, and nothing without one", async () => {
    const { context, notes } = session();
    await context.clipboard.writeText("first");
    await expect(context.clipboard.writeText("second")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(notes).toEqual(["copy first"]);
  });
});

describe("PanelSession: connected accounts", () => {
  /** The module's accounts, noting what Tavora was asked to open. */
  function accounts() {
    const notes: string[] = [];
    let listener: AccountsListener | undefined;
    const fake: PanelAccounts = {
      list: async () => [],
      check: (id, scopes = []) => {
        if (id !== "twitch" || scopes.includes("user:write:chat")) throw new HostError("INVALID_PARAMS", "not declared");
      },
      signIn: async (id, scopes) => (notes.push(`sign in ${id} ${scopes.join(" ")}`), null),
      signOut: async (id) => (notes.push(`sign out ${id}`), true),
      forgets: async () => [],
      forgotten: async () => undefined,
      signer: () => {
        throw new HostError("INVALID_PARAMS", "not declared");
      },
      listen: (next) => {
        listener = next;
        return () => (listener = undefined);
      },
    };
    return { fake, notes, listener: () => listener };
  }

  it("opens Tavora's sign-in dialog and sign-out question once per press, and nothing without one (CA7)", async () => {
    const { fake, notes } = accounts();
    const { context, panel } = session({ accounts: fake });
    await context.accounts!.signIn("twitch", ["user:read:chat"]);
    await expect(context.accounts!.signIn("twitch", [])).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(context.accounts!.signOut("twitch")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    panel.gate.notePress();
    expect(await context.accounts!.signOut("twitch")).toBe(true);
    expect(notes).toEqual(["sign in twitch user:read:chat", "sign out twitch"]);
  });

  it("hands network.fetch the module's accounts, so a request with one gets its sign-in only there", async () => {
    network.fetch.length = 0;
    const { fake } = accounts();
    await session({ accounts: fake }).context.fetch({ url: "https://example.com/" });
    await session().context.fetch({ url: "https://example.com/" });
    const [withAccounts, without] = network.fetch as { account?: (id: string) => unknown }[];
    expect(() => withAccounts!.account!("youtube")).toThrow(expect.objectContaining({ code: "INVALID_PARAMS" }));
    expect(without!.account).toBeUndefined();
  });

  it("refuses an undeclared account or permission before taking the press (CA5)", async () => {
    const { fake, notes } = accounts();
    const { context } = session({ accounts: fake });
    await expect(context.accounts!.signIn("twitch", ["user:write:chat"])).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    await expect(context.accounts!.signOut("youtube")).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    // The press is still there for a call the manifest allows.
    await context.accounts!.signIn("twitch", []);
    expect(notes).toEqual(["sign in twitch "]);
  });

  it("tells the live page what changed and what to forget, and stops when the page goes", () => {
    const { fake, listener } = accounts();
    const heard: unknown[] = [];
    const emit = vi.spyOn(page, "emit").mockImplementation((event, data) => void heard.push([event, data]));
    const { panel, leave } = session({ accounts: fake });
    listener()!.changed([]);
    listener()!.forget({ id: "f1", account: "twitch", userId: "1", at: "2026-12-05T10:00:00.000Z" });
    expect(heard).toEqual([
      ["accounts.changed", { accounts: [] }],
      ["accounts.forget", { id: "f1", account: "twitch", userId: "1", at: "2026-12-05T10:00:00.000Z" }],
    ]);
    leave();
    listener()!.changed([]);
    expect(heard).toHaveLength(2);
    panel.pageGone();
    expect(listener()).toBeUndefined();
    emit.mockRestore();
  });
});

describe("PanelSession: live connections", () => {
  /** The module's live connections, noting what the panel asked. */
  function live() {
    const notes: string[] = [];
    const listeners = new Map<string, LiveListener>();
    let next = 0;
    const fake: PanelLive = {
      open: async (account, url, key, listener) => {
        const id = `live-${++next}`;
        listeners.set(id, listener);
        notes.push(`open ${account} ${url} ${key}`);
        return id;
      },
      send: (id, text) => void notes.push(`send ${id} ${text}`),
      reconnect: async (id, url) => void notes.push(`reconnect ${id} ${url}`),
      close: (id) => void notes.push(`close ${id}`),
    };
    return { fake, notes, listeners };
  }

  it("opens without a click and over the game: the user signed in already, and nothing opens on screen", async () => {
    const { fake, notes } = live();
    const { context, panel } = session({ live: fake });
    // The press of the setup is used up first, and the panel goes over the game.
    await context.clipboard.writeText("used");
    (panel.gate as unknown as { options: { overGame: () => boolean } }).options.overGame = () => true;
    await expect(context.live!.open("twitch", "wss://eventsub.wss.twitch.tv/ws", "events")).resolves.toEqual({ id: "live-1" });
    expect(notes).toEqual(["open twitch wss://eventsub.wss.twitch.tv/ws events"]);
  });

  it("reaches only the ids this page opened, and tells only the live page what comes", async () => {
    const { fake, notes, listeners } = live();
    const heard: unknown[] = [];
    const emit = vi.spyOn(page, "emit").mockImplementation((event, data) => void heard.push([event, data]));
    const { context, leave } = session({ live: fake });
    const { id } = await context.live!.open("twitch", "wss://eventsub.wss.twitch.tv/ws", "events");
    context.live!.send(id, "hi");
    await context.live!.reconnect(id, "wss://eventsub.wss.twitch.tv/ws?id=2");
    expect(() => context.live!.send("live-99", "not mine")).toThrowError(expect.objectContaining({ code: "INVALID_PARAMS" }));
    await expect(context.live!.reconnect("live-99", "wss://eventsub.wss.twitch.tv/ws")).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    listeners.get(id)!.message(id, "welcome", 0);
    listeners.get(id)!.closed(id, "server", 2);
    expect(heard).toEqual([
      ["live.message", { id, text: "welcome", dropped: 0 }],
      ["live.closed", { id, reason: "server", dropped: 2 }],
    ]);
    // Closed by Tavora: the id is gone, so closing it again asks nothing.
    context.live!.close(id);
    expect(notes).toEqual(["open twitch wss://eventsub.wss.twitch.tv/ws events", `send ${id} hi`, `reconnect ${id} wss://eventsub.wss.twitch.tv/ws?id=2`]);
    leave();
    listeners.get(id)!.message(id, "late", 0);
    expect(heard).toHaveLength(2);
    emit.mockRestore();
  });

  it("stops listening to every connection of the page when it goes, and to one that opened after it went", async () => {
    const { fake, notes } = live();
    const { context, panel, port } = session({ live: fake });
    const { id } = await context.live!.open("twitch", "wss://eventsub.wss.twitch.tv/ws", "events");
    panel.pageGone();
    expect(notes).toContain(`close ${id}`);
    port.abort();
    await expect(context.live!.open("twitch", "wss://eventsub.wss.twitch.tv/ws", "chat")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(notes.at(-1)).toBe("close live-2");
  });
});

describe("PanelSession: what ends with the page", () => {
  it("shows a linked file in its folder only while the page that asked is still the panel's", async () => {
    const shown = session();
    await shown.context.readOnlyFiles.showInFolder("f1");
    expect(shown.notes).toEqual(["locate f1", "show /files/f1"]);

    let found!: (place: string) => void;
    const late = session({ locate: new Promise((resolve) => (found = resolve)) });
    const showing = late.context.readOnlyFiles.showInFolder("f1");
    // The page goes while the file is looked up.
    late.leave();
    found("/files/f1");
    await showing;
    expect(late.notes).toEqual(["locate f1"]);
  });

  it("hands the port's signal to every network call, so the port closing ends them", async () => {
    network.fetch.length = 0;
    network.readPage.length = 0;
    const { context, port } = session();
    await context.fetch({ url: "https://example.com/" });
    await context.readPage({ url: "https://example.com/" });
    expect(network.fetch[0]!.signal).toBe(port.signal);
    expect(network.readPage[0]).toBe(port.signal);
  });
});
