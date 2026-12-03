import { createHash, generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fingerprint, readZip, signedHash, signFiles, writeZip, type ZipFile } from "@tavora/pack";
import { describe, expect, it } from "vitest";
import { CatalogClient, type CatalogEntry, type CatalogVersion } from "./catalog-client";
import { asksNothing, CatalogUpdater, findLower, findNeedsNewer, findUpdates, newAsks, notesSince, takenBack, type CatalogInstalled } from "./catalog-updates";
import { checkZipData, installZipData, readOwnerRecords } from "./installer";
import type { InstalledModule } from "./registry";
import type { SafetyCheck } from "./safety-lists";

const TAVORA = "0.18.4";
const ID = "wellbrained.tracker";

function zipOf(version: string, key: KeyObject, network: string[] = [], page = `<p>${version}</p>`): Buffer {
  const files: ZipFile[] = [
    {
      name: "tavora.module.json",
      data: Buffer.from(JSON.stringify({ id: ID, name: "Tracker", version, apiVersion: "1", entry: "dist/index.html", games: [], viewport: { minWidth: 100, minHeight: 100 }, permissions: { network } })),
    },
    { name: "dist/index.html", data: Buffer.from(page) },
  ];
  return writeZip([...files, signFiles(files, key)]);
}

function listing(version: string, zip: Buffer, owner: string, fields: Partial<CatalogEntry> = {}): CatalogEntry {
  return {
    id: ID,
    name: "Tracker",
    description: null,
    version,
    minTavora: null,
    games: [],
    gameInfo: [],
    personalWorkspaces: true,
    permissions: { network: [], connectors: [], folders: [] },
    owner,
    publisher: null,
    size: zip.length,
    installs: 0,
    publishedAt: "",
    zip: { sha256: createHash("sha256").update(zip).digest("hex"), size: zip.length },
    notes: [],
    homepage: null,
    support: null,
    shots: [],
    translations: {},
    rating: null,
    icon: null,
    ...fields,
  };
}

/** A user with Tracker 1.0.0 installed from the catalog, and an updater over a fake catalog. */
async function setup(key: KeyObject, network: string[] = [], safety?: SafetyCheck) {
  const userData = await realpath(await mkdtemp(path.join(tmpdir(), "tavora-updates-")));
  const userModules = path.join(userData, "modules");
  await mkdir(userModules);
  const modules = new Map<string, InstalledModule>();
  const options = () => ({ userData, userModules, modules, tavoraVersion: TAVORA, ...(safety ? { safety } : {}) });
  const load = (installed: { manifest: InstalledModule["manifest"]; owner: string }) =>
    modules.set(ID, { manifest: installed.manifest, root: path.join(userModules, ID), provenance: "local", owner: installed.owner });
  load(await installZipData(zipOf("1.0.0", key, network), { ...options(), catalog: true }));

  const catalog: { index: CatalogEntry[]; zips: Map<string, Buffer>; versions: CatalogVersion[]; downloads: string[]; offline: boolean; noDownloads: boolean; beforeDownload?: () => Promise<void>; noDetails?: boolean } = { index: [], zips: new Map(), versions: [], downloads: [], offline: false, noDownloads: false };
  const counts = { installs: 0, details: 0 };
  // Holds an install while a test does something meanwhile.
  const gate: { install?: () => Promise<void> } = {};
  const publish = (entry: CatalogEntry, zip: Buffer) => {
    catalog.index = [entry];
    catalog.zips.set(entry.zip.sha256, zip);
  };
  // The user's setting "Update modules automatically"; on here, so most tests see updates install.
  const auto = { on: true };
  // Keep this version, for the module.
  const keep = { on: false };
  const updater = new CatalogUpdater({
    autoInstall: () => auto.on,
    kept: () => keep.on,
    client: {
      index: async () => (catalog.offline ? null : catalog.index),
      details: async () => {
        counts.details++;
        if (catalog.noDetails) throw new Error("connection lost");
        return { entry: catalog.index[0]!, versions: catalog.versions, readme: null };
      },
      download: async (zip) => {
        await catalog.beforeDownload?.();
        if (catalog.noDownloads) throw new Error("connection lost");
        catalog.downloads.push(zip.sha256);
        return catalog.zips.get(zip.sha256)!;
      },
    },
    installed: (): CatalogInstalled[] =>
      [...modules.values()].map((module) => ({ id: module.manifest.id, owner: module.owner, version: module.manifest.version, asks: { network: module.manifest.permissions.network, connectors: [], folders: [] } })),
    tavoraVersion: TAVORA,
    ...(safety ? { firstKey: (fingerprint: string) => safety.firstKey(fingerprint) } : {}),
    check: (zip, expect, back) => checkZipData(zip, { ...options(), expect, ...(back ? { back } : {}) }),
    install: async (zip, expect, back) => {
      counts.installs++;
      await gate.install?.();
      const installed = await installZipData(zip, { ...options(), expect, catalog: true, ...(back ? { back } : {}) });
      load(installed);
      return installed;
    },
  });
  const page = () => readFile(path.join(userModules, ID, "dist", "index.html"), "utf8");
  return { userData, userModules, modules, updater, publish, catalog, page, auto, keep, counts, gate };
}

