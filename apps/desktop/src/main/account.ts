import type { KeyObject } from "node:crypto";
import { apiReason, OFFICIAL_PINS, officialOn, type ApiReason } from "@tavora/module-schema";
import { linkRequest, publishSignature, publishTimeoutMs, publishZip, type Published } from "@tavora/pack";
import { assertNever } from "../shared/assert-never";
import type { AccountDevice, AccountLinkedKey, AccountPending, AccountPrefix, AccountPublishToken, AccountUnsentNotice, AccountView, ChangeEmailProof, DeviceOs, KeyRequestView, PrefixState } from "../shared/host-api";
import type { Language, MessageKey } from "../shared/i18n";
import { isIdPrefix } from "../shared/id-prefix";
import type { Encryptor } from "./discord-store";
import { SerialQueue } from "./fsutil";
import type { DiscordLoginResult } from "./discord-login";
import { UserError } from "./messages";
import { SavedFileHeld } from "./saved-file";
import { SealedFile } from "./sealed-file";

import type { SignIn } from "./sign-in";

// The user's Tavora account (decided 2026-10-16): signed into with an email
// code, a Discord login (the browser, see discord-login.ts) or both. The main process talks to the service; the
// host UI only sees the address, the devices and what step a sign-in is at.
// The sign-in token is kept in account.json, encrypted like the Discord sign-in;
// where that is not possible it is kept in memory until Tavora quits. It is not
// part of backups or diagnostic info. Modules learn nothing about the account.

export const ACCOUNT_TIMEOUT_MS = 10_000;

const PREFIX_STATES: readonly PrefixState[] = ["held", "free", "taken", "reserved", "too-many", "invalid"];

/** The command a developer runs with a link code, as the app shows and copies it ("ABCD-EFGH"). */
export const linkCommand = (code: string) => `npx @tavora/pack link ${code.slice(0, 4)}-${code.slice(4)} --key <key file>`;

export interface SavedAccount {
  token: string;
  /** Null for an account that signs in with Discord only. */
  email: string | null;
  /** The Discord username shown as "connected as @name", or null without a Discord login. */
  discord: string | null;
  createdAt: string;
}

const isText = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
const isToken = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_-]{20,100}$/.test(value);

function savedAccount(value: unknown): SavedAccount | null {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const email = isText(raw.email, 254) ? raw.email : null;
  // A file from 0.16.x has no Discord field; it reads as none.
  const discord = isText(raw.discord, 32) ? raw.discord : null;
  return isToken(raw.token) && isText(raw.createdAt, 40) && (email || discord) ? { token: raw.token, email, discord, createdAt: raw.createdAt } : null;
}

/**
 * account.json: the sign-in, sealed (sealed-file.ts). One that couldn't be read at start reads as signed out, and is
 * never written over or removed: a save or sign-out moves it aside (kept) when it still can't be read.
 */
export class AccountFile {
  private readonly sealed: SealedFile;
  private readonly order = new SerialQueue({ settleAtQuit: true });

  constructor(
    file: string,
    private readonly encryptor: Encryptor,
  ) {
    // What it writes is the sign-in now, newer than one it couldn't read: that one moves aside instead of holding it up.
    this.sealed = new SealedFile(file, { moveHeldAside: true });
  }

  async load(): Promise<SavedAccount | null> {
    if (!(await this.encryptor.ready())) return null;
    // In the queue with the saves and removals: a sign-out asked meanwhile runs after the read (and the sealing again), so
    // it is never undone, and a read never sees the file older than a save asked before it.
    return this.order.run(async () => {
      // Missing, newer, damaged, can't be read now, or encrypted by another user or PC: signed out (the file is kept).
      const note = { stale: false };
      const read = await this.sealed.open(async (data) => savedAccount(JSON.parse(await this.encryptor.decrypt(Buffer.from(data, "base64"), note))));
      if (read.status !== "opened") return null;
      // The system's key moved on: sealed again under the new one, once.
      if (note.stale) {
        await this.encryptor
          .encrypt(JSON.stringify(read.value))
          .then((sealed) => this.sealed.write({ data: sealed.toString("base64") }))
          .catch(() => undefined);
      }
      return read.value;
    });
  }

  /** Writes the sign-in down; null removes the file. */
  save(account: SavedAccount | null): Promise<void> {
    // In the order asked: sealing takes a moment, and signing out must not be undone by a save asked before it.
    return this.order.run(async () => {
      if (!account) return this.sealed.forget();
      if (!(await this.encryptor.ready())) return;
      await this.sealed.write({ data: (await this.encryptor.encrypt(JSON.stringify(account))).toString("base64") });
    });
  }
}

export function deviceOs(platform: NodeJS.Platform): DeviceOs {
  return platform === "win32" ? "windows" : platform === "linux" ? "linux" : platform === "darwin" ? "macos" : "other";
}

/** The user's profile as it travels between the PC and the account. `picture` is a base64 PNG. */
export interface ProfileData {
  name: string;
  initials: string;
  picture: string | null;
  /** When it was last changed; null for a profile never changed on this PC. */
  updatedAt: string | null;
}

const isEmptyProfile = (profile: ProfileData) => !profile.name && !profile.initials && !profile.picture;
const sameProfile = (a: ProfileData, b: ProfileData) => a.name === b.name && a.initials === b.initials && a.picture === b.picture;
const timeOf = (profile: ProfileData) => (profile.updatedAt ? Date.parse(profile.updatedAt) || 0 : 0);

function remoteProfile(value: unknown): (ProfileData & { updatedAt: string }) | null {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  if (typeof raw.name !== "string" || typeof raw.initials !== "string" || !isText(raw.updatedAt, 40)) return null;
  if (raw.picture !== null && typeof raw.picture !== "string") return null;
  return { name: raw.name, initials: raw.initials, picture: raw.picture, updatedAt: raw.updatedAt };
}

export interface AccountClientOptions {
  /** False in release builds until accounts go live: nothing is loaded or sent. */
  enabled: boolean;
  baseUrl: string;
  fetch: typeof fetch;
  os: DeviceOs;
  /** This PC's name (its computer name), which a new sign-in goes by until the user renames it. */
  deviceName?: string;
  /** The raw network name older versions signed in with; a device still going by it gets deviceName instead. */
  rawDeviceName?: string;
  language: () => Language;
  canKeepSignIn: () => boolean;
  /** Asks the system again (a keyring unlocked since start); without it `canKeepSignIn` is the answer. */
  askCanKeepSignIn?: () => Promise<boolean>;
  /** The saved sign-in; the cloud copy and pairing hold the same one. */
  signIn: SignIn;
  onChange: (view: AccountView) => void;
  /** The profile on this PC, and how the account's profile is put in its place. */
  profile: {
    get: () => Promise<ProfileData>;
    apply: (profile: ProfileData & { updatedAt: string }) => Promise<void>;
  };
  /** Runs Discord's browser sign-in (discord-login.ts); absent where Discord login is not offered. */
  discordLogin?: () => Promise<DiscordLoginResult>;
  timeoutMs?: number;
}

