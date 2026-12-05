import type { ModuleManifest } from "@tavora/module-schema";
import type { Account, AccountForgetRequest } from "@tavora/sdk/protocol";
import { describe, expect, it, vi } from "vitest";
import { Accounts, type AccountSubject, type AccountView } from "./accounts";
import type { AccountsData, ForgetRequest } from "./accounts-store";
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
    const list = await hub.of(SUITE).list();
    expect(list).toEqual([
      { id: "twitch", service: "twitch", kind: "oauth", status: "signed-in", name: "nik_streams", userId: "141981764", scopes: ["user:read:chat", "bits:read"], can: ["read chat messages", "see Bits cheered in your channel"] },
      { id: "faceit", service: "faceit", kind: "api-key", status: "signed-in", scopes: [], can: [] },
      { id: "steam", service: "steam", kind: "api-key", status: "signed-out", scopes: [], can: [] },
    ] satisfies Account[]);
    expect(JSON.stringify(list)).not.toMatch(SECRETS);
  });

  it("says what it may do in the user's language", async () => {
    const { hub } = setup({ language: "de" });
    expect((await hub.of(SUITE).list())[0]!.can).toEqual(["Chatnachrichten lesen", "Bits in deinem Kanal sehen"]);
  });

  it("gives another publisher's copy under the same id nothing of them (CA10)", async () => {
    const { hub } = setup();
    expect(await hub.of(OTHER).list()).toEqual([]);
    // Only its own forget request, never the official copy's.
    expect((await hub.of(OTHER).forgets()).map((request) => request.id)).toEqual(["f-other"]);
    expect(() => hub.of(OTHER).signer("twitch")).toThrow(expect.objectContaining({ code: "INVALID_PARAMS" }));
  });

  it("gives a copy of another owner with the same manifest only signed-out accounts, and no sign-in to send (CA10)", async () => {
    const { accounts } = setup();
    const sameManifest = new ModuleAccounts({ accounts, manifest: () => MANIFEST, language: () => "en", signIn: async () => null, askSignOut: async () => false });
    expect((await sameManifest.of(OTHER).list()).map((account) => account.status)).toEqual(["signed-out", "signed-out", "signed-out"]);
    await expect(sameManifest.of(OTHER).signer("twitch").authorize(false)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    // Its own forget request is its own, and the official copy's isn't.
    expect((await sameManifest.of(OTHER).forgets()).map((request) => request.id)).toEqual(["f-other"]);
  });
});

describe("accounts.signIn and accounts.signOut", () => {
  it("asks only for an account and permissions the manifest declares (CA5)", () => {
    const { hub } = setup();
    const suite = hub.of(SUITE);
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
    await expect(hub.of(SUITE).signIn("twitch", ["user:write:chat"])).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    expect(signIn).not.toHaveBeenCalled();
    expect(await hub.of(SUITE).signIn("twitch", ["moderator:read:followers"])).toEqual({ ...signedIn, can: ["read chat messages", "see who follows you"] });
    expect(signIn).toHaveBeenCalledWith(SUITE, "twitch", ["moderator:read:followers"]);
  });

  it("answers null when the user cancels", async () => {
    const { hub } = setup({ signIn: async () => null });
    expect(await hub.of(SUITE).signIn("twitch", [])).toBeNull();
  });

  it("signs out only through Tavora's question, and only a declared account", async () => {
    const askSignOut = vi.fn(async () => true);
    const { hub } = setup({ askSignOut });
    await expect(hub.of(SUITE).signOut("youtube")).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    expect(await hub.of(SUITE).signOut("twitch")).toBe(true);
    expect(askSignOut).toHaveBeenCalledWith(SUITE, "twitch");
  });
});

describe("forget requests", () => {
  it("lists the module's open ones without its owner or the old name, and drops one once confirmed", async () => {
    const { hub, accounts } = setup();
    expect(await hub.of(SUITE).forgets()).toEqual([{ id: "f-1", account: "twitch", userId: "999", at: "2026-12-04T10:00:00.000Z" }] satisfies AccountForgetRequest[]);
    // Another module's request is left alone.
    await hub.of(SUITE).forgotten("f-other");
    expect((await accounts.forgets(OTHER)).map((request) => request.id)).toEqual(["f-other"]);
    await hub.of(SUITE).forgotten("f-1");
    expect(await hub.of(SUITE).forgets()).toEqual([]);
  });

  it("tells the module's listening panels of a change and a new request, and no other module (CA10)", async () => {
    const { hub } = setup();
    const heard: unknown[] = [];
    const other: unknown[] = [];
    const stop = hub.of(SUITE).listen({ changed: (list) => heard.push(["changed", list]), forget: (request) => heard.push(["forget", request]) });
    hub.of(OTHER).listen({ changed: (list) => other.push(list), forget: (request) => other.push(request) });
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
    const signer = hub.of(SUITE).signer("twitch");
    expect([...signer.hosts]).toEqual(["api.twitch.tv"]);
    expect(signer.headers).toEqual(["authorization", "client-id"]);
    expect(signer.refreshes).toBe(true);
    const authorization = await signer.authorize(false);
    expect(authorization.headers).toEqual({ authorization: "Bearer ACCESS-SECRET", "client-id": CLIENT });
    expect(authorization.hide).toEqual(expect.arrayContaining(["ACCESS-SECRET", "REFRESH-SECRET"]));
  });

  it("puts an API key where the manifest says, to its declared hosts only, and never refreshes it", async () => {
    const { hub } = setup();
    const faceit = hub.of(SUITE).signer("faceit");
    expect({ hosts: [...faceit.hosts], headers: faceit.headers, query: faceit.query, refreshes: faceit.refreshes }).toEqual({ hosts: ["open.faceit.com"], headers: ["x-api-key"], query: null, refreshes: false });
    expect((await faceit.authorize(false)).headers).toEqual({ "x-api-key": "FACEIT-KEY-SECRET" });
    const steam = hub.of(SUITE).signer("steam");
    expect(steam.query).toBe("key");
    // Signed out: the module hears no more than that.
    await expect(steam.authorize(false)).rejects.toMatchObject({ code: "PERMISSION_DENIED", message: expect.not.stringMatching(SECRETS) });
  });
});
