import { ACCOUNT_SERVICES } from "@tavora/module-schema";
import { describe, expect, it, vi } from "vitest";
import { SERVICE_PRESETS } from "./account-presets";
import { Accounts, AccountError, REVOKE_LATER_MS, type AccountDeclaration, type AccountsDeps } from "./accounts";
import { EMPTY_ACCOUNTS, type AccountsData, type ForgetRequest } from "./accounts-store";

const CLIENT = "abcdefghij0123456789abcdef";
const TWITCH: AccountDeclaration = { id: "twitch", service: "twitch", clientId: CLIENT, scopes: ["user:read:chat", "bits:read", "moderator:read:followers"] };
const FACEIT: AccountDeclaration = { id: "faceit", kind: "api-key", name: "FACEIT", hosts: ["open.faceit.com"], key: { header: "Authorization", prefix: "Bearer " } };
const STEAM: AccountDeclaration = { id: "steam", kind: "api-key", name: "Steam", hosts: ["api.steampowered.com"], key: { query: "key" } };
const SUITE = { owner: "official", moduleId: "wellbrained.streamsuite" };
const OTHER = { owner: "a1b2c3d4e5f60718", moduleId: "wellbrained.streamsuite" };

/** Twitch's sign-in service as far as Tavora uses it: device codes, one-time refresh tokens, validate, revoke. */
function fakeTwitch(options: { pending?: number; user?: { id: string; login: string } } = {}) {
  let clock = 1_000_000;
  let counter = 0;
  let pending = options.pending ?? 1;
  let user = options.user ?? { id: "141981764", login: "nik_streams" };
  const access = new Map<string, { scopes: string[]; user: { id: string; login: string } }>();
  const refresh = new Map<string, string[]>();
  const calls: { url: string; form: Record<string, string>; headers: Record<string, string> }[] = [];
  const state = { offline: false, deviceAnswer: null as null | Record<string, unknown>, tokenAnswer: null as null | { status: number; body: Record<string, unknown> }, holdRefresh: null as null | Promise<void>, refreshAnswer: null as null | number, validateOffline: false };
  const issue = (scopes: string[]) => {
    counter++;
    const accessToken = `at${counter}`;
    const refreshToken = `rt${counter}`;
    access.set(accessToken, { scopes, user });
    refresh.set(refreshToken, scopes);
    return { access_token: accessToken, refresh_token: refreshToken, expires_in: 14_400, scope: scopes, token_type: "bearer" };
  };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const fetch = vi.fn(async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    const form = Object.fromEntries(new URLSearchParams((init.body as URLSearchParams | undefined)?.toString() ?? ""));
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([name, value]) => [name.toLowerCase(), value]));
    calls.push({ url, form, headers });
    if (state.offline) throw new TypeError("fetch failed");
    if (url === "https://id.twitch.tv/oauth2/device") {
      return json(200, state.deviceAnswer ?? { device_code: "dc", user_code: "ABCDEFGH", verification_uri: "https://www.twitch.tv/activate?public=true&device-code=ABCDEFGH", expires_in: 1800, interval: 5 });
    }
    if (url === "https://id.twitch.tv/oauth2/token") {
      if (form.grant_type === "refresh_token") {
        if (state.holdRefresh) await state.holdRefresh;
        if (state.refreshAnswer) return json(state.refreshAnswer, { status: state.refreshAnswer, message: "Service Unavailable" });
        const scopes = refresh.get(form.refresh_token!);
        if (!scopes) return json(400, { status: 400, message: "Invalid refresh token" });
        refresh.delete(form.refresh_token!); // one-time use
        return json(200, issue(scopes));
      }
      if (state.tokenAnswer) return json(state.tokenAnswer.status, state.tokenAnswer.body);
      if (pending-- > 0) return json(400, { status: 400, message: "authorization_pending" });
      return json(200, issue(form.scopes!.split(" ")));
    }
    if (url === "https://id.twitch.tv/oauth2/validate") {
      if (state.validateOffline) throw new TypeError("fetch failed");
      const held = access.get((headers.authorization ?? "").replace(/^OAuth /, ""));
      if (!held) return json(401, { status: 401, message: "invalid access token" });
      return json(200, { client_id: CLIENT, login: held.user.login, user_id: held.user.id, scopes: held.scopes, expires_in: 3600 });
    }
    if (url === "https://id.twitch.tv/oauth2/revoke") {
      // Twitch's revoke may end only the token it is given: the fake ends that one alone.
      if (!access.delete(form.token!) && !refresh.delete(form.token!)) return json(400, { status: 400, message: "Invalid token" });
      return json(200, {});
    }
    return json(404, {});
  });
  return {
    fetch: fetch as unknown as typeof globalThis.fetch,
    calls,
    state,
    access,
    refresh,
    now: () => clock,
    advance: (ms: number) => (clock += ms),
    setUser: (next: { id: string; login: string }) => (user = next),
    killAccess: () => access.clear(),
    killAll: () => (access.clear(), refresh.clear()),
  };
}