/** What the service said went wrong, as a message for the user. */
const REASONS: Partial<Record<ApiReason, MessageKey>> = {
  "discord-refused": "account.error.discordRefused",
  "discord-unreachable": "account.error.discordUnreachable",
  "discord-taken": "account.error.discordTaken",
  "discord-connected": "account.error.discordConnected",
  "discord-expired": "account.error.discordExpired",
  "discord-mismatch": "account.error.discordMismatch",
  "last-method": "account.error.lastMethod",
  "no-email": "account.error.noEmail",
  "no-discord": "account.error.noDiscord",
  "bad-email": "account.error.badEmail",
  "wrong-code": "account.error.wrongCode",
  "wrong-current-code": "account.error.wrongCurrentCode",
  "mail-failed": "account.error.mailFailed",
  unavailable: "account.error.unavailable",
  "email-taken": "account.error.emailTaken",
  "same-email": "account.error.sameEmail",
  "bad-name": "account.error.badName",
  "name-taken": "account.error.nameTaken",
  "name-reserved": "account.error.nameReserved",
  "no-developer-name": "account.error.noDeveloperName",
  "not-found": "account.error.keyGone",
  "key-taken": "account.error.keyTaken",
  "too-many-keys": "account.error.tooManyKeys",
  "key-in-request": "account.error.keyInRequest",
  "too-many-tokens": "account.error.tooManyTokens",
  // Publishing from Tavora, and claiming an id prefix.
  "prefix-taken": "publish.error.prefixTaken",
  "prefix-reserved": "publish.error.prefixReserved",
  "too-many-prefixes": "publish.error.tooManyPrefixes",
  "key-not-linked": "publish.error.keyNotLinked",
  "wrong-account": "publish.error.wrongAccount",
  "key-revoked": "publish.error.keyRevoked",
  "key-leaked": "publish.error.keyLeaked",
  "bad-signature": "publish.error.badSignature",
  "account-full": "publish.error.accountFull",
  "catalog-full": "publish.error.catalogFull",
  "too-big": "publish.error.tooBig",
  banned: "publish.error.banned",
  // The maintainer suspended the account: sign-in and publishing say so.
  suspended: "account.error.suspended",
  declined: "publish.error.declined",
  "too-many-waiting": "publish.error.tooManyWaiting",
};

/** What the catalog says when it doesn't take a version back (catalog-publish.ts `pull`), as messages for the developer. */
const PULL_REASONS: Partial<Record<ApiReason, MessageKey>> = {
  "reason-link": "takeBack.error.link",
  "reason-unclear": "takeBack.error.unclear",
  "reason-words": "takeBack.error.words",
  "bad-reason": "takeBack.error.reason",
  "bad-request": "takeBack.error.reason",
  "last-version": "takeBack.error.lastVersion",
  "already-pulled": "takeBack.error.already",
  "still-waiting": "takeBack.error.waiting",
  "taken-down": "takeBack.error.takenDown",
  "not-found": "takeBack.error.notYours",
  "sign-in-needed": "account.error.signedOut",
};

/**
 * What the catalog's "Its manifest is invalid: unknown viewport fields: wide; unknown translations.de fields: boards."
 * names: the fields as `viewport.wide, translations.de.boards`, else its sentence as it is. Null for any other answer.
 */
export function refusedManifest(message: string): string | null {
  const rest = /^Its manifest is invalid: (.+?)\.?$/.exec(message)?.[1];
  if (!rest) return null;
  const fields = [...rest.matchAll(/unknown (?:([\w.]+) )?fields: ([^;]+)/g)].flatMap(([, scope, names]) =>
    names!.split(",").map((name) => `${scope ? `${scope}.` : ""}${name.trim()}`),
  );
  return fields.length > 0 ? fields.join(", ") : rest;
}

/** The prefixes the account holds as the service answers them; null for anything off. */
function heldPrefixes(value: unknown): { held: AccountPrefix[]; max: number } | null {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  if (!Array.isArray(raw.prefixes) || !Number.isSafeInteger(raw.max) || (raw.max as number) < 0) return null;
  const held = raw.prefixes
    .slice(0, 100)
    .map((item) => (typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {}))
    .filter((item) => isIdPrefix(item.prefix) && Number.isSafeInteger(item.claimedAt) && typeof item.published === "boolean")
    .map((item) => ({ prefix: item.prefix as string, claimedAt: item.claimedAt as number, published: item.published as boolean }));
  return { held, max: raw.max as number };
}

/** The account's developer side as the service answers it; null for anything off. */
function developerSide(value: unknown): {
  developer: { name: string; nextChangeAt: string } | null;
  keys: AccountLinkedKey[];
  pausedKeys: AccountLinkedKey[];
  unsentNotices: AccountUnsentNotice[];
  tokens: AccountPublishToken[];
  requests: KeyRequestView[];
} | null {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  if (!Array.isArray(raw.keys)) return null;
  const developer = (typeof raw.developer === "object" && raw.developer !== null ? raw.developer : null) as Record<string, unknown> | null;
  const keyList = (list: unknown) =>
    (Array.isArray(list) ? list : [])
      .map((item) => (typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {}))
      .filter((item) => typeof item.fingerprint === "string" && /^[0-9a-f]{32}$/.test(item.fingerprint) && isText(item.linkedAt, 40))
      // A service from before notes sends none: the key has no note then.
      .map((item) => ({
        fingerprint: item.fingerprint as string,
        linkedAt: item.linkedAt as string,
        note: isText(item.note, 60) ? item.note : null,
        // Tavora's own key says so itself, so it needs no note.
        ...(officialOn(OFFICIAL_PINS) && item.fingerprint === OFFICIAL_PINS.key ? { official: true } : {}),
      }));
  const keys = keyList(raw.keys);
  // Older services pause no keys and keep no unsent emails: there are none then.
  const pausedKeys = keyList(raw.pausedKeys);
  const unsentNotices = (Array.isArray(raw.unsentNotices) ? raw.unsentNotices : [])
    .map((item) => (typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {}))
    .filter((item) => (item.kind === "published" || item.kind === "waiting" || item.kind === "withdrawn" || item.kind === "pulled") && isText(item.id, 100) && isText(item.name, 100) && isText(item.version, 40) && isText(item.at, 40))
    .slice(0, 50)
    .map((item) => ({ kind: item.kind as AccountUnsentNotice["kind"], id: item.id as string, name: item.name as string, version: item.version as string, at: item.at as string }));
  // Older services send no requests: there are none then.
  const requests = (Array.isArray(raw.requests) ? raw.requests : [])
    .map((item) => (typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {}))
    .filter(
      (item) =>
        typeof item.old === "string" &&
        /^[0-9a-f]{32}$/.test(item.old) &&
        typeof item.new === "string" &&
        /^[0-9a-f]{32}$/.test(item.new) &&
        typeof item.leaked === "boolean" &&
        isText(item.requestedAt, 40) &&
        (item.status === "waiting" || item.status === "done" || item.status === "declined"),
    )
    .map((item) => ({ old: item.old as string, new: item.new as string, leaked: item.leaked as boolean, requestedAt: item.requestedAt as string, status: item.status as KeyRequestView["status"] }));
  const tokens = (Array.isArray(raw.publishTokens) ? raw.publishTokens : [])
    .map((item) => (typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {}))
    .filter((item) => isText(item.id, 40) && isText(item.name, 40) && isText(item.createdAt, 40) && isText(item.expiresAt, 40))
    .map((item) => ({ id: item.id as string, name: item.name as string, createdAt: item.createdAt as string, expiresAt: item.expiresAt as string, lastUsedAt: isText(item.lastUsedAt, 40) ? item.lastUsedAt : null }));
  return {
    developer: developer && isText(developer.name, 32) && isText(developer.nextChangeAt, 40) ? { name: developer.name, nextChangeAt: developer.nextChangeAt } : null,
    keys,
    pausedKeys,
    unsentNotices,
    tokens,
    requests,
  };
}

