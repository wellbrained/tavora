import { createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { publishSignature, signFiles, writeZip, type ZipFile } from "@tavora/pack";
import { describe, expect, it } from "vitest";
import { AccountStore } from "./account-store.ts";
import { createApp } from "./app.ts";
import { pullReason } from "./catalog-publish.ts";
import { CatalogStore, checkCatalogZip } from "./catalog.ts";
import { buildDataset, writeDatabase } from "./dataset.ts";
import { sha256Hex } from "./hash.ts";
import { createTestInbox } from "./mail.ts";
import { encodePng } from "./png.ts";
import { keyFingerprint } from "./publishers.ts";
import { createRateLimiter } from "./rate-limit.ts";
import type { Scanner } from "./virus-scan.ts";

// A maker can pull a listed version (decided 2026-12-03): it is never handed out again, the catalog serves the previous one.

const db = writeDatabase(":memory:", buildDataset({ builtIns: [{ id: "elden-ring", name: "Elden Ring" }], wikidata: [], steam: [] }));
const cleanScanner: Scanner = { scan: async () => ({ clean: true }) };
const roomy = () => createRateLimiter({ limit: 1000, windowMs: 60_000 });
const rawKey = (key: KeyObject) => createPublicKey(key).export({ format: "der", type: "spki" }).subarray(12);
const publisher = generateKeyPairSync("ed25519").privateKey;

function moduleZip(key: KeyObject, version = "1.0.0", id = "wellbrained.timer", extra: ZipFile[] = []): Buffer {
  const manifest = { id, name: "Timer", version, apiVersion: "1", entry: "index.html", games: [], viewport: { minWidth: 200, minHeight: 150 }, permissions: { network: [] } };
  const files: ZipFile[] = [{ name: "tavora.module.json", data: Buffer.from(JSON.stringify(manifest)) }, { name: "index.html", data: Buffer.from(`<p>timer ${version}</p>`) }, ...extra];
  return writeZip([...files, signFiles(files, key)]);
}

const WAITS = { reasons: [{ check: "virus-scan", text: "It couldn't be scanned." }], language: "en", token: null };

/** A catalog with versions of one module, each uploaded by `account` a minute apart. */
function storeWith(versions: string[], account = "account-1") {
  const dir = mkdtempSync(path.join(tmpdir(), "tavora-pull-"));
  const catalog = new CatalogStore(dir);
  const at = Date.parse("2026-12-01T10:00:00Z");
  const zips = versions.map((version, index) => {
    const zip = moduleZip(publisher, version);
    catalog.add(zip, new Date(at + index * 60_000), account);
    return zip;
  });
  return { catalog, dir, zips, sha: (zip: Buffer) => sha256Hex(zip), file: (zip: Buffer) => path.join(dir, "zips", `${sha256Hex(zip)}.zip`) };
}

describe("pulling a version (store)", () => {
  it("serves the previous version once the newest is pulled, and deletes the pulled zip", async () => {
    const { catalog, zips, sha, file } = storeWith(["1.0.0", "1.1.0", "1.2.0"]);
    const [, middle, newest] = zips as [Buffer, Buffer, Buffer];
    expect(catalog.pull(sha(newest), "account-1", "Crashes on start", new Date("2026-12-02T08:00:00Z"))).toEqual({ id: "wellbrained.timer", name: "Timer", version: "1.2.0", current: "1.1.0" });

    expect(catalog.index().map((entry) => [entry.version, entry.zip.sha256])).toEqual([["1.1.0", sha(middle)]]);
    expect(catalog.module("wellbrained.timer")?.module.version).toBe("1.1.0");
    expect(await catalog.openZip(sha(newest))).toBeNull();
    expect(catalog.zip(sha(newest))).toBeNull();
    expect(await catalog.openZip(sha(middle))).not.toBeNull();
    expect(existsSync(file(newest))).toBe(false);
    expect(existsSync(file(middle))).toBe(true);
    expect(catalog.storedBytes("account-1")).toBe(zips[0]!.length + middle.length);

    // The module page keeps the pulled version's notes, marked, with the reason and no zip.
    const versions = catalog.module("wellbrained.timer")!.versions;
    expect(versions[0]).toEqual({ version: "1.2.0", publishedAt: "2026-12-01T10:02:00.000Z", notes: [], available: false, pulled: true, reason: "Crashes on start", pulledAt: "2026-12-02T08:00:00.000Z" });
    expect(versions[1]).toEqual({ version: "1.1.0", publishedAt: "2026-12-01T10:01:00.000Z", notes: [], sha256: sha(middle), size: middle.length, available: true, pulled: false });
    expect(versions).toHaveLength(3);

    // The admin's list shows its state and reason; it isn't listed or kept.
    expect(catalog.adminModules()[0]!.versions[0]).toMatchObject({ version: "1.2.0", status: "pulled", zipKept: false, pullReason: "Crashes on start", pulledAt: "2026-12-02T08:00:00.000Z" });
    expect(catalog.adminModules()[0]!.versions[1]).toMatchObject({ version: "1.1.0", status: "listed", pullReason: null, pulledAt: null });
    expect(catalog.modules()[0]).toMatchObject({ versions: 2, latest: "1.1.0", waiting: 0 });
    // Never counted as listed for the signed lists, and a repeat of its upload is not answered as published.
    expect(catalog.signedBy(keyFingerprint(rawKey(publisher)), new Date("2027-01-01"))).toEqual([sha(zips[0]!), sha(middle)]);
    expect(catalog.uploadedBefore(sha(newest), "account-1")).toBeNull();
  });

  it("pulls a version in the middle without changing what is served", async () => {
    const { catalog, zips, sha, file } = storeWith(["1.0.0", "1.1.0", "1.2.0"]);
    expect(catalog.pull(sha(zips[1]!), "account-1", null)).toMatchObject({ version: "1.1.0", current: "1.2.0" });
    expect(catalog.index()[0]!.version).toBe("1.2.0");
    expect(existsSync(file(zips[1]!))).toBe(false);
    expect(await catalog.openZip(sha(zips[1]!))).toBeNull();
    expect(await catalog.openZip(sha(zips[0]!))).not.toBeNull();
    expect(catalog.module("wellbrained.timer")!.versions.map((version) => [version.version, version.pulled, version.reason ?? null])).toEqual([
      ["1.2.0", false, null],
      ["1.1.0", true, null],
      ["1.0.0", false, null],
    ]);
  });

  it("refuses the last version that still has its zip, so the module stays live", () => {
    const one = storeWith(["1.0.0"]);
    expect(one.catalog.pull(one.sha(one.zips[0]!), "account-1", null)).toEqual({ refused: "last-version" });
    expect(one.catalog.index()).toHaveLength(1);

    // The older versions lost their zips to make room: nothing to fall back to.
    const pruned = storeWith(["1.0.0", "1.1.0"]);
    pruned.catalog.prune("wellbrained.timer", 1);
    expect(pruned.catalog.pull(pruned.sha(pruned.zips[1]!), "account-1", null)).toEqual({ refused: "last-version" });
    expect(existsSync(pruned.file(pruned.zips[1]!))).toBe(true);

    // Pulled down to one: that one stays.
    const two = storeWith(["1.0.0", "1.1.0"]);
    expect(two.catalog.pull(two.sha(two.zips[1]!), "account-1", null)).toMatchObject({ current: "1.0.0" });
    expect(two.catalog.pull(two.sha(two.zips[0]!), "account-1", null)).toEqual({ refused: "last-version" });
  });

  it("refuses another account's version, a waiting one, one pulled already and a taken-down module", () => {
    const { catalog, zips, sha } = storeWith(["1.0.0", "1.1.0"]);
    expect(catalog.pull(sha(zips[1]!), "account-2", null)).toEqual({ refused: "not-found" });
    expect(catalog.pull("f".repeat(64), "account-1", null)).toEqual({ refused: "not-found" });

    const waiting = moduleZip(publisher, "1.2.0");
    catalog.add(waiting, new Date(), "account-1", checkCatalogZip(waiting), undefined, WAITS);
    expect(catalog.pull(sha(waiting), "account-1", null)).toEqual({ refused: "waiting" });

    expect(catalog.pull(sha(zips[1]!), "account-1", null)).toMatchObject({ current: "1.0.0" });
    expect(catalog.pull(sha(zips[1]!), "account-1", null)).toEqual({ refused: "pulled" });

    const down = storeWith(["1.0.0", "1.1.0"]);
    down.catalog.setListed("wellbrained.timer", false);
    expect(down.catalog.pull(down.sha(down.zips[1]!), "account-1", null)).toEqual({ refused: "taken-down" });

    // A version added by hand has no account, so no developer can pull it.
    const byHand = storeWith(["1.0.0", "1.1.0"], null as unknown as string);
    expect(byHand.catalog.pull(byHand.sha(byHand.zips[1]!), null as unknown as string, null)).toEqual({ refused: "not-found" });
  });

  it("never takes the pulled number again: the fix ships as a higher version", () => {
    const { catalog, zips, sha } = storeWith(["1.0.0", "1.1.0", "1.2.0"]);
    catalog.pull(sha(zips[2]!), "account-1", null);
    const again = moduleZip(publisher, "1.2.0", "wellbrained.timer", [{ name: "fix.txt", data: Buffer.from("fixed") }]);
    expect(catalog.versionConflict(checkCatalogZip(again))).toMatch(/already has 1\.2\.0/);
    expect(catalog.versionConflict(checkCatalogZip(moduleZip(publisher, "1.1.5")))).toMatch(/already has 1\.2\.0/);
    expect(catalog.versionConflict(checkCatalogZip(zips[2]!))).not.toBeNull();
    const fix = moduleZip(publisher, "1.2.1");
    expect(catalog.versionConflict(checkCatalogZip(fix))).toBeNull();
    catalog.add(fix, new Date(), "account-1");
    expect(catalog.index()[0]!.version).toBe("1.2.1");
  });

  it("leaves pulled versions out when it keeps only the newest zips", () => {
    const { catalog, zips, sha, file } = storeWith(["1.0.0", "1.1.0", "1.2.0"]);
    catalog.pull(sha(zips[2]!), "account-1", null);
    // Three versions keep their zips: 1.3.0, 1.1.0 and 1.0.0; the pulled one doesn't take a place.
    expect(catalog.freedByNextVersion("wellbrained.timer", 3)).toBe(0);
    catalog.add(moduleZip(publisher, "1.3.0"), new Date(), "account-1");
    expect(catalog.prune("wellbrained.timer", 3)).toBe(0);
    expect(existsSync(file(zips[0]!))).toBe(true);
    expect(catalog.zip(sha(zips[0]!))).not.toBeNull();
  });

  it("deletes the pulled version's pictures unless another kept version shows them", async () => {
    const shot = (seed: number) => ({ name: `shot${seed}.png`, data: Buffer.from(encodePng(4, 4, new Uint8Array(4 * 4 * 4).fill(seed))) });
    const dir = mkdtempSync(path.join(tmpdir(), "tavora-pull-"));
    const catalog = new CatalogStore(dir);
    const withShot = (version: string, picture: ZipFile) => {
      const manifest = { id: "wellbrained.timer", name: "Timer", version, apiVersion: "1", entry: "index.html", games: [], screenshots: [picture.name], viewport: { minWidth: 200, minHeight: 150 }, permissions: { network: [] } };
      const files: ZipFile[] = [{ name: "tavora.module.json", data: Buffer.from(JSON.stringify(manifest)) }, { name: "index.html", data: Buffer.from(version) }, picture];
      return writeZip([...files, signFiles(files, publisher)]);
    };
    const shared = shot(1);
    const own = shot(2);
    catalog.add(withShot("1.0.0", shared), new Date(), "account-1");
    const newest = withShot("1.1.0", own);
    catalog.add(newest, new Date(), "account-1");
    const pictures = path.join(dir, "pictures");
    expect(existsSync(path.join(pictures, `${sha256Hex(own.data)}.png`))).toBe(true);
    catalog.pull(sha256Hex(newest), "account-1", null);
    expect(existsSync(path.join(pictures, `${sha256Hex(own.data)}.png`))).toBe(false);
    expect(existsSync(path.join(pictures, `${sha256Hex(shared.data)}.png`))).toBe(true);
    expect(catalog.picture(sha256Hex(shared.data), "png")).not.toBeNull();
  });
});

describe("pullReason", () => {
  it("keeps one trimmed line of plain text, or none", () => {
    expect(pullReason(undefined)).toEqual({ reason: null });
    expect(pullReason(null)).toEqual({ reason: null });
    expect(pullReason("   ")).toEqual({ reason: null });
    expect(pullReason("  Crashes\non  start​ ")).toEqual({ reason: "Crashes on start" });
    expect(pullReason("Fewer than < 2 players break it")).toEqual({ reason: "Fewer than < 2 players break it" });
    expect(pullReason("ü".repeat(200))).toEqual({ reason: "ü".repeat(200) });
  });

  it("refuses what can't be shown as a short plain reason", () => {
    expect(pullReason(42)).toEqual({ refused: "bad-reason" });
    expect(pullReason("a".repeat(201))).toEqual({ refused: "bad-reason" });
    expect(pullReason("<b>Broken</b>")).toEqual({ refused: "bad-reason" });
    expect(pullReason("<img src=x onerror=alert(1)>")).toEqual({ refused: "bad-reason" });
    expect(pullReason("Use the fixed one at example.com")).toEqual({ refused: "reason-link" });
    expect(pullReason("Ask me at dev@example.org")).toEqual({ refused: "reason-link" });
    expect(pullReason("Had porn in it by mistake")).toEqual({ refused: "reason-words" });
  });
});

function setup() {
  const store = new AccountStore(":memory:");
  const dir = mkdtempSync(path.join(tmpdir(), "tavora-pull-"));
  const catalog = new CatalogStore(dir);
  const clock = { now: Date.parse("2026-12-03T12:00:00Z") };
  const inbox = createTestInbox();
  const app = createApp({ db, catalog, rateLimiter: roomy(), publishRateLimiter: roomy(), scanner: cleanScanner, accounts: { store, mailer: inbox, now: () => clock.now, prefixRateLimiter: roomy() } });
  const developer = (email: string) => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const account = store.createAccount({ email }, clock.now);
    catalog.trustAccount(account.id, new Date(clock.now));
    store.linkKey(account.id, keyFingerprint(rawKey(key)), rawKey(key).toString("base64"), clock.now);
    const { token } = store.createSession(account.id, "windows", clock.now);
    return { key, accountId: account.id, token };
  };
  const send = async (key: KeyObject, zip: Buffer, auth: string) => {
    const response = await app.request("http://tavora.test/v1/catalog/publish", {
      method: "POST",
      headers: { "content-type": "application/zip", "x-tavora-signature": publishSignature(key, zip), authorization: `Bearer ${auth}` },
      body: new Uint8Array(zip),
    });
    expect(response.status).toBe(201);
    clock.now += 60_000;
  };
  const pull = (sha256: string, auth: string | null, body?: string, language?: string) =>
    app.request(`http://tavora.test/v1/catalog/versions/${sha256}/pull`, {
      method: "POST",
      headers: { ...(auth ? { authorization: `Bearer ${auth}` } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), ...(language ? { "accept-language": language } : {}) },
      ...(body === undefined ? {} : { body }),
    });
  const answer = async (response: Response) => ({ http: response.status, ...((await response.json()) as Record<string, unknown>) });
  return { store, catalog, clock, inbox, app, developer, send, pull, answer };
}

