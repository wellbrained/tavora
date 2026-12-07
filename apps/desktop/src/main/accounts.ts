import { randomUUID } from "node:crypto";
import { presetOf, type ServicePreset } from "./account-presets";
import { ACCOUNT_ID, isApiKeyAccount, type ModuleAccount, type OAuthAccount } from "@tavora/module-schema";
import { isRecord } from "../shared/is-record";
import { EMPTY_ACCOUNTS, MAX_FORGET_WORKSPACES, MAX_FORGETS, MAX_REVOKES, type AccountsData, type ForgetRequest, type RevokeLater, type StoredAccount, type StoredOAuth } from "./accounts-store";

// Connected accounts (docs/features/connected-accounts.md, decided 2026-12-05): the sign-ins modules use for outside
// services, held in the main process. A module never gets a token or a key: it gets the views below, and later the
// requests Tavora makes for it carry the sign-in (network.fetch with `account`, CA1, CA2). This file runs the sign-ins
// (Twitch's device code, an API key), refreshes and checks them (Q10), signs out with a revoke at the service (Q17)
// and keeps the forget requests a module confirms (Q16). The bridge, the dialogs and the manifest field come in later
// pull requests of the series; nothing here is reachable from a module yet.

/** The module an account belongs to (Q4): its publisher and id. */
export interface AccountSubject {
  owner: string;
  moduleId: string;
}

/** How a manifest declares an account (`accounts[]`, checked by validateManifest). */
export type AccountDeclaration = ModuleAccount;
export type { ApiKeyPlace, ModuleAccount } from "@tavora/module-schema";

export type AccountStatus = "signed-out" | "signing-in" | "signed-in" | "sign-in-again";

/** What the module, the dialogs and Settings see of an account: never a token or a key. */
export interface AccountView {
  id: string;
  /** The preset's id, or the account's id for an API key. */
  service: string;
  kind: "oauth" | "api-key";
  status: AccountStatus;
  /** Who it is at the service. */
  name?: string;
  userId?: string;
  scopes: string[];
}

/** Whether a sign-in is kept for the account: signed in, ended by the service, or signing in again over one (its name shows). */
export const isKept = (view: AccountView): boolean => view.status === "signed-in" || view.status === "sign-in-again" || (view.status === "signing-in" && view.name !== undefined);

/** What to add to a request for an account, and the texts to hide wherever they show up in its answer (CA2). */
export interface Authorization {
  headers: Record<string, string>;
  query?: [name: string, value: string];
  hide: string[];
}

/** The code the user types at the service. Shown only in Tavora's own dialog. */
export interface DeviceCode {
  userCode: string;
  verificationUri: string;
  expiresAt: number;
}

export type SignInOutcome =
  | { status: "signed-in"; account: AccountView }
  | { status: "expired" | "denied" | "cancelled" | "failed" | "offline" };

export interface DeviceSignIn {
  code: DeviceCode;
  result: Promise<SignInOutcome>;
  cancel(): void;
}

export type AccountErrorCode = "unknown-account" | "signed-out" | "sign-in-again" | "offline" | "failed" | "cancelled" | "bad-scopes" | "bad-key";

export class AccountError extends Error {
  constructor(readonly code: AccountErrorCode) {
    super(code);
    this.name = "AccountError";
  }
}

export interface AccountsDeps {
  load(): Promise<AccountsData>;
  save(data: AccountsData): Promise<void>;
  fetch: typeof fetch;
  now?: () => number;
  /** Waits, or rejects once `signal` aborts. Tests pass one that doesn't wait. */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** An account of this module changed (signed in, out, ended, refreshed into another state). */
  onChange?(subject: AccountSubject): void;
  /** A module has a new forget request. */
  onForget?(request: ForgetRequest): void;
  /**
   * The workspaces, in the library, that hold the module's data now (Q16): its settings, documents, files or browser
   * storage. A forget request waits for each of them; without this, the first confirm from any panel closes it.
   */
  workspacesWithData?(subject: AccountSubject): Promise<string[]>;
}

/** How long a revoke that failed (offline) is tried again at starts (Q17). */
export const REVOKE_LATER_MS = 30 * 24 * 60 * 60_000;
/** A token this close to running out is refreshed before use (Q10). */
export const REFRESH_BEFORE_MS = 5 * 60_000;
/** After a check that couldn't reach the service, the next one waits this long. */
const CHECK_RETRY_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_KEY = 4096;
const MAX_TOKEN = 4096;
const USER_CODE = /^[A-Z0-9-]{4,16}$/;


const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });

