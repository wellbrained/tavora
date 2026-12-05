import { describe, expect, it, vi } from "vitest";
import type { ModuleManifest } from "@tavora/module-schema";
import { AccountError, type Accounts, type AccountView, type DeviceSignIn, type SignInOutcome } from "./accounts";
import { ConnectedAccounts } from "./connected-accounts";
import type { ForgetRequest } from "./accounts-store";
import type { ConnectedAccountsView } from "../shared/host-api";

const CLIENT = "abcdefghij0123456789abcdef";
const twitch = { id: "twitch", service: "twitch", clientId: CLIENT, scopes: ["user:read:chat", "moderator:read:followers", "bits:read"], keeps: "Your chat history" };
const faceit = { id: "faceit", kind: "api-key" as const, name: "FACEIT", hosts: ["open.faceit.com"], key: { header: "Authorization", prefix: "Bearer " }, getKey: "https://developers.faceit.com/" };
const suite = { id: "wellbrained.streamsuite", name: "Stream Suite", accounts: [twitch, faceit] } as unknown as ModuleManifest;
const other = { id: "wellbrained.notes", name: "Notes" } as unknown as ModuleManifest;
const subject = { owner: "official", moduleId: suite.id };

/** Accounts as the host layer uses it, with what the test sets up. */
function setup(options: { views?: AccountView[]; forgets?: ForgetRequest[]; language?: string; running?: boolean } = {}) {
  let outcome: (value: SignInOutcome) => void = () => undefined;
  const cancel = vi.fn(() => outcome({ status: "cancelled" }));
  const accounts = {
    list: vi.fn(async (_subject: unknown, declarations: { id: string; kind?: string; service?: string }[]) =>
      declarations.map((declaration) => options.views?.find((view) => view.id === declaration.id) ?? { id: declaration.id, service: declaration.service ?? declaration.id, kind: declaration.kind === "api-key" ? "api-key" : "oauth", status: "signed-out", scopes: [] }),
    ),
    forgets: vi.fn(async (asked: { owner: string; moduleId: string }) => (options.forgets ?? []).filter((request) => request.owner === asked.owner && request.moduleId === asked.moduleId)),
    startSignIn: vi.fn(
      async (): Promise<DeviceSignIn> => ({
        code: { userCode: "WDJB-MJHT", verificationUri: "https://www.twitch.tv/activate?device-code=WDJB-MJHT", expiresAt: Date.now() + 30 * 60_000 },
        result: new Promise<SignInOutcome>((resolve) => (outcome = resolve)),
        cancel,
      }),
    ),
    saveKey: vi.fn(async (): Promise<AccountView> => ({ id: "faceit", service: "faceit", kind: "api-key", status: "signed-in", scopes: [] })),
    signOut: vi.fn(async () => undefined),
    removeModule: vi.fn(async () => undefined),
    flush: vi.fn(async () => undefined),
  };
  const sent: ConnectedAccountsView[] = [];
  const opened: string[] = [];
  const copied: string[] = [];
  const host = new ConnectedAccounts({
    accounts: accounts as unknown as Accounts,
    modules: () => [
      { owner: "official", manifest: suite },
      { owner: "official", manifest: other },
    ],
    language: () => options.language ?? "en",
    running: () => options.running ?? false,
    openExternal: (url) => opened.push(url),
    copy: (text) => copied.push(text),
    send: (view) => sent.push(view),
  });
  const settled = async () => {
    for (let i = 0; i < 5; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { host, accounts, sent, opened, copied, cancel, settled, finish: (value: SignInOutcome) => outcome(value) };
}

describe("connected accounts in the host", () => {
  it("lists only accounts signed in or ended, with Tavora's words in the user's language, and never a secret", async () => {
    const { host } = setup({
      language: "de",
      views: [{ id: "twitch", service: "twitch", kind: "oauth", status: "sign-in-again", name: "nik_streams", userId: "1", scopes: ["user:read:chat", "bits:read"] }],
      forgets: [{ id: "f1", owner: "official", moduleId: suite.id, account: "twitch", service: "twitch", userId: "2", name: "old", at: "2026-12-05T10:00:00.000Z" }],
    });
    const view = await host.view();
    expect(view.declared).toBe(true);
    expect(view.accounts).toEqual([
      { owner: "official", moduleId: suite.id, account: "twitch", moduleName: "Stream Suite", kind: "oauth", service: "Twitch", status: "sign-in-again", name: "nik_streams", can: ["Chatnachrichten lesen", "Bits in deinem Kanal sehen"], hosts: [], keeps: "Your chat history", running: false },
    ]);
    expect(view.forgets).toEqual([{ id: "f1", owner: "official", moduleId: suite.id, moduleName: "Stream Suite", account: "twitch", service: "Twitch" }]);
    expect(view.signIn).toBeNull();
  });

  it("says no module names an account, so Settings hides the row", async () => {
    const { host } = setup();
    const empty = new ConnectedAccounts({ ...(host as unknown as { options: object }).options, modules: () => [{ owner: "official", manifest: other }] } as never);
    expect((await empty.view()).declared).toBe(false);
  });

  it("runs the device sign-in: what it may do, the code, then signed in", async () => {
    const { host, accounts, sent, opened, copied, settled, finish } = setup();
    const signedIn = host.signIn(subject, "twitch");
    await settled();
    const consent = sent.at(-1)!.signIn!;
    expect(consent.step).toEqual({ status: "consent" });
    expect(consent.can).toEqual(["see your Twitch name", "read chat messages", "see who follows you", "see Bits cheered in your channel"]);
    expect(await host.signIn(subject, "twitch")).toBeNull(); // one dialog at a time

    await host.continue(consent.id);
    await settled();
    expect(accounts.startSignIn).toHaveBeenCalledWith(subject, twitch, twitch.scopes);
    const code = sent.at(-1)!.signIn!.step;
    expect(code).toMatchObject({ status: "code", userCode: "WDJB-MJHT" });
    expect(JSON.stringify(sent)).not.toContain("device-code="); // the address stays in main

    host.copyCode(consent.id);
    host.openService(consent.id);
    expect(copied).toEqual(["WDJB-MJHT"]);
    expect(opened).toEqual(["https://www.twitch.tv/activate?device-code=WDJB-MJHT"]);

    const account: AccountView = { id: "twitch", service: "twitch", kind: "oauth", status: "signed-in", name: "nik_streams", scopes: twitch.scopes };
    finish({ status: "signed-in", account });
    expect(await signedIn).toEqual(account);
    await settled();
    expect(sent.at(-1)!.signIn).toBeNull();
  });

  it("asks only for the new permissions once signed in, without the name again", async () => {
    const { host, sent, settled } = setup({ views: [{ id: "twitch", service: "twitch", kind: "oauth", status: "signed-in", name: "nik_streams", scopes: ["user:read:chat"] }] });
    void host.signIn(subject, "twitch", ["bits:read"]);
    await settled();
    expect(sent.at(-1)!.signIn!.can).toEqual(["see Bits cheered in your channel"]);
  });

  it("answers at once when signed in with every permission asked for", async () => {
    const view: AccountView = { id: "twitch", service: "twitch", kind: "oauth", status: "signed-in", name: "nik_streams", scopes: ["user:read:chat"] };
    const { host, sent, settled } = setup({ views: [view] });
    expect(await host.signIn(subject, "twitch", ["user:read:chat"])).toEqual(view);
    await settled();
    expect(sent.every((item) => item.signIn === null)).toBe(true);
  });

  it("ends the dialog when its sign-in is cancelled from elsewhere (a sign-out of the account)", async () => {
    const { host, sent, settled, finish } = setup();
    const signedIn = host.signIn(subject, "twitch");
    await settled();
    await host.continue(sent.at(-1)!.signIn!.id);
    finish({ status: "cancelled" });
    expect(await signedIn).toBeNull();
  });

  it("keeps an ended account as it was while it signs in again", async () => {
    const views: AccountView[] = [{ id: "twitch", service: "twitch", kind: "oauth", status: "sign-in-again", name: "nik_streams", scopes: [] }];
    const { host } = setup({ views });
    expect((await host.view()).accounts[0]!.status).toBe("sign-in-again");
    views[0] = { ...views[0]!, status: "signing-in" };
    expect((await host.view()).accounts[0]!.status).toBe("sign-in-again");
  });

  it("drops a key saved after the dialog was cancelled", async () => {
    const { host, accounts, sent, settled } = setup();
    void host.signIn(subject, "faceit");
    await settled();
    const id = sent.at(-1)!.signIn!.id;
    let saved: (view: AccountView) => void = () => undefined;
    accounts.saveKey.mockReturnValueOnce(new Promise((resolve) => (saved = resolve)));
    const saving = host.saveKey(id, "secret-key");
    host.cancel(id);
    saved({ id: "faceit", service: "faceit", kind: "api-key", status: "signed-in", scopes: [] });
    await saving;
    expect(accounts.signOut).toHaveBeenCalledWith(subject, "faceit", { forget: false });
  });

  it("refuses a permission the manifest doesn't list, and an account it doesn't name", async () => {
    const { host } = setup();
    await expect(host.signIn(subject, "twitch", ["user:write:chat"])).rejects.toThrow();
    await expect(host.signIn(subject, "youtube")).rejects.toThrow();
    await expect(host.signIn({ owner: "someone", moduleId: suite.id }, "twitch")).rejects.toThrow();
  });

  it("shows why it stopped, and goes again with a new code", async () => {
    const { host, accounts, sent, settled, finish } = setup();
    void host.signIn(subject, "twitch");
    await settled();
    const id = sent.at(-1)!.signIn!.id;
    accounts.startSignIn.mockRejectedValueOnce(new AccountError("offline"));
    await host.continue(id);
    await settled();
    expect(sent.at(-1)!.signIn!.step).toEqual({ status: "offline" });
    await host.continue(id);
    finish({ status: "expired" });
    await settled();
    expect(sent.at(-1)!.signIn!.step).toEqual({ status: "expired" });
    await host.continue(id);
    await settled();
    expect(accounts.startSignIn).toHaveBeenCalledTimes(3);
    expect(sent.at(-1)!.signIn!.step.status).toBe("code");
  });

  it("Cancel stops the sign-in and answers null", async () => {
    const { host, sent, cancel, settled } = setup();
    const signedIn = host.signIn(subject, "twitch");
    await settled();
    const id = sent.at(-1)!.signIn!.id;
    await host.continue(id);
    host.cancel(id);
    expect(cancel).toHaveBeenCalled();
    expect(await signedIn).toBeNull();
    expect(() => host.copyCode(id)).toThrow();
  });

  it("keeps an API key typed in the dialog, and says when it isn't one", async () => {
    const { host, accounts, sent, opened, settled } = setup();
    const signedIn = host.signIn(subject, "faceit");
    await settled();
    const dialog = sent.at(-1)!.signIn!;
    expect(dialog).toMatchObject({ kind: "api-key", service: "FACEIT", hosts: ["open.faceit.com"], getKey: true, can: [] });
    host.openGetKey(dialog.id);
    expect(opened).toEqual(["https://developers.faceit.com/"]);
    accounts.saveKey.mockRejectedValueOnce(new AccountError("bad-key"));
    await expect(host.saveKey(dialog.id, "two words")).rejects.toThrow();
    await host.saveKey(dialog.id, "secret-key");
    expect(accounts.saveKey).toHaveBeenLastCalledWith(subject, faceit, "secret-key");
    expect(await signedIn).toMatchObject({ id: "faceit", status: "signed-in" });
  });

  it("closes the dialog of a module that is removed, and signs out its accounts (each with a forget request, in Accounts)", async () => {
    const { host, accounts, settled } = setup();
    const signedIn = host.signIn(subject, "twitch");
    await settled();
    await host.removeModule(subject);
    expect(await signedIn).toBeNull();
    expect(accounts.removeModule).toHaveBeenCalledWith(subject);
  });

  it("asks before a module signs out (accounts.signOut), with the module's keeps, and signs out only on a yes", async () => {
    const signedIn: AccountView = { id: "twitch", service: "twitch", kind: "oauth", status: "signed-in", name: "nik_streams", userId: "1", scopes: ["user:read:chat"] };
    const { host, accounts, sent, settled } = setup({ views: [signedIn], running: true });
    const no = host.askSignOut(subject, "twitch");
    await settled();
    const question = sent.at(-1)!.signOut!;
    expect(question).toEqual({ id: expect.any(String), owner: "official", moduleId: suite.id, account: "twitch", moduleName: "Stream Suite", kind: "oauth", service: "Twitch", name: "nik_streams", keeps: "Your chat history", running: true });
    // One question at a time.
    expect(await host.askSignOut(subject, "twitch")).toBe(false);
    host.answerSignOut("not-this-one", true);
    host.answerSignOut(question.id, false);
    expect(await no).toBe(false);
    expect(accounts.signOut).not.toHaveBeenCalled();
    await settled();
    expect(sent.at(-1)!.signOut).toBeNull();

    const yes = host.askSignOut(subject, "twitch");
    await settled();
    host.answerSignOut(sent.at(-1)!.signOut!.id, true);
    expect(await yes).toBe(true);
    expect(accounts.signOut).toHaveBeenCalledWith(subject, "twitch", { forget: true });
  });

  it("asks nothing for an account that isn't signed in, and closes the question of a module that is removed", async () => {
    const { host, sent, settled } = setup();
    expect(await host.askSignOut(subject, "twitch")).toBe(false);
    await expect(host.askSignOut(subject, "youtube")).rejects.toThrow();
    const ended = setup({ views: [{ id: "twitch", service: "twitch", kind: "oauth", status: "sign-in-again", name: "nik_streams", userId: "1", scopes: [] }] });
    const asked = ended.host.askSignOut(subject, "twitch");
    await ended.settled();
    expect(ended.sent.at(-1)!.signOut).not.toBeNull();
    await ended.host.removeModule(subject);
    expect(await asked).toBe(false);
    expect(ended.accounts.signOut).not.toHaveBeenCalled();
    await settled();
    expect(sent.every((view) => view.signOut === null)).toBe(true);
  });

  it("signs out with a forget request, and sends the view only when it changed", async () => {
    const { host, accounts, sent, settled } = setup();
    await host.signOut(subject, "twitch");
    expect(accounts.signOut).toHaveBeenCalledWith(subject, "twitch", { forget: true });
    host.changed();
    host.changed();
    await settled();
    expect(sent).toHaveLength(1);
  });
});