function device(value: unknown): AccountDevice | null {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const os = (["windows", "linux", "macos"] as const).find((name) => name === raw.os) ?? "other";
  return isText(raw.id, 40) && isText(raw.createdAt, 40) && isText(raw.lastUsedAt, 40) && typeof raw.current === "boolean"
    ? { id: raw.id, os, name: isText(raw.name, 40) ? raw.name : null, createdAt: raw.createdAt, lastUsedAt: raw.lastUsedAt, current: raw.current }
    : null;
}

/**
 * What a code (or a question) waits for, as the main process keeps it: the view's AccountPending, plus what never leaves
 * the main process. A new address's checked code is kept until the user says yes or no, and so is the service's ticket
 * for a checked Discord login with no account yet; each exists only in the step that needs it.
 */
type Pending =
  | Exclude<AccountPending, { kind: "sign-in" } | { kind: "discord-create" }>
  | { kind: "sign-in"; email: string; step: "code" }
  | { kind: "sign-in"; email: string; step: "create"; code: string }
  | { kind: "discord-create"; name: string; ticket: string };

/** The pending step as the host UI sees it: without the code or the ticket. */
function pendingView(pending: Pending | null): AccountPending | null {
  if (!pending) return null;
  switch (pending.kind) {
    case "sign-in":
      return { kind: pending.kind, email: pending.email, step: pending.step };
    case "discord-create":
      return { kind: pending.kind, name: pending.name };
    case "change-email":
      return { kind: pending.kind, email: pending.email, proof: pending.proof };
    case "remove-email":
    case "connect-discord":
    case "remove-discord":
    case "delete":
      return { kind: pending.kind };
    default:
      return assertNever(pending);
  }
}

export class AccountClient {
  private get saved(): SavedAccount | null {
    return this.options.signIn.current;
  }
  private set saved(account: SavedAccount | null) {
    this.options.signIn.current = account;
  }
  private devices: AccountDevice[] | null = null;
  private pending: Pending | null = null;
  /** The account's profile when it differs from this PC's on the first sign-in here: the user chooses once. */
  private profileChoice: (ProfileData & { updatedAt: string }) | null = null;
  /** The developer side as last read: the public name and the linked publisher keys. */
  private developer: AccountView["developer"] = null;
  private publisherKeys: AccountView["publisherKeys"] = null;
  private pausedKeys: AccountView["publisherKeys"] = null;
  private unsentNotices: AccountUnsentNotice[] | null = null;
  private keyRequests: AccountView["keyRequests"] = null;
  /** The code for `tavora-pack link` the user asked for, until it runs out. */
  private linkCode: AccountView["linkCode"] = null;
  private publishTokens: AccountView["publishTokens"] = null;
  /** A publish token just made, shown once until the developer closes it. */
  private newPublishToken: AccountView["newPublishToken"] = null;
  private prefixes: AccountView["prefixes"] = null;
  private prefixCheck: AccountView["prefixCheck"] = null;
  /**
   * The steps under way that end every sign-in and bring this PC a new one (changing or removing a way in). Until the
   * answer lands, every other request still goes with the old sign-in, and its 401 is no reason to sign out (hunt 2026-11-25 A1).
   */
  private readonly renewing = new Set<Promise<unknown>>();
  private readonly baseUrl: string;

  constructor(private readonly options: AccountClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
  }

  async init(): Promise<void> {
    if (!this.options.enabled) return;
    await this.options.signIn.load();
    this.started = true;
    this.changed();
    // Once at each start: the profile comes down or goes up, whichever is newer. Quietly; offline is fine.
    if (this.saved) void this.syncProfile(false).catch(() => undefined);
    // The developer name and linked keys too, so Settings > Development knows publishing is set up.
    if (this.saved) void this.readDeveloper();
  }

  /** Whether this Tavora has accounts at all; a build without Tavora's service has none. */
  enabled(): boolean {
    return this.options.enabled;
  }

  /** Whether accounts are on and the user is signed in. */
  isSignedIn(): boolean {
    return this.options.enabled && this.saved !== null;
  }

  /**
   * One leaderboard request under /v1/leaderboards (leaderboards.ts), with the sign-in when there is one: the status
   * and body as they came, for the module's own answer. A sign-in the service no longer knows is forgotten here too.
   * Throws a UserError only when the service can't be reached.
   */
  async leaderboardRequest(method: "GET" | "PUT" | "POST" | "DELETE", path: string, body?: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
    const sentWith = this.saved?.token;
    const response = await this.send(method, `/v1/leaderboards${path}`, body, true);
    const answer = (await response.json().catch(() => ({}))) as unknown;
    if (response.status === 401) await this.signInGone(sentWith);
    return { status: response.status, body: typeof answer === "object" && answer !== null && !Array.isArray(answer) ? (answer as Record<string, unknown>) : {} };
  }

