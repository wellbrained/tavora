import { randomUUID } from "node:crypto";
import { presetOf, type ServicePreset } from "./account-presets";
import { ACCOUNT_ID, EMPTY_ACCOUNTS, type AccountsData, type ForgetRequest, type StoredAccount, type StoredOAuth } from "./accounts-store";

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

/** How a manifest declares an account. Moves to @tavora/module-schema with the manifest field. */
export type AccountDeclaration =
  | { id: string; service: string; clientId: string; scopes: readonly string[]; keeps?: string }
  | { id: string; kind: "api-key"; name: string; hosts: readonly string[]; key: ApiKeyPlace; getKey?: string; keeps?: string };

/** Where an API key goes in a request (Q14): a header, with an optional prefix, or a query parameter. */
export type ApiKeyPlace = { header: string; prefix?: string } | { query: string };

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

export type AccountErrorCode = "unknown-account" | "signed-out" | "sign-in-again" | "offline" | "failed" | "bad-scopes" | "bad-key";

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

const isApiKey = (declaration: AccountDeclaration): declaration is Extract<AccountDeclaration, { kind: "api-key" }> => "kind" in declaration && declaration.kind === "api-key";

const defaultSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const token = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= MAX_TOKEN && !/[\s\0]/.test(value);

type Read = { ok: true; status: number; body: Record<string, unknown> } | { ok: false };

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

  /** The forget requests a module still has to confirm, oldest first. */
  async forgets(subject: AccountSubject): Promise<ForgetRequest[]> {
    await this.ready();
    return this.data.forgets.filter((request) => request.owner === subject.owner && request.moduleId === subject.moduleId);
  }

  /** The module deleted what it kept: the request goes. A request of another module is left alone. */
  async forgotten(subject: AccountSubject, id: string): Promise<boolean> {
    await this.ready();
    const forgets = this.data.forgets.filter((request) => !(request.id === id && request.owner === subject.owner && request.moduleId === subject.moduleId));
    if (forgets.length === this.data.forgets.length) return false;
    await this.update({ ...this.data, forgets });
    this.deps.onChange?.(subject);
    return true;
  }

  /**
   * Starts a device-code sign-in (Twitch). Resolves once the service gave the code to show; `result` settles when the
   * user approved, the code ran out, or it was cancelled. Asks for the scopes the account has now plus `scopes`, which
   * must all be declared (Q12). A second sign-in for the same account cancels the first.
   */
  async startSignIn(subject: AccountSubject, declaration: AccountDeclaration, scopes: readonly string[] = []): Promise<DeviceSignIn> {
    await this.ready();
    if (isApiKey(declaration)) throw new AccountError("failed");
    const preset = this.presetFor(declaration);
    const asked = this.scopesToAsk(subject, declaration, preset, scopes);
    const key = keyOf(subject, declaration.id);
    this.signingIn.get(key)?.cancel();

    const started = await this.post(preset.signIn.deviceUrl, { client_id: declaration.clientId, scopes: asked.join(" ") });
    if (!started.ok) throw new AccountError("offline");
    const { device_code: deviceCode, user_code: userCode, verification_uri: verificationUri, expires_in: expiresIn, interval } = started.body;
    if (started.status !== 200 || !token(deviceCode) || typeof userCode !== "string" || !USER_CODE.test(userCode) || !this.verifyAddress(verificationUri, preset)) {
      throw new AccountError("failed");
    }
    const expiresAt = this.now() + (typeof expiresIn === "number" && expiresIn > 0 ? Math.min(expiresIn, 3600) * 1000 : 30 * 60_000);
    const stop = new AbortController();
    const cancel = () => stop.abort(new AccountError("failed"));
    const entry = { cancel };
    this.signingIn.set(key, entry);
    this.deps.onChange?.(subject);

    const result = this.poll(subject, declaration, preset, asked, deviceCode, typeof interval === "number" && interval > 0 ? Math.min(interval, 30) : 5, expiresAt, stop.signal)
      .catch((): SignInOutcome => ({ status: "failed" }))
      .finally(() => {
      if (this.signingIn.get(key) === entry) this.signingIn.delete(key);
      this.deps.onChange?.(subject);
    });
    return { code: { userCode, verificationUri: verificationUri as string, expiresAt }, result, cancel };
  }

  /** Keeps an API key the user typed in Tavora's dialog (Q2, Q14). */
  async saveKey(subject: AccountSubject, declaration: AccountDeclaration, typed: string): Promise<AccountView> {
    await this.ready();
    if (!isApiKey(declaration)) throw new AccountError("failed");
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
    if (isApiKey(declaration)) {
      if (stored.kind !== "api-key") throw new AccountError("signed-out");
      const place = declaration.key;
      if ("query" in place) return { headers: {}, query: [place.query, stored.key], hide: [stored.key] };
      return { headers: { [place.header.toLowerCase()]: `${place.prefix ?? ""}${stored.key}` }, hide: [stored.key] };
    }
    if (stored.kind !== "oauth" || stored.clientId !== declaration.clientId || stored.service !== declaration.service) throw new AccountError("signed-out");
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
   * revoked now (offline) waits, sealed, on the revoke-later list. With `forget` the module gets a forget request;
   * removing the module passes false, as its data goes with it (Q18).
   */
  async signOut(subject: AccountSubject, accountId: string, options: { forget?: boolean } = {}): Promise<void> {
    await this.ready();
    const key = keyOf(subject, accountId);
    this.signingIn.get(key)?.cancel();
    const stored = this.stored(subject, accountId);
    if (!stored) return;
    const forget = options.forget !== false ? this.forgetRequest(subject, accountId, stored) : null;
    await this.replace(subject, accountId, null, forget);
    this.checkedAt.delete(key);
    this.deps.onChange?.(subject);
    if (forget) this.deps.onForget?.(forget);
  }

  /** The module is removed: every account of it signs out, and its forget requests go (Q18). */
  async removeModule(subject: AccountSubject): Promise<void> {
    await this.ready();
    for (const accountId of Object.keys(this.data.accounts[subject.owner]?.[subject.moduleId] ?? {})) await this.signOut(subject, accountId, { forget: false });
    const forgets = this.data.forgets.filter((request) => !(request.owner === subject.owner && request.moduleId === subject.moduleId));
    if (forgets.length !== this.data.forgets.length) await this.update({ ...this.data, forgets });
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

  private async poll(subject: AccountSubject, declaration: Extract<AccountDeclaration, { service: string }>, preset: ServicePreset, scopes: string[], deviceCode: string, interval: number, expiresAt: number, signal: AbortSignal): Promise<SignInOutcome> {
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
      if (signal.aborted) return { status: "cancelled" };
      if (who === "offline") return { status: "offline" };
      if (who === "refused" || who.clientId !== declaration.clientId) return { status: "failed" };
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
      const before = this.stored(subject, declaration.id);
      // Signed in as someone else: what the module kept for the one before is to be deleted (Q11).
      const forget = before?.kind === "oauth" && before.userId !== stored.userId ? this.forgetRequest(subject, declaration.id, before) : null;
      await this.replace(subject, declaration.id, stored, forget);
      this.checkedAt.set(keyOf(subject, declaration.id), this.now());
      if (forget) this.deps.onForget?.(forget);
      // This sign-in is over, though its entry goes only once `result` settles.
      return { status: "signed-in", account: this.view(subject, declaration, { settled: true }) };
    }
  }

  private scopesToAsk(subject: AccountSubject, declaration: Extract<AccountDeclaration, { service: string }>, preset: ServicePreset, scopes: readonly string[]): string[] {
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

  private tokensFrom(body: Record<string, unknown>): { accessToken: string; refreshToken: string; expiresAt: number; scopes: string[] | null } | null {
    const { access_token: access, refresh_token: refresh, expires_in: expires, scope } = body;
    if (!token(access) || !token(refresh)) return null;
    const scopes = Array.isArray(scope) && scope.every((item) => typeof item === "string" && item.length <= 100) ? (scope as string[]) : null;
    return { accessToken: access, refreshToken: refresh, expiresAt: this.now() + (typeof expires === "number" && expires > 0 ? expires * 1000 : 3_600_000), scopes };
  }

  /**
   * One refresh per account at a time. The service gives a new refresh token each time and the old one stops working
   * (Twitch), so the new one is written before it is used; if that write fails it stays in memory and the next change
   * writes it.
   */
  private refresh(subject: AccountSubject, accountId: string, stored: StoredOAuth, preset: ServicePreset): Promise<StoredOAuth> {
    const key = keyOf(subject, accountId);
    const running = this.refreshing.get(key);
    if (running) return running;
    const work = (async () => {
      const answer = await this.post(preset.signIn.tokenUrl, { client_id: stored.clientId, grant_type: "refresh_token", refresh_token: stored.refreshToken });
      if (!answer.ok) throw new AccountError("offline");
      const tokens = answer.status === 200 ? this.tokensFrom(answer.body) : null;
      // Signed out (or in again) meanwhile: this answer is not the account's any more.
      if (this.stored(subject, accountId) !== stored) throw new AccountError("signed-out");
      if (!tokens) {
        await this.end(subject, accountId, stored);
        throw new AccountError("sign-in-again");
      }
      const fresh: StoredOAuth = { ...stored, accessToken: tokens.accessToken, refreshToken: tokens.refreshToken, expiresAt: tokens.expiresAt, ...(tokens.scopes ? { scopes: tokens.scopes } : {}) };
      await this.put(subject, accountId, fresh);
      return fresh;
    })().finally(() => this.refreshing.delete(key));
    this.refreshing.set(key, work);
    return work;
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
        await this.end(subject, accountId, fresh);
        throw new AccountError("sign-in-again");
      }
      this.checkedAt.set(key, this.now());
      return fresh;
    }
    this.checkedAt.set(key, this.now());
    if (who.name !== stored.name || (who.scopes && who.scopes.join(" ") !== stored.scopes.join(" "))) {
      const updated: StoredOAuth = { ...stored, name: who.name, ...(who.scopes ? { scopes: who.scopes } : {}) };
      if (this.stored(subject, accountId) === stored) {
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
      response = await this.deps.fetch(preset.signIn.validateUrl, { headers: preset.validateHeader(accessToken), redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    } catch {
      return "offline";
    }
    if (response.status === 401) return "refused";
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok || !isObject(body)) return "offline";
    const { user_id: userId, login, client_id: clientId, scopes } = body;
    if (typeof userId !== "string" || !/^[0-9A-Za-z_-]{1,64}$/.test(userId) || typeof login !== "string" || typeof clientId !== "string") return "refused";
    const name = login.replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 64);
    return { userId, name: name || userId, clientId, scopes: Array.isArray(scopes) && scopes.every((item) => typeof item === "string" && item.length <= 100) ? (scopes as string[]) : null };
  }

  /** The service ended the sign-in (Q11): the account says "Sign in again" and keeps what the module kept. */
  private async end(subject: AccountSubject, accountId: string, stored: StoredOAuth): Promise<void> {
    if (this.stored(subject, accountId) !== stored) return;
    await this.put(subject, accountId, { ...stored, ended: true });
    this.checkedAt.delete(keyOf(subject, accountId));
    this.deps.onChange?.(subject);
  }

  /** Revokes a token at its service; true when it is gone there (revoked, or refused as not valid any more). */
  private async revoke(service: string, clientId: string, accessToken: string): Promise<boolean> {
    const preset = presetOf(service);
    if (!preset) return true;
    const answer = await this.post(preset.signIn.revokeUrl, { client_id: clientId, token: accessToken });
    return answer.ok && (answer.status === 200 || answer.status === 400 || answer.status === 401);
  }

  private async post(url: string, form: Record<string, string>, signal?: AbortSignal): Promise<Read> {
    let response: Response;
    try {
      response = await this.deps.fetch(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(form),
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      return { ok: false };
    }
    const body: unknown = await response.json().catch(() => ({}));
    return { ok: true, status: response.status, body: isObject(body) ? body : {} };
  }

  // --- the data ---

  private presetFor(declaration: Extract<AccountDeclaration, { service: string }>): ServicePreset {
    const preset = presetOf(declaration.service);
    if (!preset || !ACCOUNT_ID.test(declaration.id) || !preset.clientId.test(declaration.clientId)) throw new AccountError("unknown-account");
    return preset;
  }

  private stored(subject: AccountSubject, accountId: string): StoredAccount | undefined {
    return this.data.accounts[subject.owner]?.[subject.moduleId]?.[accountId];
  }

  private view(subject: AccountSubject, declaration: AccountDeclaration, options: { settled?: boolean } = {}): AccountView {
    const stored = this.stored(subject, declaration.id);
    const signingIn = !options.settled && this.signingIn.has(keyOf(subject, declaration.id));
    if (isApiKey(declaration)) {
      return { id: declaration.id, service: declaration.id, kind: "api-key", status: stored?.kind === "api-key" ? "signed-in" : "signed-out", scopes: [] };
    }
    const base = { id: declaration.id, service: declaration.service, kind: "oauth" as const };
    // A sign-in made for another client id or service (the manifest changed) doesn't count for this declaration.
    if (stored?.kind !== "oauth" || stored.clientId !== declaration.clientId || stored.service !== declaration.service) return { ...base, status: signingIn ? "signing-in" : "signed-out", scopes: [] };
    return { ...base, status: signingIn ? "signing-in" : stored.ended ? "sign-in-again" : "signed-in", name: stored.name, userId: stored.userId, scopes: [...stored.scopes] };
  }

  private forgetRequest(subject: AccountSubject, accountId: string, stored: StoredAccount): ForgetRequest {
    return {
      id: randomUUID(),
      owner: subject.owner,
      moduleId: subject.moduleId,
      account: accountId,
      userId: stored.kind === "oauth" ? stored.userId : "",
      ...(stored.kind === "oauth" ? { name: stored.name } : {}),
      at: new Date(this.now()).toISOString(),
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
   * is first written to the revoke-later list, so a crash before the revoke still revokes it at the next start; then
   * it is revoked, and taken off the list once that worked.
   */
  private async replace(subject: AccountSubject, accountId: string, next: StoredAccount | null, forget: ForgetRequest | null): Promise<void> {
    const before = this.stored(subject, accountId);
    const pending = before?.kind === "oauth" && (next?.kind !== "oauth" || next.accessToken !== before.accessToken) ? { service: before.service, clientId: before.clientId, token: before.accessToken, until: this.now() + REVOKE_LATER_MS } : null;
    this.data = { ...this.data, forgets: forget ? [...this.data.forgets, forget] : this.data.forgets, revokeLater: pending ? [...this.data.revokeLater, pending] : this.data.revokeLater };
    await this.put(subject, accountId, next);
    if (pending && (await this.revoke(pending.service, pending.clientId, pending.token))) {
      await this.update({ ...this.data, revokeLater: this.data.revokeLater.filter((item) => item !== pending) });
    }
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
}

const keyOf = (subject: AccountSubject, accountId: string) => `${subject.owner}\u0000${subject.moduleId}\u0000${accountId}`;
