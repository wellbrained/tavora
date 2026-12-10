// The overlay files in the cloud copy (cloud-copy-overlays.ts): hotkeys, game overlay setups and stream overlay links,
// carried inside module-data so an older Tavora keeps them, with each PC's own window sizes staying its own. The files
// are the saved samples (saved-samples/), as Tavora writes them.
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CloudCopyView } from "../shared/host-api";
import { CloudCopy, copyPathIn, hasLocalChanges, loadCopyState, localCopyPath, safeCopyPath, saveCopyState, scanCopy, ServiceStorage, swapInCopy, type CopyRoot } from "./cloud-copy";
import { carriedPath, holdsNothing, pcPartsOf, putPcParts, sameData } from "./cloud-copy-overlays";
import { CopySync } from "./cloud-copy-sync";
import { writeCopyFile } from "./copy-files";
import { readSavedFile } from "./json";
import { OverlayStore } from "./overlays";
import { cleanUp, pc, service } from "./cloud-copy.test-helper";

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return { ...real, rename: vi.fn(real.rename) };
});
const realRename = vi.mocked(rename).getMockImplementation()!;
/** A file a virus scan holds while a swap moves it: the swap stops there, halfway. */
let held: (from: string) => boolean = () => false;
vi.mocked(rename).mockImplementation(async (from, to) => {
  if (held(String(from))) throw Object.assign(new Error("held"), { code: "EPERM" });
  return realRename(from, to);
});

afterEach(async () => {
  held = () => false;
  await cleanUp();
});

const SAMPLES = path.join(__dirname, "saved-samples");
const sample = (name: string) => readFile(path.join(SAMPLES, name), "utf8");
const json = async (name: string) => JSON.parse(await sample(name)) as Record<string, unknown>;
/** A game-overlays.json with no overlay or panel in any setup: only what this PC saw of a game's window. */
const onlySeen = (seen: Record<string, unknown>) => JSON.stringify({ version: 5, exclusiveHintShown: true, layout: { grid: "normal", seen }, setups: [{ id: "$everywhere", overlays: [], panels: [] }, { id: "$all", overlays: [], panels: [] }] });
/** The roots of a Tavora from before the copy carried the overlay files. */
const olderRoots = (roots: CopyRoot[]) => roots.filter((root) => root.carried === undefined);

const encryptor = { ready: async () => true, isAvailable: () => true, encrypt: async (text: string) => Buffer.from(`sealed:${text}`), decrypt: async (data: Buffer) => data.toString().replace(/^sealed:/, "") };
type Service = Awaited<ReturnType<typeof service>>;
type Pc = Awaited<ReturnType<typeof pc>>;

function tavora(cloud: Service, at: Pc, { offline = false, flush = async () => undefined }: { offline?: boolean; flush?: () => Promise<unknown> } = {}) {
  const views: CloudCopyView[] = [];
  const events = { restarts: 0 };
  const sync = new CopySync({
    userData: at.userData,
    enabled: true,
    devData: false,
    files: { root: () => at.moduleFiles },
    account: { token: () => cloud.token, id: () => "me" },
    serviceUrl: "http://tavora.test/v1/account",
    fetch: offline ? ((async () => Promise.reject(new TypeError("fetch failed"))) as typeof fetch) : cloud.fetch,
    encryptor,
    restart: () => void events.restarts++,
  });
  sync.attach({ flush: async () => void (await flush()), onChange: (view) => views.push(view) });
  return { sync, views, events };
}

const read = (dir: string, name: string) => readFile(path.join(dir, name), "utf8");
const remoteVersion = async (cloud: Service) => (await new CloudCopy(new ServiceStorage({ baseUrl: "http://tavora.test/v1/account", fetch: cloud.fetch, token: () => cloud.token })).remote())?.version;

/** PC A turns the copy on with its data; PC B joins and takes A's copy (keeping B's side aside). B is restarted and synced. */
async function twoPcs(aFiles: Record<string, string>, bFiles: Record<string, string>) {
  const cloud = await service();
  const a = await pc(aFiles);
  const atA = tavora(cloud, a);
  await atA.sync.beforeLoad();
  await atA.sync.turnOn();
  const key = atA.sync.view().recoveryKey!;
  const b = await pc(bFiles);
  const joining = tavora(cloud, b);
  await joining.sync.beforeLoad();
  await joining.sync.turnOn();
  await joining.sync.enterKey(key);
  if (joining.sync.view().conflict) await joining.sync.keep("cloud");
  const atB = tavora(cloud, b);
  await atB.sync.beforeLoad();
  return { cloud, a, b, atA, atB };
}