function setup(options: { data?: AccountsData; failSave?: boolean; twitch?: Parameters<typeof fakeTwitch>[0]; workspaces?: string[]; workspacesWithData?: () => Promise<string[]> } = {}) {
  const control = { failSave: options.failSave ?? false };
  const twitch = fakeTwitch(options.twitch);
  const saved: AccountsData[] = [];
  const forgets: ForgetRequest[] = [];
  const changes: string[] = [];
  const deps: AccountsDeps = {
    load: async () => options.data ?? EMPTY_ACCOUNTS,
    save: async (data) => {
      if (control.failSave) throw new Error("No secure storage on this PC.");
      saved.push(structuredClone(data));
    },
    fetch: twitch.fetch,
    now: twitch.now,
    sleep: async (ms, signal) => {
      if (signal.aborted) throw signal.reason;
      twitch.advance(ms);
      await Promise.resolve();
    },
    onChange: (subject) => changes.push(subject.owner),
    onForget: (request) => forgets.push(request),
    ...(options.workspaces ? { workspacesWithData: async () => options.workspaces! } : {}),
    ...(options.workspacesWithData ? { workspacesWithData: options.workspacesWithData } : {}),
  };
  const accounts = new Accounts(deps);
  const signIn = async (subject = SUITE, scopes = ["user:read:chat"]) => {
    const started = await accounts.startSignIn(subject, TWITCH, scopes);
    return { started, outcome: await started.result };
  };
  return { accounts, twitch, saved, forgets, changes, signIn, control, last: () => saved.at(-1) };
}

describe("service presets", () => {
  it("has a sign-in for every service a manifest may name, and none it may not", () => {
    expect(Object.keys(SERVICE_PRESETS)).toEqual(Object.keys(ACCOUNT_SERVICES));
  });
});

