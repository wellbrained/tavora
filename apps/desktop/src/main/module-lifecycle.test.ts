import { createHash, generateKeyPairSync, type KeyObject } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { folderKey, isConfirmedFolder, LOCAL_OWNER, type FolderAccess } from "@tavora/module-schema";
import { fingerprint, signFiles, writeZip, type ZipFile } from "@tavora/pack";
import { describe, expect, it, vi } from "vitest";
import type { CatalogEntry, CatalogVersion } from "./catalog-client";
import { GrantStore } from "./grants";
import { loadInstalledModules } from "./installed-modules";
import { readOwnerRecords } from "./installer";
import { ModuleLifecycle } from "./module-lifecycle";
import { BROWSER_MODULE_ID, type InstalledModule } from "./registry";

const TAVORA = "0.19.0";
const ID = "wellbrained.tracker";

function zipOf(version: string, key: KeyObject | null, network: string[] = [], folders?: FolderAccess[]): Buffer {
  const files: ZipFile[] = [
    {
      name: "tavora.module.json",
      data: Buffer.from(JSON.stringify({ id: ID, name: "Tracker", version, apiVersion: "1", entry: "dist/index.html", games: [], viewport: { minWidth: 100, minHeight: 100 }, ...(folders ? { minTavora: folders.some((entry) => entry.path.startsWith("Game/")) ? "1.0.12" : "1.0.1" } : {}), permissions: { network, ...(folders ? { folders } : {}) } })),
    },
    { name: "dist/index.html", data: Buffer.from(`<p>${version}</p>`) },
  ];
  return writeZip(key ? [...files, signFiles(files, key)] : files);
}

function listing(version: string, zip: Buffer, owner: string): CatalogEntry {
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
    rating: null,
    icon: null,
    translations: {},
  };
}

/**
 * A lifecycle over a real modules folder, owner records and grants, with the host's side faked: what
 * happened to panels, the bin and the module list is written to `steps`, in order.
 */
async function setup(tavoraVersion = TAVORA) {
  const userData = await realpath(await mkdtemp(path.join(tmpdir(), "tavora-lifecycle-")));
  const userModules = path.join(userData, "modules");
  await mkdir(userModules);
  const grants = await GrantStore.load(userData);
  const steps: string[] = [];
  let modules = new Map<string, InstalledModule>();
  let blocked = new Map<string, InstalledModule>();
  let catalogIds = new Set<string>();
  const catalog = { index: [] as CatalogEntry[], zips: new Map<string, Buffer>(), versions: [] as CatalogVersion[] };
  // Keep this version, as `owner:id`.
  const kept = new Set<string>();
  const counted: string[] = [];
  // movedByReload: modules whose folder the next look moves (a built-in module's first update), so it restarts their panels itself.
  const progress: Array<number | null> = [];
  // afterLook: runs when a look for modules ends, as a development folder taking the id then would.
  const state = { online: true, binFails: false, onClose: (_moduleId: string) => {}, grantChanges: 0, movedByReload: new Set<string>(), autoUpdate: true, afterLook: () => {} };
  // What the user does in the folder dialog: by default they choose each folder asked for.
  const folders = {
    asked: [] as string[],
    kept: [] as Array<{ owner: string; id: string; folders: Record<string, string | null> }>,
    answer: async (entries: readonly FolderAccess[]): Promise<ReadonlyMap<string, string | null> | null> => new Map(entries.map((entry) => [entry.path, `picked ${entry.path}`])),
    // What the folder step's dialog brings back for one folder, and what a grant found already chosen.
    choose: async (entry: FolderAccess): Promise<string | null> => `stepped ${entry.path}`,
    picked: [] as Array<Record<string, string>>,
    // Where Tavora finds a game's install folder by itself; where each dialog started.
    guess: async (_entry: FolderAccess): Promise<string | null> => null,
    starts: [] as Array<string | undefined>,
  };
  const publish = (entry: CatalogEntry, zip: Buffer) => {
    catalog.index = [entry];
    catalog.zips.set(entry.zip.sha256, zip);
  };
  const lifecycle = new ModuleLifecycle({
    userData,
    tavoraVersion,
    modules: () => modules,
    blocked: () => blocked,
    catalogIds: () => catalogIds,
    removable: (moduleId) => modules.get(moduleId)?.provenance === "local",
    installRules: async () => ({ userModules }),
    grants: () => grants,
    catalog: {
      index: async () => catalog.index,
      details: async () => ({ entry: catalog.index[0]!, versions: catalog.versions, readme: null }),
      module: async (id) => {
        const entry = catalog.index.find((item) => item.id === id);
        if (!entry) throw new Error("not listed");
        return entry;
      },
      download: async (zip, onProgress) => {
        const data = catalog.zips.get(zip.sha256)!;
        onProgress?.(0, data.length);
        onProgress?.(Math.floor(data.length / 2), data.length);
        onProgress?.(data.length, data.length);
        return data;
      },
      installed: async (id) => void counted.push(`install ${id}`),
      updated: async (id) => void counted.push(`update ${id}`),
    },
    online: () => state.online,
    grantsChanged: () => void state.grantChanges++,
    autoUpdateModules: () => state.autoUpdate,
    firstKey: (key) => key,
    installProgress: (_moduleId, percent) => void progress.push(percent),
    panels: {
      reload: (moduleId) => steps.push(`reload panels ${moduleId}`),
      close: (moduleId) => {
        steps.push(`close panels ${moduleId}`);
        state.onClose(moduleId);
      },
    },
    confirmFolders: async (_module, entries, picked) => {
      folders.picked.push(Object.fromEntries(picked));
      folders.asked.push(...entries.map((entry) => entry.path));
      return folders.answer(entries);
    },
    folderChoice: async (_module, entry) => (isConfirmedFolder(entry) ? "choose" : "found"),
    chooseFolder: async (_module, entry, start) => {
      folders.starts.push(start);
      return folders.choose(entry);
    },
    guessInstall: async (_module, entry) => folders.guess(entry),
    keepFolders: async (module, picked) => {
      steps.push("keep folders");
      folders.kept.push({ owner: module.owner, id: module.manifest.id, folders: Object.fromEntries(picked) });
    },
    trash: async (dir) => {
      if (state.binFails) throw new Error("busy");
      steps.push(`trash ${path.basename(dir)}`);
      await rm(dir, { recursive: true, force: true });
    },
    reload: async () => {
      steps.push("look for modules");
      // The host's own look (installed-modules.ts), without the Browser.
      const loaded = await loadInstalledModules({ userData, userModules, sources: { local: [userModules] }, tavoraVersion, safety: { blocked: () => null } });
      loaded.modules.delete(BROWSER_MODULE_ID);
      modules = loaded.modules;
      blocked = loaded.blocked;
      catalogIds = loaded.catalog;
      const moved = new Set(state.movedByReload);
      for (const id of moved) steps.push(`reload panels ${id}`);
      state.movedByReload.clear();
      state.afterLook();
      return moved;
    },
    introduce: async (owner) => void steps.push(`introduce ${owner}`),
    versionKept: (owner, moduleId) => kept.has(`${owner}:${moduleId}`),
    keepVersion: (owner, moduleId, on) => void (on ? kept.add(`${owner}:${moduleId}`) : kept.delete(`${owner}:${moduleId}`)),
  });
  const zipFile = async (zip: Buffer) => {
    const file = path.join(userData, `pkg-${Math.random().toString(36).slice(2)}.zip`);
    await writeFile(file, zip);
    return file;
  };
  return { folders, progress, counted, userData, userModules, grants, steps, lifecycle, publish, catalog, kept, state, zipFile, modules: () => modules, blocked: () => blocked };
}

