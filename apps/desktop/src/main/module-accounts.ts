// Connected accounts as a module reaches them (docs/features/connected-accounts.md, PR 4): sdk.accounts and
// network.fetch with `account`. Every call is for the module whose page asks, by its publisher and id (CA10): another
// owner's copy under the same id, or a development folder over a catalog copy, reaches none of it. A module gets what
// an AccountView says and Tavora's words for its permissions, never a token, a key or a device code (CA2); its requests
// carry the sign-in only through network.ts (CA1). Sign-in and sign-out open Tavora's own dialog (connected-accounts.ts)
// after a click in the panel (CA7, taken by the panel's session), for accounts and permissions the manifest declares
// (CA5). What changes reaches every panel of the module (`accounts.changed`); a forget request reaches the panels in the
// workspaces it waits for (`accounts.forget`, Q16), and a panel confirms it for its own workspace only. A module never
// hears which other workspaces a request waits for.
import { ACCOUNT_ID, accountService, isApiKeyAccount, type ModuleAccount, type ModuleManifest } from "@tavora/module-schema";
import type { Account, AccountForgetRequest } from "@tavora/sdk/protocol";
import { presetOf } from "./account-presets";
import { AccountError, isKept, waitsFor, type Accounts, type AccountSubject, type AccountView } from "./accounts";
import type { ForgetRequest } from "./accounts-store";
import { accountWords } from "./connected-accounts";
import { HostError } from "./errors";
import { UserError } from "./messages";
import type { AccountSigner } from "./network";

/** The most permissions one accounts.signIn may name; a manifest lists far fewer. */
export const MAX_SIGN_IN_SCOPES = 32;

/** What a panel's session reaches of the module's accounts (panel-session.ts gates the clicks). */
export interface PanelAccounts {
  list(): Promise<Account[]>;
  /** Throws INVALID_PARAMS unless the manifest declares the account and every one of `scopes` for it (CA5). Before the click is taken. */
  check(id: string, scopes?: readonly string[]): void;
  /** Tavora's sign-in dialog (after the click): the account once signed in, or null when cancelled. */
  signIn(id: string, scopes: readonly string[]): Promise<Account | null>;
  /** Tavora's sign-out question (after the click): true once signed out. */
  signOut(id: string): Promise<boolean>;
  /** The open forget requests this panel's workspace is to act on. */
  forgets(): Promise<AccountForgetRequest[]>;
  /** Done in this panel's workspace only (Q16). */
  forgotten(requestId: string): Promise<void>;
  /** For network.fetch with `account`. */
  signer(id: string): AccountSigner;
  /** Hears what changes for the module; returns a function that stops it. */
  listen(listener: AccountsListener): () => void;
}

export interface AccountsListener {
  changed(accounts: Account[]): void;
  forget(request: AccountForgetRequest): void;
}

export interface ModuleAccountsOptions {
  accounts: Pick<Accounts, "list" | "forgets" | "forgotten" | "authorize">;
  /** The module's manifest as installed now, translated, while it is still `subject`'s owner's (CA10); else null. */
  manifest(subject: AccountSubject): ModuleManifest | null;
  /** The language Tavora's words are in. */
  language(): string;
  /** Tavora's sign-in dialog (ConnectedAccounts.signIn). */
  signIn(subject: AccountSubject, accountId: string, scopes: readonly string[]): Promise<AccountView | null>;
  /** Tavora's sign-out question (ConnectedAccounts.askSignOut). */
  askSignOut(subject: AccountSubject, accountId: string): Promise<boolean>;
}

const same = (a: AccountSubject, b: AccountSubject) => a.owner === b.owner && a.moduleId === b.moduleId;

/** A forget request as the module sees it: no owner, no name. */
const forgetOf = (request: ForgetRequest): AccountForgetRequest => ({ id: request.id, account: request.account, userId: request.userId, at: request.at });

/** Every module's accounts as their panels reach them, and the events that tell them what changed. One per Tavora. */
export class ModuleAccounts {
  private readonly listeners = new Set<{ subject: AccountSubject; workspaceId: string; listener: AccountsListener }>();

  constructor(private readonly options: ModuleAccountsOptions) {}

  /** The accounts of a module changed (Accounts' onChange): its panels hear the list as it is now. */
  changed(subject: AccountSubject): void {
    const listening = [...this.listeners].filter((entry) => same(entry.subject, subject));
    if (listening.length === 0) return;
    void this.list(subject).then(
      (accounts) => {
        // Only those still listening once the list is in: a panel that went meanwhile hears nothing.
        for (const entry of listening) if (this.listeners.has(entry)) entry.listener.changed(accounts.map(copy));
      },
      (error: unknown) => console.error("[tavora] accounts changed", error),
    );
  }

  /** A module has a new forget request (Accounts' onForget): its open panels in the workspaces it waits for hear it at once. */
  forget(request: ForgetRequest): void {
    const subject = { owner: request.owner, moduleId: request.moduleId };
    for (const { subject: of, workspaceId, listener } of [...this.listeners]) {
      if (same(of, subject) && waitsFor(request, workspaceId)) listener.forget(forgetOf(request));
    }
  }