describe("signing in with a device code (Twitch)", () => {
  it("shows the service's code, waits for the user, and keeps who signed in", async () => {
    const { accounts, signIn, last } = setup({ twitch: { pending: 2 } });
    const { started, outcome } = await signIn();
    expect(started.code).toEqual({ userCode: "ABCDEFGH", verificationUri: "https://www.twitch.tv/activate?public=true&device-code=ABCDEFGH", expiresAt: expect.any(Number) });
    expect(outcome).toEqual({ status: "signed-in", account: { id: "twitch", service: "twitch", kind: "oauth", status: "signed-in", name: "nik_streams", userId: "141981764", scopes: ["user:read:chat"] } });
    expect(await accounts.list(SUITE, [TWITCH])).toEqual([outcome.status === "signed-in" && outcome.account]);
    expect(last()?.accounts.official?.["wellbrained.streamsuite"]?.twitch).toMatchObject({ kind: "oauth", userId: "141981764", clientId: CLIENT });
  });

  it("asks only for declared permissions the preset has words for", async () => {
    const { accounts } = setup();
    await expect(accounts.startSignIn(SUITE, TWITCH, ["channel:read:subscriptions"])).rejects.toEqual(new AccountError("bad-scopes"));
    await expect(accounts.startSignIn(SUITE, { ...TWITCH, scopes: ["chat:edit"] }, ["chat:edit"])).rejects.toEqual(new AccountError("bad-scopes"));
    await expect(accounts.startSignIn(SUITE, TWITCH, [])).rejects.toEqual(new AccountError("bad-scopes"));
  });

  it("asks for what it has plus what is new, so a second sign-in only adds permissions", async () => {
    const { signIn, twitch } = setup();
    await signIn(SUITE, ["user:read:chat"]);
    const { outcome } = await signIn(SUITE, ["bits:read"]);
    expect(outcome.status === "signed-in" && outcome.account.scopes).toEqual(["user:read:chat", "bits:read"]);
    expect(twitch.calls.filter((call) => call.url.endsWith("/device")).at(-1)?.form.scopes).toBe("user:read:chat bits:read");
    // The same person again: nothing is revoked, so the new sign-in can't be ended with the old one.
    expect(twitch.calls.some((call) => call.url.endsWith("/revoke"))).toBe(false);
  });

  it("refuses an unknown service, a bad client id or an address to type the code on another host", async () => {
    const { accounts, twitch } = setup();
    await expect(accounts.startSignIn(SUITE, { ...TWITCH, service: "kick" }, ["user:read:chat"])).rejects.toEqual(new AccountError("unknown-account"));
    await expect(accounts.startSignIn(SUITE, { ...TWITCH, clientId: "Not A Client" }, ["user:read:chat"])).rejects.toEqual(new AccountError("unknown-account"));
    twitch.state.deviceAnswer = { device_code: "dc", user_code: "ABCDEFGH", verification_uri: "https://evil.example/activate", expires_in: 1800, interval: 5 };
    await expect(accounts.startSignIn(SUITE, TWITCH, ["user:read:chat"])).rejects.toEqual(new AccountError("failed"));
    twitch.state.deviceAnswer = { device_code: "dc", user_code: "<b>", verification_uri: "https://www.twitch.tv/activate", expires_in: 1800, interval: 5 };
    await expect(accounts.startSignIn(SUITE, TWITCH, ["user:read:chat"])).rejects.toEqual(new AccountError("failed"));
  });

  it("says offline when the code can't be asked for", async () => {
    const { accounts, twitch } = setup();
    twitch.state.offline = true;
    await expect(accounts.startSignIn(SUITE, TWITCH, ["user:read:chat"])).rejects.toEqual(new AccountError("offline"));
  });

  it("ends when the user says no, the code runs out, or the dialog is cancelled", async () => {
    const denied = setup({ twitch: { pending: 0 } });
    denied.twitch.state.tokenAnswer = { status: 400, body: { status: 400, message: "authorization_denied" } };
    expect((await denied.signIn()).outcome).toEqual({ status: "denied" });

    const expired = setup({ twitch: { pending: 1_000_000 } });
    expect((await expired.signIn()).outcome).toEqual({ status: "expired" });

    const cancelled = setup({ twitch: { pending: 1_000_000 } });
    const started = await cancelled.accounts.startSignIn(SUITE, TWITCH, ["user:read:chat"]);
    expect((await cancelled.accounts.list(SUITE, [TWITCH]))[0]?.status).toBe("signing-in");
    started.cancel();
    expect(await started.result).toEqual({ status: "cancelled" });
    expect((await cancelled.accounts.list(SUITE, [TWITCH]))[0]?.status).toBe("signed-out");
  });

  it("a second sign-in for the same account cancels the first", async () => {
    const { accounts } = setup({ twitch: { pending: 1_000_000 } });
    const first = await accounts.startSignIn(SUITE, TWITCH, ["user:read:chat"]);
    await accounts.startSignIn(SUITE, TWITCH, ["user:read:chat"]);
    expect(await first.result).toEqual({ status: "cancelled" });
  });

  it("refuses tokens made for another client id", async () => {
    // The fake's check answers with CLIENT, as Twitch would for a token of that app.
    const { accounts } = setup({ twitch: { pending: 0 } });
    const started = await accounts.startSignIn(SUITE, { ...TWITCH, clientId: "zzzzzzzzzzzzzzzzzzzzzzzzzz" }, ["user:read:chat"]);
    expect(await started.result).toEqual({ status: "failed" });
    expect((await accounts.list(SUITE, [TWITCH]))[0]?.status).toBe("signed-out");
  });

  it("signing in as someone else leaves a forget request for the one before", async () => {
    const { signIn, twitch, forgets, accounts } = setup();
    await signIn();
    twitch.setUser({ id: "999", login: "someone_else" });
    await signIn();
    expect(forgets).toEqual([expect.objectContaining({ account: "twitch", userId: "141981764", name: "nik_streams", owner: "official", moduleId: "wellbrained.streamsuite" })]);
    expect(await accounts.forgets(SUITE)).toHaveLength(1);
  });

  it("signing in as someone else waits for each workspace that holds the module's data (Q16)", async () => {
    const { signIn, twitch, forgets, accounts } = setup({ workspaces: ["streaming", "local-chat"] });
    await signIn();
    twitch.setUser({ id: "999", login: "someone_else" });
    await signIn();
    expect(forgets).toEqual([expect.objectContaining({ userId: "141981764", workspaces: ["streaming", "local-chat"] })]);
    expect(await accounts.forgets(SUITE, "streaming")).toHaveLength(1);
    expect(await accounts.forgets(SUITE, "elsewhere")).toEqual([]);
    expect(await accounts.forgotten(SUITE, forgets[0]!.id, "streaming")).toBe(true);
    expect(await accounts.forgets(SUITE)).toEqual([expect.objectContaining({ workspaces: ["local-chat"] })]);
  });
});

