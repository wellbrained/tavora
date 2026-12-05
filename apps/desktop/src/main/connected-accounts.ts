import { randomUUID } from "node:crypto";
import { accountService, isApiKeyAccount, type ModuleAccount, type ModuleManifest } from "@tavora/module-schema";
import { presetOf } from "./account-presets";
import { AccountError, type Accounts, type AccountSubject, type AccountView, type DeviceSignIn } from "./accounts";
import { UserError } from "./messages";
import type { AccountSignInStep, AccountSignInView, ConnectedAccountForget, ConnectedAccountLine, ConnectedAccountsView } from "../shared/host-api";

// The host side of connected accounts (docs/features/connected-accounts.md, PR 3): what Settings > Connections shows of
// the accounts modules signed in to, and Tavora's sign-in dialog, one at a time. The dialog's steps live here, in the
// main process, so the code to type at the service and the typed key never pass through a module; the host UI only
// draws the step it is sent. `signIn` is what a module's `accounts.signIn` will call (the SDK comes in PR 4); Settings
// calls it for Sign in again.

export interface ConnectedAccountsOptions {
  accounts: Accounts;
  /** The installed modules, their manifests translated as the user reads them. */
  modules(): Iterable<{ owner: string; manifest: ModuleManifest }>;
  /** The language Tavora's words are in. */
  language(): string;
  /** A panel of the module is open, so it hears of a sign-out at once. */
  running(subject: AccountSubject): boolean;
  openExternal(url: string): void;
  copy(text: string): void;
  send(view: ConnectedAccountsView): void;
}

/** The service's name the user reads: Twitch, or the name an API key's manifest gives. */
export function accountName(declaration: ModuleAccount): string {
  return isApiKeyAccount(declaration) ? declaration.name : (accountService(declaration.service)?.name ?? declaration.service);
}

/** The sign-in dialog shown now: its step, and the promise of whoever asked for it. */
interface Flow {
  view: AccountSignInView;
  subject: AccountSubject;
  declaration: ModuleAccount;
  /** The permissions it asks for (Q12). */
  scopes: string[];
  device: DeviceSignIn | null;
  settle(account: AccountView | null): void;
}

export class ConnectedAccounts {
  private flow: Flow | null = null;
  /** The view last sent, so a state push that changed nothing here sends nothing. */
  private sent = "";
  /** Each listed account's state, kept while a sign-in for it runs, so Settings doesn't change under the dialog. */
  private readonly listed = new Map<string, ConnectedAccountLine["status"]>();

  constructor(private readonly options: ConnectedAccountsOptions) {}

  /** Settings' row and the dialog, as the host UI draws them. */
  async view(): Promise<ConnectedAccountsView> {
    const accounts: ConnectedAccountLine[] = [];
    const forgets: ConnectedAccountForget[] = [];
    let declared = false;
    for (const { owner, manifest } of this.options.modules()) {
      const declarations = manifest.accounts ?? [];
      const subject = { owner, moduleId: manifest.id };
      if (declarations.length > 0) declared = true;
      const running = this.options.running(subject);
      for (const view of await this.options.accounts.list(subject, declarations)) {
        const declaration = declarations.find((item) => item.id === view.id)!;
        // A sign-in running for an account that had none shows only in the dialog; for one listed, the line stays as it was.
        const key = JSON.stringify([owner, manifest.id, view.id]);
        const status = view.status === "signing-in" ? (view.name !== undefined ? (this.listed.get(key) ?? "signed-in") : null) : view.status === "signed-out" ? null : view.status;
        if (!status) {
          this.listed.delete(key);
          continue;
        }
        this.listed.set(key, status);
        accounts.push({
          owner,
          moduleId: manifest.id,
          account: view.id,
          moduleName: manifest.name,
          kind: view.kind,
          service: accountName(declaration),
          status,
          name: view.name ?? null,
          can: this.words(declaration, view.scopes, { name: false }),
          hosts: isApiKeyAccount(declaration) ? [...declaration.hosts] : [],
          keeps: declaration.keeps ?? null,
          running,
        });
      }
      for (const request of await this.options.accounts.forgets(subject)) {
        const declaration = declarations.find((item) => item.id === request.account);
        forgets.push({ id: request.id, owner, moduleId: manifest.id, moduleName: manifest.name, account: request.account, service: declaration ? accountName(declaration) : (accountService(request.service)?.name ?? request.service) });
      }
    }
    return { declared, accounts, forgets, signIn: this.flow ? { ...this.flow.view } : null };
  }