/** A token's life as the service gave it, kept within a day (Twitch gives about four hours). */
const MAX_EXPIRES_S = 24 * 60 * 60;
const token = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= MAX_TOKEN && !/[\s\0]/.test(value);

type PostAnswer = { ok: true; status: number; body: Record<string, unknown> } | { ok: false };
type Tokens = { accessToken: string; refreshToken: string; expiresAt: number; scopes: string[] | null };

/** The request's own signal, if any, with the time limit every call to a service has. */
const withTimeout = (signal?: AbortSignal) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS));
const own = <T>(record: Record<string, T> | undefined, key: string): T | undefined => (record && Object.hasOwn(record, key) ? record[key] : undefined);
/** The stored sign-in counts for this declaration: made with its service and client id (a changed manifest doesn't inherit one). */
const madeFor = (stored: StoredAccount | undefined, declaration: OAuthAccount): stored is StoredOAuth =>
  stored?.kind === "oauth" && stored.clientId === declaration.clientId && stored.service === declaration.service;

export class Accounts {
  private data: AccountsData = EMPTY_ACCOUNTS;
  private loaded: Promise<void> | null = null;
  /** A save failed (no key store): the next change writes everything again. */
  private unsaved = false;
  /** Running device sign-ins, by account key. */
  private readonly signingIn = new Map<string, { cancel(): void }>();
  /** One refresh per account at a time (CA6). */
  private readonly refreshing = new Map<string, Promise<StoredOAuth>>();
  /** When each account was last checked at its service (this run only: a start checks again, as Twitch asks). */
  private readonly checkedAt = new Map<string, number>();
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor(private readonly deps: AccountsDeps) {
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? defaultSleep;
  }

  /** Reads accounts.json once, then tries the revokes still waiting. */
  ready(): Promise<void> {
    this.loaded ??= (async () => {
      this.data = await this.deps.load().catch(() => EMPTY_ACCOUNTS);
      void this.retryRevokes();
    })();
    return this.loaded;
  }

  /** The accounts a module declares, as it may see them. */
  async list(subject: AccountSubject, declarations: readonly AccountDeclaration[]): Promise<AccountView[]> {
    await this.ready();
    return declarations.map((declaration) => this.view(subject, declaration));
  }

  /**
   * The forget requests a module still has to confirm, oldest first: all of them (Settings), or with `workspaceId` those
   * a panel in that workspace is to act on (Q16). Workspaces deleted, or holding none of the module's data any more,
   * count as done first.
   */
  async forgets(subject: AccountSubject, workspaceId?: string): Promise<ForgetRequest[]> {
    await this.ready();
    await this.settle(subject);
    return this.data.forgets.filter((request) => sameModule(request, subject) && (workspaceId === undefined || waitsFor(request, workspaceId)));
  }

  /**
   * The module deleted what it kept, in the workspace of the panel that says so (Q16): the request is done there, and
   * goes once every workspace it waits for is done (one without that list goes at once). A request of another module,
   * or one this workspace isn't to act on, is left alone.
   */
  async forgotten(subject: AccountSubject, id: string, workspaceId: string): Promise<boolean> {
    await this.ready();
    const request = this.data.forgets.find((item) => item.id === id && sameModule(item, subject));
    if (!request || !waitsFor(request, workspaceId)) return false;
    const left = request.workspaces?.filter((workspace) => workspace !== workspaceId) ?? [];
    const forgets = left.length > 0 ? this.data.forgets.map((item) => (item === request ? { ...item, workspaces: left } : item)) : this.data.forgets.filter((item) => item !== request);
    await this.update({ ...this.data, forgets });
    // The others it still waits for may be gone meanwhile.
    if (left.length > 0) await this.settle(subject);
    else this.deps.onChange?.(subject);
    return true;
  }