describe("findUpdates", () => {
  const owner = "0123456789abcdef0123456789abcdef";
  const installed: CatalogInstalled[] = [{ id: ID, owner, version: "1.0.0", asks: { network: [], connectors: [], folders: [] } }];
  const at = (version: string, fields: Partial<CatalogEntry> = {}) => listing(version, Buffer.from("zip"), owner, fields);

  it("takes only a newer version from the same owner", () => {
    expect(findUpdates([at("1.1.0")], installed, TAVORA).map((entry) => entry.version)).toEqual(["1.1.0"]);
    expect(findUpdates([at("1.0.0")], installed, TAVORA)).toEqual([]);
    expect(findUpdates([at("0.9.0")], installed, TAVORA)).toEqual([]);
    expect(findUpdates([at("1.0.0-beta.1")], installed, TAVORA)).toEqual([]);
    expect(findUpdates([at("2.0.0", { owner: "f".repeat(32) })], installed, TAVORA)).toEqual([]);
  });

  it("treats a pre-release Tavora like its release for minTavora, as loading a module does", () => {
    expect(findUpdates([at("1.1.0", { minTavora: "0.20.5" })], installed, "0.20.5-beta.1").map((entry) => entry.version)).toEqual(["1.1.0"]);
    expect(findUpdates([at("1.1.0", { minTavora: "0.20.6" })], installed, "0.20.5-beta.1")).toEqual([]);
  });

  it("leaves out a version this Tavora cannot run, and modules that are not installed from the catalog", () => {
    expect(findUpdates([at("1.1.0", { minTavora: "0.19.0" })], installed, TAVORA)).toEqual([]);
    expect(findUpdates([at("1.1.0", { id: "wellbrained.other" })], installed, TAVORA)).toEqual([]);
  });

  it("finds the versions this Tavora cannot run on their own, with the same owner and version rules", () => {
    expect(findNeedsNewer([at("1.1.0", { minTavora: "0.19.0" })], installed, TAVORA).map((entry) => entry.version)).toEqual(["1.1.0"]);
    // Runnable, not newer, someone else's, or not installed: none of them is "needs a newer Tavora".
    expect(findNeedsNewer([at("1.1.0", { minTavora: "0.18.4" })], installed, TAVORA)).toEqual([]);
    expect(findNeedsNewer([at("1.1.0")], installed, TAVORA)).toEqual([]);
    expect(findNeedsNewer([at("1.0.0", { minTavora: "0.19.0" })], installed, TAVORA)).toEqual([]);
    expect(findNeedsNewer([at("1.1.0", { minTavora: "0.19.0", owner: "f".repeat(32) })], installed, TAVORA)).toEqual([]);
    expect(findNeedsNewer([at("1.1.0", { minTavora: "0.19.0", id: "wellbrained.other" })], installed, TAVORA)).toEqual([]);
    expect(findNeedsNewer([at("1.1.0", { minTavora: "0.20.6" })], installed, "0.20.5-beta.1").map((entry) => entry.version)).toEqual(["1.1.0"]);
  });

  it("never lists the same listing as an update and as needing a newer Tavora", () => {
    for (const minTavora of [null, "0.18.4", "0.18.5", "0.19.0"]) {
      const index = [at("1.1.0", { minTavora })];
      expect(findUpdates(index, installed, TAVORA).length + findNeedsNewer(index, installed, TAVORA).length).toBe(1);
    }
  });
});

describe("newAsks", () => {
  it("is what the update asks for that the installed version did not", () => {
    expect(newAsks({ network: ["a.example.com"], connectors: [], folders: [] }, { network: ["a.example.com", "b.example.com"], connectors: ["discord"], folders: [] })).toEqual({
      network: ["b.example.com"],
      connectors: ["discord"],
      folders: [],
    });
    expect(newAsks({ network: ["a.example.com"], connectors: ["discord"], folders: [] }, { network: [] })).toEqual({ network: [], connectors: [], folders: [] });
    // A connector asked for on request waits until the module needs it.
    expect(newAsks({ network: [], connectors: [], folders: [] }, { network: [], connectors: ["stream-overlay"], onRequest: ["stream-overlay"] })).toEqual({ network: [], connectors: [], folders: [] });
  });

  it("asks to run while the game runs only when the update newly brings it, so it waits for the user", () => {
    const none = { network: [], connectors: [], folders: [] };
    const brings = newAsks(none, { network: [] }, true);
    expect(brings).toEqual({ ...none, withGame: true });
    expect(asksNothing(brings)).toBe(false);
    expect(newAsks({ ...none, withGame: true }, { network: [] }, true)).toEqual(none);
    expect(newAsks({ ...none, withGame: true }, { network: [] }, false)).toEqual(none);
  });

  it("asks again when the update runs with a game the installed version wasn't made for", () => {
    const none = { network: [], connectors: [], folders: [] };
    const asked = { ...none, withGame: true };
    expect(newAsks(asked, { network: [] }, true, { before: ["9-kings"], after: ["9-kings", "9-kings-2"] })).toEqual(asked);
    // Fewer games, or the same ones, ask nothing new.
    expect(newAsks(asked, { network: [] }, true, { before: ["9-kings", "9-kings-2"], after: ["9-kings"] })).toEqual(none);
    expect(newAsks(asked, { network: [] }, true, { before: ["9-kings"], after: ["9-kings"] })).toEqual(none);
    // Without withGame a new game asks nothing for it.
    expect(newAsks(none, { network: [] }, false, { before: ["9-kings"], after: ["other"] })).toEqual(none);
  });
});