describe("using an account", () => {
  it("gives Twitch's headers and the texts to hide, never more than the module's own account", async () => {
    const { accounts, signIn } = setup();
    await signIn();
    const auth = await accounts.authorize(SUITE, TWITCH);
    expect(auth.headers).toEqual({ authorization: "Bearer at1", "client-id": CLIENT });
    expect(auth.hide).toEqual(["at1", "rt1"]);
    // Another publisher's module with the same id has no account (CA10).
    await expect(accounts.authorize(OTHER, TWITCH)).rejects.toEqual(new AccountError("signed-out"));
    expect((await accounts.list(OTHER, [TWITCH]))[0]?.status).toBe("signed-out");
    // A sign-in made for another client id doesn't count once the manifest changes.
    await expect(accounts.authorize(SUITE, { ...TWITCH, clientId: "zzzzzzzzzzzzzzzzzzzzzzzzzz" })).rejects.toEqual(new AccountError("signed-out"));
  });

  it("checks the token at the first use after a start, then once an hour", async () => {
    const { accounts, signIn, twitch } = setup();
    await signIn();
    const validates = () => twitch.calls.filter((call) => call.url.endsWith("/validate")).length;
    const before = validates();
    await accounts.authorize(SUITE, TWITCH);
    expect(validates()).toBe(before); // checked when it signed in
    twitch.advance(59 * 60_000);
    await accounts.authorize(SUITE, TWITCH);
    expect(validates()).toBe(before);
    twitch.advance(2 * 60_000);
    await accounts.authorize(SUITE, TWITCH);
    expect(validates()).toBe(before + 1);
  });

  it("refreshes before the token runs out, once for every request waiting, and writes the new refresh token first", async () => {
    const { accounts, signIn, twitch, saved } = setup();
    await signIn();
    twitch.advance(14_400_000 - 60_000);
    const [a, b] = await Promise.all([accounts.authorize(SUITE, TWITCH), accounts.authorize(SUITE, TWITCH)]);
    expect(twitch.calls.filter((call) => call.form.grant_type === "refresh_token")).toHaveLength(1);
    expect(a.headers.authorization).toBe("Bearer at2");
    expect(b.headers.authorization).toBe("Bearer at2");
    expect(saved.some((data) => data.accounts.official?.["wellbrained.streamsuite"]?.twitch?.kind === "oauth" && (data.accounts.official["wellbrained.streamsuite"].twitch as { refreshToken: string }).refreshToken === "rt2")).toBe(true);
    // The used refresh token is gone at Twitch: only the saved one works.
    expect(twitch.refresh.has("rt1")).toBe(false);
  });

  it("refreshes once after the service refused a request", async () => {
    const { accounts, signIn, twitch } = setup();
    await signIn();
    const auth = await accounts.authorize(SUITE, TWITCH, { afterRefused: true });
    expect(auth.headers.authorization).toBe("Bearer at2");
    expect(twitch.calls.filter((call) => call.form.grant_type === "refresh_token")).toHaveLength(1);
  });

  it("a sign-in the service ended says Sign in again and asks the module to forget, as a sign-out does (Q11)", async () => {
    const { accounts, signIn, twitch, forgets } = setup({ workspaces: ["streaming"] });
    await signIn();
    twitch.killAll();
    await expect(accounts.authorize(SUITE, TWITCH, { afterRefused: true })).rejects.toEqual(new AccountError("sign-in-again"));
    expect((await accounts.list(SUITE, [TWITCH]))[0]).toMatchObject({ status: "sign-in-again", name: "nik_streams" });
    await expect(accounts.authorize(SUITE, TWITCH)).rejects.toEqual(new AccountError("sign-in-again"));
    expect(forgets).toEqual([expect.objectContaining({ account: "twitch", userId: "141981764", name: "nik_streams", workspaces: ["streaming"] })]);
    expect(await accounts.forgets(SUITE)).toHaveLength(1);
  });

  it("signing out of, or in as someone else over, an ended sign-in asks nothing new while its request is open", async () => {
    const out = setup();
    await out.signIn();
    out.twitch.killAll();
    await expect(out.accounts.authorize(SUITE, TWITCH, { afterRefused: true })).rejects.toEqual(new AccountError("sign-in-again"));
    await out.accounts.signOut(SUITE, "twitch");
    expect(out.forgets).toHaveLength(1);
    expect((await out.accounts.list(SUITE, [TWITCH]))[0]?.status).toBe("signed-out");

    const other = setup();
    await other.signIn();
    other.twitch.killAll();
    await expect(other.accounts.authorize(SUITE, TWITCH, { afterRefused: true })).rejects.toEqual(new AccountError("sign-in-again"));
    other.twitch.setUser({ id: "999", login: "someone_else" });
    await other.signIn();
    expect(other.forgets.map((request) => request.userId)).toEqual(["141981764"]);
  });

  it("signing out of an ended sign-in whose request the module confirmed asks again", async () => {
    const { accounts, signIn, twitch, forgets } = setup();
    await signIn();
    twitch.killAll();
    await expect(accounts.authorize(SUITE, TWITCH, { afterRefused: true })).rejects.toEqual(new AccountError("sign-in-again"));
    expect(await accounts.forgotten(SUITE, forgets[0]!.id, "streaming")).toBe(true);
    await accounts.signOut(SUITE, "twitch");
    expect(forgets.map((request) => request.userId)).toEqual(["141981764", "141981764"]);
  });

  it("a refusal that doesn't say the grant is gone ends the sign-in but deletes nothing", async () => {
    const { accounts, signIn, twitch, forgets } = setup();
    await signIn();
    twitch.state.refreshAnswer = 400; // "Service Unavailable" in the fake: not "Invalid refresh token"
    await expect(accounts.authorize(SUITE, TWITCH, { afterRefused: true })).rejects.toEqual(new AccountError("sign-in-again"));
    expect((await accounts.list(SUITE, [TWITCH]))[0]?.status).toBe("sign-in-again");
    expect(forgets).toEqual([]);
    // Signing out of it then asks, as before.
    await accounts.signOut(SUITE, "twitch");
    expect(forgets).toEqual([expect.objectContaining({ userId: "141981764" })]);
  });

  it("an open request from before the ended sign-in signed in doesn't stand in for it", async () => {
    const before = setup();
    await before.signIn();
    before.twitch.killAll();
    await expect(before.accounts.authorize(SUITE, TWITCH, { afterRefused: true })).rejects.toEqual(new AccountError("sign-in-again"));
    const data = before.last()!;
    const old = { ...data.forgets[0]!, at: new Date(0).toISOString() };
    const { accounts, forgets } = setup({ data: { ...data, forgets: [old] } });
    await accounts.signOut(SUITE, "twitch");
    expect(forgets).toEqual([expect.objectContaining({ userId: "141981764" })]);
    expect(await accounts.forgets(SUITE)).toHaveLength(2);
  });

  it("an end and a sign-out at the same time leave one forget request", async () => {
    let release!: () => void;
    let held = false;
    const { accounts, signIn, twitch, forgets } = setup({
      workspacesWithData: () => {
        if (held) return Promise.resolve(["streaming"]);
        held = true;
        return new Promise((resolve) => (release = () => resolve(["streaming"])));
      },
    });
    await signIn();
    twitch.killAll();
    const ending = accounts.authorize(SUITE, TWITCH, { afterRefused: true }).catch((error: unknown) => error);
    await vi.waitFor(() => expect(held).toBe(true));
    await accounts.signOut(SUITE, "twitch");
    release();
    expect(await ending).toBeInstanceOf(AccountError);
    expect(forgets).toHaveLength(1);
    expect((await accounts.list(SUITE, [TWITCH]))[0]?.status).toBe("signed-out");
  });

  it("signing out of a sign-in that ended before Tavora asked to forget then (1.0.51 and older) asks now", async () => {
    const before = setup();
    await before.signIn();
    before.twitch.killAll();
    await expect(before.accounts.authorize(SUITE, TWITCH, { afterRefused: true })).rejects.toEqual(new AccountError("sign-in-again"));
    const { accounts, forgets } = setup({ data: { ...before.last()!, forgets: [] } });
    expect((await accounts.list(SUITE, [TWITCH]))[0]?.status).toBe("sign-in-again");
    await accounts.signOut(SUITE, "twitch");
    expect(forgets).toEqual([expect.objectContaining({ userId: "141981764" })]);
  });

  it("a refused check refreshes once; still refused, the sign-in ends", async () => {
    const { accounts, signIn, twitch } = setup();
    await signIn();
    twitch.killAccess(); // the access token is gone, the refresh token still works
    twitch.advance(61 * 60_000);
    const auth = await accounts.authorize(SUITE, TWITCH);
    expect(auth.headers.authorization).toBe("Bearer at2");
  });

  it("offline never signs anyone out", async () => {
    const { accounts, signIn, twitch } = setup();
    await signIn();
    twitch.state.offline = true;
    twitch.advance(61 * 60_000);
    // The check can't reach Twitch: the request goes ahead with the token it has.
    expect((await accounts.authorize(SUITE, TWITCH)).headers.authorization).toBe("Bearer at1");
    twitch.advance(4 * 60 * 60_000);
    await expect(accounts.authorize(SUITE, TWITCH)).rejects.toEqual(new AccountError("offline"));
    expect((await accounts.list(SUITE, [TWITCH]))[0]?.status).toBe("signed-in");
  });

  it("a server error while refreshing is like being offline: the sign-in stays", async () => {
    const { accounts, signIn, twitch } = setup();
    await signIn();
    twitch.state.refreshAnswer = 503;
    await expect(accounts.authorize(SUITE, TWITCH, { afterRefused: true })).rejects.toEqual(new AccountError("offline"));
    expect((await accounts.list(SUITE, [TWITCH]))[0]?.status).toBe("signed-in");
    twitch.state.refreshAnswer = null;
    expect((await accounts.authorize(SUITE, TWITCH, { afterRefused: true })).headers.authorization).toBe("Bearer at2");
  });

  it("a check that renames the account while a refresh waits keeps the new refresh token", async () => {
    const { accounts, signIn, twitch, last } = setup();
    await signIn();
    let release!: () => void;
    twitch.state.holdRefresh = new Promise((resolve) => (release = resolve));
    const refreshing = accounts.authorize(SUITE, TWITCH, { afterRefused: true });
    await vi.waitFor(() => expect(twitch.calls.some((call) => call.form.grant_type === "refresh_token")).toBe(true));
    twitch.access.set("at1", { scopes: ["user:read:chat"], user: { id: "141981764", login: "nik_renamed" } });
    twitch.advance(61 * 60_000);
    await accounts.authorize(SUITE, TWITCH);
    release();
    expect((await refreshing).headers.authorization).toBe("Bearer at2");
    expect(last()?.accounts.official?.["wellbrained.streamsuite"]?.twitch).toMatchObject({ refreshToken: "rt2", name: "nik_renamed" });
  });

  it("tokens a sign-in got but can't keep are revoked", async () => {
    const { accounts, twitch } = setup({ twitch: { pending: 0 } });
    twitch.state.validateOffline = true;
    const started = await accounts.startSignIn(SUITE, TWITCH, ["user:read:chat"]);
    expect(await started.result).toEqual({ status: "offline" });
    expect(twitch.access.has("at1")).toBe(false);
    expect(twitch.refresh.has("rt1")).toBe(false);
  });

  it("sends a refresh token, a device code or a token to check only to Twitch's sign-in host", async () => {
    const { accounts, signIn, twitch } = setup();
    await signIn();
    twitch.advance(14_400_000);
    await accounts.authorize(SUITE, TWITCH);
    for (const call of twitch.calls) expect(new URL(call.url).hostname).toBe("id.twitch.tv");
  });
});

