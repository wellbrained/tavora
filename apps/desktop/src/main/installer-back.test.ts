// Going back to an older version (installer.ts InstallOptions `back`): only asked for on purpose, for exactly one zip,
// over a copy installed from the catalog, with every other install check still in force.
import { createHash, generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fingerprint, readZip, signedHash, signFiles, writeZip, type ZipFile } from "@tavora/pack";
import { describe, expect, it } from "vitest";
import { checkZipData, installZipData, readOwnerRecords, type InstallOptions } from "./installer";
import type { InstalledModule } from "./registry";
import type { SafetyCheck } from "./safety-lists";

const TAVORA = "1.0.20";
const ID = "wellbrained.tracker";

function zipOf(version: string, key: KeyObject, { id = ID, minTavora }: { id?: string; minTavora?: string } = {}): Buffer {
  const files: ZipFile[] = [
    {
      name: "tavora.module.json",
      data: Buffer.from(JSON.stringify({ id, name: "Tracker", version, apiVersion: "1", entry: "dist/index.html", games: [], viewport: { minWidth: 100, minHeight: 100 }, permissions: { network: [] }, ...(minTavora ? { minTavora } : {}) })),
    },
    { name: "dist/index.html", data: Buffer.from(`<p>${version}</p>`) },
  ];
  return writeZip([...files, signFiles(files, key)]);
}

const sha = (zip: Buffer) => createHash("sha256").update(zip).digest("hex");

/** Tracker 1.3.0 installed (from the catalog unless `byHand`), and the options an install goes by. */
async function setup(key: KeyObject, { byHand = false, safety }: { byHand?: boolean; safety?: SafetyCheck } = {}) {
  const userData = await realpath(await mkdtemp(path.join(tmpdir(), "tavora-back-")));
  const userModules = path.join(userData, "modules");
  await mkdir(userModules);
  const modules = new Map<string, InstalledModule>();
  const options = (more: Partial<InstallOptions> = {}): InstallOptions => ({ userData, userModules, modules, tavoraVersion: TAVORA, ...(safety ? { safety } : {}), ...more });
  const installed = await installZipData(zipOf("1.3.0", key), options(byHand ? {} : { catalog: true }));
  modules.set(ID, { manifest: installed.manifest, root: path.join(userModules, ID), provenance: "local", owner: installed.owner });
  const page = () => readFile(path.join(userModules, ID, "dist", "index.html"), "utf8");
  return { userData, userModules, modules, options, page };
}