describe("POST /v1/catalog/versions/:sha256/pull", () => {
  it("pulls a listed version signed in from Tavora, tells the account, and the catalog serves the one before", async () => {
    const { app, catalog, inbox, developer, send, pull, answer } = setup();
    const { key, token } = developer("dev@example.com");
    const first = moduleZip(key, "1.0.0");
    const second = moduleZip(key, "1.1.0");
    await send(key, first, token);
    await send(key, second, token);
    inbox.clear();

    expect(await answer(await pull(sha256Hex(second), token, JSON.stringify({ reason: " Breaks saving " })))).toEqual({
      http: 200,
      status: "pulled",
      id: "wellbrained.timer",
      version: "1.1.0",
      sha256: sha256Hex(second),
      current: "1.0.0",
    });
    expect(inbox.mails()[0]).toMatchObject({ to: "dev@example.com", subject: "Timer 1.1.0 was pulled" });
    expect(inbox.mails()[0]!.text).toContain("pulled in Tavora. Players who install the module get 1.0.0 now.");

    expect((await app.request(`http://tavora.test/v1/catalog/zips/${sha256Hex(second)}.zip`)).status).toBe(404);
    expect((await app.request(`http://tavora.test/v1/catalog/zips/${sha256Hex(first)}.zip`)).status).toBe(200);
    const index = (await (await app.request("http://tavora.test/v1/catalog")).json()) as { modules: { version: string }[] };
    expect(index.modules.map((entry) => entry.version)).toEqual(["1.0.0"]);
    const page = (await (await app.request("http://tavora.test/v1/catalog/modules/wellbrained.timer")).json()) as { module: { version: string }; versions: Record<string, unknown>[] };
    expect(page.module.version).toBe("1.0.0");
    expect(page.versions).toEqual([
      { version: "1.1.0", publishedAt: expect.any(String), notes: [], available: false, pulled: true, reason: "Breaks saving", pulledAt: expect.any(String) },
      { version: "1.0.0", publishedAt: expect.any(String), notes: [], sha256: sha256Hex(first), size: first.length, available: true, pulled: false },
    ]);
    expect(catalog.adminModules()[0]!.versions[0]).toMatchObject({ status: "pulled", pullReason: "Breaks saving" });
  });

  it("works with a publish token and without a reason, and says which token in the email", async () => {
    const { store, clock, inbox, developer, send, pull, answer } = setup();
    const { key, token, accountId } = developer("dev@example.com");
    await send(key, moduleZip(key, "1.0.0"), token);
    const second = moduleZip(key, "1.1.0");
    await send(key, second, token);
    inbox.clear();
    const ci = store.createPublishToken(accountId, "GitHub Actions", clock.now)!.token;
    expect(await answer(await pull(sha256Hex(second), ci, undefined, "de-DE"))).toMatchObject({ http: 200, status: "pulled", current: "1.0.0" });
    expect(inbox.mails()[0]!.subject).toBe("Timer 1.1.0 wurde zurückgenommen");
    expect(inbox.mails()[0]!.text).toContain("„GitHub Actions“");
  });

  it("keeps an unsent notice for an account without an email address", async () => {
    const { store, catalog, clock, send, pull } = setup();
    // Discord-only accounts have no address: Publishing lists the notice instead.
    const discord = store.createAccount({ discord: { id: "123456789012345678", name: "dev" } }, clock.now);
    const discordKey = generateKeyPairSync("ed25519").privateKey;
    catalog.trustAccount(discord.id, new Date(clock.now));
    store.linkKey(discord.id, keyFingerprint(rawKey(discordKey)), rawKey(discordKey).toString("base64"), clock.now);
    const session = store.createSession(discord.id, "windows", clock.now).token;
    await send(discordKey, moduleZip(discordKey, "1.0.0", "other.clock"), session);
    const newer = moduleZip(discordKey, "1.1.0", "other.clock");
    await send(discordKey, newer, session);
    expect((await pull(sha256Hex(newer), session)).status).toBe(200);
    expect(store.unsentNotices(discord.id, clock.now).filter((notice) => notice.kind === "pulled")).toMatchObject([{ id: "other.clock", version: "1.1.0" }]);
  });

  it("refuses without a sign-in, for another account, for the last version and for a waiting one", async () => {
    const { catalog, inbox, developer, send, pull, answer } = setup();
    const { key, token, accountId } = developer("dev@example.com");
    const other = developer("other@example.com");
    const first = moduleZip(key, "1.0.0");
    await send(key, first, token);
    inbox.clear();

    expect(await answer(await pull(sha256Hex(first), null))).toMatchObject({ http: 401, reason: "sign-in-needed" });
    expect(await answer(await pull(sha256Hex(first), other.token))).toMatchObject({ http: 404, reason: "not-found" });
    expect(await answer(await pull("nothex", token))).toMatchObject({ http: 404, reason: "not-found" });
    expect(await answer(await pull(sha256Hex(first), token))).toMatchObject({ http: 409, reason: "last-version" });

    const waiting = moduleZip(key, "1.1.0");
    catalog.add(waiting, new Date(), accountId, checkCatalogZip(waiting), undefined, WAITS);
    expect(await answer(await pull(sha256Hex(waiting), token))).toMatchObject({ http: 409, reason: "still-waiting" });
    expect(catalog.index()[0]!.version).toBe("1.0.0");
    expect(inbox.mails()).toEqual([]);
  });

  it("refuses a pulled version a second time and a taken-down module", async () => {
    const { catalog, developer, send, pull, answer } = setup();
    const { key, token } = developer("dev@example.com");
    await send(key, moduleZip(key, "1.0.0"), token);
    await send(key, moduleZip(key, "1.1.0"), token);
    const third = moduleZip(key, "1.2.0");
    await send(key, third, token);
    expect((await pull(sha256Hex(third), token)).status).toBe(200);
    expect(await answer(await pull(sha256Hex(third), token))).toMatchObject({ http: 409, reason: "already-pulled" });
    catalog.setListed("wellbrained.timer", false);
    expect(await answer(await pull(sha256Hex(moduleZip(key, "1.1.0")), token))).toMatchObject({ http: 409, reason: "taken-down" });
  });

  it("refuses a reason with links, words that aren't allowed, HTML or too many characters, and a body that isn't one", async () => {
    const { catalog, developer, send, pull, answer } = setup();
    const { key, token } = developer("dev@example.com");
    await send(key, moduleZip(key, "1.0.0"), token);
    const second = moduleZip(key, "1.1.0");
    await send(key, second, token);
    const hash = sha256Hex(second);
    expect(await answer(await pull(hash, token, JSON.stringify({ reason: "Get the fix at www.example.com" })))).toMatchObject({ http: 400, reason: "reason-link" });
    expect(await answer(await pull(hash, token, JSON.stringify({ reason: "nsfw by mistake" })))).toMatchObject({ http: 400, reason: "reason-words" });
    expect(await answer(await pull(hash, token, JSON.stringify({ reason: "<script>x</script>" })))).toMatchObject({ http: 400, reason: "bad-reason" });
    expect(await answer(await pull(hash, token, JSON.stringify({ reason: "a".repeat(201) })))).toMatchObject({ http: 400, reason: "bad-reason" });
    expect(await answer(await pull(hash, token, JSON.stringify({ reason: "a".repeat(5000) })))).toMatchObject({ http: 413, reason: "bad-reason" });
    expect(await answer(await pull(hash, token, "not json"))).toMatchObject({ http: 400, reason: "bad-request" });
    expect(await answer(await pull(hash, token, "[]"))).toMatchObject({ http: 400, reason: "bad-request" });
    // Nothing was pulled by a refused request.
    expect(catalog.index()[0]!.version).toBe("1.1.0");
    expect((await pull(hash, token, "{}")).status).toBe(200);
  });

  it("keeps a report on a pulled version for the maintainer", async () => {
    const { catalog, developer, send, pull, app } = setup();
    const { key, token } = developer("dev@example.com");
    await send(key, moduleZip(key, "1.0.0"), token);
    const second = moduleZip(key, "1.1.0");
    await send(key, second, token);
    expect(catalog.report({ id: "wellbrained.timer", owner: keyFingerprint(rawKey(key)), sha256: sha256Hex(second) })).toBe(true);
    expect((await pull(sha256Hex(second), token)).status).toBe(200);
    expect(catalog.reports()).toMatchObject([{ sha256: sha256Hex(second), version: "1.1.0", count: 1 }]);
    // A new report can't name it any more: it isn't handed out.
    expect(catalog.report({ id: "wellbrained.timer", owner: keyFingerprint(rawKey(key)), sha256: sha256Hex(second) })).toBe(false);
    expect((await app.request("http://tavora.test/v1/catalog/modules/wellbrained.timer")).status).toBe(200);
  });
});