describe("what counts as the user's in an overlay file", () => {
  it("knows an empty file from one with hotkeys, links or items, in every version", async () => {
    expect(holdsNothing("hotkeys.json", await json("hotkeys.v2.json"))).toBe(false);
    expect(holdsNothing("hotkeys.json", { version: 2, hotkeys: [] })).toBe(true);
    expect(holdsNothing("overlays.json", await json("overlays.v2.json"))).toBe(false);
    expect(holdsNothing("overlays.json", { version: 2, links: [] })).toBe(true);
    expect(holdsNothing("game-overlays.json", await json("game-overlays.v5.json"))).toBe(false);
    expect(holdsNothing("game-overlays.json", await json("game-overlays.v4.json"))).toBe(false);
    expect(holdsNothing("game-overlays.json", JSON.parse(onlySeen({ "elden-ring": { width: 2560, height: 1440 } })))).toBe(true);
    // Not one of these files: it counts as the user's.
    expect(holdsNothing("library.json", {})).toBe(false);
  });

  it("keeps each PC's seen window sizes and hint apart from the setups", async () => {
    const theirs = await json("game-overlays.v5.json");
    const mine = JSON.parse(onlySeen({ "elden-ring": { width: 3440, height: 1440 } }));
    const own = pcPartsOf("game-overlays.json", mine);
    expect(own).toEqual({ seen: { "elden-ring": { width: 3440, height: 1440 } }, exclusiveHintShown: true });
    expect(putPcParts("game-overlays.json", theirs, own)).toBe(true);
    expect(theirs).toMatchObject({ exclusiveHintShown: true, layout: { grid: "normal", seen: { "elden-ring": { width: 3440, height: 1440 } } } });
    expect(putPcParts("game-overlays.json", theirs, own)).toBe(false);
    // A PC without them: the copy's go.
    expect(putPcParts("game-overlays.json", theirs, null)).toBe(true);
    expect(theirs).not.toHaveProperty("exclusiveHintShown");
    expect(theirs.layout).not.toHaveProperty("seen");
    // The other files have none.
    expect(pcPartsOf("hotkeys.json", await json("hotkeys.v2.json"))).toBeNull();
    // The same setups with other window sizes, written in another order, are the same data.
    const again = await json("game-overlays.v5.json");
    putPcParts("game-overlays.json", again, own);
    expect(sameData("game-overlays.json", Object.fromEntries(Object.entries(again).reverse()), await json("game-overlays.v5.json"))).toBe(true);
    expect(sameData("game-overlays.json", again, JSON.parse(onlySeen({})))).toBe(false);
  });

  it("counts the live values an older Tavora kept in overlays.json as nothing", async () => {
    const older = await json("overlays.v2.json");
    const links = structuredClone(older);
    for (const link of links.links as Record<string, unknown>[]) delete link.state;
    expect(sameData("overlays.json", older, links)).toBe(true);
    expect(sameData("overlays.json", older, { version: 2, links: [] })).toBe(false);
  });
});

