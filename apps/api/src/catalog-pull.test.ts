import { createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { catalogPublicKey, nextCatalogList, publishSignature, pullSignature, signCatalogList, signFiles, writeZip, type ZipFile } from "@tavora/pack";
import { describe, expect, it } from "vitest";
import { AccountStore } from "./account-store.ts";
import { createApp } from "./app.ts";
import { pullReason } from "./catalog-publish.ts";
import { CatalogStore, checkCatalogZip, PULLED_ZIP_DAYS } from "./catalog.ts";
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
const fingerprintOf = (key: KeyObject) => keyFingerprint(rawKey(key));
const publisher = generateKeyPairSync("ed25519").privateKey;
const catalogue = generateKeyPairSync("ed25519").privateKey;
const DAY = 86_400_000;

function moduleZip(key: KeyObject, version = "1.0.0", id = "wellbrained.timer", extra: ZipFile[] = []): Buffer {
  const manifest = { id, name: "Timer", version, apiVersion: "1", entry: "index.html", games: [], viewport: { minWidth: 200, minHeight: 150 }, permissions: { network: [] } };
  const files: ZipFile[] = [{ name: "tavora.module.json", data: Buffer.from(JSON.stringify(manifest)) }, { name: "index.html", data: Buffer.from(`<p>timer ${version}</p>`) }, ...extra];
  return writeZip([...files, signFiles(files, key)]);
}

const WAITS = { reasons: [{ check: "virus-scan", text: "It couldn't be scanned." }], language: "en", token: null };

/** A catalog with versions of one module, each uploaded by `account` a minute apart. */
function storeWith(versions: string[], account: string | null = "account-1") {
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
  it("serves the previous version once the newest is pulled, and keeps the pulled zip privately", async () => {
    const { catalog, zips, sha, file } = storeWith(["1.0.0", "1.1.0", "1.2.0"]);
    const [first, middle, newest] = zips as [Buffer, Buffer, Buffer];
    expect(catalog.pull(sha(newest), "Crashes on start", new Date("2026-12-02T08:00:00Z"))).toEqual({ id: "wellbrained.timer", name: "Timer", version: "1.2.0", current: "1.1.0" });

    expect(catalog.index().map((entry) => [entry.version, entry.zip.sha256])).toEqual([["1.1.0", sha(middle)]]);
    expect(catalog.module("wellbrained.timer")?.module.version).toBe("1.1.0");
    // Never served again, but kept for reports and the maintainer's look.
    expect(await catalog.openZip(sha(newest))).toBeNull();
    expect(catalog.zip(sha(newest))).toBeNull();
    expect(existsSync(file(newest))).toBe(true);
    expect(catalog.zipBytes(sha(newest))).toEqual(newest);
    expect(await catalog.openZip(sha(middle))).not.toBeNull();
    // It no longer counts against the account's room; the catalog's own count still holds its file.
    expect(catalog.storedBytes("account-1")).toBe(first.length + middle.length);
    expect(catalog.storedBytes()).toBe(first.length + middle.length + newest.length);

    const versions = catalog.module("wellbrained.timer")!.versions;
    expect(versions[0]).toEqual({ version: "1.2.0", publishedAt: "2026-12-01T10:02:00.000Z", notes: [], available: false, pulled: true, reason: "Crashes on start", pulledAt: "2026-12-02T08:00:00.000Z" });
    expect(versions[1]).toEqual({ version: "1.1.0", publishedAt: "2026-12-01T10:01:00.000Z", notes: [], sha256: sha(middle), size: middle.length, available: true, pulled: false });
    expect(versions).toHaveLength(3);

    expect(catalog.adminModules()[0]!.versions[0]).toMatchObject({ version: "1.2.0", status: "pulled", pullReason: "Crashes on start", pulledAt: "2026-12-02T08:00:00.000Z" });
    expect(catalog.adminModules()[0]!.versions[1]).toMatchObject({ version: "1.1.0", status: "listed", pullReason: null, pulledAt: null });
    expect(catalog.modules()[0]).toMatchObject({ versions: 2, latest: "1.1.0", waiting: 0 });
    // A repeat of its upload is not answered as published.
    expect(catalog.uploadedBefore(sha(newest), "account-1")).toBeNull();
  });

  it("allows a pulled zip in the signed lists exactly like a listed one, so a revocation keeps it installed", () => {
    const { catalog, zips, sha } = storeWith(["1.0.0", "1.1.0", "1.2.0"]);
    catalog.pull(sha(zips[2]!), null);
    expect(catalog.signedBy(fingerprintOf(publisher), new Date("2027-01-01"))).toEqual(zips.map(sha));
    expect(catalog.signedBetween(fingerprintOf(publisher), new Date("2026-01-01"), null).map((version) => version.version)).toEqual(["1.0.0", "1.1.0", "1.2.0"]);
  });

  it("pulls a version in the middle without changing what is served", async () => {
    const { catalog, zips, sha } = storeWith(["1.0.0", "1.1.0", "1.2.0"]);
    expect(catalog.pull(sha(zips[1]!), null)).toMatchObject({ version: "1.1.0", current: "1.2.0" });
    expect(catalog.index()[0]!.version).toBe("1.2.0");
    expect(await catalog.openZip(sha(zips[1]!))).toBeNull();
    expect(await catalog.openZip(sha(zips[0]!))).not.toBeNull();
    expect(catalog.module("wellbrained.timer")!.versions.map((version) => [version.version, version.pulled, version.reason ?? null])).toEqual([
      ["1.2.0", false, null],
      ["1.1.0", true, null],
      ["1.0.0", false, null],
    ]);
  });

  it("refuses when the version served next has no zip or isn't one players' Tavora runs", () => {
    const one = storeWith(["1.0.0"]);
    expect(one.catalog.pull(one.sha(one.zips[0]!), null)).toEqual({ refused: "last-version" });
    expect(one.catalog.index()).toHaveLength(1);

    // The older versions lost their zips to make room: nothing to fall back to.
    const pruned = storeWith(["1.0.0", "1.1.0"]);
    pruned.catalog.prune("wellbrained.timer", 1);
    expect(pruned.catalog.pull(pruned.sha(pruned.zips[1]!), null)).toEqual({ refused: "last-version" });

    // The next one's zip is blocked or its key revoked: the check says no, and nothing changes.
    const blocked = storeWith(["1.0.0", "1.1.0"]);
    const seen: unknown[] = [];
    expect(
      blocked.catalog.pull(blocked.sha(blocked.zips[1]!), null, new Date(), (next) => {
        seen.push(next);
        return false;
      }),
    ).toEqual({ refused: "last-version" });
    expect(seen).toEqual([{ sha256: blocked.sha(blocked.zips[0]!), signedSha256: expect.stringMatching(/^[0-9a-f]{64}$/), signer: fingerprintOf(publisher) }]);
    expect(blocked.catalog.index()[0]!.version).toBe("1.1.0");

    // Pulled down to one: that one stays.
    const two = storeWith(["1.0.0", "1.1.0"]);
    expect(two.catalog.pull(two.sha(two.zips[1]!), null)).toMatchObject({ current: "1.0.0" });
    expect(two.catalog.pull(two.sha(two.zips[0]!), null)).toEqual({ refused: "last-version" });
  });

  it("refuses an unknown hash, a waiting version, one pulled already and a taken-down module", () => {
    const { catalog, zips, sha } = storeWith(["1.0.0", "1.1.0"]);
    expect(catalog.pull("f".repeat(64), null)).toEqual({ refused: "not-found" });
    const waiting = moduleZip(publisher, "1.2.0");
    catalog.add(waiting, new Date(), "account-1", checkCatalogZip(waiting), undefined, WAITS);
    expect(catalog.pull(sha(waiting), null)).toEqual({ refused: "waiting" });
    expect(catalog.pull(sha(zips[1]!), null)).toMatchObject({ current: "1.0.0" });
    expect(catalog.pull(sha(zips[1]!), null)).toEqual({ refused: "pulled" });

    const down = storeWith(["1.0.0", "1.1.0"]);
    down.catalog.setListed("wellbrained.timer", false);
    expect(down.catalog.pull(down.sha(down.zips[1]!), null)).toEqual({ refused: "taken-down" });
  });

  it("never takes the pulled number again: the fix ships as a higher version", () => {
    const { catalog, zips, sha } = storeWith(["1.0.0", "1.1.0", "1.2.0"]);
    catalog.pull(sha(zips[2]!), null);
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
    catalog.pull(sha(zips[2]!), null);
    // Three versions keep their zips: 1.3.0, 1.1.0 and 1.0.0; the pulled one doesn't take a place.
    expect(catalog.freedByNextVersion("wellbrained.timer", 3)).toBe(0);
    catalog.add(moduleZip(publisher, "1.3.0"), new Date(), "account-1");
    expect(catalog.prune("wellbrained.timer", 3)).toBe(0);
    expect(existsSync(file(zips[0]!))).toBe(true);
    expect(catalog.zip(sha(zips[0]!))).not.toBeNull();
  });

  it("deletes a pulled zip and its own pictures only after 30 days and while no report names it", () => {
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
    const hash = sha256Hex(newest);
    const zipFile = path.join(dir, "zips", `${hash}.zip`);
    const picture = path.join(dir, "pictures", `${sha256Hex(own.data)}.png`);
    const pulledAt = Date.parse("2026-12-02T08:00:00Z");
    catalog.pull(hash, null, new Date(pulledAt));
    // Players still running it can report it.
    expect(catalog.report({ id: "wellbrained.timer", owner: fingerprintOf(publisher), sha256: hash })).toBe(true);

    expect(catalog.dropPulledZips(new Date(pulledAt + (PULLED_ZIP_DAYS - 1) * DAY))).toBe(0);
    expect(catalog.dropPulledZips(new Date(pulledAt + (PULLED_ZIP_DAYS + 1) * DAY))).toBe(0);
    expect(existsSync(zipFile)).toBe(true);
    expect(existsSync(picture)).toBe(true);
    expect(catalog.adminModules()[0]!.versions[0]).toMatchObject({ status: "pulled", zipKept: true });

    // The report is closed: now it goes, with the picture only it used.
    catalog.dismissReport(hash);
    expect(catalog.dropPulledZips(new Date(pulledAt + (PULLED_ZIP_DAYS + 1) * DAY))).toBe(1);
    expect(existsSync(zipFile)).toBe(false);
    expect(existsSync(picture)).toBe(false);
    expect(existsSync(path.join(dir, "pictures", `${sha256Hex(shared.data)}.png`))).toBe(true);
    expect(catalog.adminModules()[0]!.versions[0]).toMatchObject({ status: "pulled", zipKept: false });
    expect(catalog.zipBytes(hash)).toBeNull();
    expect(catalog.dropPulledZips(new Date(pulledAt + 40 * DAY))).toBe(0);
  });

  it("deletes old pulled zips of a module when a new version of it prunes", () => {
    const { catalog, zips, sha, file } = storeWith(["1.0.0", "1.1.0", "1.2.0"]);
    catalog.pull(sha(zips[2]!), null, new Date("2026-10-01T00:00:00Z"));
    catalog.prune("wellbrained.timer", 3, new Date("2026-12-03T00:00:00Z"));
    expect(existsSync(file(zips[2]!))).toBe(false);
  });

  it("marks a zip removed only once its file is really gone", () => {
    const { catalog, zips, sha, file } = storeWith(["1.0.0", "1.1.0"]);
    catalog.pull(sha(zips[1]!), null, new Date("2026-10-01T00:00:00Z"));
    rmSync(file(zips[1]!));
    // Gone already (deleted by hand): marked, nothing else to do.
    expect(catalog.dropPulledZips(new Date("2026-12-03T00:00:00Z"))).toBe(1);
    expect(catalog.adminModules()[0]!.versions[0]).toMatchObject({ zipKept: false });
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
    // Only a person could tell whether this is an address.
    expect(pullReason("Broke in Modul.App mode")).toEqual({ refused: "reason-unclear" });
    expect(pullReason("Had porn in it by mistake")).toEqual({ refused: "reason-words" });
  });
});