describe("newAsks for organizing files", () => {
  const none = { network: [], connectors: [], folders: [] };
  const folders = [{ path: "Documents/StarCraft II", read: ["sc2replay"] }];
  const reads = { ...none, folders: ["Documents/StarCraft II|sc2replay|"] };
  const organize = [{ path: "Documents/StarCraft II", types: ["sc2replay"] }];

  it("asks when a version brings it, also where the installed one reads that folder, so it never installs by itself", () => {
    const asks = newAsks(reads, { network: [], folders, organize });
    expect(asks).toEqual({ ...none, organize: ["Documents/StarCraft II|sc2replay"] });
    expect(asksNothing(asks)).toBe(false);
  });

  it("asks nothing when the installed version asks for the same, or the new one no longer does", () => {
    const before = { ...reads, organize: ["Documents/StarCraft II|sc2replay"] };
    expect(asksNothing(newAsks(before, { network: [], folders, organize }))).toBe(true);
    expect(asksNothing(newAsks(before, { network: [], folders }))).toBe(true);
    expect(newAsks({ ...reads, organize: ["Documents/Other|sc2replay"] }, { network: [], folders, organize }).organize).toEqual(["Documents/StarCraft II|sc2replay"]);
  });
});

describe("notesSince", () => {
  const versions: CatalogVersion[] = [
    { version: "1.3.0", publishedAt: "2026-10-18T10:00:00.000Z", notes: ["Three."] },
    { version: "1.2.0", publishedAt: "", notes: ["Two."] },
    { version: "1.1.0", publishedAt: "", notes: [] },
    { version: "1.0.0", publishedAt: "", notes: ["One."] },
  ];

  it("lists the versions after the installed one up to the update, newest first", () => {
    expect(notesSince(versions, "1.0.0", "1.2.0", [])).toEqual([{ version: "1.2.0", notes: ["Two."] }]);
    expect(notesSince(versions, "1.0.0", "1.3.0", []).map((note) => note.version)).toEqual(["1.3.0", "1.2.0"]);
    expect(notesSince(versions, "1.0.0", "1.3.0", [])[0]?.date).toBe("2026-10-18");
  });

  it("falls back to the listing's notes without a version list", () => {
    expect(notesSince([], "1.0.0", "1.3.0", ["Three."])).toEqual([{ version: "1.3.0", notes: ["Three."] }]);
    expect(notesSince([], "1.0.0", "1.3.0", [])).toEqual([]);
  });

  it("leaves out a version its developer took back: it never comes", () => {
    const withPulled: CatalogVersion[] = [{ version: "1.4.0", publishedAt: "", notes: ["Four."] }, { version: "1.3.0", publishedAt: "", notes: ["Three."], pulled: true, reason: "Crashes on start" }, ...versions.slice(1)];
    expect(notesSince(withPulled, "1.0.0", "1.4.0", []).map((note) => note.version)).toEqual(["1.4.0", "1.2.0"]);
  });
});

describe("a taken-back version", () => {
  const owner = "0123456789abcdef0123456789abcdef";
  const installed: CatalogInstalled[] = [{ id: ID, owner, version: "1.3.0", asks: { network: [], connectors: [], folders: [] } }];
  const at = (version: string, fields: Partial<CatalogEntry> = {}) => listing(version, Buffer.from("zip"), owner, fields);

  it("findLower takes a lower listing of the same owner, never Tavora's own", () => {
    expect(findLower([at("1.2.1")], installed, TAVORA).map((entry) => entry.version)).toEqual(["1.2.1"]);
    expect(findLower([at("1.3.0")], installed, TAVORA)).toEqual([]);
    expect(findLower([at("1.4.0")], installed, TAVORA)).toEqual([]);
    expect(findLower([at("1.2.1", { owner: "f".repeat(32) })], installed, TAVORA)).toEqual([]);
    expect(findLower([at("1.2.1", { minTavora: "9.0.0" })], installed, TAVORA)).toEqual([]);
    expect(findLower([at("1.2.1")], [{ ...installed[0]!, official: true }], TAVORA)).toEqual([]);
  });

  it("is told only by the module page: the installed version marked taken back, the served one not", () => {
    const listed = { version: "1.2.1", publishedAt: "", notes: [] };
    expect(takenBack([{ version: "1.3.0", publishedAt: "", notes: [], pulled: true, reason: "Crashes on start" }, listed], "1.3.0", "1.2.1")).toBe("Crashes on start");
    expect(takenBack([{ version: "1.3.0", publishedAt: "", notes: [], pulled: true }, listed], "1.3.0", "1.2.1")).toBe("");
    // An older service marks nothing; nor does a page where the served version is missing or taken back too.
    expect(takenBack([{ version: "1.3.0", publishedAt: "", notes: [] }, listed], "1.3.0", "1.2.1")).toBeNull();
    expect(takenBack([{ version: "1.3.0", publishedAt: "", notes: [], pulled: true }], "1.3.0", "1.2.1")).toBeNull();
    expect(takenBack([{ version: "1.3.0", publishedAt: "", notes: [], pulled: true }, { ...listed, pulled: true }], "1.3.0", "1.2.1")).toBeNull();
  });
});

