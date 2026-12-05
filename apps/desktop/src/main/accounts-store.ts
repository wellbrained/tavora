import { ACCOUNT_ID, isModuleId, isOwnerId } from "@tavora/module-schema";
import { isRecord } from "../shared/is-record";
import type { Encryptor } from "./discord-store";
import { SerialQueue } from "./fsutil";
import { SealedFile } from "./sealed-file";
import { isWorkspaceId } from "./workspace-id";

// accounts.json (docs/features/connected-accounts.md, Q9): the sign-ins modules' accounts use, sealed with the
// system's key store like discord.json and account.json. Where that isn't available nothing is saved, and the sign-ins
// last until Tavora quits. Never in backups, the cloud copy or diagnostic info (both list the files they take).
// It also holds the forget requests a module still has to confirm (Q16, in each workspace that held its data) and the
// sign-ins Tavora still has to revoke at their service (Q17), so both survive a restart.

/** A sign-in made with OAuth: the tokens, and who it is at the service. */
export interface StoredOAuth {
  kind: "oauth";
  service: string;
  clientId: string;
  userId: string;
  name: string;
  scopes: string[];
  accessToken: string;
  refreshToken: string;
  /** Milliseconds since 1970. */
  expiresAt: number;
  /** ISO time of the sign-in. */
  signedInAt: string;
  /** The service ended it (refused the token and the refresh): the user signs in again or signs out. */
  ended?: true;
}

/** An API key the user typed in. */
export interface StoredKey {
  kind: "api-key";
  key: string;
  signedInAt: string;
}

export type StoredAccount = StoredOAuth | StoredKey;

/** A module still has to delete what it kept for an account that was signed out. */
export interface ForgetRequest {
  id: string;
  owner: string;
  moduleId: string;
  /** The account's id in the manifest (`twitch`). */
  account: string;
  /** The service's preset id, or the account's id for an API key: names it once the manifest no longer does. */
  service: string;
  /** Who it was at the service; empty for an API key. */
  userId: string;
  name?: string;
  /** ISO time. */
  at: string;
  /**
   * The workspaces still to confirm (Q16, Tavora 1.0.48 on): those that held the module's data when the request was
   * written, less each one whose panel confirmed, was deleted or holds none any more. The request goes once none is left.
   * Absent when no workspace held any, or an older Tavora wrote it (or wrote it again, leaving this out): then the first
   * confirm from any panel closes it. Added, never restructured: 1.0.47 reads the request and leaves this out.
   */
  workspaces?: string[];
}

/** A sign-in that could not be revoked when the user signed out (offline): tried again at each start until `until`. */
export interface RevokeLater {
  service: string;
  clientId: string;
  token: string;
  until: number;
}

export interface AccountsData {
  /** By owner (publisher), module id and the account's id in the manifest. */
  accounts: Record<string, Record<string, Record<string, StoredAccount>>>;
  forgets: ForgetRequest[];
  revokeLater: RevokeLater[];
}

export const EMPTY_ACCOUNTS: AccountsData = { accounts: {}, forgets: [], revokeLater: [] };

const MAX_SECRET = 4096;
const MAX_STORED_ACCOUNTS = 200;
export const MAX_FORGETS = 200;
export const MAX_REVOKES = 100;
/** The most workspaces one forget request waits for. */
export const MAX_FORGET_WORKSPACES = 256;

const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length > 0 && value.length <= max;
const time = (value: unknown): value is string => typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value));

function storedAccount(value: unknown): StoredAccount | null {
  if (!isRecord(value)) return null;
  if (value.kind === "api-key") return text(value.key, MAX_SECRET) && time(value.signedInAt) ? { kind: "api-key", key: value.key, signedInAt: value.signedInAt } : null;
  if (value.kind !== "oauth") return null;
  const { service, clientId, userId, name, scopes, accessToken, refreshToken, expiresAt, signedInAt, ended } = value;
  if (!text(service, 32) || !text(clientId, 100) || !text(userId, 100) || !text(name, 100) || !text(accessToken, MAX_SECRET) || !text(refreshToken, MAX_SECRET)) return null;
  if (!Array.isArray(scopes) || !scopes.every((scope) => text(scope, 100)) || typeof expiresAt !== "number" || !Number.isFinite(expiresAt) || !time(signedInAt)) return null;
  return { kind: "oauth", service, clientId, userId, name, scopes: [...new Set(scopes as string[])], accessToken, refreshToken, expiresAt, signedInAt, ...(ended === true ? { ended: true } : {}) };
}