describe("ModuleLifecycle", () => {
  it("installs a picked zip, says its developer and loads it; panels reload only on an update", async () => {
    const { lifecycle, steps, zipFile } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    expect(await lifecycle.installFile(await zipFile(zipOf("1.0.0", key)))).toBe(ID);
    expect(steps).toEqual([`introduce ${fingerprint(key)}`, "look for modules"]);
    steps.length = 0;
    await lifecycle.installFile(await zipFile(zipOf("1.1.0", key)));
    expect(steps).toEqual([`introduce ${fingerprint(key)}`, "look for modules", `reload panels ${ID}`]);
  });

  it("starts an update's panels once when looking for modules already did (its folder moved)", async () => {
    const { lifecycle, steps, state, zipFile } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    await lifecycle.installFile(await zipFile(zipOf("1.0.0", key)));
    steps.length = 0;
    state.movedByReload.add(ID);
    await lifecycle.installFile(await zipFile(zipOf("1.1.0", key)));
    expect(steps).toEqual([`introduce ${fingerprint(key)}`, "look for modules", `reload panels ${ID}`]);
  });

  it("does not ask for the developer of an unsigned module", async () => {
    const { lifecycle, steps, zipFile } = await setup();
    await lifecycle.installFile(await zipFile(zipOf("1.0.0", null)));
    expect(steps).toEqual(["look for modules"]);
  });

  it("removes a module: bin, panels, owner record, grants, waiting update, then the module list", async () => {
    const { lifecycle, steps, grants, userData, userModules, publish, zipFile, modules } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const owner = fingerprint(key);
    publish(listing("1.0.0", zipOf("1.0.0", key), owner), zipOf("1.0.0", key));
    await lifecycle.installFromCatalog(ID);
    await grants.grant(modules().get(ID)!);
    const update = zipOf("2.0.0", key, ["api.example.com"]);
    publish(listing("2.0.0", update, owner), update);
    expect((await lifecycle.updates.check()).waiting).toHaveLength(1);
    steps.length = 0;

    await lifecycle.remove(ID);
    expect(steps).toEqual(["trash wellbrained.tracker", `close panels ${ID}`, "look for modules"]);
    expect(existsSync(path.join(userModules, ID))).toBe(false);
    expect(await readOwnerRecords(userData)).toEqual({});
    expect(grants.get(owner, ID)).toBeUndefined();
    expect(lifecycle.updates.pending(ID)).toBeUndefined();
    // Installed again, the module is asked again.
    await lifecycle.installFile(await zipFile(zipOf("1.0.0", key)));
    expect(grants.get(owner, ID)).toBeUndefined();
  });

  it("a removal that fails after the bin still takes the grants, so the next module under the id is asked", async () => {
    const { lifecycle, steps, grants, state, zipFile, modules } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const owner = fingerprint(key);
    await lifecycle.installFile(await zipFile(zipOf("1.0.0", key)));
    await grants.grant(modules().get(ID)!);
    steps.length = 0;
    state.onClose = () => {
      throw new Error("a panel would not close");
    };
    await expect(lifecycle.remove(ID)).rejects.toThrow("a panel would not close");
    expect(grants.get(owner, ID)).toBeUndefined();
    expect(steps.at(-1)).toBe("look for modules");
    expect(modules().has(ID)).toBe(false);
  });

  it("removes only modules the user may remove, and keeps everything when the bin fails", async () => {
    const { lifecycle, steps, state, zipFile } = await setup();
    await expect(lifecycle.remove(ID)).rejects.toMatchObject({ key: "error.removeOnlyOwn" });
    await lifecycle.installFile(await zipFile(zipOf("1.0.0", null)));
    steps.length = 0;
    state.binFails = true;
    await expect(lifecycle.remove(ID)).rejects.toMatchObject({ key: "error.removeFailed" });
    expect(steps).toEqual([]);
  });

  it("grants only what the module asks for and restarts its panels", async () => {
    const { lifecycle, steps, grants, zipFile } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    await lifecycle.installFile(await zipFile(zipOf("1.0.0", key, ["api.example.com"])));
    steps.length = 0;
    await lifecycle.grant({ owner: fingerprint(key), id: ID }, ["api.example.com", "evil.example.com"], []);
    expect(grants.get(fingerprint(key), ID)).toMatchObject({ network: ["api.example.com"], connectors: [] });
    expect(steps).toEqual([`reload panels ${ID}`]);
    await expect(lifecycle.grant({ owner: fingerprint(key), id: "someone.else" }, [], [])).rejects.toMatchObject({ key: "error.moduleMissing" });
  });

  it("grants nothing when another owner's copy took the id after the dialog showed the module", async () => {
    const { lifecycle, steps, grants, state, zipFile, modules } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const shown = fingerprint(key);
    await lifecycle.installFile(await zipFile(zipOf("1.0.0", key, ["api.example.com"])));
    // A development folder takes the id while the click is on its way; it asks for the same host.
    modules().set(ID, { ...modules().get(ID)!, owner: LOCAL_OWNER });
    steps.length = 0;
    state.grantChanges = 0;
    await expect(lifecycle.grant({ owner: shown, id: ID }, ["api.example.com"], [])).rejects.toMatchObject({ key: "error.moduleMissing" });
    expect(grants.get(LOCAL_OWNER, ID)).toBeUndefined();
    expect(grants.get(shown, ID)).toBeUndefined();
    expect([steps, state.grantChanges]).toEqual([[], 0]);
    // The Settings switch for running with the game asks the same.
    await expect(lifecycle.setWithGame({ owner: shown, id: ID }, true)).rejects.toMatchObject({ key: "error.moduleMissing" });
    expect(grants.get(LOCAL_OWNER, ID)).toBeUndefined();
    // The copy the dialog showed is granted as before.
    await lifecycle.grant({ owner: LOCAL_OWNER, id: ID }, ["api.example.com"], []);
    expect(grants.get(LOCAL_OWNER, ID)).toMatchObject({ network: ["api.example.com"] });
  });

  describe("folders the user confirms (AppData/Local, Roaming and Steam cloud)", () => {
    const stardew: FolderAccess = { path: "AppData/Roaming/StardewValley", files: ["*"] };
    const pal: FolderAccess = { path: "AppData/Local/Pal", read: ["sav"] };
    const documents: FolderAccess = { path: "Documents/Game", read: ["sav"] };
    const keys = (...entries: FolderAccess[]) => entries.map(folderKey);

    async function installed(...entries: FolderAccess[]) {
      const made = await setup(entries.some((entry) => entry.path.startsWith("Game/")) ? "1.0.12" : "1.0.1");
      const key = generateKeyPairSync("ed25519").privateKey;
      const shown = { owner: fingerprint(key), id: ID };
      await made.lifecycle.installFile(await made.zipFile(zipOf("1.0.0", key, ["api.example.com"], entries)));
      made.steps.length = 0;
      made.state.grantChanges = 0;
      return { ...made, key, shown };
    }

    it("asks for each of them, keeps the folders chosen and only then grants; others aren't asked for", async () => {
      const { lifecycle, folders, grants, steps, shown } = await installed(documents, stardew, pal);
      expect(await lifecycle.grant(shown, ["api.example.com"], [], keys(documents, stardew, pal))).toBe(true);
      expect(folders.asked).toEqual([stardew.path, pal.path]);
      expect(folders.kept).toEqual([{ ...shown, folders: { [stardew.path]: `picked ${stardew.path}`, [pal.path]: `picked ${pal.path}` } }]);
      expect(grants.get(shown.owner, ID)?.folders.sort()).toEqual(keys(documents, stardew, pal).sort());
      expect(steps).toEqual(["keep folders", `reload panels ${ID}`]);
    });

    it("says where each folder stands in the folder step, and only for folders the copy asks for", async () => {
      const { lifecycle, shown } = await installed(documents, stardew);
      const other = folderKey({ path: "Documents/Other", read: ["sav"] });
      expect(await lifecycle.folderChoices(shown, [...keys(documents, stardew), other])).toEqual([
        { key: folderKey(documents), choice: "found" },
        { key: folderKey(stardew), choice: "choose" },
      ]);
      await expect(lifecycle.chooseGrantFolder(shown, folderKey(documents))).rejects.toThrow();
      await expect(lifecycle.chooseGrantFolder(shown, other)).rejects.toThrow();
      await expect(lifecycle.folderChoices({ owner: LOCAL_OWNER, id: ID }, keys(stardew))).rejects.toThrow();
    });

    it("takes a folder chosen in the folder step for the grant, then forgets it", async () => {
      const { lifecycle, folders, shown } = await installed(stardew, pal);
      expect(await lifecycle.chooseGrantFolder(shown, folderKey(stardew))).toBe(true);
      expect(await lifecycle.folderChoices(shown, keys(stardew, pal))).toEqual([
        { key: folderKey(stardew), choice: "chosen" },
        { key: folderKey(pal), choice: "choose" },
      ]);
      expect(await lifecycle.grant(shown, [], [], keys(stardew, pal))).toBe(true);
      expect(folders.picked).toEqual([{ [stardew.path]: `stepped ${stardew.path}` }]);
      expect((await lifecycle.folderChoices(shown, keys(stardew)))[0]?.choice).toBe("choose");
    });

    it("forgets the folders chosen when the question is cancelled, access is taken back or the module removed", async () => {
      const { lifecycle, folders, shown, key, zipFile } = await installed(stardew);
      const choice = async () => (await lifecycle.folderChoices(shown, keys(stardew)))[0]?.choice;
      expect(await lifecycle.chooseGrantFolder(shown, folderKey(stardew))).toBe(true);
      lifecycle.forgetGrantFolders(shown);
      expect(await choice()).toBe("choose");
      expect(await lifecycle.chooseGrantFolder(shown, folderKey(stardew))).toBe(true);
      await lifecycle.revoke(shown);
      expect(await choice()).toBe("choose");
      expect(await lifecycle.chooseGrantFolder(shown, folderKey(stardew))).toBe(true);
      await lifecycle.remove(ID);
      // Installed again under the same id: nothing chosen before counts, and Allow asks again.
      await lifecycle.installFile(await zipFile(zipOf("1.0.0", key, ["api.example.com"], [stardew])));
      expect(await choice()).toBe("choose");
      expect(await lifecycle.grant(shown, [], [], keys(stardew))).toBe(true);
      expect(folders.picked).toEqual([{}]);
      expect(folders.asked).toEqual([stardew.path]);
    });

    it("shows a game's install folder Tavora found, grants it on Done, and lets the user choose another", async () => {
      const sc2: FolderAccess = { path: "Game/StarCraft II", files: [".build.info"] };
      const { lifecycle, folders, grants, shown } = await installed(documents, sc2);
      folders.guess = async () => "G:\\Blizzard Games\\StarCraft II";
      expect(await lifecycle.folderChoices(shown, keys(documents, sc2))).toEqual([
        { key: folderKey(documents), choice: "found" },
        { key: folderKey(sc2), choice: "found", place: "G:\\Blizzard Games\\StarCraft II" },
      ]);
      // Change opens the dialog where it was found; what the user picks there is chosen.
      expect(await lifecycle.chooseGrantFolder(shown, folderKey(sc2))).toBe(true);
      expect(folders.starts).toEqual(["G:\\Blizzard Games\\StarCraft II"]);
      expect(await lifecycle.folderChoices(shown, keys(sc2))).toEqual([{ key: folderKey(sc2), choice: "chosen", place: `stepped ${sc2.path}` }]);
      expect(await lifecycle.grant(shown, [], [], keys(documents, sc2))).toBe(true);
      expect(folders.picked).toEqual([{ [sc2.path]: `stepped ${sc2.path}` }]);
      expect(grants.get(shown.owner, ID)?.folders.sort()).toEqual(keys(documents, sc2).sort());
    });

    it("grants the found install folder only once the folder step showed it, and says when none was found", async () => {
      const sc2: FolderAccess = { path: "Game/StarCraft II", files: [".build.info"] };
      const { lifecycle, folders, shown } = await installed(sc2);
      expect(await lifecycle.folderChoices(shown, keys(sc2))).toEqual([{ key: folderKey(sc2), choice: "missing" }]);
      expect(await lifecycle.grant(shown, [], [], keys(sc2))).toBe(true);
      expect(folders.picked).toEqual([{}]);
      folders.guess = async () => "D:\\Games\\StarCraft II";
      expect(await lifecycle.folderChoices(shown, keys(sc2))).toEqual([{ key: folderKey(sc2), choice: "found", place: "D:\\Games\\StarCraft II" }]);
      lifecycle.forgetGrantFolders(shown);
      expect(await lifecycle.grant(shown, [], [], keys(sc2))).toBe(true);
      expect(folders.picked.at(-1)).toEqual({});
    });

    it("keeps nothing when the folder step's dialog was closed", async () => {
      const { lifecycle, folders, shown } = await installed(stardew);
      folders.choose = async () => null;
      expect(await lifecycle.chooseGrantFolder(shown, folderKey(stardew))).toBe(false);
      expect((await lifecycle.folderChoices(shown, keys(stardew)))[0]?.choice).toBe("choose");
    });

    it("asks nothing when there is none", async () => {
      const { lifecycle, folders, grants, shown } = await installed(documents);
      expect(await lifecycle.grant(shown, [], [], keys(documents))).toBe(true);
      expect([folders.asked, folders.kept]).toEqual([[], []]);
      expect(grants.get(shown.owner, ID)?.folders).toEqual(keys(documents));
    });

    it("grants a folder that isn't there to confirm, and keeps that nothing was chosen", async () => {
      const steam: FolderAccess = { path: "Steam cloud/892970", read: ["fch"] };
      const { lifecycle, folders, grants, shown } = await installed(documents, steam);
      folders.answer = async () => new Map([[steam.path, null]]);
      expect(await lifecycle.grant(shown, [], [], keys(documents, steam))).toBe(true);
      expect(folders.asked).toEqual([steam.path]);
      expect(folders.kept).toEqual([{ ...shown, folders: { [steam.path]: null } }]);
      expect(grants.get(shown.owner, ID)?.folders.sort()).toEqual(keys(documents, steam).sort());
    });

    it("grants nothing at all when one isn't confirmed", async () => {
      const { lifecycle, folders, grants, steps, state, shown } = await installed(documents, stardew);
      folders.answer = async () => null;
      expect(await lifecycle.grant(shown, ["api.example.com"], [], keys(documents, stardew))).toBe(false);
      expect(grants.get(shown.owner, ID)).toBeUndefined();
      expect([folders.kept, steps, state.grantChanges]).toEqual([[], [], 0]);
    });

    it("never asks for or grants one the module doesn't ask for, also when it starts to while the dialog is open", async () => {
      const { lifecycle, folders, grants, modules, shown } = await installed(stardew);
      folders.answer = async (entries) => {
        // An update goes in meanwhile that asks for the other one too.
        const now = modules().get(ID)!;
        modules().set(ID, { ...now, manifest: { ...now.manifest, permissions: { network: [], folders: [stardew, pal] } } });
        return new Map(entries.map((entry) => [entry.path, "picked"]));
      };
      await lifecycle.grant(shown, [], [], keys(stardew, pal));
      expect(folders.asked).toEqual([stardew.path]);
      expect(grants.get(shown.owner, ID)?.folders).toEqual(keys(stardew));
    });

    it("grants and keeps nothing when another owner's copy took the id while the dialog was open", async () => {
      const { lifecycle, folders, grants, modules, shown } = await installed(stardew);
      folders.answer = async (entries) => {
        modules().set(ID, { ...modules().get(ID)!, owner: LOCAL_OWNER });
        return new Map(entries.map((entry) => [entry.path, "picked"]));
      };
      await expect(lifecycle.grant(shown, [], [], keys(stardew))).rejects.toMatchObject({ key: "error.moduleMissing" });
      expect([folders.kept, grants.get(shown.owner, ID), grants.get(LOCAL_OWNER, ID)]).toEqual([[], undefined, undefined]);
    });

    async function waiting() {
      const made = await setup("1.0.1");
      const key = generateKeyPairSync("ed25519").privateKey;
      const owner = fingerprint(key);
      made.publish(listing("1.0.0", zipOf("1.0.0", key), owner), zipOf("1.0.0", key));
      await made.lifecycle.installFromCatalog(ID);
      const update = zipOf("2.0.0", key, ["api.example.com"], [stardew, documents]);
      made.publish(listing("2.0.0", update, owner), update);
      expect((await made.lifecycle.updates.check()).waiting).toHaveLength(1);
      made.steps.length = 0;
      return { ...made, owner };
    }

    it("doesn't install an update whose folder isn't confirmed, and keeps it waiting", async () => {
      const { lifecycle, folders, grants, steps, modules, owner } = await waiting();
      folders.answer = async () => null;
      expect(await lifecycle.applyUpdate(ID, "2.0.0")).toBeNull();
      expect(modules().get(ID)?.manifest.version).toBe("1.0.0");
      expect([grants.get(owner, ID), folders.kept, steps]).toEqual([undefined, [], []]);
      expect(lifecycle.updates.pending(ID)?.version).toBe("2.0.0");
    });

    it("takes a folder chosen in the folder step for the update it shows", async () => {
      const { lifecycle, folders, owner } = await waiting();
      expect(await lifecycle.folderChoices({ owner, id: ID }, keys(stardew), "2.0.0")).toEqual([{ key: folderKey(stardew), choice: "choose" }]);
      await expect(lifecycle.folderChoices({ owner, id: ID }, keys(stardew), "3.0.0")).rejects.toThrow();
      expect(await lifecycle.chooseGrantFolder({ owner, id: ID }, folderKey(stardew), "2.0.0")).toBe(true);
      expect(await lifecycle.applyUpdate(ID, "2.0.0")).toBe(ID);
      expect(folders.picked).toEqual([{ [stardew.path]: `stepped ${stardew.path}` }]);
    });

    it("installs an update once its folder is confirmed, then keeps the folder and grants it", async () => {
      const { lifecycle, folders, grants, steps, modules, owner } = await waiting();
      expect(await lifecycle.applyUpdate(ID, "2.0.0")).toBe(ID);
      expect(folders.asked).toEqual([stardew.path]);
      expect(folders.kept).toEqual([{ owner, id: ID, folders: { [stardew.path]: `picked ${stardew.path}` } }]);
      expect(modules().get(ID)?.manifest.version).toBe("2.0.0");
      expect(grants.get(owner, ID)?.folders.sort()).toEqual(keys(stardew, documents).sort());
      expect(steps.indexOf("keep folders")).toBeLessThan(steps.lastIndexOf(`reload panels ${ID}`));
    });

    it("drops the answer when the update or the module went while the dialog was open", async () => {
      const gone = await waiting();
      gone.folders.answer = async (entries) => {
        gone.lifecycle.updates.forget(ID);
        return new Map(entries.map((entry) => [entry.path, "picked"]));
      };
      await expect(gone.lifecycle.applyUpdate(ID, "2.0.0")).rejects.toMatchObject({ key: "error.updateGone" });
      const taken = await waiting();
      taken.folders.answer = async (entries) => {
        taken.modules().set(ID, { ...taken.modules().get(ID)!, owner: LOCAL_OWNER });
        return new Map(entries.map((entry) => [entry.path, "picked"]));
      };
      await expect(taken.lifecycle.applyUpdate(ID, "2.0.0")).rejects.toMatchObject({ key: "error.updateGone" });
      for (const { grants, folders, owner } of [gone, taken]) expect([grants.get(owner, ID), grants.get(LOCAL_OWNER, ID), folders.kept]).toEqual([undefined, undefined, []]);
    });
  });

  it("closes a module's panels before taking back its grant", async () => {
    const { lifecycle, steps, grants, state, zipFile } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    await lifecycle.installFile(await zipFile(zipOf("1.0.0", key, ["api.example.com"])));
    await lifecycle.grant({ owner: fingerprint(key), id: ID }, ["api.example.com"], []);
    steps.length = 0;
    let grantWhenClosed: unknown;
    state.onClose = () => (grantWhenClosed = grants.get(fingerprint(key), ID));
    await lifecycle.revoke({ owner: fingerprint(key), id: ID });
    expect(steps).toEqual([`close panels ${ID}`]);
    expect(grantWhenClosed).toBeDefined();
    expect(grants.get(fingerprint(key), ID)).toBeUndefined();
  });

  it("takes back the shown owner's grant even when another owner's copy took the id, and leaves that copy's panels", async () => {
    const { lifecycle, steps, grants, modules, zipFile } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    await lifecycle.installFile(await zipFile(zipOf("1.0.0", key, ["api.example.com"])));
    const shown = fingerprint(key);
    await lifecycle.grant({ owner: shown, id: ID }, ["api.example.com"], []);
    // A development folder takes the id while the click is on its way.
    modules().set(ID, { ...modules().get(ID)!, owner: LOCAL_OWNER });
    steps.length = 0;
    await lifecycle.revoke({ owner: shown, id: ID });
    expect(grants.get(shown, ID)).toBeUndefined();
    expect(steps).toEqual([]);
  });

  it("tells the host when a grant is taken back or given, so what runs on it can stop at once", async () => {
    const { lifecycle, state, zipFile } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    await lifecycle.installFile(await zipFile(zipOf("1.0.0", key, ["api.example.com"])));
    state.grantChanges = 0;
    await lifecycle.grant({ owner: fingerprint(key), id: ID }, ["api.example.com"], []);
    expect(state.grantChanges).toBe(1);
    await lifecycle.revoke({ owner: fingerprint(key), id: ID });
    expect(state.grantChanges).toBe(2);
  });

  it("tells how far a catalog download is in whole percent, and that it ended, also when the install is refused", async () => {
    const { lifecycle, publish, progress } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const zip = zipOf("1.0.0", key);
    publish(listing("1.0.0", zip, fingerprint(key)), zip);
    await lifecycle.installFromCatalog(ID);
    expect(progress[0]).toBe(0);
    expect(progress.slice(0, -1)).toEqual([...progress.slice(0, -1)].sort((a, b) => a! - b!));
    expect(progress.at(-2)).toBe(100);
    expect(progress.at(-1)).toBeNull();
    progress.length = 0;
    const other = zipOf("1.0.0", generateKeyPairSync("ed25519").privateKey);
    publish(listing("1.0.0", other, fingerprint(key)), other);
    await expect(lifecycle.installFromCatalog(ID)).rejects.toThrow();
    expect(progress.at(-1)).toBeNull();
  });

  it("lets only the newest of two installs of the same module report, so the older one ending keeps the progress", async () => {
    const { lifecycle, publish, progress } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const zip = zipOf("1.0.0", key);
    publish(listing("1.0.0", zip, fingerprint(key)), zip);
    await Promise.allSettled([lifecycle.installFromCatalog(ID), lifecycle.installFromCatalog(ID)]);
    // Never a null before the newest run's own last report, and exactly one end.
    expect(progress.filter((percent) => percent === null)).toHaveLength(1);
    expect(progress.at(-1)).toBeNull();
  });

  it("installs from the catalog only while online, and only the listed publisher's zip", async () => {
    const { lifecycle, publish, state, userModules } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const other = generateKeyPairSync("ed25519").privateKey;
    const zip = zipOf("1.0.0", other);
    publish(listing("1.0.0", zip, fingerprint(key)), zip);
    state.online = false;
    await expect(lifecycle.installFromCatalog(ID)).rejects.toMatchObject({ key: "error.catalogOff" });
    state.online = true;
    await expect(lifecycle.installFromCatalog(ID)).rejects.toThrow();
    expect(existsSync(path.join(userModules, ID))).toBe(false);
  });

  it("a hand install drops the update the catalog was waiting with", async () => {
    const { lifecycle, publish, zipFile } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const owner = fingerprint(key);
    publish(listing("1.0.0", zipOf("1.0.0", key), owner), zipOf("1.0.0", key));
    await lifecycle.installFromCatalog(ID);
    const update = zipOf("2.0.0", key, ["api.example.com"]);
    publish(listing("2.0.0", update, owner), update);
    await lifecycle.updates.check();
    expect(lifecycle.updates.pending(ID)).toBeDefined();
    await lifecycle.installFile(await zipFile(zipOf("1.5.0", key)));
    expect(lifecycle.updates.pending(ID)).toBeUndefined();
  });

  it("applies a waiting update only at the version shown, then grants what it asked and restarts its panels", async () => {
    const { lifecycle, publish, steps, grants, modules } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const owner = fingerprint(key);
    publish(listing("1.0.0", zipOf("1.0.0", key), owner), zipOf("1.0.0", key));
    await lifecycle.installFromCatalog(ID);
    const update = zipOf("2.0.0", key, ["api.example.com"]);
    publish(listing("2.0.0", update, owner), update);
    const { updated, waiting } = await lifecycle.updates.check();
    expect([updated.length, waiting.length]).toEqual([0, 1]);
    expect(grants.get(owner, ID)).toBeUndefined();

    await expect(lifecycle.applyUpdate(ID, "3.0.0")).rejects.toMatchObject({ key: "error.updateGone" });
    steps.length = 0;
    expect(await lifecycle.applyUpdate(ID, "2.0.0")).toBe(ID);
    expect(modules().get(ID)?.manifest.version).toBe("2.0.0");
    expect(grants.get(owner, ID)).toMatchObject({ version: "2.0.0", network: ["api.example.com"] });
    expect(steps).toEqual([`introduce ${owner}`, "look for modules", `reload panels ${ID}`, `reload panels ${ID}`]);
    expect(lifecycle.updates.pending(ID)).toBeUndefined();
  });

  it("grants a waiting update's asks to nobody when another owner's copy holds the id once it is installed", async () => {
    const { lifecycle, publish, grants, state, modules } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const owner = fingerprint(key);
    publish(listing("1.0.0", zipOf("1.0.0", key), owner), zipOf("1.0.0", key));
    await lifecycle.installFromCatalog(ID);
    const update = zipOf("2.0.0", key, ["api.example.com"]);
    publish(listing("2.0.0", update, owner), update);
    expect((await lifecycle.updates.check()).waiting).toHaveLength(1);
    // A development folder takes the id as the update goes in.
    state.afterLook = () => void modules().set(ID, { ...modules().get(ID)!, owner: LOCAL_OWNER });
    await lifecycle.applyUpdate(ID, "2.0.0");
    expect(grants.get(LOCAL_OWNER, ID)).toBeUndefined();
    expect(grants.get(owner, ID)).toBeUndefined();
  });

  it("starts the panels once for a waiting update that asks for nothing new", async () => {
    const { lifecycle, publish, steps, state } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const owner = fingerprint(key);
    publish(listing("1.0.0", zipOf("1.0.0", key), owner), zipOf("1.0.0", key));
    await lifecycle.installFromCatalog(ID);
    // With automatic updates off, an update waits even when it asks for nothing new.
    state.autoUpdate = false;
    const update = zipOf("2.0.0", key);
    publish(listing("2.0.0", update, owner), update);
    expect((await lifecycle.updates.check()).waiting).toHaveLength(1);
    steps.length = 0;
    await lifecycle.applyUpdate(ID, "2.0.0");
    expect(steps).toEqual([`introduce ${owner}`, "look for modules", `reload panels ${ID}`]);
  });

  it("installs an update that asks for nothing new during the check", async () => {
    const { lifecycle, publish, modules } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const owner = fingerprint(key);
    publish(listing("1.0.0", zipOf("1.0.0", key), owner), zipOf("1.0.0", key));
    await lifecycle.installFromCatalog(ID);
    const update = zipOf("1.1.0", key);
    publish(listing("1.1.0", update, owner), update);
    const { updated } = await lifecycle.updates.check();
    expect(updated.map((item) => item.manifest.version)).toEqual(["1.1.0"]);
    expect(modules().get(ID)?.manifest.version).toBe("1.1.0");
  });

  it("repairs a catalog module whose folder was changed by hand with the catalog's version, the same one too", async () => {
    const { lifecycle, publish, modules, blocked, userModules } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const owner = fingerprint(key);
    const zip = zipOf("1.0.0", key);
    publish(listing("1.0.0", zip, owner), zip);
    await lifecycle.installFromCatalog(ID);
    await writeFile(path.join(userModules, ID, "dist", "index.html"), "<p>someone else's</p>");
    await (lifecycle as unknown as { options: { reload(): Promise<unknown> } }).options.reload();
    expect(modules().has(ID)).toBe(false);
    expect(blocked().get(ID)?.changed).toBe(true);

    const { updated } = await lifecycle.updates.check();
    expect(updated.map((item) => item.manifest.version)).toEqual(["1.0.0"]);
    expect(modules().get(ID)?.owner).toBe(owner);
    expect(blocked().size).toBe(0);
  });

  it("tells the catalog an install and an update apart, and a zip picked by hand counts as neither", async () => {
    const { lifecycle, publish, counted, zipFile } = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const owner = fingerprint(key);
    publish(listing("1.0.0", zipOf("1.0.0", key), owner), zipOf("1.0.0", key));
    await lifecycle.installFromCatalog(ID);
    expect(counted).toEqual([`install ${ID}`]);
    const update = zipOf("1.1.0", key);
    publish(listing("1.1.0", update, owner), update);
    await lifecycle.updates.check();
    expect(counted).toEqual([`install ${ID}`, `update ${ID}`]);
    await lifecycle.installFile(await zipFile(zipOf("1.2.0", key)));
    expect(counted).toHaveLength(2);
  });
});