describe("API keys", () => {
  it("keeps a typed key and puts it in its header or query parameter", async () => {
    const { accounts } = setup();
    expect(await accounts.saveKey(SUITE, FACEIT, "  f3c9a1e2-55b0  ")).toEqual({ id: "faceit", service: "faceit", kind: "api-key", status: "signed-in", scopes: [] });
    expect(await accounts.authorize(SUITE, FACEIT)).toEqual({ headers: { authorization: "Bearer f3c9a1e2-55b0" }, hide: ["f3c9a1e2-55b0"] });
    await accounts.saveKey(SUITE, STEAM, "ABC123");
    expect(await accounts.authorize(SUITE, STEAM)).toEqual({ headers: {}, query: ["key", "ABC123"], hide: ["ABC123"] });
    // A key in the address is hidden as the url shows it too.
    await accounts.saveKey(SUITE, STEAM, "a+b/c=");
    expect((await accounts.authorize(SUITE, STEAM)).hide).toEqual(["a+b/c=", "a%2Bb%2Fc%3D"]);
  });

  it("refuses a key with spaces, line breaks or control characters", async () => {
    const { accounts } = setup();
    for (const bad of ["", "a b", "a\nb", "a\u0000b", "x".repeat(5000)]) await expect(accounts.saveKey(SUITE, FACEIT, bad)).rejects.toEqual(new AccountError("bad-key"));
  });
});