function forgetRequest(value: unknown): ForgetRequest | null {
  if (!isRecord(value)) return null;
  const { id, owner, moduleId, account, service, userId, name, at, workspaces } = value;
  if (!text(id, 64) || !isOwnerId(owner) || !isModuleId(moduleId) || typeof account !== "string" || !ACCOUNT_ID.test(account) || !text(service, 32) || typeof userId !== "string" || userId.length > 100 || !time(at)) return null;
  // Only real workspace ids; none left reads as the old form, which the first confirm closes.
  const open = Array.isArray(workspaces) ? [...new Set(workspaces.filter((workspace) => isWorkspaceId(workspace)))].slice(0, MAX_FORGET_WORKSPACES) : [];
  return { id, owner, moduleId, account, service, userId, ...(text(name, 100) ? { name } : {}), at, ...(open.length > 0 ? { workspaces: open } : {}) };
}

function revokeLater(value: unknown): RevokeLater | null {
  if (!isRecord(value)) return null;
  const { service, clientId, token, until } = value;
  return text(service, 32) && text(clientId, 100) && text(token, MAX_SECRET) && typeof until === "number" && Number.isFinite(until) ? { service, clientId, token, until } : null;
}

/** What a read gave, checked field by field: anything that doesn't fit is left out, never trusted. */
export function readAccountsData(raw: unknown): AccountsData {
  if (!isRecord(raw)) return EMPTY_ACCOUNTS;
  const accounts: AccountsData["accounts"] = {};
  let count = 0;
  for (const [owner, modules] of Object.entries(isRecord(raw.accounts) ? raw.accounts : {})) {
    if (!isOwnerId(owner) || !isRecord(modules)) continue;
    for (const [moduleId, entries] of Object.entries(modules)) {
      if (!isModuleId(moduleId) || !isRecord(entries)) continue;
      for (const [account, value] of Object.entries(entries)) {
        const stored = ACCOUNT_ID.test(account) && count < MAX_STORED_ACCOUNTS ? storedAccount(value) : null;
        if (!stored) continue;
        ((accounts[owner] ??= {})[moduleId] ??= {})[account] = stored;
        count++;
      }
    }
  }
  const list = <T>(value: unknown, read: (item: unknown) => T | null, max: number): T[] =>
    (Array.isArray(value) ? value : []).map(read).filter((item): item is T => item !== null).slice(-max);
  return { accounts, forgets: list(raw.forgets, forgetRequest, MAX_FORGETS), revokeLater: list(raw.revokeLater, revokeLater, MAX_REVOKES) };
}

const isEmpty = (data: AccountsData) => Object.keys(data.accounts).length === 0 && data.forgets.length === 0 && data.revokeLater.length === 0;

/**
 * accounts.json, sealed (sealed-file.ts). It holds the sign-ins of every module, so unlike discord.json it is never moved
 * aside: one that can't be read right now refuses every write until it can (the user is told). One that was there but
 * didn't open (another key, a newer Tavora) reads as empty and is written over only with something to keep, never removed,
 * so its copy aside (`.unopened`, `.from-version-`) stays.
 */
export class AccountsFile {
  private readonly sealed: SealedFile;
  private readonly order = new SerialQueue({ settleAtQuit: true });
  /** No load found a file that was there but didn't open: only then may an empty save remove it. */
  private clean = true;

  constructor(
    file: string,
    private readonly encryptor: Encryptor,
  ) {
    this.sealed = new SealedFile(file);
  }

  async load(): Promise<AccountsData> {
    const encryptor = this.encryptor;
    // Not read at all: whatever is there may hold sign-ins, so an empty save won't remove it.
    if (!(await encryptor.ready())) return (this.clean = false), EMPTY_ACCOUNTS;
    return this.order.run(async () => {
      const note = { stale: false };
      const read = await this.sealed.open(async (data) => {
        const value: unknown = JSON.parse(await encryptor.decrypt(Buffer.from(data, "base64"), note));
        if (!isRecord(value)) throw new Error("not the accounts");
        return value;
      });
      this.clean = read.status === "opened" || read.status === "missing";
      if (read.status !== "opened") return EMPTY_ACCOUNTS;
      const data = readAccountsData(read.value);
      // The system's key moved on: sealed again under the new one.
      if (note.stale) await this.write(data).catch(() => undefined);
      return data;
    });
  }

  /** In the order asked: a sign-out asked after a refresh is never undone by the refresh's slower write. */
  save(data: AccountsData): Promise<void> {
    return this.order.run(() => this.write(data));
  }

  private async write(data: AccountsData): Promise<void> {
    if (isEmpty(data) && this.clean) return this.sealed.forget();
    if (!(await this.encryptor.ready())) throw new Error("No secure storage on this PC.");
    await this.sealed.write({ data: (await this.encryptor.encrypt(JSON.stringify(data))).toString("base64") });
  }
}