describe("CatalogUpdater", () => {
  it("tells a version that needs a newer Tavora, downloads and installs nothing, and does not count it as waiting", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, catalog, page, counts } = await setup(key);
    const zip = zipOf("1.1.0", key);
    publish(listing("1.1.0", zip, fingerprint(key), { minTavora: "0.19.0" }), zip);
    const outcome = await updater.check();
    expect(outcome).toEqual({ updated: [], waiting: [] });
    expect(updater.needsNewer(ID)).toEqual({ version: "1.1.0", needs: "0.19.0" });
    expect(updater.pending(ID)).toBeUndefined();
    expect(catalog.downloads).toEqual([]);
    expect(counts.installs).toBe(0);
    expect(await page()).toBe("<p>1.0.0</p>");
  });

  it("forgets it once Tavora is new enough, the listing goes, or the module is forgotten", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, catalog } = await setup(key);
    const zip = zipOf("1.1.0", key);
    publish(listing("1.1.0", zip, fingerprint(key), { minTavora: "0.19.0" }), zip);
    await updater.check();
    expect(updater.needsNewer(ID)).toBeDefined();

    // Offline: nothing is known, so what was told stays.
    catalog.offline = true;
    expect((await updater.check()).unreachable).toBe(true);
    expect(updater.needsNewer(ID)).toBeDefined();

    // The listing no longer asks for a newer Tavora: it is an update now, not a notice.
    catalog.offline = false;
    publish(listing("1.1.0", zip, fingerprint(key), { minTavora: "0.18.0" }), zip);
    const outcome = await updater.check();
    expect(updater.needsNewer(ID)).toBeUndefined();
    expect(outcome.updated.map((item) => item.manifest.version)).toEqual(["1.1.0"]);

    publish(listing("1.2.0", zip, fingerprint(key), { minTavora: "0.19.0" }), zip);
    await updater.check();
    expect(updater.needsNewer(ID)).toEqual({ version: "1.2.0", needs: "0.19.0" });
    updater.forget(ID);
    expect(updater.needsNewer(ID)).toBeUndefined();
  });

  it("installs an update that asks for nothing new at once, and keeps it a catalog module (C3)", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { userData, updater, publish, page } = await setup(key, ["api.example.com"]);
    const zip = zipOf("1.1.0", key, ["api.example.com"]);
    publish(listing("1.1.0", zip, fingerprint(key)), zip);
    const outcome = await updater.check();
    expect(outcome.updated.map((item) => item.manifest.version)).toEqual(["1.1.0"]);
    expect(outcome.waiting).toEqual([]);
    expect(await page()).toBe("<p>1.1.0</p>");
    expect((await readOwnerRecords(userData))[ID]).toEqual({ id: ID, owner: fingerprint(key), sha256: createHash("sha256").update(zip).digest("hex"), signedSha256: signedHash(readZip(zip)), catalog: true });
  });

  it("only finds an update that asks for nothing new while the setting is off, and installs it once the setting is on", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, catalog, page, auto } = await setup(key, ["api.example.com"]);
    const zip = zipOf("1.1.0", key, ["api.example.com"]);
    publish(listing("1.1.0", zip, fingerprint(key), { notes: ["Faster."] }), zip);
    catalog.versions = [{ version: "1.1.0", publishedAt: "", notes: ["Faster."] }];
    auto.on = false;

    const outcome = await updater.check();
    expect(outcome.updated).toEqual([]);
    expect(outcome.waiting.map(({ version, from, asks, notes }) => ({ version, from, asks, notes }))).toEqual([
      { version: "1.1.0", from: "1.0.0", asks: { network: [], connectors: [], folders: [] }, notes: [{ version: "1.1.0", notes: ["Faster."] }] },
    ]);
    expect(await page()).toBe("<p>1.0.0</p>");
    expect(catalog.downloads).toHaveLength(1);

    // Turned on: the update that was found installs from the zip already checked.
    auto.on = true;
    const next = await updater.check();
    expect(next.updated.map((item) => item.manifest.version)).toEqual(["1.1.0"]);
    expect(next.waiting).toEqual([]);
    expect(catalog.downloads).toHaveLength(1);
    expect(await page()).toBe("<p>1.1.0</p>");
    expect(updater.pending(ID)).toBeUndefined();
  });

  it("applies a waiting update that asks for nothing new when the user presses Update", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, page, auto } = await setup(key);
    auto.on = false;
    const zip = zipOf("1.1.0", key);
    publish(listing("1.1.0", zip, fingerprint(key)), zip);
    await updater.check();
    const { installed, asks } = await updater.apply(ID, "1.1.0");
    expect(installed.manifest.version).toBe("1.1.0");
    expect(asks).toEqual({ network: [], connectors: [], folders: [] });
    expect(await page()).toBe("<p>1.1.0</p>");
  });

  it("installs a waiting update once when Update is pressed twice", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, auto, counts } = await setup(key);
    auto.on = false;
    const zip = zipOf("1.1.0", key);
    publish(listing("1.1.0", zip, fingerprint(key)), zip);
    await updater.check();
    const [first, second] = await Promise.all([updater.apply(ID, "1.1.0"), updater.apply(ID, "1.1.0")]);
    expect(second).toBe(first);
    expect(counts.installs).toBe(1);
    expect(updater.pending(ID)).toBeUndefined();
  });

  it("keeps no waiting update for a version replaced while the check ran", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, auto, catalog, modules } = await setup(key);
    auto.on = false;
    const zip = zipOf("1.1.0", key);
    publish(listing("1.1.0", zip, fingerprint(key)), zip);
    let release!: () => void;
    catalog.beforeDownload = () => new Promise<void>((resolve) => (release = resolve));
    const checking = updater.check();
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The user installs a zip by hand meanwhile.
    const module = modules.get(ID)!;
    modules.set(ID, { ...module, manifest: { ...module.manifest, version: "1.0.5" } });
    release();
    const outcome = await checking;
    expect(outcome.waiting).toEqual([]);
    expect(updater.pending(ID)).toBeUndefined();
  });

  it("keeps an update that asks for something new waiting even when the setting is on", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, page, auto } = await setup(key);
    expect(auto.on).toBe(true);
    const zip = zipOf("1.1.0", key, ["api.example.com"]);
    publish(listing("1.1.0", zip, fingerprint(key)), zip);
    const outcome = await updater.check();
    expect(outcome.updated).toEqual([]);
    expect(outcome.waiting.map((item) => item.version)).toEqual(["1.1.0"]);
    expect(await page()).toBe("<p>1.0.0</p>");
  });

  it("says so when the catalog can't be asked, or an update can't be downloaded, instead of finding nothing", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, catalog, page } = await setup(key);
    const zip = zipOf("1.1.0", key, [], "<p>1.1.0</p>");
    publish(listing("1.1.0", zip, fingerprint(key)), zip);

    catalog.offline = true;
    expect(await updater.check()).toEqual({ updated: [], waiting: [], unreachable: true });

    catalog.offline = false;
    catalog.noDownloads = true;
    expect(await updater.check()).toEqual({ updated: [], waiting: [], failed: 1 });
    expect(await page()).toBe("<p>1.0.0</p>");

    catalog.noDownloads = false;
    expect((await updater.check()).updated.map((item) => item.manifest.version)).toEqual(["1.1.0"]);
  });

  it("refuses an older, the same and another key's version, and leaves the installed one as it is (C3)", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const stranger = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, catalog, page, userModules } = await setup(key);
    const owner = fingerprint(key);

    // Listed as older or the same: not even downloaded.
    for (const version of ["0.9.0", "1.0.0"]) {
      const zip = zipOf(version, key, [], "<p>replaced</p>");
      publish(listing(version, zip, owner), zip);
      expect(await updater.check()).toEqual({ updated: [], waiting: [] });
    }
    expect(catalog.downloads).toEqual([]);

    // Listed as newer, but the zip itself is older or the same: the installer refuses it.
    for (const version of ["0.9.0", "1.0.0"]) {
      const zip = zipOf(version, key, [], "<p>replaced</p>");
      publish(listing("2.0.0", zip, owner), zip);
      expect(await updater.check()).toEqual({ updated: [], waiting: [] });
    }

    // Listed under the module's owner, but signed by another key.
    const foreign = zipOf("2.0.0", stranger, [], "<p>replaced</p>");
    publish(listing("2.0.0", foreign, owner), foreign);
    expect(await updater.check()).toEqual({ updated: [], waiting: [] });
    // Listed under another key altogether: not an update of this module.
    publish(listing("2.0.0", foreign, fingerprint(stranger)), foreign);
    expect(await updater.check()).toEqual({ updated: [], waiting: [] });

    expect(catalog.downloads).toHaveLength(3);
    expect(await page()).toBe("<p>1.0.0</p>");
    expect(await readdir(userModules)).toEqual([ID]);
  });

  it("keeps an update that asks for a new network host waiting, with nothing written, until the user says yes (C4)", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, catalog, page, modules } = await setup(key);
    const zip = zipOf("1.1.0", key, ["api.example.com"]);
    publish(listing("1.1.0", zip, fingerprint(key), { notes: ["Reads your runs from api.example.com."] }), zip);
    catalog.versions = [{ version: "1.1.0", publishedAt: "", notes: ["Reads your runs from api.example.com."] }];

    const outcome = await updater.check();
    expect(outcome.updated).toEqual([]);
    expect(outcome.waiting.map(({ version, from, asks, notes }) => ({ version, from, asks, notes }))).toEqual([
      { version: "1.1.0", from: "1.0.0", asks: { network: ["api.example.com"], connectors: [], folders: [] }, notes: [{ version: "1.1.0", notes: ["Reads your runs from api.example.com."] }] },
    ]);
    expect(await page()).toBe("<p>1.0.0</p>");
    expect(modules.get(ID)?.manifest.version).toBe("1.0.0");

    // Asked again, it is not downloaded again.
    await updater.check();
    expect(catalog.downloads).toHaveLength(1);

    // Only the version the user was shown is installed.
    await expect(updater.apply(ID, "1.2.0")).rejects.toThrow();
    const { installed, asks } = await updater.apply(ID, "1.1.0");
    expect(installed.manifest.version).toBe("1.1.0");
    expect(asks).toEqual({ network: ["api.example.com"], connectors: [], folders: [] });
    expect(await page()).toBe("<p>1.1.0</p>");
    expect(updater.pending(ID)).toBeUndefined();
  });

  it("goes through the safety lists: a blocked zip and a revoked key are refused, a successor key's update is taken (C6, C7, C14)", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const successor = generateKeyPairSync("ed25519").privateKey;
    const lists = { blockedHash: "", revokedKey: "" };
    const safety: SafetyCheck = {
      blocked: (sha256, signed) => (sha256 === lists.blockedHash || signed === lists.blockedHash ? { sha256, reason: "harmful" } : null) as ReturnType<SafetyCheck["blocked"]>,
      revoked: (fingerprintOf) => fingerprintOf === lists.revokedKey,
      firstKey: (fingerprintOf) => (fingerprintOf === fingerprint(successor) ? fingerprint(key) : fingerprintOf),
    };
    const { updater, publish, page } = await setup(key, [], safety);

    const blocked = zipOf("1.1.0", key);
    lists.blockedHash = createHash("sha256").update(blocked).digest("hex");
    publish(listing("1.1.0", blocked, fingerprint(key)), blocked);
    expect(await updater.check()).toEqual({ updated: [], waiting: [] });
    // Blocked by what its signature covers: the same files packed again, with a new zip hash, are refused too.
    lists.blockedHash = signedHash(readZip(blocked))!;
    const repacked = writeZip([...readZip(blocked)].reverse());
    publish(listing("1.1.0", repacked, fingerprint(key)), repacked);
    expect(await updater.check()).toEqual({ updated: [], waiting: [] });

    const revoked = zipOf("1.2.0", key);
    lists.revokedKey = fingerprint(key);
    publish(listing("1.2.0", revoked, fingerprint(key)), revoked);
    expect(await updater.check()).toEqual({ updated: [], waiting: [] });
    expect(await page()).toBe("<p>1.0.0</p>");

    // The account moved to a new key by a signed succession: its update keeps the module's data owner.
    const moved = zipOf("1.3.0", successor);
    publish(listing("1.3.0", moved, fingerprint(successor)), moved);
    const outcome = await updater.check();
    expect(outcome.updated.map((item) => ({ version: item.manifest.version, owner: item.owner }))).toEqual([{ version: "1.3.0", owner: fingerprint(key) }]);
    expect(await page()).toBe("<p>1.3.0</p>");
  });

  /** Tracker 1.1.0 installed, then taken back by its developer: the catalog serves 1.0.0 again. */
  async function takenBackSetup(reason?: string) {
    const key = generateKeyPairSync("ed25519").privateKey;
    const world = await setup(key);
    const newer = zipOf("1.1.0", key);
    world.publish(listing("1.1.0", newer, fingerprint(key)), newer);
    await world.updater.check();
    expect(await world.page()).toBe("<p>1.1.0</p>");
    const again = zipOf("1.0.0", key);
    world.publish(listing("1.0.0", again, fingerprint(key)), again);
    world.catalog.versions = [
      { version: "1.1.0", publishedAt: "", notes: ["Faster."], pulled: true, ...(reason ? { reason } : {}) },
      { version: "1.0.0", publishedAt: "", notes: ["First."], zip: { sha256: createHash("sha256").update(again).digest("hex"), size: again.length }, available: true },
    ];
    world.catalog.downloads.length = 0;
    return { ...world, key };
  }

  it("never installs the version the catalog serves again by itself, also with the setting on: Update does", async () => {
    const { updater, page, auto } = await takenBackSetup("Crashes on start");
    expect(auto.on).toBe(true);
    const outcome = await updater.check();
    expect(outcome.updated).toEqual([]);
    expect(outcome.waiting.map((item) => [item.version, item.back])).toEqual([["1.0.0", "taken-back"]]);
    expect((await updater.check()).updated).toEqual([]);
    expect(await page()).toBe("<p>1.1.0</p>");
    await updater.apply(ID, "1.0.0");
    expect(await page()).toBe("<p>1.0.0</p>");
    // Back on the served version, nothing more is found.
    expect(await updater.check()).toEqual({ updated: [], waiting: [] });
  });

  it("offers the version served again only when its zip is exactly the listed version", async () => {
    const { updater, page, publish, key } = await takenBackSetup("Crashes on start");
    // Listed as 1.0.0, but the zip under that hash is an even older version.
    const older = zipOf("0.9.0", key);
    publish(listing("1.0.0", older, fingerprint(key)), older);
    expect(await updater.check()).toEqual({ updated: [], waiting: [] });
    expect(updater.pending(ID)).toBeUndefined();
    expect(await page()).toBe("<p>1.1.0</p>");
  });

  it("drops the version served again once the catalog no longer serves it, or the page no longer says the installed one was taken back", async () => {
    const world = await takenBackSetup("Crashes on start");
    await world.updater.check();
    expect(world.updater.pending(ID)?.back).toBe("taken-back");
    // The page can't be read for a moment: it stays.
    world.catalog.noDetails = true;
    const sameServed = world.catalog.index[0]!;
    const again = zipOf("1.0.0", world.key, [], "<p>repacked</p>");
    world.publish(listing("1.0.0", again, fingerprint(world.key)), again);
    await world.updater.check();
    expect(world.updater.pending(ID)?.back).toBe("taken-back");
    // Readable again, the page says nothing was taken back: it goes.
    world.catalog.noDetails = false;
    world.catalog.versions = world.catalog.versions.map(({ version, publishedAt, notes }) => ({ version, publishedAt, notes }));
    await world.updater.check();
    expect(world.updater.pending(ID)).toBeUndefined();
    expect(sameServed.version).toBe("1.0.0");
    expect(await world.page()).toBe("<p>1.1.0</p>");
  });

  it("asks the module's page once per installed version and served zip, not at every check", async () => {
    const { updater, counts, keep } = await takenBackSetup("Crashes on start");
    keep.on = true;
    const before = counts.details;
    await updater.check();
    await updater.check();
    await updater.check();
    expect(counts.details - before).toBe(1);
  });

  it("with the setting off, offers it as an update with the developer's reason, which Update installs", async () => {
    const { updater, page, auto } = await takenBackSetup("Crashes on start");
    auto.on = false;
    const outcome = await updater.check();
    expect(outcome.waiting.map(({ version, from, back, reason, notes }) => ({ version, from, back, reason, notes }))).toEqual([{ version: "1.0.0", from: "1.1.0", back: "taken-back", reason: "Crashes on start", notes: [] }]);
    // Still waiting at the next check, not downloaded again.
    await updater.check();
    expect(updater.pending(ID)?.version).toBe("1.0.0");
    const { installed } = await updater.apply(ID, "1.0.0");
    expect(installed.manifest.version).toBe("1.0.0");
    expect(await page()).toBe("<p>1.0.0</p>");
  });

  it("treats a lower listing as no update while the module page doesn't say the installed version was taken back", async () => {
    const { updater, page, catalog } = await takenBackSetup();
    // An older service: no version is marked.
    catalog.versions = catalog.versions.map(({ version, publishedAt, notes }) => ({ version, publishedAt, notes }));
    expect(await updater.check()).toEqual({ updated: [], waiting: [] });
    expect(catalog.downloads).toEqual([]);
    expect(await page()).toBe("<p>1.1.0</p>");
  });

  it("refuses a lower zip the catalog serves under the installed module's name but another key signed", async () => {
    const { updater, page, publish, key } = await takenBackSetup();
    const stranger = generateKeyPairSync("ed25519").privateKey;
    const foreign = zipOf("1.0.0", stranger);
    publish(listing("1.0.0", foreign, fingerprint(key)), foreign);
    expect(await updater.check()).toEqual({ updated: [], waiting: [] });
    expect(await page()).toBe("<p>1.1.0</p>");
  });

  it("Keep this version: an update that asks for nothing new waits, also with the setting on, and Update still installs it", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, page, keep } = await setup(key);
    keep.on = true;
    const zip = zipOf("1.1.0", key);
    publish(listing("1.1.0", zip, fingerprint(key)), zip);
    const outcome = await updater.check();
    expect(outcome.updated).toEqual([]);
    expect(outcome.waiting.map((item) => item.version)).toEqual(["1.1.0"]);
    // Checked again, still kept.
    expect((await updater.check()).updated).toEqual([]);
    expect(await page()).toBe("<p>1.0.0</p>");
    await updater.apply(ID, "1.1.0");
    expect(await page()).toBe("<p>1.1.0</p>");
  });

  it("Keep this version holds back a taken-back version's fallback too", async () => {
    const { updater, page, keep } = await takenBackSetup("Crashes on start");
    keep.on = true;
    const outcome = await updater.check();
    expect(outcome.updated).toEqual([]);
    expect(outcome.waiting.map((item) => item.back)).toEqual(["taken-back"]);
    expect(await page()).toBe("<p>1.1.0</p>");
  });

  it("goes back to an older version the user picked: at once when it asks for nothing new, else it waits as chosen", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, page, modules } = await setup(key);
    const newer = zipOf("1.1.0", key);
    publish(listing("1.1.0", newer, fingerprint(key)), newer);
    await updater.check();
    const older = zipOf("1.0.0", key, [], "<p>again</p>");
    const sha256 = createHash("sha256").update(older).digest("hex");
    const base = { id: ID, signer: fingerprint(key), owner: fingerprint(key), from: "1.1.0", version: "1.0.0", notes: [], sha256, zip: older, back: "chosen" as const };
    const going = updater.goBack({ ...base, asks: { network: [], connectors: [], folders: [] } });
    expect(going).not.toBeNull();
    expect((await going!).installed.manifest.version).toBe("1.0.0");
    expect(await page()).toBe("<p>again</p>");

    // One that asks for more waits for the user's yes, and a check leaves it while the version it was found for is installed.
    modules.set(ID, { ...modules.get(ID)!, manifest: { ...modules.get(ID)!.manifest, version: "1.1.0" } });
    expect(updater.goBack({ ...base, asks: { network: ["api.example.com"], connectors: [], folders: [] } })).toBeNull();
    expect(updater.goingBack(ID)?.version).toBe("1.0.0");
    expect(updater.pending(ID)).toBeUndefined();
    await updater.check();
    expect(updater.goingBack(ID)?.version).toBe("1.0.0");
    // Cancelled, it no longer waits.
    updater.forgetGoingBack(ID);
    expect(updater.goingBack(ID)).toBeUndefined();
  });

  it("keeps an older version the user picked apart from a waiting update: neither hides the other, and a check replaces neither", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, auto } = await setup(key);
    auto.on = false;
    const newer = zipOf("1.1.0", key, ["api.example.com"]);
    publish(listing("1.1.0", newer, fingerprint(key)), newer);
    await updater.check();
    expect(updater.pending(ID)?.version).toBe("1.1.0");
    const older = zipOf("0.9.0", key, ["other.example.com"]);
    const sha256 = createHash("sha256").update(older).digest("hex");
    expect(updater.goBack({ id: ID, signer: fingerprint(key), owner: fingerprint(key), from: "1.0.0", version: "0.9.0", notes: [], sha256, zip: older, back: "chosen", asks: { network: ["other.example.com"], connectors: [], folders: [] } })).toBeNull();
    await updater.check();
    expect(updater.pending(ID)?.version).toBe("1.1.0");
    expect(updater.goingBack(ID)?.version).toBe("0.9.0");
    // A yes to the update installs the update; a yes to going back, the older version.
    expect(updater.waitingAt(ID, "1.1.0", false)?.version).toBe("1.1.0");
    expect(updater.waitingAt(ID, "0.9.0", true)?.version).toBe("0.9.0");
    expect(updater.waitingAt(ID, "1.1.0", true)).toBeUndefined();
    const { installed } = await updater.apply(ID, "0.9.0", true);
    expect(installed.manifest.version).toBe("0.9.0");
  });

  it("never joins an install that is going when the user picks an older version", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, page, gate } = await setup(key);
    const newer = zipOf("1.1.0", key);
    publish(listing("1.1.0", newer, fingerprint(key)), newer);
    let release!: () => void;
    gate.install = () => new Promise<void>((resolve) => (release = resolve));
    const checking = updater.check();
    for (let i = 0; i < 200 && !updater.busy(ID); i++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(updater.busy(ID)).toBe(true);
    const older = zipOf("0.9.0", key);
    const sha256 = createHash("sha256").update(older).digest("hex");
    await expect(updater.goBack({ id: ID, signer: fingerprint(key), owner: fingerprint(key), from: "1.0.0", version: "0.9.0", notes: [], sha256, zip: older, back: "chosen", asks: { network: [], connectors: [], folders: [] } })!).rejects.toThrow();
    delete gate.install;
    release();
    await checking;
    expect(await page()).toBe("<p>1.1.0</p>");
  });

  it("drops a waiting update once the module is gone", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { updater, publish, modules } = await setup(key);
    const zip = zipOf("1.1.0", key, ["api.example.com"]);
    publish(listing("1.1.0", zip, fingerprint(key)), zip);
    await updater.check();
    expect(updater.pending(ID)?.version).toBe("1.1.0");
    modules.clear();
    await updater.check();
    expect(updater.pending(ID)).toBeUndefined();
  });
});