describe("signing out", () => {
  it("revokes at the service, deletes the sign-in and leaves a forget request until the module confirms", async () => {
    const { accounts, signIn, twitch, forgets, last } = setup();
    await signIn();
    await accounts.signOut(SUITE, "twitch");
    expect(twitch.calls.some((call) => call.url.endsWith("/revoke") && call.form.token === "at1" && call.form.client_id === CLIENT)).toBe(true);
    expect(twitch.access.has("at1")).toBe(false);
    expect(twitch.refresh.has("rt1")).toBe(false);
    expect((await accounts.list(SUITE, [TWITCH]))[0]?.status).toBe("signed-out");
    expect(forgets).toEqual([expect.objectContaining({ account: "twitch", service: "twitch", userId: "141981764", name: "nik_streams" })]);
    expect(last()?.forgets).toHaveLength(1);
    expect(last()?.revokeLater).toEqual([]);
    expect(last()?.accounts).toEqual({});
    // Another module can't confirm it.
    expect(await accounts.forgotten(OTHER, forgets[0]!.id, "streaming")).toBe(false);
    expect(await accounts.forgotten(SUITE, forgets[0]!.id, "streaming")).toBe(true);
    expect(await accounts.forgets(SUITE)).toEqual([]);
  });

  it("an API key signs out the same way, with a forget request and nothing to revoke", async () => {
    const { accounts, forgets, twitch } = setup();
    await accounts.saveKey(SUITE, FACEIT, "k1");
    await accounts.signOut(SUITE, "faceit");
    expect(forgets).toEqual([expect.objectContaining({ account: "faceit", userId: "" })]);
    expect(twitch.calls).toEqual([]);
    await expect(accounts.authorize(SUITE, FACEIT)).rejects.toEqual(new AccountError("signed-out"));
  });

  it("offline: the sign-in goes here at once and is revoked at a later start, for 30 days", async () => {
    const { accounts, signIn, twitch, last } = setup();
    await signIn();
    twitch.state.offline = true;
    await accounts.signOut(SUITE, "twitch");
    expect(last()?.accounts).toEqual({});
    expect(last()?.revokeLater).toEqual([expect.objectContaining({ token: "at1", clientId: CLIENT, service: "twitch" }), expect.objectContaining({ token: "rt1" })]);

    // The next start reads it back and tries again.
    const later = setup({ data: last()! });
    later.twitch.access.set("at1", { scopes: [], user: { id: "1", login: "x" } });
    later.twitch.refresh.set("rt1", []);
    await later.accounts.ready();
    await later.accounts.retryRevokes();
    expect(later.twitch.access.has("at1")).toBe(false);
    expect(later.twitch.refresh.has("rt1")).toBe(false);
    expect(later.last()?.revokeLater).toEqual([]);

    // Older than 30 days: dropped without asking.
    const old = setup({ data: { ...last()!, revokeLater: [{ service: "twitch", clientId: CLIENT, token: "at1", until: 0 }] } });
    old.twitch.advance(REVOKE_LATER_MS);
    await old.accounts.retryRevokes();
    expect(old.twitch.calls).toEqual([]);
    expect(old.last()?.revokeLater ?? []).toEqual([]);
  });

  it("removing the module signs out its accounts with a forget request each, and keeps its waiting ones (Nik, 2026-12-05)", async () => {
    const { accounts, signIn, twitch, forgets } = setup();
    await signIn();
    await accounts.saveKey(SUITE, FACEIT, "k1");
    await accounts.signOut(SUITE, "faceit");
    await accounts.removeModule(SUITE);
    // The earlier sign-out's request stays, and the Twitch account signed out now leaves one: added again, the module deletes.
    expect(forgets.map((request) => request.account)).toEqual(["faceit", "twitch"]);
    expect((await accounts.forgets(SUITE)).map((request) => [request.account, request.userId])).toEqual([
      ["faceit", ""],
      ["twitch", "141981764"],
    ]);
    expect(await accounts.list(SUITE, [TWITCH, FACEIT])).toMatchObject([{ status: "signed-out" }, { status: "signed-out" }]);
    expect(twitch.access.has("at1")).toBe(false);
  });

  it("a sign-out while a refresh waits for the service is not undone by it", async () => {
    const { accounts, signIn, twitch, last } = setup();
    await signIn();
    twitch.advance(14_400_000);
    let release!: () => void;
    twitch.state.holdRefresh = new Promise((resolve) => (release = resolve));
    const using = accounts.authorize(SUITE, TWITCH);
    await vi.waitFor(() => expect(twitch.calls.some((call) => call.form.grant_type === "refresh_token")).toBe(true));
    await accounts.signOut(SUITE, "twitch");
    release();
    await expect(using).rejects.toEqual(new AccountError("signed-out"));
    expect(last()?.accounts).toEqual({});
    // The tokens that refresh got are nobody's: revoked, not just dropped.
    expect(twitch.access.has("at2")).toBe(false);
    expect(twitch.refresh.has("rt2")).toBe(false);
  });

  it("removing the module stops a sign-in that is still waiting for the user", async () => {
    const { accounts, last } = setup({ twitch: { pending: 1_000_000 } });
    const started = await accounts.startSignIn(SUITE, TWITCH, ["user:read:chat"]);
    await accounts.removeModule(SUITE);
    expect(await started.result).toEqual({ status: "cancelled" });
    expect(last()?.accounts ?? {}).toEqual({});
  });

  it("an account id that isn't one (constructor, __proto__) signs nothing out", async () => {
    const { accounts, forgets, saved } = setup();
    await accounts.signOut(SUITE, "constructor");
    await accounts.signOut(SUITE, "__proto__");
    await expect(accounts.saveKey(SUITE, { ...FACEIT, id: "__proto__" }, "k")).rejects.toEqual(new AccountError("unknown-account"));
    expect(forgets).toEqual([]);
    expect(saved).toEqual([]);
  });
});

describe("without a key store", () => {
  it("signs in for this run only and says so", async () => {
    const { accounts, signIn } = setup({ failSave: true });
    const { outcome } = await signIn();
    expect(outcome.status).toBe("signed-in");
    expect(accounts.isUnsaved()).toBe(true);
    expect((await accounts.authorize(SUITE, TWITCH)).headers.authorization).toBe("Bearer at1");
  });

  it("writes at quit what a failed write left in memory only", async () => {
    const { accounts, signIn, control, last } = setup();
    await signIn();
    control.failSave = true;
    await accounts.signOut(SUITE, "twitch");
    expect(last()?.accounts).not.toEqual({});
    control.failSave = false;
    await accounts.flush();
    expect(accounts.isUnsaved()).toBe(false);
    expect(last()?.accounts).toEqual({});
  });
});
