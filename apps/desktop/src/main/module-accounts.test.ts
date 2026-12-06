import type { ModuleManifest } from "@tavora/module-schema";
import type { Account, AccountForgetRequest } from "@tavora/sdk/protocol";
import { describe, expect, it, vi } from "vitest";
import { Accounts, type AccountSubject, type AccountView } from "./accounts";
import { readAccountsData, type AccountsData, type ForgetRequest } from "./accounts-store";
import { ConnectedAccounts } from "./connected-accounts";
import { ModuleAccounts, type ModuleAccountsOptions } from "./module-accounts";

// Connected accounts as a module reaches them (PR 4): what sdk.accounts answers and what network.fetch gets for an
// account. The core (accounts.ts) runs for real on stored sign-ins whose tokens and keys are marked SECRET, so any of
// them reaching a module shows up in the JSON of what it got (CA2).

const CLIENT = "abcdefghij0123456789abcdef";
const SUITE: AccountSubject = { owner: "official", moduleId: "wellbrained.streamsuite" };
/** Another publisher's copy under the same id (CA10). */
const OTHER: AccountSubject = { owner: "a1b2c3d4e5f60718", moduleId: "wellbrained.streamsuite" };

const MANIFEST = {
  id: "wellbrained.streamsuite",
  name: "Stream Suite",
  accounts: [
    { id: "twitch", service: "twitch", clientId: CLIENT, scopes: ["user:read:chat", "bits:read", "moderator:read:followers"], keeps: "Your chat history" },
    { id: "faceit", kind: "api-key", name: "FACEIT", hosts: ["open.faceit.com"], key: { header: "X-Api-Key" } },
    { id: "steam", kind: "api-key", name: "Steam", hosts: ["api.steampowered.com"], key: { query: "key" } },
  ],
} as unknown as ModuleManifest;

const NOW = 1_000_000_000;
const DATA: AccountsData = {
  accounts: {
    official: {
      "wellbrained.streamsuite": {
        twitch: { kind: "oauth", service: "twitch", clientId: CLIENT, userId: "141981764", name: "nik_streams", scopes: ["user:read:chat", "bits:read"], accessToken: "ACCESS-SECRET", refreshToken: "REFRESH-SECRET", expiresAt: NOW + 4 * 3_600_000, signedInAt: "2026-12-05T10:00:00.000Z" },
        faceit: { kind: "api-key", key: "FACEIT-KEY-SECRET", signedInAt: "2026-12-05T10:00:00.000Z" },
      },
    },
  },
  forgets: [
    { id: "f-1", owner: "official", moduleId: "wellbrained.streamsuite", account: "twitch", service: "twitch", userId: "999", name: "old_name", at: "2026-12-04T10:00:00.000Z" },
    { id: "f-other", owner: OTHER.owner, moduleId: OTHER.moduleId, account: "twitch", service: "twitch", userId: "555", at: "2026-12-04T10:00:00.000Z" },
  ],
  revokeLater: [],
};

const SECRETS = /SECRET/;
/** The workspaces panels run in. */
const WS_A = "streaming";
const WS_B = "local-just-chatting";

function setup(options: { language?: string; signIn?: ModuleAccountsOptions["signIn"]; askSignOut?: ModuleAccountsOptions["askSignOut"] } = {}) {
  const fetch = vi.fn(async (input: string | URL | Request) => {
    if (String(input) === "https://id.twitch.tv/oauth2/validate") return new Response(JSON.stringify({ client_id: CLIENT, login: "nik_streams", user_id: "141981764", scopes: ["user:read:chat", "bits:read"] }), { status: 200 });
    return new Response("{}", { status: 404 });
  });
  const accounts = new Accounts({ load: async () => structuredClone(DATA), save: async () => undefined, fetch: fetch as unknown as typeof globalThis.fetch, now: () => NOW });
  let language = options.language ?? "en";
  const hub = new ModuleAccounts({
    accounts,
    // As host.ts: the manifest of the copy installed now, only while it is still the same owner's.
    manifest: (subject) => (subject.owner === SUITE.owner && subject.moduleId === SUITE.moduleId ? MANIFEST : null),
    language: () => language,
    signIn: options.signIn ?? (async () => null),
    askSignOut: options.askSignOut ?? (async () => false),
  });
  return { accounts, hub, fetch, setLanguage: (next: string) => (language = next) };
}

