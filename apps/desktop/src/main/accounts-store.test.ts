import { mkdtemp, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AccountsFile, EMPTY_ACCOUNTS, readAccountsData, type AccountsData } from "./accounts-store";
import type { Encryptor } from "./discord-store";

// Stands in for safeStorage: reversible, and never the plain text.
const encryptor = (available = true): Encryptor => ({
  ready: async () => available,
  isAvailable: () => available,
  encrypt: async (text) => Buffer.from([...Buffer.from(text)].map((byte) => byte ^ 0x5a)),
  decrypt: async (data) => Buffer.from([...data].map((byte) => byte ^ 0x5a)).toString(),
});

const file = async () => path.join(await mkdtemp(path.join(os.tmpdir(), "tavora-accounts-")), "accounts.json");

const DATA: AccountsData = {
  accounts: {
    official: {
      "wellbrained.streamsuite": {
        twitch: { kind: "oauth", service: "twitch", clientId: "abcdefghij0123456789abcdef", userId: "141981764", name: "nik_streams", scopes: ["user:read:chat"], accessToken: "secret-access", refreshToken: "secret-refresh", expiresAt: 5, signedInAt: "2026-12-05T10:00:00.000Z" },
        faceit: { kind: "api-key", key: "secret-key", signedInAt: "2026-12-05T10:00:00.000Z" },
      },
    },
  },
  forgets: [{ id: "f1", owner: "official", moduleId: "wellbrained.streamsuite", account: "twitch", service: "twitch", userId: "1", name: "old", at: "2026-12-05T10:00:00.000Z" }],
  revokeLater: [{ service: "twitch", clientId: "abcdefghij0123456789abcdef", token: "secret-old", until: 9 }],
};

describe("accounts.json", () => {
  it("keeps every sign-in sealed and reads it back as it was (CA3)", async () => {
    const where = await file();
    await new AccountsFile(where, encryptor()).save(DATA);
    const text = await readFile(where, "utf8");
    for (const secret of ["secret-access", "secret-refresh", "secret-key", "secret-old", "nik_streams"]) expect(text).not.toContain(secret);
    expect(await new AccountsFile(where, encryptor()).load()).toEqual(DATA);
  });

  it("saves nothing without the system's key store, and reads nothing", async () => {
    const where = await file();
    await expect(new AccountsFile(where, encryptor(false)).save(DATA)).rejects.toThrow("No secure storage");
    await expect(stat(where)).rejects.toThrow();
    await new AccountsFile(where, encryptor()).save(DATA);
    expect(await new AccountsFile(where, encryptor(false)).load()).toEqual(EMPTY_ACCOUNTS);
  });

  it("removes the file once nothing is left in it", async () => {
    const where = await file();
    const store = new AccountsFile(where, encryptor());
    await store.save(DATA);
    await store.save(EMPTY_ACCOUNTS);
    await expect(stat(where)).rejects.toThrow();
  });

  it("never removes a file that was there but didn't open, so its copy aside stays", async () => {
    const where = await file();
    await new AccountsFile(where, encryptor()).save(DATA);
    const locked: Encryptor = { ...encryptor(), decrypt: async () => Promise.reject(new Error("another key")) };
    const store = new AccountsFile(where, locked);
    expect(await store.load()).toEqual(EMPTY_ACCOUNTS);
    await store.save(EMPTY_ACCOUNTS);
    await expect(stat(where)).resolves.toBeTruthy();
    await expect(stat(`${where}.unopened`)).resolves.toBeTruthy();
  });

  it("never removes a file it couldn't read for want of the key store", async () => {
    const where = await file();
    await new AccountsFile(where, encryptor()).save(DATA);
    const store = new AccountsFile(where, encryptor(false));
    await store.load();
    await store.save(EMPTY_ACCOUNTS).catch(() => undefined);
    await expect(stat(where)).resolves.toBeTruthy();
  });

  it("a sign-out asked after a slower save is never undone by it", async () => {
    const where = await file();
    const slow: Encryptor = { ...encryptor(), encrypt: async (text) => (await new Promise((resolve) => setTimeout(resolve, 50)), encryptor().encrypt(text)) };
    const store = new AccountsFile(where, slow);
    await Promise.all([store.save(DATA), store.save(EMPTY_ACCOUNTS)]);
    await expect(stat(where)).rejects.toThrow();
  });

  it("keeps only what fits: other shapes, bad ids and oversized secrets are left out", () => {
    const read = readAccountsData({
      accounts: {
        official: {
          "wellbrained.streamsuite": {
            twitch: { ...DATA.accounts.official!["wellbrained.streamsuite"]!.twitch, accessToken: "x".repeat(5000) },
            "Bad Id": DATA.accounts.official!["wellbrained.streamsuite"]!.faceit,
            faceit: { kind: "api-key", key: "k", signedInAt: "not a time" },
            ok: { kind: "api-key", key: "k", signedInAt: "2026-12-05T10:00:00.000Z" },
          },
          "Not A Module": { ok: { kind: "api-key", key: "k", signedInAt: "2026-12-05T10:00:00.000Z" } },
        },
        "../evil": {},
      },
      forgets: [{ id: "f", owner: "official", moduleId: "../x", account: "twitch", userId: "", at: "2026-12-05T10:00:00.000Z" }, "nope"],
      revokeLater: [{ service: "twitch", clientId: "c", token: "t", until: "soon" }],
    });
    expect(read).toEqual({ accounts: { official: { "wellbrained.streamsuite": { ok: { kind: "api-key", key: "k", signedInAt: "2026-12-05T10:00:00.000Z" } } } }, forgets: [], revokeLater: [] });
    expect(readAccountsData(null)).toEqual(EMPTY_ACCOUNTS);
    expect(readAccountsData([])).toEqual(EMPTY_ACCOUNTS);
  });
});