  /** Sends the view again (an account, a module or the language changed). */
  changed(): void {
    void this.view().then(
      (view) => {
        const text = JSON.stringify(view);
        if (text === this.sent) return;
        this.sent = text;
        this.options.send(view);
      },
      (error: unknown) => console.error("[tavora] connected accounts view", error),
    );
  }

  /**
   * Opens Tavora's sign-in dialog for one of a module's accounts. Resolves with the account once signed in, or null
   * when the user cancels or another sign-in dialog is open (one at a time). `scopes` must all be declared; none asks
   * for every permission the manifest lists.
   */
  async signIn(subject: AccountSubject, accountId: string, scopes: readonly string[] = []): Promise<AccountView | null> {
    if (this.flow) return null;
    const manifest = this.manifestOf(subject);
    const declaration = manifest?.accounts?.find((item) => item.id === accountId);
    if (!manifest || !declaration) throw new UserError("connectedAccounts.error.gone");
    const [current] = await this.options.accounts.list(subject, [declaration]);
    let asked: string[] = [];
    let can: string[];
    if (isApiKeyAccount(declaration)) can = [];
    else {
      const declared = new Set(declaration.scopes);
      if (!scopes.every((scope) => declared.has(scope))) throw new UserError("connectedAccounts.error.gone");
      const have = current?.status === "signed-in" ? current.scopes.filter((scope) => declared.has(scope)) : [];
      asked = [...new Set([...have, ...(scopes.length > 0 || have.length > 0 ? scopes : declaration.scopes)])];
      // Signed in already with all of it: nothing to ask.
      if (current?.status === "signed-in" && asked.every((scope) => have.includes(scope))) return current;
      // Signed in already: the dialog names only what is new (Q12).
      can = this.words(declaration, asked.filter((scope) => !have.includes(scope)), { name: have.length === 0 });
    }
    // Asked for while awaiting the list: still one at a time.
    if (this.flow) return null;
    return new Promise<AccountView | null>((resolve) => {
      this.flow = {
        view: {
          id: randomUUID(),
          owner: subject.owner,
          moduleId: subject.moduleId,
          account: accountId,
          moduleName: manifest.name,
          kind: isApiKeyAccount(declaration) ? "api-key" : "oauth",
          service: accountName(declaration),
          can,
          hosts: isApiKeyAccount(declaration) ? [...declaration.hosts] : [],
          getKey: isApiKeyAccount(declaration) && declaration.getKey !== undefined,
          step: { status: "consent" },
        },
        subject,
        declaration,
        scopes: asked,
        device: null,
        settle: resolve,
      };
      this.changed();
    });
  }

  /** Sign in again in Settings, for an account the service ended: for the permissions it had. */
  async signInAgain(subject: AccountSubject, accountId: string): Promise<void> {
    const declaration = this.manifestOf(subject)?.accounts?.find((item) => item.id === accountId);
    if (!declaration) throw new UserError("connectedAccounts.error.gone");
    const [view] = await this.options.accounts.list(subject, [declaration]);
    const declared = isApiKeyAccount(declaration) ? [] : declaration.scopes;
    const scopes = (view?.scopes ?? []).filter((scope) => declared.includes(scope));
    void this.signIn(subject, accountId, scopes).catch((error: unknown) => console.error("[tavora] sign-in", error));
  }

  /** Continue, or a new code after one ran out: asks the service for a code and waits for the user there. */
  async continue(signInId: string): Promise<void> {
    const flow = this.flowOf(signInId);
    if (isApiKeyAccount(flow.declaration) || flow.view.step.status === "starting" || flow.view.step.status === "code") return;
    this.step(flow, { status: "starting" });
    let device: DeviceSignIn;
    try {
      device = await this.options.accounts.startSignIn(flow.subject, flow.declaration, flow.scopes);
    } catch (error) {
      const code = error instanceof AccountError ? error.code : "failed";
      if (this.flow === flow) this.step(flow, { status: code === "offline" ? "offline" : "failed" });
      return;
    }
    // Cancelled meanwhile: the sign-in stops too.
    if (this.flow !== flow) return device.cancel();
    flow.device = device;
    this.step(flow, { status: "code", userCode: device.code.userCode, expiresAt: device.code.expiresAt });
    void device.result.then((outcome) => {
      if (this.flow !== flow || flow.device !== device) return;
      flow.device = null;
      if (outcome.status === "signed-in") return this.finish(flow, outcome.account);
      // Cancelled from elsewhere (a sign-out of this account): the dialog has nothing left to wait for.
      if (outcome.status === "cancelled") return this.finish(flow, null);
      this.step(flow, { status: outcome.status });
    });
  }