  /** The module's accounts as one of its panels, in `workspaceId`, reaches them. */
  of(subject: AccountSubject, workspaceId: string): PanelAccounts {
    return {
      list: () => this.list(subject),
      check: (id, scopes) => void this.declared(subject, id, scopes),
      signIn: async (id, scopes) => {
        const declaration = this.declared(subject, id, scopes);
        let view: AccountView | null;
        try {
          view = await this.options.signIn(subject, id, scopes);
        } catch (error) {
          throw this.refusal(error, id);
        }
        return view ? this.account(declaration, view) : null;
      },
      signOut: async (id) => {
        this.declared(subject, id);
        try {
          return await this.options.askSignOut(subject, id);
        } catch (error) {
          throw this.refusal(error, id);
        }
      },
      forgets: async () => (await this.options.accounts.forgets(subject, workspaceId)).map(forgetOf),
      forgotten: async (requestId) => void (await this.options.accounts.forgotten(subject, requestId, workspaceId)),
      signer: (id) => this.signer(subject, id),
      listen: (listener) => {
        const entry = { subject, workspaceId, listener };
        this.listeners.add(entry);
        return () => void this.listeners.delete(entry);
      },
    };
  }

  /** The module's accounts in the manifest's order, as it may see them: status, who, permissions and Tavora's words (CA2). */
  private async list(subject: AccountSubject): Promise<Account[]> {
    const declarations = this.options.manifest(subject)?.accounts ?? [];
    const views = await this.options.accounts.list(subject, declarations);
    return views.map((view, index) => this.account(declarations[index]!, view));
  }

  private account(declaration: ModuleAccount, view: AccountView): Account {
    return {
      id: view.id,
      service: view.service,
      kind: view.kind,
      status: view.status,
      ...(view.name !== undefined ? { name: view.name } : {}),
      ...(view.userId !== undefined ? { userId: view.userId } : {}),
      scopes: [...view.scopes],
      can: isKept(view) ? accountWords(declaration, view.scopes, this.options.language(), { name: false }) : [],
    };
  }

  /** The declaration of one of the module's accounts, with every scope asked for declared (CA5); INVALID_PARAMS otherwise. */
  private declared(subject: AccountSubject, id: string, scopes: readonly string[] = []): ModuleAccount {
    const declaration = ACCOUNT_ID.test(id) ? this.options.manifest(subject)?.accounts?.find((item) => item.id === id) : undefined;
    if (!declaration) throw new HostError("INVALID_PARAMS", `this module has no account "${id}" in its manifest`);
    if (isApiKeyAccount(declaration)) {
      if (scopes.length > 0) throw new HostError("INVALID_PARAMS", `the ${id} account is an API key: it has no permissions to ask for`);
      return declaration;
    }
    const refused = scopes.filter((scope) => !declaration.scopes.includes(scope));
    if (refused.length > 0) throw new HostError("INVALID_PARAMS", `the manifest doesn't list ${refused.join(", ")} for the ${id} account`);
    return declaration;
  }

  /** Where the account's sign-in may go, and the sign-in for one request (CA1). */
  private signer(subject: AccountSubject, id: string): AccountSigner {
    const declaration = this.declared(subject, id);
    if (isApiKeyAccount(declaration)) {
      const place = declaration.key;
      return {
        hosts: new Set(declaration.hosts.map((host) => host.toLowerCase())),
        headers: "header" in place ? [place.header.toLowerCase()] : [],
        query: "query" in place ? place.query : null,
        refreshes: false,
        authorize: () => this.authorize(subject, id, false),
      };
    }
    const preset = presetOf(declaration.service);
    const service = accountService(declaration.service);
    if (!preset || !service) throw new HostError("INVALID_PARAMS", `this module has no account "${id}" in its manifest`);
    return {
      hosts: new Set(service.apiHosts.map((host) => host.toLowerCase())),
      // The headers the preset sets, whatever the token: none of them is the module's to set.
      headers: Object.keys(preset.headers("-", "-")).map((name) => name.toLowerCase()),
      query: null,
      refreshes: true,
      authorize: (afterRefused) => this.authorize(subject, id, afterRefused),
    };
  }

  private async authorize(subject: AccountSubject, id: string, afterRefused: boolean) {
    // The manifest as installed now: an update that dropped the account, or another owner's copy, sends nothing.
    const declaration = this.declared(subject, id);
    try {
      return await this.options.accounts.authorize(subject, declaration, { afterRefused });
    } catch (error) {
      throw this.refusal(error, id);
    }
  }

  /** What an account's trouble is to the module: never more than its status. */
  private refusal(error: unknown, id: string): unknown {
    // The manifest changed while the dialog opened: the account isn't the module's any more.
    if (error instanceof UserError) return new HostError("INVALID_PARAMS", `this module has no account "${id}" in its manifest`);
    if (!(error instanceof AccountError)) return error;
    switch (error.code) {
      case "signed-out":
        return new HostError("PERMISSION_DENIED", `the user isn't signed in to the ${id} account`);
      case "sign-in-again":
        return new HostError("PERMISSION_DENIED", `the service ended the ${id} account's sign-in: the user signs in again`);
      case "offline":
        return new HostError("NETWORK_ERROR", `can't reach the ${id} account's service to refresh its sign-in`);
      case "unknown-account":
      case "bad-scopes":
        return new HostError("INVALID_PARAMS", `this module has no account "${id}" in its manifest, or not with these permissions`);
      default:
        return new HostError("NETWORK_ERROR", `the ${id} account's service didn't answer as it should`);
    }
  }
}

const copy = (account: Account): Account => ({ ...account, scopes: [...account.scopes], can: [...account.can] });