  /** The account signed in (sign-in.ts accountIdOf), or null when signed out. */
  accountId(): string | null {
    return this.options.enabled ? this.options.signIn.id() : null;
  }

  /** The sign-in token, for another call to the service that needs a signed-in user (sharing icons); null when signed out. */
  token(): string | null {
    return this.options.enabled ? (this.saved?.token ?? null) : null;
  }

  view(): AccountView {
    return {
      enabled: this.options.enabled,
      canKeepSignIn: this.options.canKeepSignIn(),
      account: this.saved ? { email: this.saved.email, discord: this.saved.discord ? { name: this.saved.discord } : null, createdAt: this.saved.createdAt } : null,
      discordLogin: Boolean(this.options.discordLogin),
      devices: this.saved ? this.devices : null,
      pending: pendingView(this.pending),
      profileChoice: this.saved && this.profileChoice ? { name: this.profileChoice.name, initials: this.profileChoice.initials, picture: this.profileChoice.picture !== null } : null,
      developer: this.saved ? this.developer : null,
      publisherKeys: this.saved ? this.publisherKeys : null,
      pausedKeys: this.saved ? this.pausedKeys : null,
      unsentNotices: this.saved ? this.unsentNotices : null,
      keyRequests: this.saved ? this.keyRequests : null,
      linkCode: this.saved && this.linkCode && Date.parse(this.linkCode.expiresAt) > Date.now() ? this.linkCode : null,
      publishTokens: this.saved ? this.publishTokens : null,
      newPublishToken: this.saved ? this.newPublishToken : null,
      prefixes: this.saved ? this.prefixes : null,
      prefixCheck: this.saved ? this.prefixCheck : null,
    };
  }

  // ── Signing in ─────────────────────────────────────────────────────────

  async sendCode(email: string): Promise<void> {
    this.ensure(false);
    const address = email.trim();
    await this.call("POST", "/code", { email: address, language: this.options.language() });
    this.pending = { kind: "sign-in", email: address, step: "code" };
    this.changed();
  }

  /** Checks the code; for a new address the user is asked before an account is made. */
  async verify(code: string): Promise<void> {
    const pending = this.pending;
    if (pending?.kind !== "sign-in") throw new UserError("account.error.noCode");
    const answer = await this.call("POST", "/verify", { email: pending.email, code, ...this.device() });
    if (answer.status === "no-account") {
      this.pending = { kind: "sign-in", email: pending.email, step: "create", code };
      this.changed();
      return;
    }
    await this.signedIn(answer);
  }

  /** Makes the account, only once the user confirmed the minimum age (13, and 16 or a parent's permission; decided 2026-10-16). Nothing about the age is kept. */
  async create(ageConfirmed: boolean): Promise<void> {
    const pending = this.pending;
    if (pending?.kind === "discord-create") {
      if (!ageConfirmed) throw new UserError("account.error.ageRequired");
      await this.signedIn(await this.call("POST", "/discord/create", { ticket: pending.ticket, ...this.device() }));
      return;
    }
    if (pending?.kind !== "sign-in" || pending.step !== "create") throw new UserError("account.error.noCode");
    if (!ageConfirmed) throw new UserError("account.error.ageRequired");
    try {
      await this.signedIn(await this.call("POST", "/verify", { email: pending.email, code: pending.code, ...this.device(), create: true }));
    } catch (error) {
      // The code was right a moment ago (verify), so a wrong code now means it ran out (the service answers both alike):
      // back to the code step, where a new code can be asked for, instead of a Create that can never work.
      if (error instanceof UserError && error.key === "account.error.wrongCode" && this.pending === pending) {
        this.pending = { kind: "sign-in", email: pending.email, step: "code" };
        this.changed();
        throw new UserError("account.error.codeExpired");
      }
      throw error;
    }
  }

  cancel(): void {
    this.pending = null;
    this.changed();
  }

  // ── Discord login ──────────────────────────────────────────────────────

  /** Signs in with Discord in the browser; a Discord login with no account yet asks first, like a new address. */
  async discordSignIn(): Promise<void> {
    this.ensure(false);
    const answer = await this.call("POST", "/discord/sign-in", { ...(await this.discord()), ...this.device() });
    if (answer.status === "no-account" && typeof answer.ticket === "string") {
      const name = (answer.discord as Record<string, unknown> | undefined)?.name;
      this.pending = { kind: "discord-create", name: isText(name, 32) ? name : "", ticket: answer.ticket };
      this.changed();
      return;
    }
    await this.signedIn(answer);
  }

  /**
   * Connecting Discord starts with a code sent to the account's address, so a stolen sign-in cannot add a way in
   * that it controls; the user then types the code and approves in Discord (connectDiscord).
   */
  async sendConnectDiscordCode(): Promise<void> {
    this.ensure(true);
    await this.call("POST", "/discord/code", { language: this.options.language() }, true);
    this.pending = { kind: "connect-discord" };
    this.changed();
  }

  /** Connects Discord to the signed-in account: the code from the email, then a fresh Discord sign-in in the browser. */
  async connectDiscord(emailCode: string): Promise<void> {
    if (this.pending?.kind !== "connect-discord") throw new UserError("account.error.noCode");
    const login = await this.discord();
    const answer = await this.call("POST", "/discord", { ...login, emailCode }, true);
    this.pending = null;
    await this.updated(answer);
  }

  /**
   * Disconnecting Discord needs a code sent to the account's address, so the owner can always remove a Discord login,
   * also one they lost or one someone else connected, and a stolen sign-in cannot.
   */
  async sendDisconnectDiscordCode(): Promise<void> {
    this.ensure(true);
    await this.call("POST", "/discord/remove/code", { language: this.options.language() }, true);
    this.pending = { kind: "remove-discord" };
    this.changed();
  }

  async disconnectDiscord(code: string): Promise<void> {
    if (this.pending?.kind !== "remove-discord") throw new UserError("account.error.noCode");
    const answer = await this.renewal("/discord/remove", { code });
    this.pending = null;
    await this.updated(answer);
    // Every other device was signed out with it, and the keys paused: read them again.
    await this.refresh().catch(() => undefined);
  }

  /** Removing the email needs a code sent to it, so a stolen sign-in cannot cut the owner out. */
  async sendRemoveEmailCode(): Promise<void> {
    this.ensure(true);
    await this.call("POST", "/email/remove/code", { language: this.options.language() }, true);
    this.pending = { kind: "remove-email" };
    this.changed();
  }

  async removeEmail(code: string): Promise<void> {
    if (this.pending?.kind !== "remove-email") throw new UserError("account.error.noCode");
    const answer = await this.renewal("/email/remove", { code });
    this.pending = null;
    await this.updated(answer);
    await this.refresh().catch(() => undefined);
  }