  /** Cancel, the close button or Escape: the dialog goes and whoever asked hears null. */
  cancel(signInId: string): void {
    if (this.flow?.view.id !== signInId) return;
    this.flow.device?.cancel();
    this.finish(this.flow, null);
  }

  copyCode(signInId: string): void {
    const device = this.flowOf(signInId).device;
    if (device) this.options.copy(device.code.userCode);
  }

  /** Opens the service's page for the code: the address the service gave, which Accounts checked is the preset's host. */
  openService(signInId: string): void {
    const device = this.flowOf(signInId).device;
    if (device) this.options.openExternal(device.code.verificationUri);
  }

  async saveKey(signInId: string, key: string): Promise<void> {
    const flow = this.flowOf(signInId);
    try {
      const account = await this.options.accounts.saveKey(flow.subject, flow.declaration, key);
      // Cancelled (or the module removed) while it was saved: no key stays that nobody asked to keep.
      if (this.flow !== flow) return void (await this.options.accounts.signOut(flow.subject, flow.declaration.id, { forget: false }));
      this.finish(flow, account);
    } catch (error) {
      if (error instanceof AccountError && error.code === "bad-key") throw new UserError("connectedAccounts.error.badKey");
      throw error;
    }
  }

  openGetKey(signInId: string): void {
    const { declaration } = this.flowOf(signInId);
    // The manifest's https address (ACCOUNT_LINK, checked by the validator).
    if (isApiKeyAccount(declaration) && declaration.getKey) this.options.openExternal(declaration.getKey);
  }

  /** Sign out after Tavora's question (Q16): the module gets a forget request. */
  async signOut(subject: AccountSubject, accountId: string): Promise<void> {
    await this.options.accounts.signOut(subject, accountId, { forget: true });
  }

  /** The module was removed (Q18): its dialog closes and its accounts sign out, with nothing for it to forget. */
  async removeModule(subject: AccountSubject): Promise<void> {
    if (this.flow && this.flow.subject.owner === subject.owner && this.flow.subject.moduleId === subject.moduleId) this.cancel(this.flow.view.id);
    await this.options.accounts.removeModule(subject);
    this.changed();
  }

  /** Writes what the last write couldn't, as Tavora quits. */
  flush(): Promise<void> {
    return this.options.accounts.flush();
  }

  private finish(flow: Flow, account: AccountView | null): void {
    if (this.flow !== flow) return;
    this.flow = null;
    flow.settle(account);
    this.changed();
  }

  private step(flow: Flow, step: AccountSignInStep): void {
    flow.view = { ...flow.view, step };
    this.changed();
  }

  private flowOf(signInId: string): Flow {
    if (this.flow?.view.id !== signInId) throw new UserError("connectedAccounts.error.closed");
    return this.flow;
  }

  private manifestOf(subject: AccountSubject): ModuleManifest | null {
    for (const { owner, manifest } of this.options.modules()) if (owner === subject.owner && manifest.id === subject.moduleId) return manifest;
    return null;
  }

  /** Tavora's words for what a module may do with an account, in the user's language, never the module's (CA4). */
  private words(declaration: ModuleAccount, scopes: readonly string[], options: { name: boolean }): string[] {
    if (isApiKeyAccount(declaration)) return [];
    const preset = presetOf(declaration.service);
    if (!preset) return [];
    const language = this.options.language().toLowerCase().startsWith("de") ? "de" : "en";
    const scopeWords = scopes.flatMap((scope) => (Object.hasOwn(preset.scopes, scope) ? [preset.scopes[scope]![language]] : []));
    return options.name ? [preset.nameWords[language], ...scopeWords] : scopeWords;
  }
}