describe("CatalogClient.index", () => {
  it("asks for the whole catalog without sending any module id (C11)", async () => {
    const urls: string[] = [];
    const client = new CatalogClient({
      baseUrl: "https://api.example.com",
      fetchImpl: (async (input: string | URL | Request) => {
        urls.push(String(input));
        return new Response(JSON.stringify({ modules: [] }), { status: 200, headers: { "content-type": "application/json" } });
      }) as typeof fetch,
    });
    expect(await client.index()).toEqual([]);
    expect(urls).toEqual(["https://api.example.com/v1/catalog"]);
  });

  it("gives nothing when the service has no usable answer", async () => {
    const client = new CatalogClient({ fetchImpl: (async () => new Response("busy", { status: 429 })) as typeof fetch });
    expect(await client.index()).toBeNull();
  });
});

describe("the index with nothing installed", () => {
  function bare(wantsIndex: boolean, index: CatalogEntry[] | null) {
    const asked: string[] = [];
    const read: CatalogEntry[][] = [];
    const updater = new CatalogUpdater({
      client: {
        index: async () => (asked.push("index"), index),
        details: () => Promise.reject(new Error("details was not expected")),
        download: () => Promise.reject(new Error("download was not expected")),
      },
      installed: () => [],
      tavoraVersion: TAVORA,
      check: () => Promise.reject(new Error("check was not expected")),
      install: () => Promise.reject(new Error("install was not expected")),
      wantsIndex: () => wantsIndex,
      readIndex: (got) => void read.push(got),
    });
    return { updater, asked, read };
  }

  it("is read for new modules for the user's games, and the check stays as it was", async () => {
    const listed = [listing("1.0.0", Buffer.from("zip"), "a".repeat(32))];
    const { updater, asked, read } = bare(true, listed);
    expect(await updater.check()).toEqual({ updated: [], waiting: [] });
    expect(asked).toEqual(["index"]);
    expect(read).toEqual([listed]);
  });

  it("is not read when nothing wants it, and a catalog out of reach changes nothing", async () => {
    const off = bare(false, []);
    expect(await off.updater.check()).toEqual({ updated: [], waiting: [] });
    expect(off.asked).toEqual([]);
    const unreachable = bare(true, null);
    expect(await unreachable.updater.check()).toEqual({ updated: [], waiting: [] });
    expect(unreachable.read).toEqual([]);
  });
});