  /**
   * Starts a device-code sign-in (Twitch). Resolves once the service gave the code to show; `result` settles when the
   * user approved, the code ran out, or it was cancelled. Asks for the scopes the account has now plus `scopes`, which
   * must all be declared (Q12). A second sign-in for the same account cancels the first.
   */
  async startSignIn(subject: AccountSubject, declaration: AccountDeclaration, scopes: readonly string[] = []): Promise<DeviceSignIn> {
    await this.ready();
    if (isApiKeyAccount(declaration)) throw new AccountError("unknown-account");
    const preset = this.presetFor(declaration);
    const asked = this.scopesToAsk(subject, declaration, preset, scopes);
    const key = keyOf(subject, declaration.id);
    // Registered before the code is asked for, so a sign-out, a removed module or a newer sign-in stops this one too.
    const stop = new AbortController();
    const entry = { cancel: () => stop.abort() };
    this.signingIn.get(key)?.cancel();
    this.signingIn.set(key, entry);
    this.deps.onChange?.(subject);
    const letGo = () => {
      if (this.signingIn.get(key) === entry) this.signingIn.delete(key);
    };

    const started = await this.post(preset.signIn.deviceUrl, { client_id: declaration.clientId, scopes: asked.join(" ") }, stop.signal);
    const { device_code: deviceCode, user_code: userCode, verification_uri: verificationUri, expires_in: expiresIn, interval } = started.ok ? started.body : {};
    if (stop.signal.aborted || !started.ok || started.status !== 200 || !token(deviceCode) || typeof userCode !== "string" || !USER_CODE.test(userCode) || !this.verifyAddress(verificationUri, preset)) {
      letGo();
      this.deps.onChange?.(subject);
      throw new AccountError(stop.signal.aborted ? "cancelled" : started.ok ? "failed" : "offline");
    }
    const expiresAt = this.now() + (typeof expiresIn === "number" && expiresIn > 0 ? Math.min(expiresIn, 3600) * 1000 : 30 * 60_000);

    const result = this.poll(subject, declaration, preset, asked, deviceCode, typeof interval === "number" && interval > 0 ? Math.min(interval, 30) : 5, expiresAt, stop.signal)
      .catch((): SignInOutcome => ({ status: "failed" }))
      .finally(() => {
        letGo();
        this.deps.onChange?.(subject);
      });
    return { code: { userCode, verificationUri: verificationUri as string, expiresAt }, result, cancel: entry.cancel };
  }

  /** Keeps an API key the user typed in Tavora's dialog (Q2, Q14). */
  async saveKey(subject: AccountSubject, declaration: AccountDeclaration, typed: string): Promise<AccountView> {
    await this.ready();
    if (!isApiKeyAccount(declaration) || !ACCOUNT_ID.test(declaration.id)) throw new AccountError("unknown-account");
    const key = typed.trim();
    if (key.length === 0 || key.length > MAX_KEY || /[\s\0-\x1f\x7f]/.test(key)) throw new AccountError("bad-key");
    await this.put(subject, declaration.id, { kind: "api-key", key, signedInAt: new Date(this.now()).toISOString() });
    this.deps.onChange?.(subject);
    return this.view(subject, declaration);
  }

  /**
   * What to add to a request for this account: refreshed when it runs out within REFRESH_BEFORE_MS or `afterRefused`
   * (the service answered 401 to the last one), and checked at the service when the preset asks (Twitch: at the first
   * use after a start, then hourly). Being offline never signs anyone out.
   */
  async authorize(subject: AccountSubject, declaration: AccountDeclaration, options: { afterRefused?: boolean } = {}): Promise<Authorization> {
    await this.ready();
    const stored = this.stored(subject, declaration.id);
    if (!stored) throw new AccountError("signed-out");
    if (isApiKeyAccount(declaration)) {
      if (stored.kind !== "api-key") throw new AccountError("signed-out");
      const place = declaration.key;
      // A key in the address also shows up encoded, in the url an answer reports (Q14).
      if ("query" in place) return { headers: {}, query: [place.query, stored.key], hide: [...new Set([stored.key, encodeURIComponent(stored.key), new URLSearchParams({ k: stored.key }).toString().slice(2)])] };
      return { headers: { [place.header.toLowerCase()]: `${place.prefix ?? ""}${stored.key}` }, hide: [stored.key] };
    }
    if (!madeFor(stored, declaration)) throw new AccountError("signed-out");
    if (stored.ended) throw new AccountError("sign-in-again");
    const preset = this.presetFor(declaration);
    let current = stored;
    if (options.afterRefused || current.expiresAt - this.now() < REFRESH_BEFORE_MS) current = await this.refresh(subject, declaration.id, current, preset);
    current = await this.check(subject, declaration.id, current, preset);
    // Signed out while this waited for the service: nothing to send.
    if (this.stored(subject, declaration.id) === undefined) throw new AccountError("signed-out");
    return { headers: preset.headers(current.accessToken, current.clientId), hide: [current.accessToken, current.refreshToken] };
  }