describe("accounts.list", () => {
  it("gives each account's status, who it is, its permissions and Tavora's words, never a token or a key (CA2)", async () => {
    const { hub } = setup();
    const list = await hub.of(SUITE, WS_A).list();
    expect(list).toEqual([
      { id: "twitch", service: "twitch", kind: "oauth", status: "signed-in", name: "nik_streams", userId: "141981764", scopes: ["user:read:chat", "bits:read"], can: ["read chat messages", "see Bits cheered in your channel"] },
      { id: "faceit", service: "faceit", kind: "api-key", status: "signed-in", scopes: [], can: [] },
      { id: "steam", service: "steam", kind: "api-key", status: "signed-out", scopes: [], can: [] },
    ] satisfies Account[]);
    expect(JSON.stringify(list)).not.toMatch(SECRETS);
  });

  it("says what it may do in the user's language", async () => {
    const { hub } = setup({ language: "de" });
    expect((await hub.of(SUITE, WS_A).list())[0]!.can).toEqual(["Chatnachrichten lesen", "Bits in deinem Kanal sehen"]);
  });

  it("gives another publisher's copy under the same id nothing of them (CA10)", async () => {
    const { hub } = setup();
    expect(await hub.of(OTHER, WS_A).list()).toEqual([]);
    // Only its own forget request, never the official copy's.
    expect((await hub.of(OTHER, WS_A).forgets()).map((request) => request.id)).toEqual(["f-other"]);
    expect(() => hub.of(OTHER, WS_A).signer("twitch")).toThrow(expect.objectContaining({ code: "INVALID_PARAMS" }));
  });

  it("gives a copy of another owner with the same manifest only signed-out accounts, and no sign-in to send (CA10)", async () => {
    const { accounts } = setup();
    const sameManifest = new ModuleAccounts({ accounts, manifest: () => MANIFEST, language: () => "en", signIn: async () => null, askSignOut: async () => false });
    expect((await sameManifest.of(OTHER, WS_A).list()).map((account) => account.status)).toEqual(["signed-out", "signed-out", "signed-out"]);
    await expect(sameManifest.of(OTHER, WS_A).signer("twitch").authorize(false)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    // Its own forget request is its own, and the official copy's isn't.
    expect((await sameManifest.of(OTHER, WS_A).forgets()).map((request) => request.id)).toEqual(["f-other"]);
  });
});

describe("accounts.signIn and accounts.signOut", () => {
  it("asks only for an account and permissions the manifest declares (CA5)", () => {
    const { hub } = setup();
    const suite = hub.of(SUITE, WS_A);
    expect(() => suite.check("twitch", ["user:read:chat"])).not.toThrow();
    expect(() => suite.check("twitch", ["user:write:chat"])).toThrow(expect.objectContaining({ code: "INVALID_PARAMS" }));
    expect(() => suite.check("youtube")).toThrow(expect.objectContaining({ code: "INVALID_PARAMS" }));
    expect(() => suite.check("constructor")).toThrow(expect.objectContaining({ code: "INVALID_PARAMS" }));
    expect(() => suite.check("faceit", ["user:read:chat"])).toThrow(expect.objectContaining({ code: "INVALID_PARAMS" }));
  });

  it("opens Tavora's dialog only for a declared request, and answers with the account as the module may see it", async () => {
    const signedIn: AccountView = { id: "twitch", service: "twitch", kind: "oauth", status: "signed-in", name: "nik_streams", userId: "141981764", scopes: ["user:read:chat", "moderator:read:followers"] };
    const signIn = vi.fn(async () => signedIn);
    const { hub } = setup({ signIn });
    await expect(hub.of(SUITE, WS_A).signIn("twitch", ["user:write:chat"])).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    expect(signIn).not.toHaveBeenCalled();
    expect(await hub.of(SUITE, WS_A).signIn("twitch", ["moderator:read:followers"])).toEqual({ ...signedIn, can: ["read chat messages", "see who follows you"] });
    expect(signIn).toHaveBeenCalledWith(SUITE, "twitch", ["moderator:read:followers"]);
  });

  it("answers null when the user cancels", async () => {
    const { hub } = setup({ signIn: async () => null });
    expect(await hub.of(SUITE, WS_A).signIn("twitch", [])).toBeNull();
  });

  it("signs out only through Tavora's question, and only a declared account", async () => {
    const askSignOut = vi.fn(async () => true);
    const { hub } = setup({ askSignOut });
    await expect(hub.of(SUITE, WS_A).signOut("youtube")).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    expect(await hub.of(SUITE, WS_A).signOut("twitch")).toBe(true);
    expect(askSignOut).toHaveBeenCalledWith(SUITE, "twitch");
  });
});

describe("forget requests", () => {
  it("lists the module's open ones without its owner or the old name, and drops one once confirmed", async () => {
    const { hub, accounts } = setup();
    expect(await hub.of(SUITE, WS_A).forgets()).toEqual([{ id: "f-1", account: "twitch", userId: "999", at: "2026-12-04T10:00:00.000Z" }] satisfies AccountForgetRequest[]);
    // Another module's request is left alone.
    await hub.of(SUITE, WS_A).forgotten("f-other");
    expect((await accounts.forgets(OTHER)).map((request) => request.id)).toEqual(["f-other"]);
    await hub.of(SUITE, WS_A).forgotten("f-1");
    expect(await hub.of(SUITE, WS_A).forgets()).toEqual([]);
  });

  it("tells the module's listening panels of a change and a new request, and no other module (CA10)", async () => {
    const { hub } = setup();
    const heard: unknown[] = [];
    const other: unknown[] = [];
    const stop = hub.of(SUITE, WS_A).listen({ changed: (list) => heard.push(["changed", list]), forget: (request) => heard.push(["forget", request]) });
    hub.of(OTHER, WS_A).listen({ changed: (list) => other.push(list), forget: (request) => other.push(request) });
    hub.changed(SUITE);
    await vi.waitFor(() => expect(heard).toHaveLength(1));
    const request: ForgetRequest = { id: "f-2", owner: SUITE.owner, moduleId: SUITE.moduleId, account: "twitch", service: "twitch", userId: "141981764", name: "nik_streams", at: "2026-12-05T11:00:00.000Z" };
    hub.forget(request);
    expect(heard[1]).toEqual(["forget", { id: "f-2", account: "twitch", userId: "141981764", at: "2026-12-05T11:00:00.000Z" }]);
    expect(other).toEqual([]);
    expect(JSON.stringify(heard)).not.toMatch(SECRETS);
    stop();
    hub.forget({ ...request, id: "f-3" });
    expect(heard).toHaveLength(2);
  });
});

describe("network.fetch's sign-in (CA1)", () => {
  it("goes only to the service's API hosts, with the preset's headers, which the module can't set", async () => {
    const { hub } = setup();
    const signer = hub.of(SUITE, WS_A).signer("twitch");
    expect([...signer.hosts]).toEqual(["api.twitch.tv"]);
    expect(signer.headers).toEqual(["authorization", "client-id"]);
    expect(signer.refreshes).toBe(true);
    const authorization = await signer.authorize(false);
    expect(authorization.headers).toEqual({ authorization: "Bearer ACCESS-SECRET", "client-id": CLIENT });
    expect(authorization.hide).toEqual(expect.arrayContaining(["ACCESS-SECRET", "REFRESH-SECRET"]));
  });

  it("puts an API key where the manifest says, to its declared hosts only, and never refreshes it", async () => {
    const { hub } = setup();
    const faceit = hub.of(SUITE, WS_A).signer("faceit");
    expect({ hosts: [...faceit.hosts], headers: faceit.headers, query: faceit.query, refreshes: faceit.refreshes }).toEqual({ hosts: ["open.faceit.com"], headers: ["x-api-key"], query: null, refreshes: false });
    expect((await faceit.authorize(false)).headers).toEqual({ "x-api-key": "FACEIT-KEY-SECRET" });
    const steam = hub.of(SUITE, WS_A).signer("steam");
    expect(steam.query).toBe("key");
    // Signed out: the module hears no more than that.
    await expect(steam.authorize(false)).rejects.toMatchObject({ code: "PERMISSION_DENIED", message: expect.not.stringMatching(SECRETS) });
  });
});

describe("forget requests per workspace (Q16)", () => {
  const WS_NEW = "local-made-later";

  /**
   * Stream Suite signed in, with data in the workspaces of `holding` (what host.ts finds on disk and in the layout). The
   * file is saved for real (readAccountsData), so what a restart reads back is what was written.
   */
  function perWorkspace(start: { holding: string[]; data?: AccountsData }) {
    const holding = new Set(start.holding);
    const saved: AccountsData[] = [];
    const changes: AccountSubject[] = [];
    const fetch = vi.fn(async () => new Response("{}", { status: 404 }));
    const make = (data: AccountsData) => {
      let hub!: ModuleAccounts;
      const accounts = new Accounts({
        load: async () => readAccountsData(structuredClone(data)),
        save: async (next) => void saved.push(readAccountsData(JSON.parse(JSON.stringify(next)))),
        fetch: fetch as unknown as typeof globalThis.fetch,
        now: () => NOW,
        onChange: (subject) => changes.push(subject),
        onForget: (request) => hub.forget(request),
        workspacesWithData: async (subject) => (subject.owner === SUITE.owner && subject.moduleId === SUITE.moduleId ? [...holding] : []),
      });
      hub = new ModuleAccounts({ accounts, manifest: (subject) => (subject.owner === SUITE.owner ? MANIFEST : null), language: () => "en", signIn: async () => null, askSignOut: async () => false });
      return { accounts, hub };
    };
    const first = make(start.data ?? { ...structuredClone(DATA), forgets: [] });
    const listen = (hub: ModuleAccounts, subject: AccountSubject, workspaceId: string) => {
      const heard: string[] = [];
      hub.of(subject, workspaceId).listen({ changed: () => undefined, forget: (request) => heard.push(request.id) });
      return heard;
    };
    const ids = async (hub: ModuleAccounts, subject: AccountSubject, workspaceId: string) => (await hub.of(subject, workspaceId).forgets()).map((request) => request.id);
    return { ...first, holding, saved, changes, make, listen, ids, last: () => saved.at(-1)! };
  }

  it("waits for each workspace that held data: one confirm leaves it open for the other, then it goes", async () => {
    const { accounts, hub, listen, ids, last, changes } = perWorkspace({ holding: [WS_A, WS_B] });
    // Settings > Connections as host.ts makes it, over the same accounts.
    const settings = new ConnectedAccounts({ accounts, modules: () => [{ owner: SUITE.owner, manifest: MANIFEST }], language: () => "en", running: () => true, openExternal: () => undefined, copy: () => undefined, send: () => undefined });
    const shown = async () => (await settings.view()).forgets.map((line) => line.id);
    const inA = listen(hub, SUITE, WS_A);
    const inB = listen(hub, SUITE, WS_B);
    await accounts.signOut(SUITE, "twitch");
    const [request] = await accounts.forgets(SUITE);
    expect(request).toMatchObject({ account: "twitch", userId: "141981764", workspaces: [WS_A, WS_B] });
    expect(last().forgets).toEqual([request]);
    // The live event reaches both workspaces' panels, and the module never hears of the list.
    expect([inA, inB]).toEqual([[request!.id], [request!.id]]);
    expect(Object.keys((await hub.of(SUITE, WS_A).forgets())[0]!)).toEqual(["id", "account", "userId", "at"]);

    await hub.of(SUITE, WS_A).forgotten(request!.id);
    expect(await ids(hub, SUITE, WS_A)).toEqual([]);
    expect(await ids(hub, SUITE, WS_B)).toEqual([request!.id]);
    // Settings still shows it as waiting, and the file still holds it, for B only.
    expect(await accounts.forgets(SUITE)).toEqual([{ ...request, workspaces: [WS_B] }]);
    expect(await shown()).toEqual([request!.id]);
    expect(last().forgets).toEqual([{ ...request, workspaces: [WS_B] }]);
    // A second confirm from A changes nothing.
    await hub.of(SUITE, WS_A).forgotten(request!.id);
    expect(last().forgets).toHaveLength(1);

    changes.length = 0;
    await hub.of(SUITE, WS_B).forgotten(request!.id);
    expect(await ids(hub, SUITE, WS_B)).toEqual([]);
    expect(await accounts.forgets(SUITE)).toEqual([]);
    expect(await shown()).toEqual([]);
    expect(last().forgets).toEqual([]);
    // Settings hears that it went.
    expect(changes).toEqual([SUITE]);
  });

  it("never goes to a workspace made after the sign-out", async () => {
    const { accounts, hub, holding, listen, ids, last } = perWorkspace({ holding: [WS_A] });
    await accounts.signOut(SUITE, "twitch");
    const [request] = await accounts.forgets(SUITE);
    expect(request?.workspaces).toEqual([WS_A]);
    // Made now, and the module's panel opens there and saves something.
    holding.add(WS_NEW);
    const later = listen(hub, SUITE, WS_NEW);
    expect(await ids(hub, SUITE, WS_NEW)).toEqual([]);
    hub.forget(request!);
    expect(later).toEqual([]);
    await hub.of(SUITE, WS_NEW).forgotten(request!.id);
    expect(last().forgets).toEqual([request]);
    expect(await ids(hub, SUITE, WS_A)).toEqual([request!.id]);
  });

  it("counts a workspace deleted, or holding none of the module's data any more, as done", async () => {
    const { accounts, hub, holding, ids, last, changes } = perWorkspace({ holding: [WS_A, WS_B, WS_NEW] });
    await accounts.signOut(SUITE, "twitch");
    const [request] = await accounts.forgets(SUITE);
    // B is deleted (it leaves the library and its folders go), and WS_NEW's data was deleted (Settings > Modules).
    holding.delete(WS_B);
    holding.delete(WS_NEW);
    expect(await accounts.forgets(SUITE)).toEqual([{ ...request, workspaces: [WS_A] }]);
    expect(last().forgets).toEqual([{ ...request, workspaces: [WS_A] }]);
    changes.length = 0;
    await hub.of(SUITE, WS_A).forgotten(request!.id);
    expect(last().forgets).toEqual([]);
    expect(changes).toEqual([SUITE]);

    // A workspace deleted before any confirm: Settings' next look drops the request once none is left.
    const second = perWorkspace({ holding: [WS_B] });
    await second.accounts.signOut(SUITE, "twitch");
    second.holding.clear();
    second.changes.length = 0;
    expect(await second.accounts.forgets(SUITE)).toEqual([]);
    expect(second.last().forgets).toEqual([]);
    expect(second.changes).toEqual([SUITE]);
    expect(await ids(hub, SUITE, WS_A)).toEqual([]);
  });

  it("with no workspace holding data, the first confirm from anywhere closes it, as before", async () => {
    const { accounts, hub, last, listen } = perWorkspace({ holding: [] });
    const inNew = listen(hub, SUITE, WS_NEW);
    await accounts.signOut(SUITE, "twitch");
    const [request] = await accounts.forgets(SUITE);
    expect(request).not.toHaveProperty("workspaces");
    expect(inNew).toEqual([request!.id]);
    await hub.of(SUITE, WS_NEW).forgotten(request!.id);
    expect(last().forgets).toEqual([]);
  });

  it("an old request without the list goes to every workspace, and the first confirm closes it", async () => {
    // As Tavora 1.0.47 wrote it (or wrote it again after reading a newer one).
    const { accounts, hub, ids, last } = perWorkspace({ holding: [WS_A, WS_B], data: structuredClone(DATA) });
    expect(await ids(hub, SUITE, WS_A)).toEqual(["f-1"]);
    expect(await ids(hub, SUITE, WS_B)).toEqual(["f-1"]);
    expect(await ids(hub, SUITE, WS_NEW)).toEqual(["f-1"]);
    await hub.of(SUITE, WS_B).forgotten("f-1");
    expect(await accounts.forgets(SUITE)).toEqual([]);
    expect(last().forgets.map((request) => request.id)).not.toContain("f-1");
  });

  it("removing the module keeps each workspace's part open, and a copy added again gets it per workspace", async () => {
    const { accounts, make, holding, last, ids } = perWorkspace({ holding: [WS_A, WS_B] });
    await accounts.removeModule(SUITE);
    const written = last();
    expect(written.forgets.filter((request) => request.owner === SUITE.owner).map((request) => [request.account, request.workspaces])).toEqual([
      ["twitch", [WS_A, WS_B]],
      ["faceit", [WS_A, WS_B]],
    ]);
    // Tavora keeps a removed module's data, so both still hold it when the module is added again (a later start).
    expect([...holding]).toEqual([WS_A, WS_B]);
    const again = make(written);
    const [twitch, faceit] = written.forgets.filter((request) => request.owner === SUITE.owner).map((request) => request.id);
    expect(await ids(again.hub, SUITE, WS_A)).toEqual([twitch, faceit]);
    await again.hub.of(SUITE, WS_A).forgotten(twitch!);
    await again.hub.of(SUITE, WS_A).forgotten(faceit!);
    expect(await ids(again.hub, SUITE, WS_A)).toEqual([]);
    expect(await ids(again.hub, SUITE, WS_B)).toEqual([twitch, faceit]);
  });

  it("gives another owner's copy under the same id nothing of it, in the same workspace too (CA10)", async () => {
    const { accounts, hub, listen, ids, last } = perWorkspace({ holding: [WS_A] });
    const other = listen(hub, OTHER, WS_A);
    await accounts.signOut(SUITE, "twitch");
    const [request] = await accounts.forgets(SUITE);
    expect(other).toEqual([]);
    expect(await ids(hub, OTHER, WS_A)).toEqual([]);
    await hub.of(OTHER, WS_A).forgotten(request!.id);
    expect(last().forgets).toEqual([request]);
  });
});
