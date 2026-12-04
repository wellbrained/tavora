import { createHash, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { mkdir, mkdtemp, readFile, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fingerprint as packFingerprint, LINK_STATEMENT, packModule, PUBLISH_STATEMENT } from "@tavora/pack";
import { OFFICIAL_PINS } from "@tavora/module-schema";
import { describe, expect, it } from "vitest";
import type { AccountView } from "../shared/host-api";
import { AccountClient, AccountFile, deviceOs, type ProfileData, type SavedAccount } from "./account";
import type { Encryptor } from "./discord-store";
import { UserError } from "./messages";
import { SavedFileHeld } from "./saved-file";
import { settleSerial } from "./fsutil";
import { SignIn } from "./sign-in";

// Stands in for safeStorage: reversible, and never the plain text.
const encryptor = (available = true): Encryptor => ({
  ready: async () => available,
  isAvailable: () => available,
  encrypt: async (text) => Buffer.from([...Buffer.from(text)].map((byte) => byte ^ 0x5a)),
  decrypt: async (data) => Buffer.from([...data].map((byte) => byte ^ 0x5a)).toString(),
});

/** One read or write of account.json, each by a store of its own, as at a start of Tavora. */
const loadAccount = (file: string, encryptor: Encryptor) => new AccountFile(file, encryptor).load();
const saveAccount = (file: string, encryptor: Encryptor, account: SavedAccount | null) => new AccountFile(file, encryptor).save(account);

const TOKEN = "t".repeat(43);
const SAVED: SavedAccount = { token: TOKEN, email: "me@example.com", discord: null, createdAt: "2026-10-16T12:00:00.000Z" };
const DEVICE = { id: "dev1", os: "windows", name: "DOMS-PC", createdAt: SAVED.createdAt, lastUsedAt: SAVED.createdAt, current: true };

interface Call {
  method: string;
  url: string;
  body: Record<string, unknown> | undefined;
  auth: string | null;
}

/** A pretend service: answers by "METHOD path", records every call. */
function service(answers: Record<string, (body: Record<string, unknown> | undefined) => Response>) {
  const calls: Call[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    const key = `${method} ${url.replace("https://api.test/v1/account", "") || "/"}`;
    // The profile read at every start, unless a test asks about it: none, and not recorded.
    if (key === "GET /profile" && !answers[key]) return json({ profile: null });
    // The developer side, read with the account: none, and not recorded.
    if (key === "GET /developer" && !answers[key]) return json({ developer: null, keys: [] });
    // The id prefixes, read with the account: none, and not recorded.
    if (key === "GET /prefixes" && !answers[key]) return json({ prefixes: [], max: 3 });
    calls.push({ method, url, body, auth: new Headers(init?.headers).get("authorization") });
    const answer = answers[key];
    return answer ? answer(body) : json({ error: "Not found." }, 404);
  }) as typeof fetch;
  return { calls, fetchImpl };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const EMPTY_PROFILE: ProfileData = { name: "", initials: "", picture: null, updatedAt: null };

function client(fetchImpl: typeof fetch, options: { saved?: SavedAccount | null; deviceName?: string; rawDeviceName?: string; enabled?: boolean; canKeep?: boolean; profile?: ProfileData; discordLogin?: () => Promise<{ code: string; verifier: string }>; save?: (value: SavedAccount | null) => Promise<void> } = {}) {
  const views: AccountView[] = [];
  const kept: (SavedAccount | null)[] = [];
  /** This PC's profile, and every profile the account put in its place. */
  const local = { profile: options.profile ?? EMPTY_PROFILE, applied: [] as ProfileData[] };
  const account = new AccountClient({
    enabled: options.enabled ?? true,
    baseUrl: "https://api.test/",
    fetch: fetchImpl,
    os: "windows",
    ...(options.deviceName ? { deviceName: options.deviceName } : {}),
    ...(options.rawDeviceName ? { rawDeviceName: options.rawDeviceName } : {}),
    language: () => "de",
    canKeepSignIn: () => options.canKeep ?? true,
    signIn: new SignIn({ enabled: options.enabled ?? true, load: async () => options.saved ?? null, save: options.save ?? (async (value) => void kept.push(value)) }),
    onChange: (view) => views.push(view),
    ...(options.discordLogin ? { discordLogin: options.discordLogin } : {}),
    profile: {
      get: async () => local.profile,
      apply: async (profile) => {
        local.profile = profile;
        local.applied.push(profile);
      },
    },
  });
  return { account, views, kept, local };
}

const signedInAnswer = (status: "signed-in" | "created") => () =>
  json({ status, token: TOKEN, device: "dev1", account: { email: "me@example.com", createdAt: SAVED.createdAt } });

describe("signing in", () => {
  it("a late yes from the key store pushes the account view with the sign-in kept", async () => {
    const options = { canKeep: false };
    const { account, views } = client(service({}).fetchImpl, options);
    await account.init();
    expect(account.view().canKeepSignIn).toBe(false);
    options.canKeep = true;
    await account.keyStoreChanged();
    expect(views.at(-1)?.canKeepSignIn).toBe(true);
  });

  it("a late yes before init says nothing", async () => {
    const { account, views } = client(service({}).fetchImpl);
    await account.keyStoreChanged();
    expect(views).toEqual([]);
  });

  it("a late yes reads the sign-in that couldn't be read at start, and signs in with it", async () => {
    const answer = { ready: false };
    const { fetchImpl } = service({ "GET /": () => json({ account: { email: "me@example.com", createdAt: SAVED.createdAt }, devices: [DEVICE] }), "GET /profile": () => json({ profile: null }) });
    const views: AccountView[] = [];
    const account = new AccountClient({
      enabled: true,
      baseUrl: "https://api.test/",
      fetch: fetchImpl,
      os: "windows",
      language: () => "de",
      canKeepSignIn: () => answer.ready,
      signIn: new SignIn({ enabled: true, load: async () => (answer.ready ? SAVED : null), save: async () => undefined }),
      onChange: (view) => views.push(view),
      profile: { get: async () => EMPTY_PROFILE, apply: async () => undefined },
    });
    await account.init();
    expect(account.view().account).toBeNull();
    answer.ready = true;
    await account.keyStoreChanged();
    expect(account.view().account?.email).toBe("me@example.com");
    expect(views.at(-1)?.account).not.toBeNull();
  });

  it("a sign-in made while the key store couldn't be asked is written down when it answers late", async () => {
    const answer = { ready: false };
    const { fetchImpl } = service({
      "POST /code": () => json({ status: "sent" }, 202),
      "POST /verify": signedInAnswer("signed-in"),
      "GET /": () => json({ account: { email: "me@example.com", createdAt: SAVED.createdAt }, devices: [DEVICE] }),
      "GET /profile": () => json({ profile: null }),
    });
    const kept: (SavedAccount | null)[] = [];
    const account = new AccountClient({
      enabled: true,
      baseUrl: "https://api.test/",
      fetch: fetchImpl,
      os: "windows",
      language: () => "de",
      canKeepSignIn: () => answer.ready,
      askCanKeepSignIn: async () => answer.ready,
      signIn: new SignIn({ enabled: true, load: async () => null, save: async (value) => void kept.push(value) }),
      onChange: () => undefined,
      profile: { get: async () => EMPTY_PROFILE, apply: async () => undefined },
    });
    await account.init();
    await account.sendCode("me@example.com");
    await account.verify("123456");
    expect(account.view().account).not.toBeNull();
    expect(kept).toEqual([]);
    answer.ready = true;
    await account.keyStoreChanged();
    expect(kept).toHaveLength(1);
    expect(kept[0]?.email).toBe("me@example.com");
  });

  it("a load asked while an earlier save is still being sealed reads the newer sign-in, and the sealing again can't undo it", async () => {
    const where = path.join(await mkdtemp(path.join(os.tmpdir(), "tavora-account-queue-")), "account.json");
    await saveAccount(where, encryptor(), SAVED);
    const NEWER = { ...SAVED, email: "new@example.com" };
    const slow: Encryptor = {
      ...encryptor(),
      encrypt: async (text) => (await new Promise((resolve) => setTimeout(resolve, 40)), encryptor().encrypt(text)),
      decrypt: async (data, note) => (note && (note.stale = true), encryptor().decrypt(data)),
    };
    const store = new AccountFile(where, slow);
    const saving = store.save(NEWER);
    const loading = store.load();
    await Promise.all([saving, loading]);
    expect(await loadAccount(where, encryptor())).toEqual(NEWER);
  });

  it("signed in while account.json can't be saved (it can't be read or moved): signed in for this run, and the window hears of it", async () => {
    const { fetchImpl } = service({
      "POST /code": () => json({ status: "sent" }, 202),
      "POST /verify": signedInAnswer("signed-in"),
      "GET /": () => json({ account: { email: "me@example.com", createdAt: SAVED.createdAt }, devices: [DEVICE] }),
      "GET /profile": () => json({ profile: null }),
    });
    const held = async () => {
      throw new SavedFileHeld("account.json", Object.assign(new Error("busy"), { code: "EBUSY" }));
    };
    const { account, views } = client(fetchImpl, { save: held });
    await account.init();
    await account.sendCode("me@example.com");
    await account.verify("123456");
    expect(account.view().account).toMatchObject({ email: "me@example.com" });
    expect(views.at(-1)?.account).toMatchObject({ email: "me@example.com" });
  });

  it("sends a code, then signs an existing account in and reads its devices", async () => {
    const { calls, fetchImpl } = service({
      "POST /code": () => json({ status: "sent" }, 202),
      "POST /verify": signedInAnswer("signed-in"),
      "GET /": () => json({ account: { email: "me@example.com", createdAt: SAVED.createdAt }, devices: [DEVICE, { id: 5 }] }),
      "GET /profile": () => json({ profile: null }),
    });
    const { account, kept } = client(fetchImpl);
    await account.init();
    await account.sendCode("  me@example.com ");
    expect(account.view().pending).toEqual({ kind: "sign-in", email: "me@example.com", step: "code" });
    await account.verify("123456");
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      "POST https://api.test/v1/account/code",
      "POST https://api.test/v1/account/verify",
      "GET https://api.test/v1/account",
      "GET https://api.test/v1/account/profile",
    ]);
    expect(calls[0]!.body).toEqual({ email: "me@example.com", language: "de" });
    expect(calls[1]!.body).toEqual({ email: "me@example.com", code: "123456", os: "windows" });
    expect(calls[2]!.auth).toBe(`Bearer ${TOKEN}`);
    expect(kept).toEqual([SAVED]);
    // The token never reaches the host UI; a malformed device is dropped.
    const view = account.view();
    expect(JSON.stringify(view)).not.toContain(TOKEN);
    expect(view).toEqual({ enabled: true, canKeepSignIn: true, account: { email: "me@example.com", discord: null, createdAt: SAVED.createdAt }, discordLogin: false, devices: [DEVICE], pending: null, profileChoice: null, developer: null, publisherKeys: [], pausedKeys: [], unsentNotices: [], keyRequests: [], linkCode: null, publishTokens: [], newPublishToken: null, prefixes: { held: [], max: 3 }, prefixCheck: null });
  });

  it("asks before creating an account for a new address, then creates it with the same code", async () => {
    const { calls, fetchImpl } = service({
      "POST /code": () => json({ status: "sent" }, 202),
      "POST /verify": (body) => (body?.create ? signedInAnswer("created")() : json({ status: "no-account" })),
      "GET /": () => json({ account: { email: "me@example.com" }, devices: [] }),
    });
    const { account } = client(fetchImpl);
    await account.sendCode("me@example.com");
    await account.verify("654321");
    expect(account.view().pending).toEqual({ kind: "sign-in", email: "me@example.com", step: "create" });
    expect(account.view().account).toBeNull();
    // Not without the age confirmation, and nothing is sent then.
    await expect(account.create(false)).rejects.toMatchObject({ key: "account.error.ageRequired" });
    expect(calls).toHaveLength(2);
    await account.create(true);
    expect(calls[2]!.body).toEqual({ email: "me@example.com", code: "654321", os: "windows", create: true });
    expect(account.view().account?.email).toBe("me@example.com");
  });

  it("turns the service's reasons into messages, with the wait for too many tries", async () => {
    const { fetchImpl } = service({
      "POST /code": () => json({ reason: "too-many" }, 429, { "retry-after": "900" }),
      "POST /verify": () => json({ reason: "wrong-code" }, 400),
    });
    const { account } = client(fetchImpl);
    await expect(account.sendCode("me@example.com")).rejects.toMatchObject({ key: "account.error.tooMany", params: { minutes: 15 } });
    await expect(account.verify("123456")).rejects.toMatchObject({ key: "account.error.noCode" });
    (account as unknown as { pending: unknown }).pending = { kind: "sign-in", email: "me@example.com", step: "code" };
    await expect(account.verify("123456")).rejects.toMatchObject({ key: "account.error.wrongCode" });
  });

  it("says the account is suspended when sign-in is refused for it", async () => {
    const { fetchImpl } = service({ "POST /verify": () => json({ reason: "suspended" }, 403) });
    const { account } = client(fetchImpl);
    (account as unknown as { pending: unknown }).pending = { kind: "sign-in", email: "me@example.com", step: "code" };
    await expect(account.verify("123456")).rejects.toMatchObject({ key: "account.error.suspended" });
    expect(account.view().account).toBeNull();
  });

  it("says when the service cannot be reached or accounts are off", async () => {
    const offline = client((async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch);
    await expect(offline.account.sendCode("me@example.com")).rejects.toMatchObject({ key: "account.error.unreachable" });
    const off = client(service({ "POST /code": () => json({ reason: "unavailable" }, 503) }).fetchImpl);
    await expect(off.account.sendCode("me@example.com")).rejects.toBeInstanceOf(UserError);
    await expect(off.account.sendCode("me@example.com")).rejects.toMatchObject({ key: "account.error.unavailable" });
    // The day's emails are used up: when it works again, in the user's language.
    const full = client(service({ "POST /code": () => json({ reason: "daily-limit", retryAt: "2026-10-17T00:00:00.000Z" }, 503) }).fetchImpl);
    await expect(full.account.sendCode("me@example.com")).rejects.toMatchObject({ key: "account.error.dailyLimit" });
    const fullNoTime = client(service({ "POST /code": () => json({ reason: "daily-limit" }, 503) }).fetchImpl);
    await expect(fullNoTime.account.sendCode("me@example.com")).rejects.toMatchObject({ key: "account.error.dailyLimitSoon" });
    // A service from before accounts answers 404.
    const old = client(service({}).fetchImpl);
    await expect(old.account.sendCode("me@example.com")).rejects.toMatchObject({ key: "account.error.unavailable" });
  });

  it("does nothing while accounts are switched off", async () => {
    const { calls, fetchImpl } = service({});
    const { account } = client(fetchImpl, { enabled: false, saved: SAVED });
    await account.init();
    expect(account.view()).toMatchObject({ enabled: false, account: null });
    await expect(account.sendCode("me@example.com")).rejects.toMatchObject({ key: "error.notAllowed" });
    await account.refresh();
    expect(calls).toEqual([]);
  });

  it("keeps the sign-in only in memory where it cannot be encrypted", async () => {
    const { fetchImpl } = service({ "POST /code": () => json({}, 202), "POST /verify": signedInAnswer("signed-in"), "GET /": () => json({ devices: [] }) });
    const { account, kept } = client(fetchImpl, { canKeep: false });
    await account.sendCode("me@example.com");
    await account.verify("123456");
    expect(account.view()).toMatchObject({ canKeepSignIn: false, account: { email: "me@example.com" } });
    expect(kept).toEqual([]);
  });
});