  /**
   * Takes the new sign-in an answer brings when the step ended every sign-in, this one too (changing or removing a way in,
   * audit 2026-11-22 and run 7). Only while the sign-in it was sent with is still this PC's: an answer that comes late,
   * after a switch to another account, never lands in that one. A service from before that sends none and keeps this one.
   */
  private async renewed(answer: Record<string, unknown>, sentWith: string | undefined): Promise<void> {
    if (!this.saved || this.saved.token !== sentWith || !isToken(answer.token) || answer.token === sentWith) return;
    this.saved = { ...this.saved, token: answer.token };
    await this.keep();
  }

  /**
   * Sends a step that ends every sign-in and takes the new one its answer brings. While it is under way, a 401 for the
   * old sign-in waits for it (signInGone): the service already ended that one, and the new one is on its way.
   */
  private async renewal(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    const sentWith = this.saved?.token;
    const step = (async () => {
      const answer = await this.call("POST", path, body, true, undefined, { renews: true });
      await this.renewed(answer, sentWith);
      return answer;
    })();
    this.renewing.add(step);
    try {
      return await step;
    } finally {
      this.renewing.delete(step);
    }
  }

  /**
   * A request sent with `sentWith` got a 401. The sign-in is forgotten only when it is still this PC's once every step
   * that renews it has landed: a 401 that comes before an email change's answer is for the old sign-in, not the new one.
   */
  private async signInGone(sentWith: string | undefined, renews = false): Promise<void> {
    if (!renews) while (this.renewing.size > 0) await Promise.allSettled([...this.renewing]);
    if (this.stillSignedInWith(sentWith)) await this.forget();
  }

  /** Deletes the account by a fresh sign-in with its Discord login. Everything on the PC stays. */
  async deleteWithDiscord(): Promise<void> {
    this.ensure(true);
    const login = await this.discord();
    await this.call("POST", "/delete/discord", login, true);
    await this.forget();
  }

  private async discord(): Promise<DiscordLoginResult> {
    if (!this.options.discordLogin) throw new UserError("account.error.unavailable");
    return this.options.discordLogin();
  }

  /** Takes the sign-in methods the service now reports for the account. */
  private async updated(answer: Record<string, unknown>): Promise<void> {
    if (!this.saved) return;
    const account = (answer.account ?? {}) as Record<string, unknown>;
    const discord = account.discord as Record<string, unknown> | null | undefined;
    const email = account.email === null ? null : isText(account.email, 254) ? account.email : this.saved.email;
    const name = discord === null ? null : isText(discord?.name, 32) ? discord.name : this.saved.discord;
    if (email !== this.saved.email || name !== this.saved.discord) {
      this.saved = { ...this.saved, email, discord: name };
      await this.keep();
    }
    this.changed();
  }

  // ── Signed in ──────────────────────────────────────────────────────────

  /** Reads the account and its devices again (when the Account page opens). */
  async refresh(): Promise<void> {
    if (!this.options.enabled || !this.saved) return;
    const answer = await this.call("GET", "/", undefined, true);
    this.devices = Array.isArray(answer.devices) ? answer.devices.map(device).filter((item): item is AccountDevice => item !== null) : [];
    // A sign-in from before devices had names, or one still going by the raw network name, gets this PC's
    // name. A name the user typed is never touched.
    const name = this.options.deviceName?.trim().slice(0, 40);
    const raw = this.options.rawDeviceName?.trim().slice(0, 40);
    const unnamed = this.devices.find((item) => item.current && (item.name === null || (raw !== undefined && item.name === raw && item.name !== name)));
    if (unnamed && name) {
      await this.call("PUT", `/devices/${encodeURIComponent(unnamed.id)}/name`, { name }, true).then(
        () => (unnamed.name = name),
        () => undefined,
      );
    }
    // The email or Discord may have changed on another PC.
    await this.updated(answer);
    await this.readDeveloper();
  }

  // ── Developer side ─────────────────────────────────────────────────────

  /** The developer side and its prefixes. Quietly: offline, or a service without them yet, leaves them unknown. */
  private async readDeveloper(): Promise<void> {
    this.takeDeveloper(await this.call("GET", "/developer", undefined, true).catch(() => ({})));
    await this.readPrefixes();
  }

  /** Sets the public name users see on the modules of the account's linked keys. */
  async setDeveloperName(name: string): Promise<void> {
    this.ensure(true);
    this.takeDeveloper(await this.call("PUT", "/developer", { name: name.trim() }, true));
  }

  /** A one-time code the developer types into `tavora-pack link`, valid for 10 minutes. */
  async newLinkCode(): Promise<void> {
    this.ensure(true);
    const answer = await this.call("POST", "/keys/code", {}, true);
    if (typeof answer.code !== "string" || !/^[A-Z0-9]{8}$/.test(answer.code) || !isText(answer.expiresAt, 40)) throw new UserError("error.generic");
    this.linkCode = { code: answer.code, expiresAt: answer.expiresAt };
    this.changed();
  }

  /** Links a publisher key Tavora keeps to the account, the way `tavora-pack link` does with a key file. */
  async linkPublisherKey(key: KeyObject): Promise<void> {
    this.ensure(true);
    const answer = await this.call("POST", "/keys/code", {}, true);
    if (typeof answer.code !== "string" || !/^[A-Z0-9]{8}$/.test(answer.code)) throw new UserError("error.generic");
    await this.call("POST", "/link", linkRequest(key, answer.code), false, "/v1/publishers");
    this.takeDeveloper(await this.call("GET", "/developer", undefined, true));
  }

  /** A publish token for CI, limited to the account's id prefixes. Its secret is shown once. */
  async createPublishToken(name: string): Promise<void> {
    this.ensure(true);
    const answer = await this.call("POST", "/publish-tokens", { name: name.trim() }, true);
    if (typeof answer.token !== "string" || !/^tvp_[A-Za-z0-9_-]{20,100}$/.test(answer.token)) throw new UserError("error.generic");
    this.newPublishToken = { name: name.trim(), token: answer.token };
    this.takeDeveloper(answer);
  }

  /** The new token's secret leaves the screen. */
  publishTokenSaved(): void {
    this.newPublishToken = null;
    this.changed();
  }

  /** The token the shown one is, for copying it. */
  newPublishTokenText(): string | null {
    return this.newPublishToken?.token ?? null;
  }

  /** Gives a publish token another name; the token itself stays as it is. */
  async renamePublishToken(id: string, name: string): Promise<void> {
    this.ensure(true);
    this.takeDeveloper(await this.call("PUT", `/publish-tokens/${encodeURIComponent(id)}/name`, { name: name.trim() }, true));
  }