describe("the overlay files in the copy's list", () => {
  it("are named where they are carried, inside module-data, and only there", async () => {
    const { roots } = await pc();
    expect(copyPathIn("hotkeys.json", roots)).toBe("module-data/$tavora/hotkeys.json");
    expect(copyPathIn("library.json", roots)).toBe("library.json");
    expect(localCopyPath("module-data/$tavora/game-overlays.json", roots)).toBe("game-overlays.json");
    expect(localCopyPath("module-data/official/tavora.notes/poe2/storage.json", roots)).toBe("module-data/official/tavora.notes/poe2/storage.json");
    // By its own name, at the top, it isn't a place of the copy (an older Tavora would refuse such a list).
    expect(localCopyPath("hotkeys.json", roots)).toBeNull();
    expect(safeCopyPath("overlays.json", roots)).toBeNull();
    // An older Tavora takes the carried path as a file of module-data.
    expect(safeCopyPath(carriedPath("hotkeys.json"), olderRoots(roots))).toBe("module-data/$tavora/hotkeys.json");
  });

  it("go up carried and come down in their places; an older Tavora gets them in module-data", async () => {
    const cloud = await service();
    const key = new Uint8Array(32).fill(7);
    const a = await pc({ "library.json": "{}", "hotkeys.json": await sample("hotkeys.v2.json"), "overlays.json": await sample("overlays.v2.json"), "game-overlays.json": await sample("game-overlays.v5.json") });
    expect((await cloud.client().upload(key, a.roots, { version: 0, pictures: true, files: {} })).status).toBe("uploaded");

    const b = await pc();
    const staging = path.join(b.root, "staging");
    const down = await cloud.client().download(key, b.roots, staging);
    expect(Object.keys(down!.files).sort()).toEqual(["game-overlays.json", "hotkeys.json", "library.json", "overlays.json"]);
    expect(await read(staging, "overlays.json")).toBe(await sample("overlays.v2.json"));

    const older = await pc();
    const olderStaging = path.join(older.root, "staging");
    const olderDown = await cloud.client().download(key, olderRoots(older.roots), olderStaging);
    expect(Object.keys(olderDown!.files).sort()).toEqual(["library.json", "module-data/$tavora/game-overlays.json", "module-data/$tavora/hotkeys.json", "module-data/$tavora/overlays.json"]);
    expect(await read(olderStaging, "module-data/$tavora/hotkeys.json")).toBe(await sample("hotkeys.v2.json"));
  });

  it("go round through an older Tavora unchanged", async () => {
    const cloud = await service();
    const key = new Uint8Array(32).fill(9);
    const a = await pc({ "library.json": "{}", "hotkeys.json": await sample("hotkeys.v2.json"), "game-overlays.json": await sample("game-overlays.v5.json") });
    const first = await cloud.client().upload(key, a.roots, { version: 0, pictures: true, files: {} });
    if (first.status !== "uploaded") throw new Error(first.status);

    // The older Tavora takes the copy, changes its library and saves: what it carried goes back up as it came.
    const older = await pc({ "library.json": "{}" });
    const staging = path.join(older.root, "staging");
    const copy = await cloud.client().download(key, olderRoots(older.roots), staging);
    const state = await swapInCopy(staging, olderRoots(older.roots), path.join(older.root, "kept"), copy!);
    await writeFile(path.join(older.userData, "library.json"), '{"older":1}');
    const second = await cloud.client().upload(key, olderRoots(older.roots), state);
    expect(second.status).toBe("uploaded");

    const b = await pc();
    const down = await cloud.client().download(key, b.roots, path.join(b.root, "staging"));
    expect(down!.version).toBe(2);
    expect(await read(path.join(b.root, "staging"), "hotkeys.json")).toBe(await sample("hotkeys.v2.json"));
    expect(await read(path.join(b.root, "staging"), "game-overlays.json")).toBe(await sample("game-overlays.v5.json"));
    expect(await read(path.join(b.root, "staging"), "library.json")).toBe('{"older":1}');
  });

  it("stay as this PC has them when a copy has none (an older Tavora's), and go up with the next save", async () => {
    const cloud = await service();
    const key = new Uint8Array(32).fill(3);
    const older = await pc({ "library.json": '{"older":1}' });
    const first = await cloud.client().upload(key, olderRoots(older.roots), { version: 0, pictures: true, files: {} });
    if (first.status !== "uploaded") throw new Error(first.status);

    const b = await pc({ "library.json": "{}", "hotkeys.json": await sample("hotkeys.v2.json") });
    const staging = path.join(b.root, "staging");
    const copy = await cloud.client().download(key, b.roots, staging);
    const state = await swapInCopy(staging, b.roots, path.join(b.root, "kept"), copy!);
    expect(await read(b.userData, "library.json")).toBe('{"older":1}');
    expect(await read(b.userData, "hotkeys.json")).toBe(await sample("hotkeys.v2.json"));
    expect(state.files["hotkeys.json"]).toBeUndefined();
    expect(await hasLocalChanges(b.roots, state)).toBe(true);
    const next = await cloud.client().upload(key, b.roots, state);
    expect(next.status === "uploaded" && Object.keys(next.state.files).sort()).toEqual(["hotkeys.json", "library.json"]);
  });

  it("never read what an older Tavora carried into this PC's module-data as a file of its own", async () => {
    const at = await pc({ "library.json": "{}", "hotkeys.json": await sample("hotkeys.v2.json"), "module-data/$tavora/hotkeys.json": '{"version":2,"hotkeys":[]}', "module-data/$tavora/later.json": "{}" });
    const paths = (await scanCopy(at.roots)).map((file) => file.path).sort();
    // What a later Tavora may carry is carried on, as an older one does.
    expect(paths).toEqual(["hotkeys.json", "library.json", "module-data/$tavora/later.json"]);
  });

  it("count as a change before a newer copy only when they hold something the user made", async () => {
    const at = await pc({ "library.json": "{}", "game-overlays.json": onlySeen({ "elden-ring": { width: 1920, height: 1080 } }) });
    const libraryInfo = await stat(path.join(at.userData, "library.json"));
    const synced = { version: 1, pictures: true, files: { "library.json": { size: libraryInfo.size, mtimeMs: libraryInfo.mtimeMs, sha256: "0".repeat(64), parts: [] } } };
    expect(await hasLocalChanges(at.roots, synced)).toBe(false);
    await writeFile(path.join(at.userData, "game-overlays.json"), await sample("game-overlays.v5.json"));
    expect(await hasLocalChanges(at.roots, synced)).toBe(true);
    await writeFile(path.join(at.userData, "game-overlays.json"), onlySeen({}));
    await writeFile(path.join(at.userData, "overlays.json"), await sample("overlays.v2.json"));
    expect(await hasLocalChanges(at.roots, synced)).toBe(true);
    // Damaged, it counts: the user chooses.
    await rm(path.join(at.userData, "overlays.json"));
    await writeFile(path.join(at.userData, "hotkeys.json"), "{not json");
    expect(await hasLocalChanges(at.roots, synced)).toBe(true);
  });
});