describe("going back to an older version", () => {
  it("is refused without the explicit flag, as any older zip is", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { options, page } = await setup(key);
    const older = zipOf("1.2.1", key);
    await expect(installZipData(older, options({ expect: { id: ID, owner: fingerprint(key) }, catalog: true }))).rejects.toMatchObject({ key: "error.installNotNewer" });
    expect(await page()).toBe("<p>1.3.0</p>");
  });

  it("installs exactly the picked zip, and keeps it a catalog module of the same owner", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { userData, options, page } = await setup(key);
    const older = zipOf("1.2.1", key);
    const installed = await installZipData(older, options({ expect: { id: ID, owner: fingerprint(key) }, catalog: true, back: sha(older) }));
    expect(installed).toMatchObject({ owner: fingerprint(key), updated: true });
    expect(installed.manifest.version).toBe("1.2.1");
    expect(await page()).toBe("<p>1.2.1</p>");
    expect((await readOwnerRecords(userData))[ID]).toEqual({ id: ID, owner: fingerprint(key), sha256: sha(older), signedSha256: signedHash(readZip(older)), catalog: true });
  });

  it("is refused for any zip but the one picked", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { options } = await setup(key);
    const older = zipOf("1.2.1", key);
    const other = zipOf("1.2.0", key);
    await expect(checkZipData(other, options({ expect: { id: ID, owner: fingerprint(key) }, back: sha(older) }))).rejects.toMatchObject({ key: "error.installRefused" });
    // Not even without a listing to hold it to.
    await expect(checkZipData(older, options({ back: sha(older) }))).rejects.toMatchObject({ key: "error.installRefused" });
  });

  it("is refused for the same or a newer version: it only goes back", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { options } = await setup(key);
    for (const version of ["1.3.0", "1.4.0"]) {
      const zip = zipOf(version, key);
      await expect(checkZipData(zip, options({ expect: { id: ID, owner: fingerprint(key) }, back: sha(zip) }))).rejects.toMatchObject({ key: "error.installRefused" });
    }
  });

  it("is refused over a zip installed by hand, a development folder and where nothing is installed", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const older = zipOf("1.2.1", key);
    const listed = { id: ID, owner: fingerprint(key) };
    const byHand = await setup(key, { byHand: true });
    await expect(checkZipData(older, byHand.options({ expect: listed, back: sha(older) }))).rejects.toMatchObject({ key: "error.installRefused" });

    const catalog = await setup(key);
    catalog.modules.set(ID, { ...catalog.modules.get(ID)!, root: path.join(catalog.userData, "projects", ID), developmentFolder: path.join(catalog.userData, "projects") });
    await expect(checkZipData(older, catalog.options({ expect: listed, back: sha(older) }))).rejects.toMatchObject({ key: "error.installTakenDevelopment" });

    catalog.modules.clear();
    await expect(checkZipData(older, catalog.options({ expect: listed, back: sha(older) }))).rejects.toMatchObject({ key: "error.installRefused" });
  });

  it("is refused for Tavora's own modules", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const { options } = await setup(key);
    const official = zipOf("1.0.0", key, { id: "tavora.clock" });
    await expect(checkZipData(official, options({ expect: { id: "tavora.clock", owner: fingerprint(key) }, back: sha(official) }))).rejects.toMatchObject({ key: "error.installRefused" });
  });

  it("checks the signature: another key's zip, even of an older version, is refused", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const stranger = generateKeyPairSync("ed25519").privateKey;
    const { options, page } = await setup(key);
    const foreign = zipOf("1.2.1", stranger);
    await expect(checkZipData(foreign, options({ expect: { id: ID, owner: fingerprint(key) }, back: sha(foreign) }))).rejects.toMatchObject({ key: "error.installRefused" });
    // Named as its own signer, it is still another publisher's module.
    await expect(checkZipData(foreign, options({ expect: { id: ID, owner: fingerprint(stranger) }, back: sha(foreign) }))).rejects.toMatchObject({ key: "error.installOtherPublisher" });
    expect(await page()).toBe("<p>1.3.0</p>");
  });

  it("goes through the safety lists and minTavora, and takes an older version a successor key signed", async () => {
    const key = generateKeyPairSync("ed25519").privateKey;
    const successor = generateKeyPairSync("ed25519").privateKey;
    const lists = { blocked: "", revoked: "" };
    const safety: SafetyCheck = {
      blocked: (sha256, signed) => (sha256 === lists.blocked || signed === lists.blocked ? { sha256, reason: "harmful" } : null) as ReturnType<SafetyCheck["blocked"]>,
      revoked: (signer) => signer === lists.revoked,
      firstKey: (signer) => (signer === fingerprint(successor) ? fingerprint(key) : signer),
    };
    const { options } = await setup(key, { safety });
    const owner = { id: ID, owner: fingerprint(key) };

    const blocked = zipOf("1.2.1", key);
    lists.blocked = sha(blocked);
    await expect(checkZipData(blocked, options({ expect: owner, back: sha(blocked) }))).rejects.toMatchObject({ key: "error.installBlocked" });
    lists.blocked = "";

    const revoked = zipOf("1.2.0", key);
    lists.revoked = fingerprint(key);
    await expect(checkZipData(revoked, options({ expect: owner, back: sha(revoked) }))).rejects.toMatchObject({ key: "error.installRevoked" });
    lists.revoked = "";

    const needsNewer = zipOf("1.1.0", key, { minTavora: "9.0.0" });
    await expect(checkZipData(needsNewer, options({ expect: owner, back: sha(needsNewer) }))).rejects.toMatchObject({ key: "error.installNeedsNewer" });

    // Signed by the account's newer key, the module's owner stays the first key.
    const moved = zipOf("1.2.2", successor);
    expect(await checkZipData(moved, options({ expect: owner, back: sha(moved) }))).toMatchObject({ owner: fingerprint(key), signer: fingerprint(successor), updated: true });
  });
});