  /** Sets the account's note on one of its publisher keys; an empty note clears it. */
  async setKeyNote(fingerprint: string, note: string): Promise<void> {
    this.ensure(true);
    this.takeDeveloper(await this.call("PUT", `/keys/${encodeURIComponent(fingerprint)}/note`, { note: note.trim() }, true));
  }

  async deletePublishToken(id: string): Promise<void> {
    this.ensure(true);
    this.takeDeveloper(await this.call("DELETE", `/publish-tokens/${encodeURIComponent(id)}`, undefined, true));
  }

  /**
   * Uploads a module zip to the catalog for the pack command, with this sign-in: the catalog checks the
   * account owns both the key and the id prefix. Its errors are the pack command's (PublishError).
   */
  async publishModule(key: KeyObject, zip: Buffer): Promise<Published> {
    if (!this.saved) throw new UserError("account.error.signedOut");
    return publishZip({ key, zip, token: this.saved.token, language: this.options.language(), apiUrl: this.baseUrl, fetch: this.options.fetch });
  }

  /**
   * Uploads a module zip Tavora packed, after the developer's click on the review screen: signed with
   * the key that signed the zip, and sent with this sign-in. The catalog checks the account owns both
   * the key and the id prefix. Its refusals are messages for the user.
   */
  async uploadModule(key: KeyObject, zip: Buffer): Promise<Published> {
    this.ensure(true);
    const answer = await this.call("POST", "/publish", zip, true, "/v1/catalog", {
      headers: { "X-Tavora-Signature": publishSignature(key, zip), "Accept-Language": this.options.language() },
      // Sending the zip, then the catalog's checks: longer for a bigger zip, so a slow line isn't cut off.
      timeoutMs: publishTimeoutMs(zip.length),
    }).catch((error: unknown) => {
      // The catalog takes one upload per account at a time, and says so as it says it is busy.
      if (error instanceof UserError && error.key === "account.error.tooMany") throw new UserError("publish.error.busy", error.params);
      throw error;
    });
    if (typeof answer.id !== "string" || typeof answer.version !== "string" || typeof answer.sha256 !== "string") throw new UserError("error.generic");
    // The upload reserved the prefix when it was new.
    await this.readPrefixes();
    // 202 is a version a person at Tavora looks at before it lists.
    return { id: answer.id, version: answer.version, sha256: answer.sha256, status: answer.status === "waiting" ? "waiting" : "published", reasons: [] };
  }

  /**
   * Takes back (pulls) a listed version of the account's module, by its hash, with this sign-in and the developer's
   * reason for players (plain text, or null). The catalog checks the account holds the module's key. Its refusals are
   * messages for the user.
   */
  async pullVersion(sha256: string, reason: string | null): Promise<void> {
    this.ensure(true);
    if (!/^[0-9a-f]{64}$/.test(sha256)) throw new UserError("takeBack.error.notYours");
    await this.call("POST", `/versions/${sha256}/pull`, reason ? { reason } : {}, true, "/v1/catalog", { reasons: PULL_REASONS });
  }

  /** This account's versions waiting for review; empty when signed out or the catalog can't say (the badges then go by the index alone). */
  async waitingVersions(): Promise<{ id: string; version: string }[]> {
    if (!this.saved) return [];
    try {
      const answer = await this.call("GET", "/waiting", undefined, true, "/v1/catalog");
      if (!Array.isArray(answer.waiting)) return [];
      return (answer.waiting as unknown[]).flatMap((item) => {
        const { id, version } = (item ?? {}) as { id?: unknown; version?: unknown };
        return typeof id === "string" && typeof version === "string" ? [{ id, version }] : [];
      });
    } catch {
      return [];
    }
  }

  // ── Id prefixes ────────────────────────────────────────────────────────

  /** What the catalog says about an id prefix for this account; kept as prefixCheck for the screen. */
  async checkPrefix(prefix: string): Promise<PrefixState> {
    this.ensure(true);
    let state: PrefixState = "invalid";
    if (isIdPrefix(prefix)) {
      const answer = await this.call("GET", `/prefixes/${prefix}`, undefined, true);
      state = PREFIX_STATES.find((item) => item === answer.state) ?? "invalid";
    }
    this.prefixCheck = { prefix, state };
    // Held but not in the list read before (the service didn't list prefixes then): read it again.
    if (state === "held" && !this.prefixes?.held.some((item) => item.prefix === prefix)) await this.readPrefixes();
    this.changed();
    return state;
  }

  /** Claims a free id prefix for the account right away, before anything is published under it. */
  async claimPrefix(prefix: string): Promise<void> {
    this.ensure(true);
    if (!isIdPrefix(prefix)) throw new UserError("publish.error.prefixInvalid");
    try {
      await this.call("POST", `/prefixes/${prefix}`, {}, true);
    } catch (error) {
      // Taken meanwhile, or the account holds as many as it may: the screen shows it as checked.
      await this.checkPrefix(prefix).catch(() => undefined);
      throw error;
    }
    this.prefixCheck = { prefix, state: "held" };
    await this.readPrefixes();
    this.changed();
  }

  /** The prefixes the account holds. Quietly: a service without them yet leaves them unknown. */
  private async readPrefixes(): Promise<void> {
    const answer = await this.call("GET", "/prefixes", undefined, true).catch(() => null);
    const prefixes = heldPrefixes(answer);
    if (!prefixes) return;
    this.prefixes = prefixes;
    this.changed();
  }

  async unlinkKey(fingerprint: string): Promise<void> {
    this.ensure(true);
    this.takeDeveloper(await this.call("DELETE", `/keys/${encodeURIComponent(fingerprint)}`, undefined, true));
  }

  /** "I lost this key": asks Tavora to move what `old` owns to `next`, another key linked to the account. */
  async replaceKey(old: string, next: string, leaked: boolean): Promise<void> {
    this.ensure(true);
    this.takeDeveloper(await this.call("POST", `/keys/${encodeURIComponent(old)}/replace`, { new: next, leaked, language: this.options.language() }, true));
  }

  private takeDeveloper(answer: Record<string, unknown>): void {
    const side = developerSide(answer);
    if (!side) return;
    this.developer = side.developer;
    // A key linked meanwhile used the code up.
    if (this.publisherKeys && side.keys.length > this.publisherKeys.length) this.linkCode = null;
    this.publisherKeys = side.keys;
    this.pausedKeys = side.pausedKeys;
    this.unsentNotices = side.unsentNotices;
    this.keyRequests = side.requests;
    this.publishTokens = side.tokens;
    this.changed();
  }