function setup() {
  const store = new AccountStore(":memory:");
  const dir = mkdtempSync(path.join(tmpdir(), "tavora-pull-"));
  const catalog = new CatalogStore(dir);
  const clock = { now: Date.parse("2026-12-03T12:00:00Z") };
  const inbox = createTestInbox();
  const app = createApp({
    db,
    catalog,
    rateLimiter: roomy(),
    publishRateLimiter: roomy(),
    scanner: cleanScanner,
    catalogueKey: catalogPublicKey(catalogue),
    accounts: { store, mailer: inbox, now: () => clock.now, prefixRateLimiter: roomy() },
  });
  /** An account, signed in, with a linked key unless `key` is null. */
  const developer = (email: string, key: KeyObject | null = generateKeyPairSync("ed25519").privateKey) => {
    const account = store.createAccount({ email }, clock.now);
    catalog.trustAccount(account.id, new Date(clock.now));
    if (key) store.linkKey(account.id, fingerprintOf(key), rawKey(key).toString("base64"), clock.now);
    const { token } = store.createSession(account.id, "windows", clock.now);
    return { key: key!, accountId: account.id, token };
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
  /** A developer with two listed versions of wellbrained.timer, and a publish token. */
  const published = async () => {
    const dev = developer("dev@example.com");
    const first = moduleZip(dev.key, "1.0.0");
    const second = moduleZip(dev.key, "1.1.0");
    await send(dev.key, first, dev.token);
    await send(dev.key, second, dev.token);
    const ci = store.createPublishToken(dev.accountId, "GitHub Actions", clock.now)!.token;
    inbox.clear();
    return { ...dev, first, second, ci };
  };
  const pull = (sha256: string, auth: string | null, options: { body?: string; signWith?: KeyObject; signature?: string; language?: string } = {}) =>
    app.request(`http://tavora.test/v1/catalog/versions/${sha256}/pull`, {
      method: "POST",
      headers: {
        ...(auth ? { authorization: `Bearer ${auth}` } : {}),
        ...(options.body === undefined ? {} : { "content-type": "application/json" }),
        ...(options.language ? { "accept-language": options.language } : {}),
        ...(options.signWith ? { "x-tavora-signature": pullSignature(options.signWith, sha256) } : {}),
        ...(options.signature ? { "x-tavora-signature": options.signature } : {}),
      },
      ...(options.body === undefined ? {} : { body: options.body }),
    });
  const answer = async (response: Response) => ({ http: response.status, ...((await response.json()) as Record<string, unknown>) });
  const setList = (kind: "blocks" | "revocations" | "successions", entries: unknown) =>
    catalog.setList(kind, Buffer.from(signCatalogList(nextCatalogList(kind, entries, null, new Date(clock.now)), catalogue)));
  return { store, catalog, clock, inbox, app, developer, send, published, pull, answer, setList };
}

describe("POST /v1/catalog/versions/:sha256/pull", () => {
  it("pulls a listed version signed in from Tavora, tells the account, and the catalog serves the one before", async () => {
    const { app, catalog, inbox, published, pull, answer } = setup();
    const { token, first, second } = await published();

    expect(await answer(await pull(sha256Hex(second), token, { body: JSON.stringify({ reason: " Breaks saving " }) }))).toEqual({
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

  it("needs the module's key to sign a pull with a publish token, so a leaked token alone rolls nothing back", async () => {
    const { catalog, inbox, store, clock, published, pull, answer } = setup();
    const { key, ci, second, accountId } = await published();
    const hash = sha256Hex(second);
    expect(await answer(await pull(hash, ci))).toMatchObject({ http: 403, reason: "bad-signature" });
    // Another key, even one linked to the same account, doesn't hold this module.
    const other = generateKeyPairSync("ed25519").privateKey;
    store.linkKey(accountId, fingerprintOf(other), rawKey(other).toString("base64"), clock.now);
    expect(await answer(await pull(hash, ci, { signWith: other }))).toMatchObject({ http: 403, reason: "bad-signature" });
    // The right key over another hash.
    expect(await answer(await pull(hash, ci, { signature: pullSignature(key, "c".repeat(64)) }))).toMatchObject({ http: 403, reason: "bad-signature" });
    expect(catalog.index()[0]!.version).toBe("1.1.0");

    expect(await answer(await pull(hash, ci, { signWith: key, language: "de-DE" }))).toMatchObject({ http: 200, status: "pulled", current: "1.0.0" });
    expect(inbox.mails()[0]!.subject).toBe("Timer 1.1.0 wurde zurückgenommen");
    expect(inbox.mails()[0]!.text).toContain("„GitHub Actions“");
  });

  it("refuses a token pull signed with a revoked key", async () => {
    const { published, pull, answer, setList } = setup();
    const { key, ci, second } = await published();
    setList("revocations", [{ fingerprint: fingerprintOf(key), revoked: "2026-12-03T12:00:00Z", allow: [] }]);
    expect(await answer(await pull(sha256Hex(second), ci, { signWith: key }))).toMatchObject({ http: 403, reason: "bad-signature" });
  });

  it("follows the key, not the upload: an account that holds the module may pull, one that only uploaded may not", async () => {
    const { store, clock, catalog, developer, published, pull, answer } = setup();
    const { key, token, accountId, second } = await published();
    const other = developer("other@example.com");
    expect(await answer(await pull(sha256Hex(second), other.token))).toMatchObject({ http: 404, reason: "not-found" });

    // The key moves to another account: that account holds the module now, the uploader no longer does.
    const taker = developer("taker@example.com", null);
    expect(store.unlinkKey(accountId, fingerprintOf(key))).toBe(true);
    expect(store.linkKey(taker.accountId, fingerprintOf(key), rawKey(key).toString("base64"), clock.now)).toBe("ok");
    expect(await answer(await pull(sha256Hex(second), token))).toMatchObject({ http: 404, reason: "not-found" });
    expect(await answer(await pull(sha256Hex(second), taker.token))).toMatchObject({ http: 200, current: "1.0.0" });
    expect(catalog.index()[0]!.version).toBe("1.0.0");
  });

  it("lets a successor key's account pull, by the signed succession", async () => {
    const { store, clock, catalog, published, pull, answer, setList } = setup();
    const { key, accountId, token, second } = await published();
    const successor = generateKeyPairSync("ed25519").privateKey;
    store.unlinkKey(accountId, fingerprintOf(key));
    store.linkKey(accountId, fingerprintOf(successor), rawKey(successor).toString("base64"), clock.now);
    expect(await answer(await pull(sha256Hex(second), token))).toMatchObject({ http: 404 });
    setList("successions", [{ old: fingerprintOf(key), new: fingerprintOf(successor), account: accountId }]);
    expect(await answer(await pull(sha256Hex(second), token))).toMatchObject({ http: 200 });
    expect(catalog.index()[0]!.version).toBe("1.0.0");
  });

  it("refuses a banned or suspended account", async () => {
    for (const stop of ["ban", "suspend"] as const) {
      const { store, clock, catalog, published, pull } = setup();
      const { key, token, ci, accountId, second } = await published();
      if (stop === "ban") store.ban(accountId, "spam", null, [], clock.now);
      else store.suspend(accountId, "spam", null, clock.now);
      for (const auth of [token, ci]) {
        const response = await pull(sha256Hex(second), auth, { signWith: key });
        expect([401, 403]).toContain(response.status);
      }
      expect(catalog.index()[0]?.version ?? null).not.toBe("1.0.0");
    }
  });

  it("refuses when the version served next is blocked or its key revoked for it", async () => {
    const blocked = setup();
    const a = await blocked.published();
    blocked.setList("blocks", [{ sha256: sha256Hex(a.first), reason: "It can do harm." }]);
    expect(await blocked.answer(await blocked.pull(sha256Hex(a.second), a.token))).toMatchObject({ http: 409, reason: "last-version" });

    // A block that names what the signature covers holds too.
    const bySigned = setup();
    const b = await bySigned.published();
    bySigned.setList("blocks", [{ sha256: bySigned.catalog.versionBySha(sha256Hex(b.first))!.signedSha256!, reason: "It can do harm." }]);
    expect(await bySigned.answer(await bySigned.pull(sha256Hex(b.second), b.token))).toMatchObject({ http: 409, reason: "last-version" });

    // The key is revoked and 1.0.0 isn't among the zips it may still bring.
    const revoked = setup();
    const c = await revoked.published();
    revoked.setList("revocations", [{ fingerprint: fingerprintOf(c.key), revoked: "2026-12-03T12:00:00Z", allow: [sha256Hex(c.second)] }]);
    expect(await revoked.answer(await revoked.pull(sha256Hex(c.second), c.token))).toMatchObject({ http: 409, reason: "last-version" });
    // Allowed by the revocation: it still runs, so the pull goes through.
    revoked.setList("revocations", [{ fingerprint: fingerprintOf(c.key), revoked: "2026-12-03T12:00:00Z", allow: [sha256Hex(c.first), sha256Hex(c.second)] }]);
    expect(await revoked.answer(await revoked.pull(sha256Hex(c.second), c.token))).toMatchObject({ http: 200, current: "1.0.0" });
  });

  it("refuses when the version served next has lost its zip", async () => {
    const { catalog, published, pull, answer } = setup();
    const { token, second } = await published();
    catalog.prune("wellbrained.timer", 1);
    expect(await answer(await pull(sha256Hex(second), token))).toMatchObject({ http: 409, reason: "last-version" });
  });

  it("keeps an unsent notice for an account without an email address", async () => {
    const { store, catalog, clock, send, pull } = setup();
    const discord = store.createAccount({ discord: { id: "123456789012345678", name: "dev" } }, clock.now);
    const discordKey = generateKeyPairSync("ed25519").privateKey;
    catalog.trustAccount(discord.id, new Date(clock.now));
    store.linkKey(discord.id, fingerprintOf(discordKey), rawKey(discordKey).toString("base64"), clock.now);
    const session = store.createSession(discord.id, "windows", clock.now).token;
    await send(discordKey, moduleZip(discordKey, "1.0.0", "other.clock"), session);
    const newer = moduleZip(discordKey, "1.1.0", "other.clock");
    await send(discordKey, newer, session);
    expect((await pull(sha256Hex(newer), session)).status).toBe(200);
    expect(store.unsentNotices(discord.id, clock.now).filter((notice) => notice.kind === "pulled")).toMatchObject([{ id: "other.clock", version: "1.1.0" }]);
  });

  it("refuses without a sign-in, an unknown hash, the last version and a waiting one", async () => {
    const { catalog, inbox, developer, send, pull, answer } = setup();
    const { key, token, accountId } = developer("dev@example.com");
    const first = moduleZip(key, "1.0.0");
    await send(key, first, token);
    inbox.clear();

    expect(await answer(await pull(sha256Hex(first), null))).toMatchObject({ http: 401, reason: "sign-in-needed" });
    expect(await answer(await pull("nothex", token))).toMatchObject({ http: 404, reason: "not-found" });
    expect(await answer(await pull("e".repeat(64), token))).toMatchObject({ http: 404, reason: "not-found" });
    expect(await answer(await pull(sha256Hex(first), token))).toMatchObject({ http: 409, reason: "last-version" });

    const waiting = moduleZip(key, "1.1.0");
    catalog.add(waiting, new Date(), accountId, checkCatalogZip(waiting), undefined, WAITS);
    expect(await answer(await pull(sha256Hex(waiting), token))).toMatchObject({ http: 409, reason: "still-waiting" });
    expect(catalog.index()[0]!.version).toBe("1.0.0");
    expect(inbox.mails()).toEqual([]);
  });

  it("refuses a pulled version a second time and a taken-down module", async () => {
    const { catalog, published, send, pull, answer } = setup();
    const { key, token } = await published();
    const third = moduleZip(key, "1.2.0");
    await send(key, third, token);
    expect((await pull(sha256Hex(third), token)).status).toBe(200);
    expect(await answer(await pull(sha256Hex(third), token))).toMatchObject({ http: 409, reason: "already-pulled" });
    catalog.setListed("wellbrained.timer", false);
    expect(await answer(await pull(sha256Hex(moduleZip(key, "1.1.0")), token))).toMatchObject({ http: 409, reason: "taken-down" });
  });

  it("refuses a reason with links, words that aren't allowed, HTML or too many characters, and a body that isn't one", async () => {
    const { catalog, published, pull, answer } = setup();
    const { token, second } = await published();
    const hash = sha256Hex(second);
    const withReason = (reason: string) => pull(hash, token, { body: JSON.stringify({ reason }) });
    expect(await answer(await withReason("Get the fix at www.example.com"))).toMatchObject({ http: 400, reason: "reason-link" });
    expect(await answer(await withReason("Broke in Modul.App mode"))).toMatchObject({ http: 400, reason: "reason-unclear" });
    expect(await answer(await withReason("nsfw by mistake"))).toMatchObject({ http: 400, reason: "reason-words" });
    expect(await answer(await withReason("<script>x</script>"))).toMatchObject({ http: 400, reason: "bad-reason" });
    expect(await answer(await withReason("a".repeat(201)))).toMatchObject({ http: 400, reason: "bad-reason" });
    expect(await answer(await withReason("a".repeat(5000)))).toMatchObject({ http: 413, reason: "bad-reason" });
    expect(await answer(await pull(hash, token, { body: "not json" }))).toMatchObject({ http: 400, reason: "bad-request" });
    expect(await answer(await pull(hash, token, { body: "[]" }))).toMatchObject({ http: 400, reason: "bad-request" });
    expect(catalog.index()[0]!.version).toBe("1.1.0");
    expect((await pull(hash, token, { body: "{}" })).status).toBe(200);
  });

  it("keeps a report on a pulled version, and takes new ones from players who still run it", async () => {
    const { catalog, published, pull, app } = setup();
    const { key, token, second } = await published();
    const owner = fingerprintOf(key);
    expect(catalog.report({ id: "wellbrained.timer", owner, sha256: sha256Hex(second) })).toBe(true);
    expect((await pull(sha256Hex(second), token)).status).toBe(200);
    expect(catalog.reports()).toMatchObject([{ sha256: sha256Hex(second), version: "1.1.0", count: 1 }]);
    expect(catalog.report({ id: "wellbrained.timer", owner, sha256: sha256Hex(second) })).toBe(true);
    expect(catalog.reports()).toMatchObject([{ count: 2 }]);
    expect(catalog.zipBytes(sha256Hex(second))).toEqual(second);
    expect((await app.request("http://tavora.test/v1/catalog/modules/wellbrained.timer")).status).toBe(200);
  });
});