describe("Install this version", () => {
  /** Tracker installed from the catalog at 1.1.0 (with a grant), and 1.0.0 still handed out on the module's page. */
  async function installedAt110(network110: string[] = ["api.example.com"], network100: string[] = []) {
    const world = await setup();
    const key = generateKeyPairSync("ed25519").privateKey;
    const owner = fingerprint(key);
    const older = zipOf("1.0.0", key, network100);
    const newer = zipOf("1.1.0", key, network110);
    world.publish(listing("1.1.0", newer, owner), newer);
    world.catalog.zips.set(createHash("sha256").update(older).digest("hex"), older);
    await world.lifecycle.installFromCatalog(ID);
    await world.grants.grant(world.modules().get(ID)!);
    world.catalog.versions = [
      { version: "1.1.0", publishedAt: "", notes: [], zip: listing("1.1.0", newer, owner).zip, available: true },
      { version: "1.0.0", publishedAt: "", notes: [], zip: listing("1.0.0", older, owner).zip, available: true },
    ];
    return { ...world, key, owner, older };
  }

  it("goes back to an older version the catalog still hands out, keeps its grant and data owner, and keeps that version", async () => {
    const { lifecycle, modules, grants, owner, kept, userData } = await installedAt110();
    // What the module saved, under its owner: going back leaves it where it is.
    const saved = path.join(userData, "module-data", owner, ID, "notes.json");
    await mkdir(path.dirname(saved), { recursive: true });
    await writeFile(saved, "{\"kept\":true}");
    expect(await lifecycle.installCatalogVersion(ID, "1.0.0")).toEqual({ id: ID });
    expect(await readFile(saved, "utf8")).toBe("{\"kept\":true}");
    expect(modules().get(ID)).toMatchObject({ owner, manifest: { version: "1.0.0" } });
    expect(grants.get(owner, ID)).toBeDefined();
    expect((await readOwnerRecords(userData))[ID]).toMatchObject({ owner, catalog: true });
    expect(kept.has(`${owner}:${ID}`)).toBe(true);
  });

  it("refuses a version taken back, one no longer handed out, the installed one and a newer one", async () => {
    const { lifecycle, catalog, modules } = await installedAt110();
    const [newest, older] = catalog.versions as [CatalogVersion, CatalogVersion];
    catalog.versions = [newest, { version: "1.0.0", publishedAt: "", notes: [], pulled: true, reason: "Broken" }];
    await expect(lifecycle.installCatalogVersion(ID, "1.0.0")).rejects.toMatchObject({ key: "error.goBackGone" });
    catalog.versions = [newest, { version: older.version, publishedAt: "", notes: [] }];
    await expect(lifecycle.installCatalogVersion(ID, "1.0.0")).rejects.toMatchObject({ key: "error.goBackGone" });
    catalog.versions = [newest, older];
    await expect(lifecycle.installCatalogVersion(ID, "1.1.0")).rejects.toMatchObject({ key: "error.goBackGone" });
    await expect(lifecycle.installCatalogVersion(ID, "0.9.0")).rejects.toMatchObject({ key: "error.goBackGone" });
    expect(modules().get(ID)?.manifest.version).toBe("1.1.0");
  });

  it("is only for modules installed from the catalog, and only while online", async () => {
    const { lifecycle, zipFile, key, state } = await installedAt110();
    state.online = false;
    await expect(lifecycle.installCatalogVersion(ID, "1.0.0")).rejects.toMatchObject({ key: "error.catalogOff" });
    state.online = true;
    // Replaced by a zip picked by hand: the catalog no longer looks after it.
    await lifecycle.installFile(await zipFile(zipOf("1.2.0", key)));
    await expect(lifecycle.installCatalogVersion(ID, "1.0.0")).rejects.toMatchObject({ key: "error.goBackOnlyCatalog" });
  });

  it("waits for the user's yes when the older version asks for more, then keeps that version", async () => {
    const { lifecycle, modules, grants, owner, kept } = await installedAt110([], ["api.example.com"]);
    expect(await lifecycle.installCatalogVersion(ID, "1.0.0")).toEqual({ id: ID, asks: true });
    expect(modules().get(ID)?.manifest.version).toBe("1.1.0");
    expect(lifecycle.updates.goingBack(ID)).toMatchObject({ version: "1.0.0", back: "chosen", asks: { network: ["api.example.com"] } });
    // It isn't an update: a yes to an update at that version finds none.
    expect(lifecycle.updates.pending(ID)).toBeUndefined();
    await expect(lifecycle.applyUpdate(ID, "1.0.0")).rejects.toMatchObject({ key: "error.updateGone" });
    expect(await lifecycle.applyUpdate(ID, "1.0.0", true)).toBe(ID);
    expect(modules().get(ID)?.manifest.version).toBe("1.0.0");
    expect(grants.get(owner, ID)).toMatchObject({ network: ["api.example.com"] });
    expect(kept.has(`${owner}:${ID}`)).toBe(true);
  });

  it("Keep this version holds automatic updates back until the user presses Update", async () => {
    const { lifecycle, publish, modules, owner, kept, key } = await installedAt110([], []);
    await lifecycle.installCatalogVersion(ID, "1.0.0");
    // The catalog still lists 1.1.0: with Keep this version on it only waits.
    const listed = zipOf("1.1.0", key, []);
    publish(listing("1.1.0", listed, owner), listed);
    const { updated, waiting } = await lifecycle.updates.check();
    expect([updated.length, waiting.length]).toEqual([0, 1]);
    expect(modules().get(ID)?.manifest.version).toBe("1.0.0");
    await lifecycle.applyUpdate(ID, "1.1.0");
    expect(modules().get(ID)?.manifest.version).toBe("1.1.0");
    expect(kept.has(`${owner}:${ID}`)).toBe(false);
  });
  it("no longer waits once the consent dialog for it is cancelled", async () => {
    const { lifecycle } = await installedAt110([], ["api.example.com"]);
    await lifecycle.installCatalogVersion(ID, "1.0.0");
    lifecycle.forgetGoingBack(ID);
    expect(lifecycle.updates.goingBack(ID)).toBeUndefined();
    await expect(lifecycle.applyUpdate(ID, "1.0.0", true)).rejects.toMatchObject({ key: "error.updateGone" });
  });

  it("refuses a zip that isn't exactly the version picked", async () => {
    const { lifecycle, catalog, key, owner, modules } = await installedAt110([], []);
    const other = zipOf("0.9.0", key);
    catalog.zips.set(createHash("sha256").update(other).digest("hex"), other);
    catalog.versions = [catalog.versions[0]!, { version: "1.0.0", publishedAt: "", notes: [], zip: listing("1.0.0", other, owner).zip, available: true }];
    await expect(lifecycle.installCatalogVersion(ID, "1.0.0")).rejects.toMatchObject({ key: "error.goBackGone" });
    expect(modules().get(ID)?.manifest.version).toBe("1.1.0");
  });

  it("refuses while an install of the module is going, and keeps nothing", async () => {
    const { lifecycle, kept, owner, modules } = await installedAt110([], []);
    vi.spyOn(lifecycle.updates, "busy").mockReturnValue(true);
    await expect(lifecycle.installCatalogVersion(ID, "1.0.0")).rejects.toMatchObject({ key: "error.goBackBusy" });
    expect(kept.has(`${owner}:${ID}`)).toBe(false);
    expect(modules().get(ID)?.manifest.version).toBe("1.1.0");
  });

  it("Keep this version goes off when the module is removed or replaced by a zip picked by hand", async () => {
    const first = await installedAt110([], []);
    await first.lifecycle.installCatalogVersion(ID, "1.0.0");
    expect(first.kept.has(`${first.owner}:${ID}`)).toBe(true);
    await first.lifecycle.remove(ID);
    expect(first.kept.size).toBe(0);

    const second = await installedAt110([], []);
    await second.lifecycle.installCatalogVersion(ID, "1.0.0");
    await second.lifecycle.installFile(await second.zipFile(zipOf("1.5.0", second.key)));
    expect(second.kept.size).toBe(0);
  });

  it("offers the version served again after a take-back as an update, which asks for more and installs on the user's yes", async () => {
    const { lifecycle, publish, catalog, older, owner, modules, grants, kept, state } = await installedAt110([], ["api.example.com"]);
    state.autoUpdate = true;
    kept.add(`${owner}:${ID}`);
    publish(listing("1.0.0", older, owner), older);
    catalog.versions = [{ version: "1.1.0", publishedAt: "", notes: [], pulled: true, reason: "Crashes on start" }, catalog.versions[1]!];
    const { updated, waiting } = await lifecycle.updates.check();
    expect(updated).toEqual([]);
    expect(waiting.map((item) => [item.version, item.back, item.reason])).toEqual([["1.0.0", "taken-back", "Crashes on start"]]);
    expect(await lifecycle.applyUpdate(ID, "1.0.0")).toBe(ID);
    expect(modules().get(ID)?.manifest.version).toBe("1.0.0");
    expect(grants.get(owner, ID)).toMatchObject({ network: ["api.example.com"] });
    // Pressing Update lets it update by itself again.
    expect(kept.has(`${owner}:${ID}`)).toBe(false);
  });
});