  /** Signs this PC out. Everything on the PC stays; if the service cannot be reached the sign-in is still forgotten here. */
  async signOut(): Promise<void> {
    this.ensure(true);
    await this.call("POST", "/sign-out", {}, true).catch(() => undefined);
    await this.forget();
  }

  /** What a sign-in tells the service about this PC. */
  private device(): { os: DeviceOs; name?: string } {
    const name = this.options.deviceName?.trim().slice(0, 40);
    return { os: this.options.os, ...(name ? { name } : {}) };
  }

  async renameDevice(id: string, name: string): Promise<void> {
    this.ensure(true);
    await this.call("PUT", `/devices/${encodeURIComponent(id)}/name`, { name: name.trim() }, true);
    // The rename is done. Looking at the list again is only to catch up, so a failure there is not a failed rename
    // (the screen shows the new name at once and would put the old one back).
    const renamed = this.devices?.find((device) => device.id === id);
    if (renamed) {
      renamed.name = name.trim();
      this.changed();
    }
    await this.refresh().catch(() => undefined);
  }

  async signOutDevice(id: string): Promise<void> {
    this.ensure(true);
    await this.call("DELETE", `/devices/${encodeURIComponent(id)}`, undefined, true);
    await this.refresh();
  }

  /**
   * Changing the email sends a code to the new address and one to the current address; an account without an address
   * proves itself with a fresh Discord sign-in instead (decided 2026-11-13). The service's answer says which; a service
   * from before that answers neither and asks only for the new address's code.
   */
  async sendEmailCode(email: string): Promise<void> {
    this.ensure(true);
    const address = email.trim();
    const answer = await this.call("POST", "/email/code", { email: address, confirmCurrent: true, language: this.options.language() }, true);
    const proof: ChangeEmailProof = answer.current === "email" ? "code" : answer.current === "discord" ? "discord" : "none";
    this.pending = { kind: "change-email", email: address, proof };
    this.changed();
  }

  /** The new address's code, and the current address's code or a fresh Discord sign-in, as the step asks. */
  async changeEmail(code: string, currentCode?: string): Promise<void> {
    const pending = this.pending;
    if (pending?.kind !== "change-email" || !this.saved) throw new UserError("account.error.noCode");
    if (pending.proof === "code" && !currentCode) throw new UserError("account.error.wrongCurrentCode");
    const proof = pending.proof === "code" ? { currentCode } : pending.proof === "discord" ? { discord: await this.discord() } : {};
    // The change ends every sign-in, this one too, and the answer brings this PC its new one (audit 2026-11-22).
    const answer = await this.renewal("/email", { email: pending.email, code, ...proof, language: this.options.language() });
    this.pending = null;
    await this.updated({ account: { email: pending.email, ...(answer.account as Record<string, unknown> | undefined) } });
    // Every other device was signed out by the change, and the keys paused: read them again.
    await this.refresh().catch(() => undefined);
  }

  async sendDeleteCode(): Promise<void> {
    this.ensure(true);
    await this.call("POST", "/delete/code", { language: this.options.language() }, true);
    this.pending = { kind: "delete" };
    this.changed();
  }

  /** Deletes the account on the service. Everything on the PC stays. */
  async deleteAccount(code: string): Promise<void> {
    if (this.pending?.kind !== "delete") throw new UserError("account.error.noCode");
    await this.call("POST", "/delete", { code }, true);
    await this.forget();
  }

  // ── Profile ────────────────────────────────────────────────────────────

  /** The user changed the profile on this PC: send it up. A failure is caught up at the next start. */
  async profileChanged(): Promise<void> {
    if (!this.options.enabled || !this.saved) return;
    this.profileChoice = null;
    await this.push(await this.options.profile.get()).catch(() => undefined);
  }

  /** The answer to the one question on a first sign-in: the account's profile, or this PC's. */
  async chooseProfile(keep: "account" | "pc"): Promise<void> {
    this.ensure(true);
    const choice = this.profileChoice;
    this.profileChoice = null;
    if (choice && keep === "account") await this.options.profile.apply(choice);
    // This PC's profile becomes the newest, so every other PC takes it.
    else await this.push({ ...(await this.options.profile.get()), updatedAt: new Date().toISOString() });
    this.changed();
  }

  /**
   * Brings the profile on this PC and the account's together. A new account
   * takes this PC's; a PC with the empty default takes the account's; on a first
   * sign-in here with two different profiles the user is asked; otherwise
   * the newer one wins.
   */
  private async syncProfile(firstSignIn: boolean): Promise<void> {
    const remote = remoteProfile((await this.call("GET", "/profile", undefined, true)).profile);
    const local = await this.options.profile.get();
    if (!remote) {
      if (!isEmptyProfile(local)) await this.push(local);
      return;
    }
    if (sameProfile(local, remote)) return;
    if (isEmptyProfile(local)) return this.options.profile.apply(remote);
    if (firstSignIn) {
      this.profileChoice = remote;
      this.changed();
      return;
    }
    if (timeOf(remote) > timeOf(local)) await this.options.profile.apply(remote);
    else await this.push(local);
  }

  private async push(local: ProfileData): Promise<void> {
    const body = { name: local.name, initials: local.initials, picture: local.picture, updatedAt: local.updatedAt ?? new Date().toISOString() };
    const kept = remoteProfile((await this.call("PUT", "/profile", body, true)).profile);
    // The account had a newer one (changed on another PC meanwhile): that one wins here too.
    if (kept && !sameProfile(kept, local)) await this.options.profile.apply(kept);
  }

  // ── Inside ─────────────────────────────────────────────────────────────

  private ensure(signedIn: boolean): void {
    if (!this.options.enabled) throw new UserError("error.notAllowed");
    if (signedIn && !this.saved) throw new UserError("account.error.signedOut");
  }

  private async signedIn(answer: Record<string, unknown>): Promise<void> {
    const account = (answer.account ?? {}) as Record<string, unknown>;
    const saved = savedAccount({ token: answer.token, email: account.email, discord: (account.discord as Record<string, unknown> | null | undefined)?.name, createdAt: account.createdAt });
    if (!saved) throw new UserError("error.generic");
    this.saved = saved;
    this.pending = null;
    this.devices = null;
    try {
      await this.keep();
    } finally {
      // Signed in either way: the host UI hears of it, also when the sign-in couldn't be written down.
      this.changed();
    }
    await this.refresh().catch(() => undefined);
    await this.syncProfile(true).catch(() => undefined);
  }