  /**
   * Signs out (Q16, Q17): the sign-in goes from this PC at once and is revoked at the service; one that can't be
   * revoked now (offline) waits, sealed, on the revoke-later list. With `forget` (the default) the module gets a forget
   * request; false only for a sign-in nobody asked to keep (a key saved after its dialog was cancelled).
   */
  async signOut(subject: AccountSubject, accountId: string, options: { forget?: boolean } = {}): Promise<void> {
    await this.ready();
    if (!ACCOUNT_ID.test(accountId)) return;
    const key = keyOf(subject, accountId);
    this.signingIn.get(key)?.cancel();
    const asks = (stored: StoredAccount) => options.forget !== false && !this.forgetOpen(subject, accountId, stored);
    const first = this.stored(subject, accountId);
    if (!first) return;
    const workspaces = asks(first) ? await this.dataWorkspaces(subject) : [];
    // Looked at again after the wait: a sign-out or an end that ran meanwhile has written the request already.
    const stored = this.stored(subject, accountId);
    if (!stored) return;
    // A sign-in the service ended left its forget request then; while that is open, a second one asks nothing new.
    const forget = asks(stored) ? this.forgetRequest(subject, accountId, stored, workspaces) : null;
    await this.replace(subject, accountId, null, forget);
    this.checkedAt.delete(key);
    this.deps.onChange?.(subject);
    if (forget) this.deps.onForget?.(forget);
  }

  /**
   * The module is removed (Q18, changed by Nik on 2026-12-05): every account of it signs out. Tavora keeps a removed
   * module's data, so it keeps its forget requests too and leaves one for each account signed out now, as a sign-out
   * does: added again, the module deletes what it kept at its next start.
   */
  async removeModule(subject: AccountSubject): Promise<void> {
    await this.ready();
    // Sign-ins still running for accounts with nothing stored yet stop too, so none lands for a removed module.
    const prefix = keyOf(subject, "");
    for (const [key, running] of [...this.signingIn]) if (key.startsWith(prefix)) running.cancel();
    for (const accountId of Object.keys(own(own(this.data.accounts, subject.owner), subject.moduleId) ?? {})) await this.signOut(subject, accountId, { forget: true });
  }

  /** Tries the revokes that are waiting; drops those done, refused as already invalid, or older than REVOKE_LATER_MS. */
  async retryRevokes(): Promise<void> {
    await this.ready();
    for (const entry of [...this.data.revokeLater]) {
      const done = entry.until < this.now() || (await this.revoke(entry.service, entry.clientId, entry.token));
      if (done) await this.update({ ...this.data, revokeLater: this.data.revokeLater.filter((item) => item !== entry) });
    }
  }

  // --- sign-in ---

  private async poll(subject: AccountSubject, declaration: OAuthAccount, preset: ServicePreset, scopes: string[], deviceCode: string, interval: number, expiresAt: number, signal: AbortSignal): Promise<SignInOutcome> {
    let wait = interval;
    for (;;) {
      try {
        await this.sleep(wait * 1000, signal);
      } catch {
        return { status: "cancelled" };
      }
      if (this.now() >= expiresAt) return { status: "expired" };
      const answer = await this.post(preset.signIn.tokenUrl, { client_id: declaration.clientId, scopes: scopes.join(" "), device_code: deviceCode, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }, signal);
      if (signal.aborted) return { status: "cancelled" };
      if (!answer.ok) continue; // offline for a moment: the code is still good until it runs out
      if (answer.status !== 200) {
        const said = `${answer.body.message ?? ""} ${answer.body.error ?? ""}`.toLowerCase();
        if (said.includes("pending")) continue;
        if (said.includes("slow_down") || said.includes("slow down")) {
          wait = Math.min(wait + 5, 60);
          continue;
        }
        if (said.includes("denied")) return { status: "denied" };
        if (said.includes("expired") || said.includes("invalid device code")) return { status: "expired" };
        return { status: "failed" };
      }
      const tokens = this.tokensFrom(answer.body);
      if (!tokens) return { status: "failed" };
      const who = await this.validate(preset, tokens.accessToken, signal);
      // Tokens the service gave out but this sign-in won't keep are revoked, never just dropped.
      const drop = async (status: "cancelled" | "offline" | "failed"): Promise<SignInOutcome> => {
        await this.discard(preset.id, typeof who === "object" ? who.clientId : declaration.clientId, tokens);
        return { status };
      };
      if (signal.aborted) return drop("cancelled");
      if (who === "offline") return drop("offline");
      if (who === "refused" || who.clientId !== declaration.clientId) return drop("failed");
      const stored: StoredOAuth = {
        kind: "oauth",
        service: declaration.service,
        clientId: declaration.clientId,
        userId: who.userId,
        name: who.name,
        scopes: who.scopes ?? tokens.scopes ?? scopes,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        expiresAt: tokens.expiresAt,
        signedInAt: new Date(this.now()).toISOString(),
      };
      // One the service ended left its forget request then: while that is open, no second one.
      const someoneElse = (before: StoredAccount | undefined): before is StoredOAuth => before?.kind === "oauth" && before.userId !== stored.userId && !this.forgetOpen(subject, declaration.id, before);
      const workspaces = someoneElse(this.stored(subject, declaration.id)) ? await this.dataWorkspaces(subject) : [];
      if (signal.aborted) return drop("cancelled");
      const before = this.stored(subject, declaration.id);
      // Signed in as someone else: what the module kept for the one before is to be deleted (Q11).
      const forget = someoneElse(before) ? this.forgetRequest(subject, declaration.id, before, workspaces) : null;
      await this.replace(subject, declaration.id, stored, forget);
      this.checkedAt.set(keyOf(subject, declaration.id), this.now());
      if (forget) this.deps.onForget?.(forget);
      // This sign-in is over, though its entry goes only once `result` settles.
      return { status: "signed-in", account: this.view(subject, declaration, { settled: true }) };
    }
  }