describe("the overlay files, as Tavora runs the copy", () => {
  it("bring PC A's overlays, links and keys to PC B, which keeps its own window sizes", async () => {
    const { cloud, b, atB } = await twoPcs(
      { "library.json": '{"version":2,"workspaces":{"poe2":{}}}', "hotkeys.json": await sample("hotkeys.v2.json"), "overlays.json": await sample("overlays.v2.json"), "game-overlays.json": await sample("game-overlays.v5.json") },
      { "library.json": '{"version":2,"workspaces":{}}', "game-overlays.json": onlySeen({ "elden-ring": { width: 3440, height: 1440 } }) },
    );
    expect(await read(b.userData, "hotkeys.json")).toBe(await sample("hotkeys.v2.json"));
    expect(await read(b.userData, "overlays.json")).toBe(await sample("overlays.v2.json"));
    const setups = JSON.parse(await read(b.userData, "game-overlays.json"));
    expect(setups.setups).toEqual((await json("game-overlays.v5.json")).setups);
    expect(setups.layout.seen).toEqual({ "elden-ring": { width: 3440, height: 1440 } });
    expect(setups.exclusiveHintShown).toBe(true);
    // B's own window sizes are not a change to send back.
    await atB.sync.sync(true);
    expect(await remoteVersion(cloud)).toBe(1);
  });

  it("never sends what modules publish to a link, and two PCs publishing at once are no conflict", async () => {
    const subject = { owner: "official", moduleId: "tavora.clock-counter", workspaceId: "poe2", key: "deaths" };
    const cloud = await service();
    // A was on a Tavora from before: its overlays.json still holds what the link showed.
    const a = await pc({ "library.json": "{}", "overlays.json": await sample("overlays.v2.json") });
    const aStore = await OverlayStore.load(a.userData);
    // Every store is saved before the copy looks for changes, as Tavora does.
    const atA = tavora(cloud, a, { flush: () => aStore.save() });
    await atA.sync.beforeLoad();
    await atA.sync.turnOn();
    const recovery = atA.sync.view().recoveryKey!;
    const look = await pc();
    await cloud.client().download(atA.sync.shareableKey()!, look.roots, path.join(look.root, "staging"));
    const sent = JSON.parse(await read(path.join(look.root, "staging"), "overlays.json")) as { links: Record<string, unknown>[] };
    expect(sent.links).toHaveLength(1);
    expect(sent.links[0]).not.toHaveProperty("state");
    expect(aStore.peek(subject)?.state).toEqual({ count: 12, label: "Deaths" });

    const b = await pc({ "library.json": "{}" });
    const joining = tavora(cloud, b);
    await joining.sync.beforeLoad();
    await joining.sync.turnOn();
    await joining.sync.enterKey(recovery);
    if (joining.sync.view().conflict) await joining.sync.keep("cloud");
    const taking = tavora(cloud, b);
    await taking.sync.beforeLoad();
    const bStore = await OverlayStore.load(b.userData);
    const atB = tavora(cloud, b, { flush: () => bStore.save() });
    await atB.sync.beforeLoad();
    const version = await remoteVersion(cloud);
    // The same link on both PCs, from the copy; B shows nothing until something is published there.
    expect(bStore.peek(subject)?.link.token).toBe(aStore.peek(subject)?.link.token);
    expect(bStore.peek(subject)?.state).toBeNull();

    for (const count of [1, 2, 3]) {
      aStore.publish(subject, { count });
      bStore.publish(subject, { count: count * 10 });
      await Promise.all([atA.sync.sync(true), atB.sync.sync(true)]);
    }
    expect(await remoteVersion(cloud)).toBe(version);
    expect(atA.sync.view()).toMatchObject({ conflict: false });
    expect(atB.sync.view()).toMatchObject({ conflict: false });
    expect(await hasLocalChanges(b.roots, await loadCopyState(path.join(b.userData, "cloud-copy.json")))).toBe(false);
    // Each PC shows what it published itself.
    expect((await OverlayStore.load(a.userData)).peek(subject)?.state).toEqual({ count: 3 });
    expect((await OverlayStore.load(b.userData)).peek(subject)?.state).toEqual({ count: 30 });

    // A restarted B asks nothing either, and a new link still goes along.
    const restarted = tavora(cloud, b, { flush: () => bStore.save() });
    await restarted.sync.beforeLoad();
    expect(restarted.sync.view()).toMatchObject({ conflict: false });
    bStore.link({ ...subject, key: "kills" });
    await restarted.sync.sync(true);
    expect(await remoteVersion(cloud)).toBe(version! + 1);
  });

  it("asks once when this PC made overlays the copy never had and a newer copy has others", async () => {
    const { cloud, a, b, atA } = await twoPcs({ "library.json": "{}" }, { "library.json": "{}" });
    await writeFile(path.join(a.userData, "hotkeys.json"), await sample("hotkeys.v2.json"));
    await atA.sync.sync(true);
    expect(await remoteVersion(cloud)).toBe(2);
    await writeFile(path.join(b.userData, "hotkeys.json"), JSON.stringify({ version: 2, hotkeys: [{ owner: "official", moduleId: "tavora.clock-counter", workspaceId: "poe2", action: "increment", target: "kills", label: "Kills", accelerator: "Ctrl+Shift+K" }] }));
    const restarted = tavora(cloud, b);
    await restarted.sync.beforeLoad();
    expect(restarted.sync.view()).toMatchObject({ conflict: true, conflictKind: null });
    expect(JSON.parse(await read(b.userData, "hotkeys.json")).hotkeys[0].target).toBe("kills");
  });

  it("takes a newer copy without asking when this PC's never-synced overlay file is only window sizes", async () => {
    const { cloud, a, b, atA } = await twoPcs({ "library.json": "{}" }, { "library.json": "{}" });
    await writeFile(path.join(a.userData, "game-overlays.json"), await sample("game-overlays.v5.json"));
    await atA.sync.sync(true);
    await writeFile(path.join(b.userData, "game-overlays.json"), onlySeen({ "elden-ring": { width: 1280, height: 720 } }));
    const restarted = tavora(cloud, b);
    await restarted.sync.beforeLoad();
    expect(restarted.sync.view()).toMatchObject({ conflict: false });
    const taken = JSON.parse(await read(b.userData, "game-overlays.json"));
    expect(taken.setups).toEqual((await json("game-overlays.v5.json")).setups);
    expect(taken.layout.seen).toEqual({ "elden-ring": { width: 1280, height: 720 } });
  });

  it("asks before anything goes up when an overlay file this PC synced can't be read", async () => {
    const { cloud, b } = await twoPcs({ "library.json": "{}", "overlays.json": await sample("overlays.v2.json") }, { "library.json": "{}" });
    await writeFile(path.join(b.userData, "overlays.json"), "{damaged");
    const restarted = tavora(cloud, b);
    await restarted.sync.beforeLoad();
    await restarted.sync.checkDataFiles();
    expect(restarted.sync.view()).toMatchObject({ conflict: true, conflictKind: "lost" });
    await expect(restarted.sync.sync(true)).rejects.toMatchObject({ key: "cloudCopy.error.conflict" });
  });

  it("go back to this PC's own when the user keeps this PC's side after a swap stopped halfway", async () => {
    const notes = "module-data/official/tavora.notes";
    const cloud = await service();
    const a = await pc({ "library.json": '{"version":2,"workspaces":{"poe2":{}}}', "hotkeys.json": await sample("hotkeys.v2.json"), "overlays.json": await sample("overlays.v2.json"), "game-overlays.json": await sample("game-overlays.v5.json"), [`${notes}/a.json`]: "a" });
    const atA = tavora(cloud, a);
    await atA.sync.beforeLoad();
    await atA.sync.turnOn();
    const key = atA.sync.view().recoveryKey!;
    const mine = JSON.stringify({ version: 2, hotkeys: [{ owner: "official", moduleId: "tavora.clock-counter", workspaceId: "poe2", action: "increment", target: "kills", label: "Kills", accelerator: "Ctrl+Shift+K" }] });
    const mySetups = onlySeen({ "elden-ring": { width: 800, height: 600 } });
    const b = await pc({ "library.json": '{"version":2,"workspaces":{}}', "hotkeys.json": mine, "game-overlays.json": mySetups, [`${notes}/b.json`]: "b" });
    const joining = tavora(cloud, b);
    await joining.sync.beforeLoad();
    await joining.sync.turnOn();
    await joining.sync.enterKey(key);
    expect(joining.sync.view()).toMatchObject({ conflict: true });
    await joining.sync.keep("cloud");

    // The overlay files go in first; module-data after them is held, and the swap stops there.
    held = (from) => from === path.join(b.userData, "cloud-copy-staging", "data", "module-data");
    const stopped = tavora(cloud, b);
    await stopped.sync.beforeLoad();
    held = () => false;
    expect(await read(b.userData, "hotkeys.json")).toBe(await sample("hotkeys.v2.json"));
    expect(await read(b.userData, "overlays.json")).toBe(await sample("overlays.v2.json"));
    expect(stopped.sync.view()).toMatchObject({ conflict: true });

    await stopped.sync.keep("pc");
    const back = tavora(cloud, b);
    await back.sync.beforeLoad();
    // Going back sticks: the user still chooses a side.
    expect(back.sync.view()).toMatchObject({ conflict: true });
    expect(await read(b.userData, "hotkeys.json")).toBe(mine);
    expect(await read(b.userData, "game-overlays.json")).toBe(mySetups);
    // B had no links: the copy's go again.
    await expect(stat(path.join(b.userData, "overlays.json"))).rejects.toMatchObject({ code: "ENOENT" });
    expect(await read(b.userData, `${notes}/b.json`)).toBe("b");
  });

  describe("on a PC that ran an older Tavora with the copy on", () => {
    /**
     * B as an older Tavora leaves it: the copy's overlay files carried in module-data/$tavora and named there in its
     * state, and B's own (`own`, never synced) in their places.
     */
    async function asOlderLeftIt(b: Pc, own: Record<string, string | null>) {
      const file = path.join(b.userData, "cloud-copy.json");
      const state = await loadCopyState(file);
      for (const [name, content] of Object.entries(own)) {
        const carried = path.join(b.userData, ...carriedPath(name).split("/"));
        await mkdir(path.dirname(carried), { recursive: true });
        await rename(path.join(b.userData, name), carried);
        state.files[carriedPath(name)] = state.files[name]!;
        delete state.files[name];
        if (content !== null) await writeFile(path.join(b.userData, name), content);
      }
      await saveCopyState(file, state);
    }
    const aFiles = async () => ({ "library.json": "{}", "hotkeys.json": await sample("hotkeys.v2.json"), "game-overlays.json": await sample("game-overlays.v5.json") });

    it("puts the copy's in place where this PC has none, or only window sizes, keeping those", async () => {
      const { cloud, b } = await twoPcs(await aFiles(), { "library.json": "{}" });
      await asOlderLeftIt(b, { "hotkeys.json": null, "game-overlays.json": onlySeen({ "elden-ring": { width: 800, height: 600 } }) });
      const restarted = tavora(cloud, b);
      await restarted.sync.beforeLoad();
      expect(restarted.sync.view()).toMatchObject({ conflict: false });
      expect(await read(b.userData, "hotkeys.json")).toBe(await sample("hotkeys.v2.json"));
      const setups = JSON.parse(await read(b.userData, "game-overlays.json"));
      expect(setups.setups).toEqual((await json("game-overlays.v5.json")).setups);
      expect(setups.layout.seen).toEqual({ "elden-ring": { width: 800, height: 600 } });
      await expect(stat(path.join(b.userData, "module-data", "$tavora"))).rejects.toMatchObject({ code: "ENOENT" });
      const state = await loadCopyState(path.join(b.userData, "cloud-copy.json"));
      expect(Object.keys(state.files).sort()).toEqual(["game-overlays.json", "hotkeys.json", "library.json"]);
      // Nothing of it is a change to send.
      await restarted.sync.sync(true);
      expect(await remoteVersion(cloud)).toBe(1);
    });

    it("asks when this PC made its own, also with no newer copy, and Keep this PC's sends them", async () => {
      const { cloud, b } = await twoPcs(await aFiles(), { "library.json": "{}" });
      const mine = JSON.stringify({ version: 2, hotkeys: [{ owner: "official", moduleId: "tavora.clock-counter", workspaceId: "poe2", action: "increment", target: "kills", label: "Kills", accelerator: "Ctrl+Shift+K" }] });
      await asOlderLeftIt(b, { "hotkeys.json": mine });
      const restarted = tavora(cloud, b);
      await restarted.sync.beforeLoad();
      expect(restarted.sync.view()).toMatchObject({ conflict: true });
      await expect(restarted.sync.sync(true)).rejects.toMatchObject({ key: "cloudCopy.error.conflict" });
      await restarted.sync.keep("pc");
      expect(restarted.sync.view()).toMatchObject({ conflict: false });
      expect(await remoteVersion(cloud)).toBe(2);

      // The next start lets go of what the older Tavora carried, and asks nothing.
      const again = tavora(cloud, b);
      await again.sync.beforeLoad();
      expect(again.sync.view()).toMatchObject({ conflict: false });
      await expect(stat(path.join(b.userData, ...carriedPath("hotkeys.json").split("/")))).rejects.toMatchObject({ code: "ENOENT" });
      expect(await read(b.userData, "hotkeys.json")).toBe(mine);
      // What went up is B's own, under its own name.
      const state = await loadCopyState(path.join(b.userData, "cloud-copy.json"));
      expect(state.version).toBe(2);
      expect(state.files["hotkeys.json"]?.sha256).toBe(createHash("sha256").update(mine).digest("hex"));
      expect(state.files[carriedPath("hotkeys.json")]).toBeUndefined();
    });

    it("asks at an offline start too, and sends nothing meanwhile", async () => {
      const { cloud, b } = await twoPcs(await aFiles(), { "library.json": "{}" });
      await asOlderLeftIt(b, { "hotkeys.json": '{"version":2,"hotkeys":[{"owner":"official","moduleId":"tavora.clock-counter","workspaceId":"poe2","action":"increment","target":"kills","label":"Kills","accelerator":"Ctrl+Shift+K"}]}' });
      const offline = tavora(cloud, b, { offline: true });
      await offline.sync.beforeLoad();
      expect(offline.sync.view()).toMatchObject({ conflict: true });
      await expect(offline.sync.sync(true)).rejects.toMatchObject({ key: "cloudCopy.error.conflict" });
      expect(await remoteVersion(cloud)).toBe(1);
    });

    it("settles them while lost files are asked about, keeping the state parked", async () => {
      const { cloud, b } = await twoPcs(await aFiles(), { "library.json": "{}" });
      await asOlderLeftIt(b, { "hotkeys.json": "{damaged" });
      await writeFile(path.join(b.userData, "library.json"), "{damaged");
      // The first start: both damaged files are set aside, and the library is lost.
      const first = tavora(cloud, b, { offline: true });
      await first.sync.beforeLoad();
      await readSavedFile(path.join(b.userData, "library.json"), { version: 2 }).catch(() => undefined);
      await first.sync.checkDataFiles();
      expect(first.sync.view()).toMatchObject({ conflict: true, conflictKind: "lost" });
      await expect(stat(path.join(b.userData, "cloud-copy.json"))).rejects.toMatchObject({ code: "ENOENT" });

      // The next start puts the copy's hotkeys in place; the state stays parked until the user answers.
      const next = tavora(cloud, b, { offline: true });
      await next.sync.beforeLoad();
      expect(next.sync.view()).toMatchObject({ conflict: true, conflictKind: "lost" });
      expect(await read(b.userData, "hotkeys.json")).toBe(await sample("hotkeys.v2.json"));
      await expect(stat(path.join(b.userData, "cloud-copy.json"))).rejects.toMatchObject({ code: "ENOENT" });
      const parked = await loadCopyState(path.join(b.userData, "cloud-copy-swapping.json"));
      expect(parked.files["hotkeys.json"]).toBeDefined();
      expect(parked.files[carriedPath("hotkeys.json")]).toBeUndefined();
    });

    it("takes a newer copy that older Tavora staged before the update, without asking, and notes the files by their names", async () => {
      const { cloud, a, b, atA } = await twoPcs(await aFiles(), { "library.json": "{}" });
      const key = atA.sync.shareableKey()!;
      await asOlderLeftIt(b, { "hotkeys.json": null, "game-overlays.json": null });
      const changed = JSON.stringify({ version: 2, hotkeys: [] });
      await writeFile(path.join(a.userData, "hotkeys.json"), changed);
      await atA.sync.sync(true);
      // The older Tavora downloaded it, too late to take it at that start: it waits staged, its list naming the carried paths.
      const staging = path.join(b.userData, "cloud-copy-staging");
      const copy = await cloud.client().download(key, olderRoots(b.roots), path.join(staging, "data"));
      expect(Object.keys(copy!.files)).toContain(carriedPath("hotkeys.json"));
      await writeCopyFile(path.join(staging, "copy-list.json"), "list", { v: 1, ...copy! });

      // Offline, so only the staged list can be what is taken.
      const updated = tavora(cloud, b, { offline: true });
      await updated.sync.beforeLoad();
      expect(updated.sync.view()).toMatchObject({ conflict: false });
      expect(await read(b.userData, "hotkeys.json")).toBe(changed);
      expect(JSON.parse(await read(b.userData, "game-overlays.json")).setups).toEqual((await json("game-overlays.v5.json")).setups);
      await expect(stat(path.join(b.userData, ...carriedPath("hotkeys.json").split("/")))).rejects.toMatchObject({ code: "ENOENT" });
      const state = await loadCopyState(path.join(b.userData, "cloud-copy.json"));
      expect(state.version).toBe(2);
      expect(Object.keys(state.files).sort()).toEqual(["game-overlays.json", "hotkeys.json", "library.json"]);
      // Nothing of it is a change to send.
      const online = tavora(cloud, b);
      await online.sync.beforeLoad();
      await online.sync.sync(true);
      expect(await remoteVersion(cloud)).toBe(2);
    });

    it("goes back to the copy this PC had when a staged older list stopped halfway and the user keeps this PC's side", async () => {
      const notes = "module-data/official/tavora.notes";
      const { cloud, a, b, atA } = await twoPcs({ ...(await aFiles()), [`${notes}/a.json`]: "a" }, { "library.json": "{}" });
      const key = atA.sync.shareableKey()!;
      await asOlderLeftIt(b, { "hotkeys.json": null, "game-overlays.json": null });
      await writeFile(path.join(a.userData, "hotkeys.json"), JSON.stringify({ version: 2, hotkeys: [] }));
      await writeFile(path.join(a.userData, `${notes}/a.json`), "a2");
      await atA.sync.sync(true);
      const staging = path.join(b.userData, "cloud-copy-staging");
      const copy = await cloud.client().download(key, olderRoots(b.roots), path.join(staging, "data"));
      await writeCopyFile(path.join(staging, "copy-list.json"), "list", { v: 1, ...copy! });

      held = (from) => from === path.join(staging, "data", "module-data");
      const stopped = tavora(cloud, b, { offline: true });
      await stopped.sync.beforeLoad();
      held = () => false;
      expect(JSON.parse(await read(b.userData, "hotkeys.json")).hotkeys).toEqual([]);
      expect(stopped.sync.view()).toMatchObject({ conflict: true });

      await stopped.sync.keep("pc");
      const back = tavora(cloud, b, { offline: true });
      await back.sync.beforeLoad();
      // Going back sticks: the user still chooses a side.
      expect(back.sync.view()).toMatchObject({ conflict: true });
      // The copy B had before, version 1, in place under its own names.
      expect(await read(b.userData, "hotkeys.json")).toBe(await sample("hotkeys.v2.json"));
      expect(await read(b.userData, "game-overlays.json")).toBe(await sample("game-overlays.v5.json"));
      expect(await read(b.userData, `${notes}/a.json`)).toBe("a");
      await expect(stat(path.join(b.userData, "module-data", "$tavora"))).rejects.toMatchObject({ code: "ENOENT" });
      const state = await loadCopyState(path.join(b.userData, "cloud-copy.json"));
      expect(state.version).toBe(1);
      expect(Object.keys(state.files).filter((name) => !name.startsWith("module-data/")).sort()).toEqual(["game-overlays.json", "hotkeys.json", "library.json"]);

      // Keep this PC's: its side goes up with the overlay files it had.
      const online = tavora(cloud, b);
      await online.sync.beforeLoad();
      await online.sync.keep("pc");
      expect(await remoteVersion(cloud)).toBe(3);
      const look = await pc();
      await cloud.client().download(key, look.roots, path.join(look.root, "staging"));
      expect(await read(path.join(look.root, "staging"), "hotkeys.json")).toBe(await sample("hotkeys.v2.json"));
      expect(await read(path.join(look.root, "staging"), "game-overlays.json")).toBe(await sample("game-overlays.v5.json"));
    });

    it("asks when this PC made its own, and Use the cloud copy puts the copy's in place", async () => {
      const { cloud, b } = await twoPcs(await aFiles(), { "library.json": "{}" });
      const mine = JSON.stringify({ version: 2, hotkeys: [{ owner: "official", moduleId: "tavora.clock-counter", workspaceId: "poe2", action: "increment", target: "kills", label: "Kills", accelerator: "Ctrl+Shift+K" }] });
      await asOlderLeftIt(b, { "hotkeys.json": mine });
      const restarted = tavora(cloud, b);
      await restarted.sync.beforeLoad();
      await restarted.sync.keep("cloud");
      expect(restarted.events.restarts).toBe(1);
      const taking = tavora(cloud, b);
      await taking.sync.beforeLoad();
      expect(taking.sync.view()).toMatchObject({ conflict: false });
      expect(await read(b.userData, "hotkeys.json")).toBe(await sample("hotkeys.v2.json"));
      await expect(stat(path.join(b.userData, ...carriedPath("hotkeys.json").split("/")))).rejects.toMatchObject({ code: "ENOENT" });
    });
  });
});