  /**
   * Writes the sign-in down. One that can't be written as account.json can't be read or moved aside (the user is told,
   * sealed-file.ts) stays for this run only, as where the system can't keep it.
   */
  private async keep(): Promise<void> {
    if (!(await (this.options.askCanKeepSignIn ?? (async () => this.options.canKeepSignIn()))())) {
      // Kept for this run; written down when the key store answers late (keyStoreChanged).
      this.keepPending = this.saved !== null;
      return;
    }
    this.keepPending = false;
    await this.options.signIn.persist(this.saved).catch((error: unknown) => {
      if (!(error instanceof SavedFileHeld)) throw error;
    });
  }

  private async forget(): Promise<void> {
    this.saved = null;
    this.keepPending = false;
    this.devices = null;
    this.pending = null;
    this.profileChoice = null;
    this.developer = null;
    this.publisherKeys = null;
    this.pausedKeys = null;
    this.unsentNotices = null;
    this.keyRequests = null;
    this.linkCode = null;
    this.publishTokens = null;
    this.newPublishToken = null;
    this.prefixes = null;
    this.prefixCheck = null;
    try {
      await this.options.signIn.persist(null);
    } finally {
      this.changed();
    }
  }

  private changed(): void {
    this.options.onChange(this.view());
  }

  /** The sign-in is only in memory because the key store couldn't be asked when it was made; it is written down once it can. */
  private keepPending = false;
  /** Whether init has read the sign-in: before that, nothing is told (init reads what the key store says itself). */
  private started = false;

  /**
   * The system's key store answered late (it can keep the sign-in after all): a sign-in that couldn't be read at start
   * is read now, one that couldn't be written down is written, and the page is told.
   */
  async keyStoreChanged(): Promise<void> {
    if (!this.options.enabled || !this.started) return;
    if (this.saved) {
      if (this.keepPending) await this.keep().catch(() => undefined);
    } else if (await this.options.signIn.loadIfSignedOut().catch(() => false)) {
      this.changed();
      void this.syncProfile(false).catch(() => undefined);
      void this.readDeveloper();
    }
    this.changed();
  }

  /** Whether the sign-in is still the one a request was sent with; false for a request sent without one or with an older one. */
  private stillSignedInWith(token: string | undefined): boolean {
    return token !== undefined && this.saved?.token === token;
  }

  /** Sends one request to the service, with the sign-in when `auth` and there is one. Throws only when the service can't be reached. */
  private async send(method: string, path: string, body: unknown, auth: boolean, extra: { headers?: Record<string, string>; timeoutMs?: number } = {}): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), extra.timeoutMs ?? this.options.timeoutMs ?? ACCOUNT_TIMEOUT_MS);
    const zip = Buffer.isBuffer(body);
    try {
      return await this.options.fetch(`${this.baseUrl}${path}`, {
        method,
        signal: controller.signal,
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: {
          Accept: "application/json",
          ...(body === undefined ? {} : { "Content-Type": zip ? "application/zip" : "application/json" }),
          ...(auth && this.saved ? { Authorization: `Bearer ${this.saved.token}` } : {}),
          ...extra.headers,
        },
        ...(body === undefined ? {} : { body: zip ? new Uint8Array(body) : JSON.stringify(body) }),
        ...(zip ? { redirect: "error" as const } : {}),
      });
    } catch {
      throw new UserError("account.error.unreachable");
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * One request to the service. Its own errors become messages for the user;
   * a sign-in the service no longer knows (signed out from another device,
   * unused for a year, account deleted) is forgotten here too. A Buffer body goes as a zip.
   */
  private async call(
    method: string,
    path: string,
    body?: unknown,
    auth = false,
    root = "/v1/account",
    extra: { headers?: Record<string, string>; timeoutMs?: number; renews?: boolean; reasons?: Partial<Record<ApiReason, MessageKey>> } = {},
  ): Promise<Record<string, unknown>> {
    const sentWith = auth ? this.saved?.token : undefined;
    const response = await this.send(method, `${root}${path === "/" ? "" : path}`, body, auth, extra);
    if (response.status === 204) return {};
    const json = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (response.ok) return json;
    if (response.status === 401 && auth) {
      // Only the sign-in this request went with is gone: a newer one (after an email change) stays.
      await this.signInGone(sentWith, extra.renews);
      throw new UserError("account.error.signedOut");
    }
    const reason = apiReason(json);
    // A call's own refusals come first: the same code can mean something else elsewhere (not-found).
    const own = reason ? extra.reasons?.[reason] : undefined;
    if (own) throw new UserError(own);
    // The catalog's uploads for today are used up; it says nothing about when, so: tomorrow.
    if (reason === "daily-limit" && root === "/v1/catalog") throw new UserError("publish.error.dailyLimit");
    // A 429 too, but waiting a few minutes doesn't help: a person has to look at those versions first.
    if (reason === "too-many-waiting") throw new UserError("publish.error.tooManyWaiting");
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after"));
      throw new UserError("account.error.tooMany", { minutes: Math.max(1, Math.ceil((Number.isFinite(seconds) ? seconds : 60) / 60)) });
    }
    if (reason === "name-too-soon") {
      const at = typeof json.nextChangeAt === "string" ? new Date(json.nextChangeAt) : null;
      if (at && Number.isFinite(at.getTime())) throw new UserError("account.error.nameTooSoon", { date: new Intl.DateTimeFormat(this.options.language(), { dateStyle: "long" }).format(at) });
    }
    if (reason === "daily-limit") {
      // The service's emails for today are used up: say when sending works again, in the user's own time.
      const at = typeof json.retryAt === "string" ? new Date(json.retryAt) : null;
      if (at && Number.isFinite(at.getTime())) throw new UserError("account.error.dailyLimit", { time: new Intl.DateTimeFormat(this.options.language(), { weekday: "long", hour: "2-digit", minute: "2-digit" }).format(at) });
      throw new UserError("account.error.dailyLimitSoon");
    }
    const key = reason ? REASONS[reason] : undefined;
    if (key) throw new UserError(key);
    // A zip the catalog refused comes with the catalog's own sentence about it.
    if ((reason === "invalid" || reason === "conflict") && typeof json.error === "string" && json.error.trim()) {
      const message = json.error.replace(/\s+/g, " ").trim().slice(0, 300);
      const manifest = root === "/v1/catalog" && reason === "invalid" ? refusedManifest(message) : null;
      // Tavora checked this very manifest before uploading, so a refusal here means an older catalog.
      if (manifest) throw new UserError("publish.error.serverOlder", { detail: manifest });
      throw new UserError("publish.error.refused", { message });
    }
    // 503: switched off on the service; other 5xx: it failed; 404: a service that has no accounts at all yet.
    if (response.status >= 500 || response.status === 404) throw new UserError("account.error.unavailable");
    throw new UserError("error.generic");
  }
}