  private scopesToAsk(subject: AccountSubject, declaration: OAuthAccount, preset: ServicePreset, scopes: readonly string[]): string[] {
    const declared = new Set(declaration.scopes);
    if (!scopes.every((scope) => declared.has(scope) && Object.hasOwn(preset.scopes, scope))) throw new AccountError("bad-scopes");
    const stored = this.stored(subject, declaration.id);
    const now = stored?.kind === "oauth" && !stored.ended ? stored.scopes.filter((scope) => declared.has(scope)) : [];
    const asked = [...new Set([...now, ...scopes])];
    if (asked.length === 0) throw new AccountError("bad-scopes");
    return asked;
  }

  private verifyAddress(value: unknown, preset: ServicePreset): boolean {
    if (typeof value !== "string" || value.length > 2048) return false;
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.hostname === preset.signIn.verifyHost && !url.port && !url.username && !url.password;
    } catch {
      return false;
    }
  }

  // --- tokens ---

  private tokensFrom(body: Record<string, unknown>): Tokens | null {
    const { access_token: access, refresh_token: refresh, expires_in: expires, scope } = body;
    if (!token(access) || !token(refresh)) return null;
    const scopes = Array.isArray(scope) && scope.every((item) => typeof item === "string" && item.length <= 100) ? (scope as string[]) : null;
    return { accessToken: access, refreshToken: refresh, expiresAt: this.now() + (typeof expires === "number" && Number.isFinite(expires) && expires > 0 ? Math.min(expires, MAX_EXPIRES_S) * 1000 : 3_600_000), scopes };
  }

  /**
   * One refresh per account at a time. The service gives a new refresh token each time and the old one stops working
   * (Twitch), so the new one is written before it is used; if that write fails it stays in memory and the next change
   * (or `flush` at quit) writes it. Only a refusal (400, 401) ends the sign-in: a server error is like being offline.
   */
  private refresh(subject: AccountSubject, accountId: string, stored: StoredOAuth, preset: ServicePreset): Promise<StoredOAuth> {
    const key = keyOf(subject, accountId);
    const running = this.refreshing.get(key);
    if (running) return running;
    // Another refresh finished while this caller waited: its tokens are the ones to use.
    const now = this.stored(subject, accountId);
    if (now?.kind === "oauth" && now !== stored && now.userId === stored.userId && now.clientId === stored.clientId && now.service === stored.service && now.refreshToken !== stored.refreshToken && !now.ended) return Promise.resolve(now);
    const work = (async () => {
      const answer = await this.post(preset.signIn.tokenUrl, { client_id: stored.clientId, grant_type: "refresh_token", refresh_token: stored.refreshToken });
      if (!answer.ok) throw new AccountError("offline");
      const refused = answer.status === 400 || answer.status === 401;
      if (answer.status !== 200 && !refused) throw new AccountError("offline");
      const tokens = answer.status === 200 ? this.tokensFrom(answer.body) : null;
      // The entry as it is now, if it is still this sign-in: a check may have renamed it meanwhile.
      const current = this.sameSignIn(subject, accountId, stored);
      if (!current) {
        // Signed out (or in again) meanwhile: these tokens are nobody's, so they are revoked.
        if (tokens) await this.discard(preset.id, stored.clientId, tokens);
        throw new AccountError("signed-out");
      }
      if (!tokens) {
        await this.end(subject, accountId, current, { forget: refused && preset.grantGone(answer.status, answer.body) });
        throw new AccountError("sign-in-again");
      }
      const fresh: StoredOAuth = { ...current, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt, ...(tokens.scopes ? { scopes: tokens.scopes } : {}) };
      await this.put(subject, accountId, fresh);
      return fresh;
    })().finally(() => this.refreshing.delete(key));
    this.refreshing.set(key, work);
    return work;
  }

  /** The stored entry when it is still the sign-in `stored` was (the same refresh token), else null. */
  private sameSignIn(subject: AccountSubject, accountId: string, stored: StoredOAuth): StoredOAuth | null {
    const now = this.stored(subject, accountId);
    return now?.kind === "oauth" && now.refreshToken === stored.refreshToken && now.userId === stored.userId ? now : null;
  }

  /** Checks the token at the service when the preset asks for it; a refused one is refreshed once, then ended. */
  private async check(subject: AccountSubject, accountId: string, stored: StoredOAuth, preset: ServicePreset): Promise<StoredOAuth> {
    const every = preset.validateEveryMs;
    const key = keyOf(subject, accountId);
    const last = this.checkedAt.get(key);
    if (every === null || preset.signIn.validateUrl === null || (last !== undefined && this.now() - last < every)) return stored;
    const who = await this.validate(preset, stored.accessToken);
    if (who === "offline") {
      this.checkedAt.set(key, this.now() - every + CHECK_RETRY_MS);
      return stored;
    }
    if (who === "refused") {
      const fresh = await this.refresh(subject, accountId, stored, preset);
      const again = await this.validate(preset, fresh.accessToken);
      if (again === "refused") {
        // A token just given out and refused at once says nothing about the user's grant: no forget request.
        await this.end(subject, accountId, fresh, { forget: false });
        throw new AccountError("sign-in-again");
      }
      this.checkedAt.set(key, this.now());
      return fresh;
    }
    this.checkedAt.set(key, this.now());
    if (who.name !== stored.name || (who.scopes && who.scopes.join(" ") !== stored.scopes.join(" "))) {
      const current = this.sameSignIn(subject, accountId, stored);
      if (current) {
        const updated: StoredOAuth = { ...current, name: who.name, ...(who.scopes ? { scopes: who.scopes } : {}) };
        await this.put(subject, accountId, updated);
        this.deps.onChange?.(subject);
        return updated;
      }
    }
    return stored;
  }

  private async validate(preset: ServicePreset, accessToken: string, signal?: AbortSignal): Promise<"offline" | "refused" | { userId: string; name: string; clientId: string; scopes: string[] | null }> {
    if (preset.signIn.validateUrl === null) return "offline";
    let response: Response;
    try {
      response = await this.deps.fetch(preset.signIn.validateUrl, { headers: preset.validateHeader(accessToken), redirect: "error", signal: withTimeout(signal) });
    } catch {
      return "offline";
    }
    if (response.status === 401) return "refused";
    const body: unknown = await response.json().catch(() => null);
    // Only a 401 is a refusal: an answer in another shape never ends a sign-in.
    if (!response.ok || !isRecord(body)) return "offline";
    const { user_id: userId, login, client_id: clientId, scopes } = body;
    if (typeof userId !== "string" || !/^[0-9A-Za-z_-]{1,64}$/.test(userId) || typeof login !== "string" || typeof clientId !== "string") return "offline";
    const name = login.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 64);
    return { userId, name: name || userId, clientId, scopes: Array.isArray(scopes) && scopes.every((item) => typeof item === "string" && item.length <= 100) ? (scopes as string[]) : null };
  }

  /**
   * The service ended the sign-in (Q11, changed by Nik on 2026-12-07): the account says "Sign in again". When the
   * service said the user's grant is gone (`forget`), the module gets a forget request as on a sign-out: Twitch's
   * Developer Services Agreement asks to delete a user's data when they take the app's access back, and Tavora can't
   * tell that from a sign-in that ran out.
   */
  private async end(subject: AccountSubject, accountId: string, stored: StoredOAuth, options: { forget: boolean }): Promise<void> {
    if (!this.sameSignIn(subject, accountId, stored) || stored.ended) return;
    const workspaces = options.forget ? await this.dataWorkspaces(subject) : [];
    // Looked at again after the wait: a sign-out or another end that ran meanwhile has written the request already.
    const current = this.sameSignIn(subject, accountId, stored);
    if (!current || current.ended) return;
    const forget = options.forget ? this.forgetRequest(subject, accountId, current, workspaces) : null;
    await this.replace(subject, accountId, { ...current, ended: true }, forget);
    this.checkedAt.delete(keyOf(subject, accountId));
    this.deps.onChange?.(subject);
    if (forget) this.deps.onForget?.(forget);
  }

  /** Revokes a token at its service; true when it is gone there (revoked, or refused as not valid any more). */
  private async revoke(service: string, clientId: string, token: string): Promise<boolean> {
    const preset = presetOf(service);
    if (!preset) return true;
    const answer = await this.post(preset.signIn.revokeUrl, { client_id: clientId, token });
    return answer.ok && (answer.status === 200 || answer.status === 400 || answer.status === 401);
  }

  private async post(url: string, form: Record<string, string>, signal?: AbortSignal): Promise<PostAnswer> {
    let response: Response;
    try {
      response = await this.deps.fetch(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form),
        redirect: "error",
        signal: withTimeout(signal),
      });
    } catch {
      return { ok: false };
    }
    const body: unknown = await response.json().catch(() => ({}));
    return { ok: true, status: response.status, body: isRecord(body) ? body : {} };
  }

  // --- the data ---

  private presetFor(declaration: OAuthAccount): ServicePreset {
    const preset = presetOf(declaration.service);
    if (!preset || !ACCOUNT_ID.test(declaration.id) || !preset.clientId.test(declaration.clientId)) throw new AccountError("unknown-account");
    return preset;
  }

  private stored(subject: AccountSubject, accountId: string): StoredAccount | undefined {
    return own(own(own(this.data.accounts, subject.owner), subject.moduleId), accountId);
  }

  private view(subject: AccountSubject, declaration: AccountDeclaration, options: { settled?: boolean } = {}): AccountView {
    const stored = this.stored(subject, declaration.id);
    const signingIn = !options.settled && this.signingIn.has(keyOf(subject, declaration.id));
    if (isApiKeyAccount(declaration)) {
      return { id: declaration.id, service: declaration.id, kind: "api-key", status: stored?.kind === "api-key" ? "signed-in" : "signed-out", scopes: [] };
    }
    const base = { id: declaration.id, service: declaration.service, kind: "oauth" as const };
    // A sign-in made for another client id or service (the manifest changed) doesn't count for this declaration.
    if (!madeFor(stored, declaration)) return { ...base, status: signingIn ? "signing-in" : "signed-out", scopes: [] };
    return { ...base, status: signingIn ? "signing-in" : stored.ended ? "sign-in-again" : "signed-in", name: stored.name, userId: stored.userId, scopes: [...stored.scopes] };
  }

  /** The workspaces that hold the module's data now (none when that can't be told): a forget request waits for each. */
  private async dataWorkspaces(subject: AccountSubject): Promise<string[]> {
    const found = await this.deps.workspacesWithData?.(subject).catch((error: unknown) => (console.error("[tavora] workspaces with module data", error), []));
    return [...new Set(found ?? [])].slice(0, MAX_FORGET_WORKSPACES);
  }

  /**
   * Counts the workspaces deleted, or holding none of the module's data any more, as done on the module's requests that
   * wait for workspaces; a request with none left goes. Only requests written before the look: a newer one's list is
   * fresher than it. When the look fails, nothing changes.
   */
  private async settle(subject: AccountSubject): Promise<void> {
    const waiting = new Set(this.data.forgets.filter((request) => sameModule(request, subject) && request.workspaces).map((request) => request.id));
    if (waiting.size === 0 || !this.deps.workspacesWithData) return;
    let holding: Set<string>;
    try {
      holding = new Set(await this.deps.workspacesWithData(subject));
    } catch (error) {
      console.error("[tavora] workspaces with module data", error);
      return;
    }
    let changed = false;
    let closed = false;
    const forgets = this.data.forgets.flatMap((request) => {
      if (!waiting.has(request.id) || !sameModule(request, subject) || !request.workspaces) return [request];
      const left = request.workspaces.filter((workspace) => holding.has(workspace));
      if (left.length === request.workspaces.length) return [request];
      changed = true;
      if (left.length > 0) return [{ ...request, workspaces: left }];
      closed = true;
      return [];
    });
    if (!changed) return;
    await this.update({ ...this.data, forgets });
    if (closed) this.deps.onChange?.(subject);
  }

  /**
   * Whether an ended sign-in's forget request still waits for the module: one for its user written since it signed in
   * (when the service ended it). An older one, from a sign-out before this sign-in, doesn't cover what came after.
   */
  private forgetOpen(subject: AccountSubject, accountId: string, stored: StoredAccount): boolean {
    if (stored.kind !== "oauth" || stored.ended !== true) return false;
    const since = Date.parse(stored.signedInAt);
    return this.data.forgets.some((request) => sameModule(request, subject) && request.account === accountId && request.userId === stored.userId && Date.parse(request.at) >= since);
  }

  private forgetRequest(subject: AccountSubject, accountId: string, stored: StoredAccount, workspaces: readonly string[]): ForgetRequest {
    return {
      id: randomUUID(),
      owner: subject.owner,
      moduleId: subject.moduleId,
      account: accountId,
      service: stored.kind === "oauth" ? stored.service : accountId,
      userId: stored.kind === "oauth" ? stored.userId : "",
      ...(stored.kind === "oauth" ? { name: stored.name } : {}),
      at: new Date(this.now()).toISOString(),
      // No workspace held its data: the first confirm closes it, as before.
      ...(workspaces.length > 0 ? { workspaces: [...workspaces] } : {}),
    };
  }

  /** Sets (or with null removes) one account. */
  private async put(subject: AccountSubject, accountId: string, stored: StoredAccount | null): Promise<void> {
    const modules = { ...this.data.accounts[subject.owner] };
    const entries = { ...modules[subject.moduleId] };
    if (stored) entries[accountId] = stored;
    else delete entries[accountId];
    if (Object.keys(entries).length > 0) modules[subject.moduleId] = entries;
    else delete modules[subject.moduleId];
    const accounts = { ...this.data.accounts };
    if (Object.keys(modules).length > 0) accounts[subject.owner] = modules;
    else delete accounts[subject.owner];
    await this.update({ ...this.data, accounts });
  }

  /**
   * Puts `next` (or nothing) in an account's place, with a forget request for the one before. The sign-in it replaces
   * (its access and its refresh token: Twitch's revoke may end only the token it is given) is first written to the
   * revoke-later list, so a crash before the revoke still revokes it at the next start; then it is revoked, and taken
   * off the list once that worked. Signing in again as the same person (to add permissions) revokes nothing: should the
   * service end the whole grant on a revoke, it would end the new sign-in too. The old tokens are gone from this PC.
   */
  private async replace(subject: AccountSubject, accountId: string, next: StoredAccount | null, forget: ForgetRequest | null): Promise<void> {
    const before = this.stored(subject, accountId);
    const old = before?.kind === "oauth" && (next?.kind !== "oauth" || next.userId !== before.userId || next.clientId !== before.clientId) ? before : null;
    const pending = old ? this.revokeEntries(old.service, old.clientId, old) : [];
    this.data = { ...this.data, forgets: forget ? [...this.data.forgets, forget].slice(-MAX_FORGETS) : this.data.forgets, revokeLater: [...this.data.revokeLater, ...pending].slice(-MAX_REVOKES) };
    await this.put(subject, accountId, next);
    await this.revokeNow(pending);
  }

  /** Revokes tokens the service gave out that no account keeps, by way of the revoke-later list (written first). */
  private async discard(service: string, clientId: string, tokens: Tokens): Promise<void> {
    const pending = this.revokeEntries(service, clientId, tokens);
    await this.update({ ...this.data, revokeLater: [...this.data.revokeLater, ...pending].slice(-MAX_REVOKES) });
    await this.revokeNow(pending);
  }

  private revokeEntries(service: string, clientId: string, tokens: { accessToken: string; refreshToken: string }): RevokeLater[] {
    const until = this.now() + REVOKE_LATER_MS;
    return [tokens.accessToken, tokens.refreshToken].map((token) => ({ service, clientId, token, until }));
  }

  private async revokeNow(pending: readonly RevokeLater[]): Promise<void> {
    const done = new Set<RevokeLater>();
    for (const entry of pending) if (await this.revoke(entry.service, entry.clientId, entry.token)) done.add(entry);
    if (done.size > 0) await this.update({ ...this.data, revokeLater: this.data.revokeLater.filter((item) => !done.has(item)) });
  }

  private async update(data: AccountsData): Promise<void> {
    this.data = data;
    try {
      await this.deps.save(data);
      this.unsaved = false;
    } catch {
      // No key store: the sign-ins last until Tavora quits (Q9); the next change tries to write again.
      this.unsaved = true;
    }
  }

  /** Whether the last write failed, so the sign-ins live in memory only for now. */
  isUnsaved(): boolean {
    return this.unsaved;
  }

  /** Writes again what the last write couldn't (Tavora quits): a sign-out or a used refresh token isn't lost to it. */
  async flush(): Promise<void> {
    if (this.unsaved) await this.update(this.data);
  }
}

const sameModule = (request: ForgetRequest, subject: AccountSubject) => request.owner === subject.owner && request.moduleId === subject.moduleId;
/** Whether a panel in this workspace is to act on the request: one that waits for workspaces only in those. */
export const waitsFor = (request: ForgetRequest, workspaceId: string) => !request.workspaces || request.workspaces.includes(workspaceId);
const keyOf = (subject: AccountSubject, accountId: string) => `${subject.owner}\u0000${subject.moduleId}\u0000${accountId}`;