describe("what a code waits for", () => {
  const CODE = "654321";
  const TICKET = "k".repeat(43);

  it("goes code requested, code entered, then create with that same code; the code never reaches the host UI", async () => {
    const { calls, fetchImpl } = service({
      "POST /code": () => json({ status: "sent" }, 202),
      "POST /verify": (body) => (body?.create ? signedInAnswer("created")() : json({ status: "no-account" })),
      "GET /": () => json({ account: { email: "me@example.com" }, devices: [] }),
    });
    const { account, views } = client(fetchImpl);
    await account.sendCode("me@example.com");
    expect(account.view().pending).toEqual({ kind: "sign-in", email: "me@example.com", step: "code" });
    await account.verify(CODE);
    expect(account.view().pending).toEqual({ kind: "sign-in", email: "me@example.com", step: "create" });
    await account.create(true);
    expect(calls.find((call) => call.body?.create)!.body).toMatchObject({ email: "me@example.com", code: CODE, create: true });
    expect(account.view().pending).toBeNull();
    expect(views.length).toBeGreaterThan(2);
    for (const view of views) expect(JSON.stringify(view)).not.toContain(CODE);
  });

  it("an expired code is refused and the step stays, so a new code can be asked for and entered", async () => {
    let expired = true;
    const { fetchImpl } = service({
      "POST /code": () => {
        expired = false;
        return json({ status: "sent" }, 202);
      },
      "POST /verify": () => (expired ? json({ error: "That code is wrong or has expired.", reason: "wrong-code" }, 400) : signedInAnswer("signed-in")()),
      "GET /": () => json({ account: { email: "me@example.com" }, devices: [] }),
    });
    const { account } = client(fetchImpl);
    await account.sendCode("me@example.com");
    expired = true;
    await expect(account.verify("111111")).rejects.toMatchObject({ key: "account.error.wrongCode" });
    expect(account.view().pending).toEqual({ kind: "sign-in", email: "me@example.com", step: "code" });
    await account.sendCode("me@example.com");
    await account.verify("222222");
    expect(account.view().account?.email).toBe("me@example.com");
    expect(account.view().pending).toBeNull();
  });

  it("a code that expired before Create goes back to the code step with a short message, and a new code works", async () => {
    // The service answers an expired code like a wrong one (reason "wrong-code"); the old code stuck the user on Create.
    let expired = false;
    const { fetchImpl } = service({
      "POST /code": () => {
        expired = false;
        return json({ status: "sent" }, 202);
      },
      "POST /verify": (body) => (body?.create && expired ? json({ error: "That code is wrong or has expired.", reason: "wrong-code" }, 400) : json({ status: "no-account" })),
    });
    const { account, views } = client(fetchImpl);
    await account.sendCode("me@example.com");
    await account.verify(CODE);
    expect(account.view().pending).toEqual({ kind: "sign-in", email: "me@example.com", step: "create" });
    expired = true;
    await expect(account.create(true)).rejects.toMatchObject({ key: "account.error.codeExpired" });
    expect(account.view().pending).toEqual({ kind: "sign-in", email: "me@example.com", step: "code" });
    expect(views.at(-1)!.pending).toEqual({ kind: "sign-in", email: "me@example.com", step: "code" });
    // Create needs a checked code again.
    await expect(account.create(true)).rejects.toMatchObject({ key: "account.error.noCode" });
    // A new code gets the user to Create once more.
    await account.sendCode("me@example.com");
    await account.verify(CODE);
    expect(account.view().pending).toEqual({ kind: "sign-in", email: "me@example.com", step: "create" });
    account.cancel();
    expect(account.view().pending).toBeNull();
  });

  it("signing out while a code is pending forgets it, and the code can't be used after", async () => {
    const { calls, fetchImpl } = service({
      "POST /email/code": () => json({ status: "sent" }, 202),
      "POST /delete/code": () => json({ status: "sent" }, 202),
      "POST /sign-out": () => new Response(null, { status: 204 }),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.sendEmailCode("new@example.com");
    expect(account.view().pending).toEqual({ kind: "change-email", email: "new@example.com", proof: "none" });
    await account.signOut();
    expect(account.view().pending).toBeNull();
    expect(account.view().account).toBeNull();
    await expect(account.changeEmail(CODE)).rejects.toMatchObject({ key: "account.error.noCode" });
    expect(calls.some((call) => call.url.endsWith("/email"))).toBe(false);
  });

  it("a sign-in the service no longer knows forgets a pending code too", async () => {
    const { fetchImpl } = service({
      "POST /delete/code": () => json({ status: "sent" }, 202),
      "POST /delete": () => json({ error: "Signed out." }, 401),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.sendDeleteCode();
    expect(account.view().pending).toEqual({ kind: "delete" });
    await expect(account.deleteAccount(CODE)).rejects.toMatchObject({ key: "account.error.signedOut" });
    expect(account.view().pending).toBeNull();
  });

  it("a Discord ticket lives only in its question: asking for an email code instead drops it", async () => {
    const { calls, fetchImpl } = service({
      "POST /discord/sign-in": () => json({ status: "no-account", ticket: TICKET, discord: { name: "alex" } }),
      "POST /code": () => json({ status: "sent" }, 202),
      "POST /verify": (body) => (body?.create ? signedInAnswer("created")() : json({ status: "no-account" })),
      "GET /": () => json({ account: { email: "me@example.com" }, devices: [] }),
    });
    const { account, views } = client(fetchImpl, { discordLogin: async () => ({ code: "c", verifier: "v" }) });
    await account.discordSignIn();
    expect(account.view().pending).toEqual({ kind: "discord-create", name: "alex" });
    await account.sendCode("me@example.com");
    expect(account.view().pending).toEqual({ kind: "sign-in", email: "me@example.com", step: "code" });
    await expect(account.create(true)).rejects.toMatchObject({ key: "account.error.noCode" });
    await account.verify(CODE);
    await account.create(true);
    expect(calls.some((call) => call.url.endsWith("/discord/create"))).toBe(false);
    for (const view of views) expect(JSON.stringify(view)).not.toContain(TICKET);
  });
});

describe("signed in", () => {
  it("forgets a sign-in the service no longer knows", async () => {
    const { fetchImpl } = service({ "GET /": () => json({ reason: "signed-out" }, 401) });
    const { account, kept } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await expect(account.refresh()).rejects.toMatchObject({ key: "account.error.signedOut" });
    expect(account.view().account).toBeNull();
    expect(kept).toEqual([null]);
  });

  it("signs out on this PC even when the service cannot be reached", async () => {
    const { account, kept } = client((async () => {
      throw new TypeError("offline");
    }) as typeof fetch, { saved: SAVED });
    await account.init();
    await account.signOut();
    expect(account.view().account).toBeNull();
    expect(kept).toEqual([null]);
  });

  it("changes the email with a code to the new address and one to the current address, then reads the devices again", async () => {
    const { calls, fetchImpl } = service({
      "POST /email/code": () => json({ status: "sent", current: "email" }, 202),
      "POST /email": () => json({ account: { email: "new@example.com", createdAt: SAVED.createdAt } }),
      "GET /": () => json({ account: { email: "new@example.com" }, devices: [DEVICE] }),
    });
    const { account, kept } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.sendEmailCode("new@example.com");
    expect(calls[0]!.body).toEqual({ email: "new@example.com", confirmCurrent: true, language: "de" });
    expect(account.view().pending).toEqual({ kind: "change-email", email: "new@example.com", proof: "code" });
    // Without the current address's code nothing is sent.
    await expect(account.changeEmail("111111")).rejects.toMatchObject({ key: "account.error.wrongCurrentCode" });
    expect(calls).toHaveLength(1);
    await account.changeEmail("111111", "222222");
    expect(calls[1]!.body).toEqual({ email: "new@example.com", code: "111111", currentCode: "222222", language: "de" });
    expect(account.view()).toMatchObject({ account: { email: "new@example.com" }, pending: null, devices: [DEVICE] });
    expect(kept).toEqual([{ ...SAVED, email: "new@example.com" }]);
  });

  it("goes on with the new sign-in the change hands back, as every sign-in ended, this one too (audit 2026-11-22)", async () => {
    const renewed = "n".repeat(43);
    const { calls, fetchImpl } = service({
      "POST /email/code": () => json({ status: "sent", current: "email" }, 202),
      "POST /email": () => json({ account: { email: "new@example.com", createdAt: SAVED.createdAt }, token: renewed, device: "dev2" }),
      "GET /": () => json({ account: { email: "new@example.com" }, devices: [{ ...DEVICE, id: "dev2" }] }),
    });
    const { account, kept } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.sendEmailCode("new@example.com");
    await account.changeEmail("111111", "222222");
    // Kept on disk, and every call from now on goes with it.
    expect(kept.at(-1)).toEqual({ ...SAVED, token: renewed, email: "new@example.com" });
    expect(account.token()).toBe(renewed);
    expect(calls.at(-1)).toMatchObject({ method: "GET", auth: `Bearer ${renewed}` });
  });

  it("keeps the new sign-in when a request sent with the old one answers 401 afterwards", async () => {
    const renewed = "n".repeat(43);
    const { fetchImpl: inner } = service({
      "POST /email/code": () => json({ status: "sent", current: "email" }, 202),
      "POST /email": () => json({ account: { email: "new@example.com", createdAt: SAVED.createdAt }, token: renewed, device: "dev2" }),
      "GET /": () => json({ account: { email: "new@example.com" }, devices: [{ ...DEVICE, id: "dev2" }] }),
    });
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes("/v1/leaderboards")) {
        await held;
        return json({ error: "Signed out." }, 401);
      }
      return inner(input, init);
    }) as typeof fetch;
    const { account, kept } = client(fetchImpl, { saved: SAVED });
    await account.init();
    const board = account.leaderboardRequest("GET", "/x");
    await account.sendEmailCode("new@example.com");
    await account.changeEmail("111111", "222222");
    release();
    expect(await board).toMatchObject({ status: 401 });
    expect(account.token()).toBe(renewed);
    expect(kept.at(-1)).not.toBeNull();
  });

  /** A service that holds `POST <step>` (as while its mail goes out) and answers 401 to the old sign-in meanwhile. */
  function heldStep(step: string, answer: () => Response) {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let stepSent: () => void = () => undefined;
    const sent = new Promise<void>((resolve) => (stepSent = resolve));
    const { fetchImpl: inner } = service({
      "POST /email/code": () => json({ status: "sent", current: "email" }, 202),
      "POST /email/remove/code": () => json({ status: "sent" }, 202),
      "POST /discord/remove/code": () => json({ status: "sent" }, 202),
      "GET /": () => json({ account: { email: "new@example.com" }, devices: [DEVICE] }),
    });
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const auth = new Headers(init?.headers).get("authorization");
      if (init?.method === "POST" && url.endsWith(`/v1/account${step}`)) {
        stepSent();
        await held;
        return answer();
      }
      // The step already ended the old sign-in on the service.
      if (auth === `Bearer ${SAVED.token}` && (url.includes("/v1/leaderboards") || url.endsWith("/v1/account"))) return json({ error: "Signed out." }, 401);
      return inner(input, init);
    }) as typeof fetch;
    return { fetchImpl, release: () => release(), sent };
  }

  it("keeps the sign-in when a 401 for the old one lands before the change's answer brings the new one (hunt 2026-11-25 A1)", async () => {
    const renewed = "n".repeat(43);
    const { fetchImpl, release, sent } = heldStep("/email", () => json({ account: { email: "new@example.com", createdAt: SAVED.createdAt }, token: renewed, device: "dev2" }));
    const { account, kept } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.sendEmailCode("new@example.com");
    const change = account.changeEmail("111111", "222222");
    await sent;
    // Both kinds of request: a module's leaderboard call and one of the account's own.
    const board = account.leaderboardRequest("GET", "/x");
    const read = account.refresh().then(() => null, (error: unknown) => error);
    // Both 401s are in before the change answers.
    await new Promise((resolve) => setTimeout(resolve, 10));
    release();
    await change;
    expect(await board).toMatchObject({ status: 401 });
    expect(await read).toMatchObject({ key: "account.error.signedOut" });
    expect(account.token()).toBe(renewed);
    expect(account.view().account).toMatchObject({ email: "new@example.com" });
    expect(kept).not.toContain(null);
    expect(kept.at(-1)).toMatchObject({ token: renewed });
  });

  it("keeps the sign-in through the same window when removing the email or the Discord login", async () => {
    for (const [step, run] of [
      ["/email/remove", async (account: AccountClient) => (await account.sendRemoveEmailCode(), account.removeEmail("111111"))],
      ["/discord/remove", async (account: AccountClient) => (await account.sendDisconnectDiscordCode(), account.disconnectDiscord("111111"))],
    ] as const) {
      const renewed = "r".repeat(43);
      const { fetchImpl, release, sent } = heldStep(step, () => json({ account: { email: "new@example.com", discord: null }, token: renewed }));
      const { account, kept } = client(fetchImpl, { saved: { ...SAVED, discord: "nik" } });
      await account.init();
      const done = run(account);
      await sent;
      const board = account.leaderboardRequest("GET", "/x");
      await new Promise((resolve) => setTimeout(resolve, 10));
      release();
      await done;
      expect(await board).toMatchObject({ status: 401 });
      expect(account.token()).toBe(renewed);
      expect(kept).not.toContain(null);
    }
  });

  it("still signs out on that 401 when the change fails and the old sign-in stays the PC's", async () => {
    const { fetchImpl, release, sent } = heldStep("/email", () => json({ error: "Signed out." }, 401));
    const { account, kept } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.sendEmailCode("new@example.com");
    const change = account.changeEmail("111111", "222222").catch((error: unknown) => error);
    await sent;
    const board = account.leaderboardRequest("GET", "/x");
    release();
    expect(await change).toMatchObject({ key: "account.error.signedOut" });
    expect(await board).toMatchObject({ status: 401 });
    expect(account.token()).toBeNull();
    expect(kept.at(-1)).toBeNull();
  });

  it("says which code was wrong and keeps the step", async () => {
    const { fetchImpl } = service({
      "POST /email/code": () => json({ status: "sent", current: "email" }, 202),
      "POST /email": () => json({ error: "Wrong.", reason: "wrong-current-code" }, 400),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.sendEmailCode("new@example.com");
    await expect(account.changeEmail("111111", "222222")).rejects.toMatchObject({ key: "account.error.wrongCurrentCode" });
    expect(account.view().pending).toMatchObject({ kind: "change-email", proof: "code" });
  });

  it("adds an email to a Discord-only account with a code and a fresh Discord sign-in", async () => {
    const { calls, fetchImpl } = service({
      "POST /email/code": () => json({ status: "sent", current: "discord" }, 202),
      "POST /email": () => json({ account: { email: "new@example.com", discord: { name: "alex" }, createdAt: SAVED.createdAt } }),
      "GET /": () => json({ account: { email: "new@example.com" }, devices: [DEVICE] }),
    });
    const { account } = client(fetchImpl, { saved: { ...SAVED, email: null, discord: "alex" }, discordLogin: async () => ({ code: "discordcode", verifier: "v".repeat(43) }) });
    await account.init();
    await account.sendEmailCode("new@example.com");
    expect(account.view().pending).toEqual({ kind: "change-email", email: "new@example.com", proof: "discord" });
    await account.changeEmail("111111");
    expect(calls[1]!.body).toEqual({ email: "new@example.com", code: "111111", discord: { code: "discordcode", verifier: "v".repeat(43) }, language: "de" });
    expect(account.view()).toMatchObject({ account: { email: "new@example.com" }, pending: null });
  });

  it("with a service from before, asks only for the new address's code, as then", async () => {
    const { calls, fetchImpl } = service({
      "POST /email/code": () => json({ status: "sent" }, 202),
      "POST /email": () => json({ account: { email: "new@example.com", createdAt: SAVED.createdAt } }),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.sendEmailCode("new@example.com");
    expect(account.view().pending).toEqual({ kind: "change-email", email: "new@example.com", proof: "none" });
    await account.changeEmail("111111");
    expect(calls[1]!.body).toEqual({ email: "new@example.com", code: "111111", language: "de" });
    expect(account.view()).toMatchObject({ account: { email: "new@example.com" }, pending: null });
  });

  it("deletes the account with a code and forgets it here", async () => {
    const { calls, fetchImpl } = service({ "POST /delete/code": () => json({ status: "sent" }, 202), "POST /delete": () => new Response(null, { status: 204 }) });
    const { account, kept } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await expect(account.deleteAccount("222222")).rejects.toMatchObject({ key: "account.error.noCode" });
    await account.sendDeleteCode();
    await account.deleteAccount("222222");
    expect(calls.map((call) => call.auth)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);
    expect(account.view()).toMatchObject({ account: null, pending: null });
    expect(kept).toEqual([null]);
  });

  it("signs out another device and reads the list again", async () => {
    const { calls, fetchImpl } = service({ "DELETE /devices/dev2": () => new Response(null, { status: 204 }), "GET /": () => json({ devices: [DEVICE] }) });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.signOutDevice("dev2");
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(["DELETE https://api.test/v1/account/devices/dev2", "GET https://api.test/v1/account"]);
    expect(account.view().devices).toEqual([DEVICE]);
  });

  it("names a device after its PC, gives an unnamed sign-in this PC's name, and renames one", async () => {
    let devices: { name: string | null }[] = [{ ...DEVICE, name: null }];
    const { calls, fetchImpl } = service({
      "GET /": () => json({ devices }),
      "PUT /devices/dev1/name": (body) => {
        devices = [{ ...DEVICE, name: String(body?.name) }];
        return new Response(null, { status: 204 });
      },
    });
    const { account } = client(fetchImpl, { saved: SAVED, deviceName: "  GAMING-PC  " });
    await account.init();
    await account.refresh();
    expect(calls.find((call) => call.method === "PUT")!.body).toEqual({ name: "GAMING-PC" });
    expect(account.view().devices![0]!.name).toBe("GAMING-PC");
    await account.renameDevice("dev1", " Living room ");
    expect(calls.filter((call) => call.method === "PUT").at(-1)!.body).toEqual({ name: "Living room" });
    expect(account.view().devices![0]!.name).toBe("Living room");
  });

  it("a rename that went through is not a failed rename when looking at the list again fails", async () => {
    let listing = true;
    const { fetchImpl } = service({
      "GET /": () => (listing ? json({ devices: [{ ...DEVICE, name: "Old" }] }) : new Response(null, { status: 503 })),
      "PUT /devices/dev1/name": () => new Response(null, { status: 204 }),
    });
    const { account } = client(fetchImpl, { saved: SAVED, deviceName: "Old" });
    await account.init();
    await account.refresh();
    listing = false;
    await account.renameDevice("dev1", "New name");
    expect(account.view().devices![0]!.name).toBe("New name");
  });
});

describe("a device still going by its network name", () => {
  const named = (name: string) => {
    let devices = [{ ...DEVICE, name }];
    const { calls, fetchImpl } = service({
      "GET /": () => json({ devices }),
      "PUT /devices/dev1/name": (body) => {
        devices = [{ ...DEVICE, name: String(body?.name) }];
        return new Response(null, { status: 204 });
      },
    });
    return { calls, fetchImpl };
  };

  it("gets this PC's friendly name", async () => {
    const { calls, fetchImpl } = named("MacBookPro.fritz.box");
    const { account } = client(fetchImpl, { saved: SAVED, deviceName: "Brain MacBook Pro", rawDeviceName: "MacBookPro.fritz.box" });
    await account.init();
    await account.refresh();
    expect(calls.find((call) => call.method === "PUT")!.body).toEqual({ name: "Brain MacBook Pro" });
    expect(account.view().devices![0]!.name).toBe("Brain MacBook Pro");
  });

  it("keeps a name the user typed", async () => {
    const { calls, fetchImpl } = named("Living room");
    const { account } = client(fetchImpl, { saved: SAVED, deviceName: "Brain MacBook Pro", rawDeviceName: "MacBookPro.fritz.box" });
    await account.init();
    await account.refresh();
    expect(calls.some((call) => call.method === "PUT")).toBe(false);
  });
});

describe("the sign-in on disk", () => {
  it("signing out right after a save still being sealed leaves no file, and quitting waits for it", async () => {
    const where = path.join(await mkdtemp(path.join(os.tmpdir(), "tavora-account-order-")), "account.json");
    const slow: Encryptor = { ...encryptor(), encrypt: async (text) => (await new Promise((resolve) => setTimeout(resolve, 60)), encryptor().encrypt(text)) };
    const file = new AccountFile(where, slow);
    const saving = file.save(SAVED);
    const signingOut = file.save(null);
    await settleSerial();
    await Promise.all([saving, signingOut]);
    await expect(stat(where)).rejects.toThrow();
  });

  it("seals a sign-in again, once, when the system says its key moved on", async () => {
    const where = path.join(await mkdtemp(path.join(os.tmpdir(), "tavora-account-stale-")), "account.json");
    await saveAccount(where, encryptor(), SAVED);
    const before = await readFile(where, "utf8");
    let encrypted = 0;
    const moved: Encryptor = {
      ...encryptor(),
      encrypt: async (text) => (encrypted++, encryptor().encrypt(text)),
      decrypt: async (data, note) => (note && (note.stale = true), encryptor().decrypt(data)),
    };
    expect(await loadAccount(where, moved)).toEqual(SAVED);
    expect(encrypted).toBe(1);
    expect(JSON.parse(await readFile(where, "utf8")).data).toBe(JSON.parse(before).data);
  });

  it("signing out while the sign-in is being read: the sealed-again copy is not written back", async () => {
    const where = path.join(await mkdtemp(path.join(os.tmpdir(), "tavora-account-stale-out-")), "account.json");
    await saveAccount(where, encryptor(), SAVED);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const moved: Encryptor = {
      ...encryptor(),
      decrypt: async (data, note) => {
        const text = await encryptor().decrypt(data);
        await gate;
        if (note) note.stale = true;
        return text;
      },
    };
    const account = new AccountFile(where, moved);
    const loading = account.load();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const signingOut = account.save(null);
    release();
    await Promise.all([loading, signingOut]);
    await settleSerial();
    await expect(stat(where)).rejects.toThrow();
  });

  const file = async () => path.join(await mkdtemp(path.join(os.tmpdir(), "tavora-account-")), "account.json");

  it("is kept encrypted and read back", async () => {
    const where = await file();
    await saveAccount(where, encryptor(), SAVED);
    expect(await readFile(where, "utf8")).not.toContain(TOKEN);
    expect(await loadAccount(where, encryptor())).toEqual(SAVED);
  });

  it("is removed on sign-out, and never written without encryption", async () => {
    const where = await file();
    await saveAccount(where, encryptor(), SAVED);
    await saveAccount(where, encryptor(), null);
    await expect(stat(where)).rejects.toThrow();
    await saveAccount(where, encryptor(false), SAVED);
    await expect(stat(where)).rejects.toThrow();
  });

  it("reads a damaged or foreign file as signed out", async () => {
    const where = await file();
    await saveAccount(where, encryptor(), { ...SAVED, token: "short" });
    expect(await loadAccount(where, encryptor())).toBeNull();
    expect(await loadAccount(where, encryptor(false))).toBeNull();
    expect(await loadAccount(path.join(where, "missing"), encryptor())).toBeNull();
  });

  it("names the operating system only", () => {
    expect([deviceOs("win32"), deviceOs("linux"), deviceOs("darwin"), deviceOs("freebsd")]).toEqual(["windows", "linux", "macos", "other"]);
  });
});

describe("the profile in the account", () => {
  const ALEX: ProfileData = { name: "Alex", initials: "AX", picture: "cGlj", updatedAt: "2026-10-16T10:00:00.000Z" };
  const OTHER = { name: "Sam", initials: "SM", picture: null, updatedAt: "2026-10-16T11:00:00.000Z" };
  const signInWith = (answers: Record<string, (body: Record<string, unknown> | undefined) => Response>) =>
    service({ "POST /code": () => json({}, 202), "POST /verify": signedInAnswer("signed-in"), "GET /": () => json({ devices: [] }), ...answers });

  it("a new account takes this PC's profile", async () => {
    const { calls, fetchImpl } = signInWith({ "GET /profile": () => json({ profile: null }), "PUT /profile": (body) => json({ profile: body }) });
    const { account, local } = client(fetchImpl, { profile: ALEX });
    await account.sendCode("me@example.com");
    await account.verify("123456");
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual(ALEX);
    expect(local.applied).toEqual([]);
  });

  it("a PC with the empty default takes the account's quietly", async () => {
    const { fetchImpl } = signInWith({ "GET /profile": () => json({ profile: ALEX }) });
    const { account, local } = client(fetchImpl);
    await account.sendCode("me@example.com");
    await account.verify("123456");
    expect(local.applied).toEqual([ALEX]);
    expect(account.view().profileChoice).toBeNull();
  });

  it("asks once when both have a different profile, and keeps the answer", async () => {
    const { calls, fetchImpl } = signInWith({ "GET /profile": () => json({ profile: OTHER }), "PUT /profile": (body) => json({ profile: body }) });
    const first = client(fetchImpl, { profile: ALEX });
    await first.account.sendCode("me@example.com");
    await first.account.verify("123456");
    expect(first.account.view().profileChoice).toEqual({ name: "Sam", initials: "SM", picture: false });
    expect(first.local.applied).toEqual([]);
    await first.account.chooseProfile("account");
    expect(first.local.applied).toEqual([OTHER]);
    expect(first.account.view().profileChoice).toBeNull();

    const second = client(fetchImpl, { profile: ALEX });
    await second.account.sendCode("me@example.com");
    await second.account.verify("123456");
    await second.account.chooseProfile("pc");
    const put = calls.filter((call) => call.method === "PUT").at(-1)!;
    // This PC's profile, made the newest so every other PC takes it.
    expect(put.body).toMatchObject({ name: "Alex", initials: "AX", picture: "cGlj" });
    expect(Date.parse(String(put.body!.updatedAt))).toBeGreaterThan(Date.parse(OTHER.updatedAt));
  });

  it("at a start, the newer one wins", async () => {
    const newer = service({ "GET /profile": () => json({ profile: OTHER }) });
    const pcOlder = client(newer.fetchImpl, { saved: SAVED, profile: ALEX });
    await pcOlder.account.init();
    await expect.poll(() => pcOlder.local.applied).toEqual([OTHER]);

    const older = service({ "GET /profile": () => json({ profile: { ...OTHER, updatedAt: "2026-10-16T09:00:00.000Z" } }), "PUT /profile": (body) => json({ profile: body }) });
    const pcNewer = client(older.fetchImpl, { saved: SAVED, profile: ALEX });
    await pcNewer.account.init();
    await expect.poll(() => older.calls.some((call) => call.method === "PUT")).toBe(true);
    expect(pcNewer.local.applied).toEqual([]);
  });

  it("sends a change up, and takes a newer one the account already had", async () => {
    const { calls, fetchImpl } = service({ "PUT /profile": () => json({ profile: OTHER }) });
    const { account, local } = client(fetchImpl, { saved: SAVED, profile: ALEX });
    (account as unknown as { saved: SavedAccount }).saved = SAVED;
    await account.profileChanged();
    expect(calls.map((call) => call.method)).toEqual(["PUT"]);
    expect(local.applied).toEqual([OTHER]);
  });

  it("sends nothing while signed out", async () => {
    const { calls, fetchImpl } = service({});
    const { account } = client(fetchImpl, { profile: ALEX });
    await account.profileChanged();
    expect(calls).toEqual([]);
  });
});

describe("Discord login", () => {
  const LOGIN = { code: "codewellbrained", verifier: "v".repeat(43) };
  const discordAccount = (email: string | null, name: string | null) => ({ email, discord: name ? { name } : null, createdAt: SAVED.createdAt });

  it("signs a known Discord login in, keeping its username and no email", async () => {
    const { calls, fetchImpl } = service({
      "POST /discord/sign-in": () => json({ status: "signed-in", token: TOKEN, device: "dev1", account: discordAccount(null, "alex") }),
      "GET /": () => json({ account: discordAccount(null, "alex"), devices: [] }),
    });
    const { account, kept } = client(fetchImpl, { discordLogin: async () => LOGIN });
    await account.discordSignIn();
    expect(calls[0]!.body).toEqual({ ...LOGIN, os: "windows" });
    expect(account.view()).toMatchObject({ discordLogin: true, account: { email: null, discord: { name: "alex" } } });
    expect(kept[0]).toEqual({ token: TOKEN, email: null, discord: "alex", createdAt: SAVED.createdAt });
  });

  it("asks before making an account for a new Discord login, and needs the age tick", async () => {
    const { calls, fetchImpl } = service({
      "POST /discord/sign-in": () => json({ status: "no-account", ticket: "t".repeat(43), discord: { name: "alex" } }),
      "POST /discord/create": () => json({ status: "created", token: TOKEN, device: "dev1", account: discordAccount(null, "alex") }),
    });
    const { account } = client(fetchImpl, { discordLogin: async () => LOGIN });
    await account.discordSignIn();
    expect(account.view().pending).toEqual({ kind: "discord-create", name: "alex" });
    await expect(account.create(false)).rejects.toMatchObject({ key: "account.error.ageRequired" });
    await account.create(true);
    expect(calls.find((call) => call.url.endsWith("/discord/create"))!.body).toEqual({ ticket: "t".repeat(43), os: "windows" });
    expect(account.view().account).toMatchObject({ discord: { name: "alex" } });
  });

  it("connects and disconnects Discord, removes the email with a code, and says why the last method stays", async () => {
    const { calls, fetchImpl } = service({
      "POST /discord/code": () => json({ status: "sent" }, 202),
      "POST /discord": () => json({ account: discordAccount("me@example.com", "alex") }),
      "POST /email/remove/code": () => json({ status: "sent" }, 202),
      "POST /email/remove": () => json({ account: discordAccount(null, "alex") }),
      "POST /discord/remove/code": () => json({ status: "sent" }, 202),
      "POST /discord/remove": () => json({ reason: "last-method" }, 409),
    });
    const { account, kept } = client(fetchImpl, { saved: SAVED, discordLogin: async () => LOGIN });
    await account.init();
    // Connecting: a code to the account's address first, then the Discord sign-in goes along with it.
    await expect(account.connectDiscord("654321")).rejects.toMatchObject({ key: "account.error.noCode" });
    await account.sendConnectDiscordCode();
    expect(account.view().pending).toEqual({ kind: "connect-discord" });
    await account.connectDiscord("654321");
    expect(calls.find((call) => call.url.endsWith("/discord"))!.body).toEqual({ ...LOGIN, emailCode: "654321" });
    expect(account.view().pending).toBeNull();
    expect(account.view().account).toMatchObject({ email: "me@example.com", discord: { name: "alex" } });
    // No code asked for yet: nothing is removed.
    await expect(account.removeEmail("123456")).rejects.toMatchObject({ key: "account.error.noCode" });
    await account.sendRemoveEmailCode();
    expect(account.view().pending).toEqual({ kind: "remove-email" });
    await account.removeEmail("123456");
    expect(calls.find((call) => call.url.endsWith("/email/remove"))!.body).toEqual({ code: "123456" });
    expect(account.view().pending).toBeNull();
    expect(kept.at(-1)).toMatchObject({ email: null, discord: "alex" });
    // Disconnecting needs a code to the address too; no Discord sign-in, so a lost login can always go.
    await expect(account.disconnectDiscord("111111")).rejects.toMatchObject({ key: "account.error.noCode" });
    await account.sendDisconnectDiscordCode();
    expect(account.view().pending).toEqual({ kind: "remove-discord" });
    await expect(account.disconnectDiscord("111111")).rejects.toMatchObject({ key: "account.error.lastMethod" });
    expect(calls.find((call) => call.url.endsWith("/discord/remove"))!.body).toEqual({ code: "111111" });
    expect(account.view().account).toMatchObject({ discord: { name: "alex" } });
  });

  it("goes on with the new sign-in removing a way in hands back, as every sign-in ended with it (audit run 7)", async () => {
    const [first, second] = ["n".repeat(43), "m".repeat(43)];
    let now = discordAccount("me@example.com", null);
    const { calls, fetchImpl } = service({
      "POST /discord/remove/code": () => json({ status: "sent" }, 202),
      "POST /discord/remove": () => json({ account: discordAccount("me@example.com", null), token: first, device: "dev2" }),
      "POST /email/remove/code": () => json({ status: "sent" }, 202),
      "POST /email/remove": () => json({ account: (now = discordAccount(null, "alex")), token: second, device: "dev3" }),
      "GET /": () => json({ account: now, devices: [{ ...DEVICE, id: "dev2" }] }),
    });
    const { account, kept } = client(fetchImpl, { saved: { ...SAVED, discord: "alex" } });
    await account.init();
    await account.sendDisconnectDiscordCode();
    await account.disconnectDiscord("111111");
    expect(kept.at(-1)).toEqual({ ...SAVED, token: first, discord: null });
    expect(account.token()).toBe(first);
    expect(calls.at(-1)).toMatchObject({ method: "GET", auth: `Bearer ${first}` });
    await account.sendRemoveEmailCode();
    await account.removeEmail("222222");
    expect(account.token()).toBe(second);
    expect(kept.at(-1)).toMatchObject({ token: second, email: null });
  });

  it("says when the account already has another Discord login", async () => {
    const { fetchImpl } = service({ "POST /discord/code": () => json({ reason: "discord-connected" }, 409) });
    const { account } = client(fetchImpl, { saved: SAVED, discordLogin: async () => LOGIN });
    await account.init();
    await expect(account.sendConnectDiscordCode()).rejects.toMatchObject({ key: "account.error.discordConnected" });
  });

  it("tells a Discord login another account has apart", async () => {
    const { fetchImpl } = service({ "POST /discord/code": () => json({ status: "sent" }, 202), "POST /discord": () => json({ reason: "discord-taken" }, 409) });
    const { account } = client(fetchImpl, { saved: SAVED, discordLogin: async () => LOGIN });
    await account.init();
    await account.sendConnectDiscordCode();
    await expect(account.connectDiscord("654321")).rejects.toMatchObject({ key: "account.error.discordTaken" });
  });

  it("deletes a Discord-only account with a fresh Discord sign-in", async () => {
    const { calls, fetchImpl } = service({ "POST /delete/discord": () => new Response(null, { status: 204 }) });
    const { account, kept } = client(fetchImpl, { saved: { ...SAVED, email: null, discord: "alex" }, discordLogin: async () => LOGIN });
    await account.init();
    await account.deleteWithDiscord();
    expect(calls[0]!.body).toEqual(LOGIN);
    expect(account.view().account).toBeNull();
    expect(kept).toEqual([null]);
  });

  it("is not offered without a browser sign-in, and reads a 0.16 sign-in file", async () => {
    const { account } = client(service({}).fetchImpl);
    await expect(account.discordSignIn()).rejects.toMatchObject({ key: "account.error.unavailable" });
    const where = path.join(await mkdtemp(path.join(os.tmpdir(), "tavora-account-")), "account.json");
    const old = { token: TOKEN, email: "me@example.com", createdAt: SAVED.createdAt };
    await saveAccount(where, encryptor(), old as unknown as SavedAccount);
    expect(await loadAccount(where, encryptor())).toEqual({ ...old, discord: null });
  });
});
describe("the developer side", () => {
  const FINGERPRINT = "0123456789abcdef0123456789abcdef";
  const developer = (keys: unknown[] = []) => json({ developer: { name: "example-dev", changedAt: "2026-10-17T12:00:00.000Z", nextChangeAt: "2026-11-16T12:00:00.000Z" }, keys });

  it("reads the name and keys with the account, sets the name, makes a link code and unlinks a key", async () => {
    const { calls, fetchImpl } = service({
      "GET /": () => json({ account: { email: "me@example.com", createdAt: SAVED.createdAt }, devices: [DEVICE] }),
      "GET /developer": () => json({ developer: null, keys: [] }),
      "PUT /developer": (body) => (body?.name === "example-dev" ? developer() : json({ reason: "name-taken" }, 409)),
      "POST /keys/code": () => json({ code: "ABCDEFGH", expiresAt: new Date(Date.now() + 600_000).toISOString() }),
      [`DELETE /keys/${FINGERPRINT}`]: () => developer(),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.refresh();
    expect(account.view()).toMatchObject({ developer: null, publisherKeys: [], linkCode: null });

    await account.setDeveloperName("  example-dev ");
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ name: "example-dev" });
    expect(account.view().developer).toEqual({ name: "example-dev", nextChangeAt: "2026-11-16T12:00:00.000Z" });
    await expect(account.setDeveloperName("taken")).rejects.toMatchObject({ key: "account.error.nameTaken" });

    await account.newLinkCode();
    expect(account.view().linkCode?.code).toBe("ABCDEFGH");
    await account.unlinkKey(FINGERPRINT);
    expect(calls.at(-1)).toMatchObject({ method: "DELETE", auth: `Bearer ${TOKEN}` });
  });

  it("reads the name and keys at a start, before the Account page opens", async () => {
    const { fetchImpl } = service({ "GET /developer": () => developer([{ fingerprint: FINGERPRINT, linkedAt: "2026-10-17T12:01:00.000Z" }]) });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await expect.poll(() => account.view().developer?.name).toBe("example-dev");
    expect(account.view().publisherKeys).toEqual([{ fingerprint: FINGERPRINT, linkedAt: "2026-10-17T12:01:00.000Z", note: null }]);
  });

  it("reads paused keys and the emails the service couldn't send, and none from an older service", async () => {
    const paused = { fingerprint: FINGERPRINT, linkedAt: "2026-10-17T12:01:00.000Z" };
    const notice = { kind: "published", id: "example.timer", name: "Timer", version: "1.0.3", at: "2026-11-22T12:00:00.000Z" };
    const { fetchImpl } = service({
      "GET /developer": () =>
        json({
          developer: null,
          keys: [],
          pausedKeys: [paused, { fingerprint: "not-a-key", linkedAt: "x" }],
          unsentNotices: [notice, { ...notice, kind: "pulled" }, { ...notice, kind: "deleted" }],
        }),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await expect.poll(() => account.view().pausedKeys).toEqual([{ ...paused, note: null }]);
    // A pulled version too, so a token or session that takes one off the catalog can't do it unseen.
    expect(account.view().unsentNotices).toEqual([notice, { ...notice, kind: "pulled" }]);
    // An older service sends neither.
    const older = client(service({}).fetchImpl, { saved: SAVED }).account;
    await older.init();
    await expect.poll(() => older.view().publisherKeys).toEqual([]);
    expect(older.view()).toMatchObject({ pausedKeys: [], unsentNotices: [] });
  });

  it("reads the owner's notes on keys, marks Tavora's own key, and drops a note that is too long", async () => {
    const OFFICIAL = OFFICIAL_PINS.key;
    const { fetchImpl } = service({
      "GET /developer": () =>
        developer([
          { fingerprint: FINGERPRINT, linkedAt: "2026-10-17T12:01:00.000Z", note: "Nik's laptop" },
          { fingerprint: OFFICIAL, linkedAt: "2026-10-30T12:01:00.000Z", note: null },
          { fingerprint: "b".repeat(32), linkedAt: "2026-10-31T12:01:00.000Z", note: "x".repeat(61) },
        ]),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await expect.poll(() => account.view().publisherKeys?.length).toBe(3);
    expect(account.view().publisherKeys).toEqual([
      { fingerprint: FINGERPRINT, linkedAt: "2026-10-17T12:01:00.000Z", note: "Nik's laptop" },
      { fingerprint: OFFICIAL, linkedAt: "2026-10-30T12:01:00.000Z", note: null, official: true },
      { fingerprint: "b".repeat(32), linkedAt: "2026-10-31T12:01:00.000Z", note: null },
    ]);
  });

  it("sets and clears the note on a key", async () => {
    const { calls, fetchImpl } = service({
      ["PUT /keys/" + FINGERPRINT + "/note"]: (body) => developer([{ fingerprint: FINGERPRINT, linkedAt: "2026-10-17T12:01:00.000Z", note: String(body?.note) || null }]),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.setKeyNote(FINGERPRINT, " GitHub Actions ");
    expect(calls.at(-1)).toMatchObject({ method: "PUT", body: { note: "GitHub Actions" }, auth: `Bearer ${TOKEN}` });
    expect(account.view().publisherKeys).toEqual([{ fingerprint: FINGERPRINT, linkedAt: "2026-10-17T12:01:00.000Z", note: "GitHub Actions" }]);
    await account.setKeyNote(FINGERPRINT, "  ");
    expect(calls.at(-1)).toMatchObject({ body: { note: "" } });
    expect(account.view().publisherKeys?.[0]?.note).toBeNull();
  });

  it("says when the name can change again, in the user's own words", async () => {
    const { fetchImpl } = service({ "PUT /developer": () => json({ reason: "name-too-soon", nextChangeAt: "2026-11-16T12:00:00.000Z" }, 409) });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    const error = await account.setDeveloperName("brainwell").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UserError);
    expect(error).toMatchObject({ key: "account.error.nameTooSoon", params: { date: "16. November 2026" } });
  });

  it("drops a used link code once the new key shows up, and forgets everything on sign-out", async () => {
    let keys: unknown[] = [];
    const { fetchImpl } = service({
      "GET /": () => json({ account: { email: "me@example.com", createdAt: SAVED.createdAt }, devices: [DEVICE] }),
      "GET /developer": () => developer(keys),
      "POST /keys/code": () => json({ code: "ABCDEFGH", expiresAt: new Date(Date.now() + 600_000).toISOString() }),
      "POST /sign-out": () => new Response(null, { status: 204 }),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.refresh();
    await account.newLinkCode();
    keys = [{ fingerprint: FINGERPRINT, linkedAt: "2026-10-17T12:01:00.000Z" }];
    await account.refresh();
    expect(account.view()).toMatchObject({ linkCode: null, publisherKeys: [{ fingerprint: FINGERPRINT }] });
    await account.signOut();
    expect(account.view()).toMatchObject({ developer: null, publisherKeys: null, linkCode: null });
  });

  it("links a publisher key Tavora keeps, signing a fresh code with it", async () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const fingerprint = packFingerprint(privateKey);
    let keys: unknown[] = [];
    const { calls, fetchImpl } = service({
      "POST /keys/code": () => json({ code: "ABCDEFGH", expiresAt: new Date(Date.now() + 600_000).toISOString() }),
      "POST https://api.test/v1/publishers/link": (body) => {
        const signed = verify(null, Buffer.from(`${LINK_STATEMENT}\nABCDEFGH`), createPublicKey(privateKey), Buffer.from(String(body?.signature), "base64"));
        if (!signed) return json({ reason: "bad-signature" }, 400);
        keys = [{ fingerprint, linkedAt: "2026-10-20T12:00:00.000Z" }];
        return json({ status: "linked", fingerprint, name: null });
      },
      "GET /developer": () => developer(keys),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.linkPublisherKey(privateKey);
    expect(calls.find((call) => call.url.endsWith("/v1/publishers/link"))?.auth).toBeNull();
    expect(account.view().publisherKeys).toEqual([{ fingerprint, linkedAt: "2026-10-20T12:00:00.000Z", note: null }]);
  });

  it("asks to replace a lost key, and shows where each request stands", async () => {
    const next = "fedcba9876543210fedcba9876543210";
    const request = { old: FINGERPRINT, new: next, leaked: true, requestedAt: "2026-10-20T12:00:00.000Z", status: "waiting" };
    const { calls, fetchImpl } = service({
      [`POST /keys/${FINGERPRINT}/replace`]: () => json({ developer: null, keys: [{ fingerprint: FINGERPRINT, linkedAt: "2026-10-17T12:00:00.000Z" }], requests: [request, { ...request, old: "NOPE" }, { ...request, old: next, status: "lost" }] }),
      [`POST /keys/${next}/replace`]: () => json({ reason: "key-in-request" }, 409),
      "POST /sign-out": () => new Response(null, { status: 204 }),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.replaceKey(FINGERPRINT, next, true);
    expect(calls.at(-1)).toMatchObject({ method: "POST", auth: `Bearer ${TOKEN}`, body: { new: next, leaked: true, language: "de" } });
    expect(account.view().keyRequests).toEqual([request]);
    await expect(account.replaceKey(next, FINGERPRINT, false)).rejects.toMatchObject({ key: "account.error.keyInRequest" });
    await account.signOut();
    expect(account.view().keyRequests).toBeNull();
  });

  it("makes a publish token, shows its secret once, and removes one", async () => {
    const token = { id: "abc", name: "GitHub Actions", createdAt: "2026-10-20T12:00:00.000Z", expiresAt: "2027-10-20T12:00:00.000Z", lastUsedAt: null };
    const SECRET = `tvp_${"s".repeat(43)}`;
    const { calls, fetchImpl } = service({
      "POST /publish-tokens": (body) => json({ token: SECRET, developer: null, keys: [], publishTokens: [{ ...token, name: body?.name }, { id: "bad" }] }, 201),
      "DELETE /publish-tokens/abc": () => json({ developer: null, keys: [], publishTokens: [] }),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.createPublishToken(" GitHub Actions ");
    expect(calls.at(-1)).toMatchObject({ body: { name: "GitHub Actions" }, auth: `Bearer ${TOKEN}` });
    expect(account.view()).toMatchObject({ publishTokens: [token], newPublishToken: { name: "GitHub Actions", token: SECRET } });
    account.publishTokenSaved();
    expect(account.view().newPublishToken).toBeNull();
    expect(JSON.stringify(account.view())).not.toContain(SECRET);
    await account.deletePublishToken("abc");
    expect(account.view().publishTokens).toEqual([]);
  });

  it("renames a publish token", async () => {
    const token = { id: "abc", name: "Old", createdAt: "2026-11-01T00:00:00.000Z", expiresAt: "2027-11-01T00:00:00.000Z", lastUsedAt: null };
    const { calls, fetchImpl } = service({ "PUT /publish-tokens/abc/name": (body) => json({ developer: null, keys: [], publishTokens: [{ ...token, name: body?.name }] }) });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.renamePublishToken("abc", " Release build ");
    expect(calls.at(-1)).toMatchObject({ method: "PUT", body: { name: "Release build" }, auth: `Bearer ${TOKEN}` });
    expect(account.view().publishTokens).toEqual([{ ...token, name: "Release build" }]);
  });

  it("publishes a module zip for tavora-pack with the sign-in", async () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const dir = await mkdtemp(path.join(os.tmpdir(), "tavora-module-"));
    await mkdir(path.join(dir, "dist"));
    await writeFile(path.join(dir, "dist", "index.html"), "<p>hi</p>");
    await writeFile(path.join(dir, "tavora.module.json"), JSON.stringify({ id: "me.tracker", name: "Tracker", version: "1.0.0", apiVersion: "1", entry: "dist/index.html", games: [], viewport: { minWidth: 100, minHeight: 100 }, permissions: { network: [] } }));
    const { zip } = await packModule(dir, privateKey);
    const sha256 = createHash("sha256").update(zip).digest("hex");
    let sent: Headers | null = null;
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) !== "https://api.test/v1/catalog/publish") return json({ developer: null, keys: [] });
      sent = new Headers(init?.headers);
      return json({ id: "me.tracker", version: "1.0.0", sha256 }, 201);
    }) as typeof fetch;
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    expect(await account.publishModule(privateKey, zip)).toEqual({ id: "me.tracker", version: "1.0.0", sha256, status: "published", reasons: [] });
    expect(sent!.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(sent!.get("accept-language")).toBe("de");
    expect(verify(null, Buffer.from(`${PUBLISH_STATEMENT}\n${sha256}`), createPublicKey(privateKey), Buffer.from(sent!.get("x-tavora-signature")!, "base64"))).toBe(true);
  });

  it("uploads a zip Tavora packed, with the sign-in and its key's signature, and words the catalog's refusals", async () => {
    const { privateKey } = generateKeyPairSync("ed25519");
    const zip = Buffer.from("PK pretend zip");
    const sha256 = createHash("sha256").update(zip).digest("hex");
    let sent: { headers: Headers; body: unknown } | null = null;
    let answer = () => json({ status: "published", id: "me.tracker", version: "1.0.1", sha256 }, 201);
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://api.test/v1/account/prefixes") return json({ prefixes: [{ prefix: "me", claimedAt: 1729500000000, published: true }], max: 3 });
      if (url !== "https://api.test/v1/catalog/publish") return json({ developer: null, keys: [] });
      sent = { headers: new Headers(init?.headers), body: init?.body };
      return answer();
    }) as typeof fetch;
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    expect(await account.uploadModule(privateKey, zip)).toEqual({ id: "me.tracker", version: "1.0.1", sha256, status: "published", reasons: [] });
    // A version a person at Tavora looks at first is uploaded, not listed.
    const listed = answer;
    answer = () => json({ status: "waiting", id: "me.tracker", version: "1.0.2", sha256, reasons: [{ check: "first-module", text: "x" }] }, 202);
    expect(await account.uploadModule(privateKey, zip)).toMatchObject({ version: "1.0.2", status: "waiting" });
    answer = listed;
    expect(sent!.headers.get("content-type")).toBe("application/zip");
    expect(sent!.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(sent!.headers.get("accept-language")).toBe("de");
    expect(Buffer.from(sent!.body as Uint8Array)).toEqual(zip);
    expect(verify(null, Buffer.from(`${PUBLISH_STATEMENT}\n${sha256}`), createPublicKey(privateKey), Buffer.from(sent!.headers.get("x-tavora-signature")!, "base64"))).toBe(true);
    // The upload reserved the prefix: the account's prefixes are read again.
    expect(account.view().prefixes).toEqual({ held: [{ prefix: "me", claimedAt: 1729500000000, published: true }], max: 3 });

    answer = () => json({ reason: "daily-limit", error: "An account can publish 10 versions a day." }, 429);
    await expect(account.uploadModule(privateKey, zip)).rejects.toMatchObject({ key: "publish.error.dailyLimit" });
    // A 429 that waiting a few minutes won't fix says what it is, not "try again in a minute".
    answer = () => new Response(JSON.stringify({ reason: "too-many-waiting", error: "x" }), { status: 429, headers: { "content-type": "application/json", "retry-after": "60" } });
    await expect(account.uploadModule(privateKey, zip)).rejects.toMatchObject({ key: "publish.error.tooManyWaiting" });
    // One upload per account at a time: the catalog says it as "busy", and the words cover both.
    answer = () => new Response(JSON.stringify({ reason: "too-many", error: "x" }), { status: 429, headers: { "content-type": "application/json", "retry-after": "60" } });
    await expect(account.uploadModule(privateKey, zip)).rejects.toMatchObject({ key: "publish.error.busy", params: { minutes: 1 } });
    answer = () => json({ reason: "prefix-taken", error: "x" }, 403);
    await expect(account.uploadModule(privateKey, zip)).rejects.toMatchObject({ key: "publish.error.prefixTaken" });
    answer = () => json({ reason: "conflict", error: "Version 1.0.1 of me.tracker is\nalready listed." }, 409);
    await expect(account.uploadModule(privateKey, zip)).rejects.toMatchObject({ key: "publish.error.refused", params: { message: "Version 1.0.1 of me.tracker is already listed." } });
    // A manifest Tavora accepted but the catalog doesn't: the catalog is older, and the fields it doesn't know are named.
    answer = () => json({ reason: "invalid", error: "Its manifest is invalid: unknown viewport fields: wide; unknown translations.de fields: boards, extra." }, 400);
    await expect(account.uploadModule(privateKey, zip)).rejects.toMatchObject({ key: "publish.error.serverOlder", params: { detail: "viewport.wide, translations.de.boards, translations.de.extra" } });
    answer = () => json({ reason: "invalid", error: "Its manifest is invalid: id must look like prefix.name." }, 400);
    await expect(account.uploadModule(privateKey, zip)).rejects.toMatchObject({ key: "publish.error.serverOlder", params: { detail: "id must look like prefix.name" } });
    answer = () => json({ reason: "invalid", error: "The zip is too big." }, 400);
    await expect(account.uploadModule(privateKey, zip)).rejects.toMatchObject({ key: "publish.error.refused" });
  });

  it("takes a version back with the sign-in and the reason, and words the catalog's refusals", async () => {
    const sha256 = "c".repeat(64);
    let sent: { url: string; auth: string | null; body: unknown } | null = null;
    let answer = () => json({ status: "pulled", id: "me.tracker", version: "1.3.0", sha256, current: "1.2.1" });
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith("https://api.test/v1/catalog/")) return json({ developer: null, keys: [], prefixes: [], max: 3 });
      sent = { url, auth: new Headers(init?.headers).get("authorization"), body: init?.body ? JSON.parse(String(init.body)) : undefined };
      return answer();
    }) as typeof fetch;
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.pullVersion(sha256, "Crashes on start");
    expect(sent).toEqual({ url: `https://api.test/v1/catalog/versions/${sha256}/pull`, auth: `Bearer ${TOKEN}`, body: { reason: "Crashes on start" } });
    await account.pullVersion(sha256, null);
    expect(sent!.body).toEqual({});

    for (const [reason, key] of [
      ["reason-link", "takeBack.error.link"],
      ["reason-words", "takeBack.error.words"],
      ["reason-unclear", "takeBack.error.unclear"],
      ["last-version", "takeBack.error.lastVersion"],
      ["already-pulled", "takeBack.error.already"],
      // Not "key gone", as elsewhere in the account: here it means the version isn't the account's.
      ["not-found", "takeBack.error.notYours"],
    ] as const) {
      answer = () => json({ reason, error: "x" }, reason === "not-found" ? 404 : 409);
      await expect(account.pullVersion(sha256, null)).rejects.toMatchObject({ key });
    }
    await expect(account.pullVersion("not-a-hash", null)).rejects.toMatchObject({ key: "takeBack.error.notYours" });
  });

  it("checks and claims an id prefix, and reads the prefixes the account holds", async () => {
    const states: Record<string, string> = { nik: "free", wellbrained: "taken" };
    const { calls, fetchImpl } = service({
      "GET /": () => json({ account: { email: "me@example.com", createdAt: SAVED.createdAt }, devices: [] }),
      "GET /prefixes": () => json({ prefixes: Object.entries(states).filter(([, state]) => state === "held").map(([prefix]) => ({ prefix, claimedAt: 1, published: false })), max: 3 }),
      "GET /prefixes/nik": () => json({ prefix: "nik", state: states.nik }),
      "GET /prefixes/wellbrained": () => json({ prefix: "wellbrained", state: states.wellbrained }),
      "POST /prefixes/nik": () => ((states.nik = "held"), json({ prefix: "nik", state: "held" })),
      "POST /prefixes/wellbrained": () => json({ reason: "prefix-taken", error: "Taken." }, 403),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.refresh();
    expect(account.view().prefixes).toEqual({ held: [], max: 3 });

    expect(await account.checkPrefix("nik")).toBe("free");
    expect(account.view().prefixCheck).toEqual({ prefix: "nik", state: "free" });
    await account.claimPrefix("nik");
    expect(calls.find((call) => call.method === "POST")).toMatchObject({ url: "https://api.test/v1/account/prefixes/nik", body: {}, auth: `Bearer ${TOKEN}` });
    expect(account.view()).toMatchObject({ prefixCheck: { prefix: "nik", state: "held" }, prefixes: { held: [{ prefix: "nik", claimedAt: 1, published: false }] } });

    // Refused: what the catalog says now is shown as checked.
    await expect(account.claimPrefix("wellbrained")).rejects.toMatchObject({ key: "publish.error.prefixTaken" });
    expect(account.view().prefixCheck).toEqual({ prefix: "wellbrained", state: "taken" });
    // Held, but missing from the list read before (it held it already then): the list is read again.
    states.wellbrained = "held";
    expect(await account.checkPrefix("wellbrained")).toBe("held");
    expect(account.view().prefixes?.held.map((item) => item.prefix)).toEqual(["nik", "wellbrained"]);
    // Not a prefix at all: the service isn't asked.
    const before = calls.length;
    expect(await account.checkPrefix("Not.One")).toBe("invalid");
    expect(calls.length).toBe(before);
  });

  it("keeps only well-formed keys and names from the service", async () => {
    const { fetchImpl } = service({
      "GET /": () => json({ account: { email: "me@example.com", createdAt: SAVED.createdAt }, devices: [] }),
      "GET /developer": () => json({ developer: { name: "x".repeat(40), nextChangeAt: "y" }, keys: [{ fingerprint: "NOPE", linkedAt: "z" }, { fingerprint: FINGERPRINT, linkedAt: "2026-10-17T12:00:00.000Z" }] }),
    });
    const { account } = client(fetchImpl, { saved: SAVED });
    await account.init();
    await account.refresh();
    expect(account.view()).toMatchObject({ developer: null, publisherKeys: [{ fingerprint: FINGERPRINT }] });
  });
});
