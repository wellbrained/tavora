import { mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CloudCopy, CopyError, EMPTY_STATE, hasLocalChanges, loadCopyState, safeCopyPath, saveCopyState, ServiceStorage, swapInCopy, type CopyState } from "./cloud-copy";
import { cleanUp, loadServiceFirst, OWNER, pc, service } from "./cloud-copy.test-helper";
import { copyKeys, newCopyKey, open, parseRecoveryKey, partId, recoveryKey, seal } from "./copy-crypto";

loadServiceFirst();

describe("the copy's encryption", () => {
  it("opens what it sealed, and nothing sealed with another key", () => {
    const keys = copyKeys(newCopyKey());
    const text = Buffer.from("notes ".repeat(500));
    const sealed = seal(keys, text);
    expect(sealed.length).toBeLessThan(text.length); // compressed
    expect(open(keys, sealed).equals(text)).toBe(true);
    expect(() => open(copyKeys(newCopyKey()), sealed)).toThrow();
    const changed = Buffer.from(sealed);
    changed.writeUInt8(changed.readUInt8(20) ^ 1, 20);
    expect(() => open(keys, changed)).toThrow();
  });

  it("names a part by its content, differently for every key", () => {
    const key = newCopyKey();
    const a = partId(copyKeys(key), Buffer.from("same"));
    expect(partId(copyKeys(key), Buffer.from("same")).equals(a)).toBe(true);
    expect(partId(copyKeys(newCopyKey()), Buffer.from("same")).equals(a)).toBe(false);
  });

  it("writes the key as a recovery key and reads it back, forgiving case, spaces and look-alike letters", () => {
    const key = newCopyKey();
    const text = recoveryKey(key);
    expect(text).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){13}[0-9A-HJKMNP-TV-Z]{2}$/);
    expect(parseRecoveryKey(text)?.equals(key)).toBe(true);
    const sloppy = ` ${text.toLowerCase().replace(/-/g, " ").replace(/0/g, "o").replace(/1/g, "l")} `;
    expect(parseRecoveryKey(sloppy)?.equals(key)).toBe(true);
  });

  it("refuses a recovery key with a typo", () => {
    const text = recoveryKey(newCopyKey());
    const typo = (text[0] === "A" ? "B" : "A") + text.slice(1);
    expect(parseRecoveryKey(typo)).toBeNull();
    expect(parseRecoveryKey(text.slice(0, -1))).toBeNull();
    expect(parseRecoveryKey("")).toBeNull();
  });
});

afterEach(cleanUp);

const read = (dir: string, name: string) => readFile(path.join(dir, name), "utf8");

describe("the cloud copy", () => {
  it("takes a PC's data to another PC, keeping what that PC had as a local backup", async () => {
    const key = newCopyKey();
    const { client } = await service();
    const a = await pc({
      "library.json": '{"version":1,"games":["elden-ring"]}',
      "workspace.json": "{}",
      "module-data/tavora.notes/elden-ring/storage.json": '{"a":1}',
      "game-icons/elden-ring.png": "png",
      [`module-blobs/${OWNER}/notes/picture.webp`]: "webp",
      "module-blobs/my-own-photo.jpg": "not Tavora's",
      "modules/dice/manifest.json": '{"id":"dice"}',
      "module-owners.json": '{"folders":{}}',
    });
    const uploaded = await client().upload(key, a.roots, EMPTY_STATE);
    expect(uploaded).toMatchObject({ status: "uploaded", pictures: true, state: { version: 1 } });
    if (uploaded.status !== "uploaded") return;
    expect(Object.keys(uploaded.state.files).sort()).toEqual(["game-icons/elden-ring.png", "library.json", `module-blobs/${OWNER}/notes/picture.webp`, "module-data/tavora.notes/elden-ring/storage.json", "module-owners.json", "modules/dice/manifest.json", "workspace.json"]);
    expect(await client().remote()).toMatchObject({ version: 1 });

    const b = await pc({ "library.json": '{"version":1,"games":[]}', "module-data/other/x.json": "old", "module-blobs/holiday.jpg": "mine" });
    const staging = path.join(b.root, "staging");
    const copy = await client().download(key, b.roots, staging);
    expect(copy).toMatchObject({ version: 1, pictures: true });
    const kept = path.join(b.root, "before-cloud");
    const state = await swapInCopy(staging, b.roots, kept, copy!);
    expect(await read(b.userData, "library.json")).toBe('{"version":1,"games":["elden-ring"]}');
    expect(await read(b.userData, "module-data/tavora.notes/elden-ring/storage.json")).toBe('{"a":1}');
    expect(await read(b.moduleFiles, `${OWNER}/notes/picture.webp`)).toBe("webp");
    // The installed modules come along, so the layout's panels have them.
    expect(await read(b.userData, "modules/dice/manifest.json")).toBe('{"id":"dice"}');
    // The user's own files in that folder stay where they are, and never went up.
    expect(await read(b.moduleFiles, "holiday.jpg")).toBe("mine");
    // What B had is kept aside.
    expect(await read(kept, "library.json")).toBe('{"version":1,"games":[]}');
    expect(await read(kept, "module-data/other/x.json")).toBe("old");
    expect(state.version).toBe(1);
    expect(await hasLocalChanges(b.roots, state)).toBe(false);
  });

  it("uploads nothing when nothing changed, and only new parts when something did", async () => {
    const key = newCopyKey();
    const { client, routes } = await service();
    const a = await pc({ "library.json": "{}", "module-data/m/g/storage.json": "x".repeat(1000) });
    const first = await client().upload(key, a.roots, EMPTY_STATE);
    if (first.status !== "uploaded") throw new Error(first.status);
    routes.length = 0;
    expect(await client().upload(key, a.roots, first.state)).toEqual({ status: "unchanged" });
    expect(routes).toEqual([]);

    await writeFile(path.join(a.userData, "library.json"), '{"changed":true}');
    expect(await hasLocalChanges(a.roots, first.state)).toBe(true);
    const second = await client().upload(key, a.roots, first.state);
    expect(second).toMatchObject({ status: "uploaded", state: { version: 2 } });
    // One upload of parts (only library.json's), then the new version.
    expect(routes).toEqual(["POST /v1/account/copy/parts", "PUT /v1/account/copy"]);
  });

  it("saves a new version for a PC whose side was kept although nothing changed, sending no part again, and keeps that mark on disk", async () => {
    const key = newCopyKey();
    const { client, routes } = await service();
    const a = await pc({ "library.json": "{}", "module-data/m/g/storage.json": "x".repeat(1000) });
    const first = await client().upload(key, a.roots, EMPTY_STATE);
    if (first.status !== "uploaded") throw new Error(first.status);
    const kept: CopyState = { ...first.state, kept: true };
    const file = path.join(a.root, "cloud-copy.json");
    await saveCopyState(file, kept);
    expect(await loadCopyState(file)).toEqual(kept);
    expect(await hasLocalChanges(a.roots, kept)).toBe(true);

    routes.length = 0;
    const totals: number[] = [];
    const again = await client().upload(key, a.roots, kept, (_done, total) => totals.push(total));
    expect(again).toMatchObject({ status: "uploaded", state: { version: 2 } });
    // No file was read again (nothing to read, by size and date), and only the new list was sent.
    expect(totals).toEqual([0]);
    expect(routes).toEqual(["PUT /v1/account/copy"]);
    if (again.status !== "uploaded") return;
    expect(again.state.kept).toBeUndefined();
    await saveCopyState(file, again.state);
    expect(await loadCopyState(file)).toEqual(again.state);
  });

  it("gives a conflict to a PC that missed a newer version, instead of overwriting it", async () => {
    const key = newCopyKey();
    const { client } = await service();
    const a = await pc({ "library.json": "a" });
    const fromA = await client().upload(key, a.roots, EMPTY_STATE);
    if (fromA.status !== "uploaded") throw new Error(fromA.status);

    const b = await pc({ "library.json": "b" });
    const copy = await client().download(key, b.roots, path.join(b.root, "staging"));
    const stateB = await swapInCopy(path.join(b.root, "staging"), b.roots, path.join(b.root, "kept"), copy!);
    await writeFile(path.join(b.userData, "library.json"), "changed on b");
    expect(await client().upload(key, b.roots, stateB)).toMatchObject({ status: "uploaded", state: { version: 2 } });

    await writeFile(path.join(a.userData, "library.json"), "changed on a");
    expect(await client().upload(key, a.roots, fromA.state)).toEqual({ status: "conflict", version: 2 });
    // A new PC that turns the copy on where one exists gets the same question.
    expect(await client().upload(key, (await pc({ "library.json": "c" })).roots, EMPTY_STATE)).toEqual({ status: "conflict", version: 2 });
  });

  it("refuses an older copy the service hands out as a newer version, and still reads copies saved without a sealed base", async () => {
    const key = newCopyKey();
    const { client } = await service();
    const a = await pc({ "library.json": "first" });
    const first = await client().upload(key, a.roots, EMPTY_STATE);
    if (first.status !== "uploaded") throw new Error(first.status);
    const old = await client().storage.manifest();
    await writeFile(path.join(a.userData, "library.json"), "second");
    const second = await client().upload(key, a.roots, first.state);
    if (second.status !== "uploaded") throw new Error(second.status);
    const keys = copyKeys(key);
    const current = (await client().storage.manifest())!;
    expect(JSON.parse(open(keys, current.sealed).toString("utf8"))).toMatchObject({ base: 1 });

    // A broken-into service keeps the first manifest and serves it with a higher version.
    const replaying = (sealed: Uint8Array, version: number) => {
      const real = client();
      return new CloudCopy(Object.assign(Object.create(Object.getPrototypeOf(real.storage)), real.storage, { manifest: async () => ({ version, sealed }) }));
    };
    const b = await pc();
    await expect(replaying(old!.sealed, 3).download(key, b.roots, path.join(b.root, "staging"), second.state.version)).rejects.toMatchObject({ reason: "older" });
    // A list served as a version it can't be (saved on top of 1, so at least 2) is damaged, though all its parts are there.
    await expect(replaying(current.sealed, 1).download(key, b.roots, path.join(b.root, "staging"))).rejects.toMatchObject({ reason: "damaged" });
    // The real newer copy still comes down to a PC that has the first.
    expect(await client().download(key, b.roots, path.join(b.root, "staging"), first.state.version)).toMatchObject({ version: second.state.version });

    // A copy saved by an older Tavora has no base and stays readable, for a PC that never saw a sealed one.
    const legacy = seal(keys, Buffer.from(JSON.stringify({ v: 1, pictures: true, files: [] })));
    const taken = await replaying(legacy, 5).download(key, b.roots, path.join(b.root, "staging"), second.state.version);
    expect(taken).toMatchObject({ version: 5, files: {} });
    expect(taken?.sealed).toBeUndefined();
    // Once this PC has seen a sealed one, a list without a sealed version is an old one served again: older, at any version.
    for (const version of [9, 1000]) {
      await expect(replaying(legacy, version).download(key, b.roots, path.join(b.root, "staging"), second.state.version, { sealed: true })).rejects.toMatchObject({ reason: "older" });
    }
    // The user's own choices (no version to compare with) still take it.
    expect(await replaying(legacy, 9).download(key, b.roots, path.join(b.root, "staging"), 0, { sealed: true })).toMatchObject({ version: 9 });
    // A sealed copy says so, and so does the state it becomes.
    const real = await client().download(key, b.roots, path.join(b.root, "staging"), first.state.version, { sealed: true });
    expect(real).toMatchObject({ version: second.state.version, sealed: true, marked: true });
    expect(second.state).toMatchObject({ sealed: true, marked: true });
    const swapped = await swapInCopy(path.join(b.root, "staging"), b.roots, path.join(b.root, "kept"), real!);
    expect(swapped).toMatchObject({ sealed: true, marked: true });
    const file = path.join(b.root, "cloud-copy.json");
    await saveCopyState(file, swapped);
    expect(await loadCopyState(file)).toEqual(swapped);
  });

  it("cannot be opened with another recovery key", async () => {
    const { client } = await service();
    const a = await pc({ "library.json": "secret" });
    await client().upload(newCopyKey(), a.roots, EMPTY_STATE);
    const b = await pc();
    await expect(client().download(newCopyKey(), b.roots, path.join(b.root, "staging"))).rejects.toMatchObject({ reason: "damaged" });
  });

  it("splits big files into parts and puts them back together", async () => {
    const key = newCopyKey();
    const { client } = await service();
    const big = Buffer.alloc(9 * 1024 * 1024);
    for (let index = 0; index < big.length; index += 4096) big.writeUInt32BE(index, index);
    const a = await pc({ "library.json": "{}" });
    await mkdir(path.join(a.moduleFiles, OWNER), { recursive: true });
    await writeFile(path.join(a.moduleFiles, OWNER, "big.png"), big);
    await mkdir(path.join(a.userData, "module-data", "m"), { recursive: true });
    await writeFile(path.join(a.userData, "module-data", "m", "empty.json"), "");
    const uploaded = await client().upload(key, a.roots, EMPTY_STATE);
    if (uploaded.status !== "uploaded") throw new Error(uploaded.status);
    expect(uploaded.state.files[`module-blobs/${OWNER}/big.png`]?.parts).toHaveLength(3);
    const b = await pc();
    const copy = await client().download(key, b.roots, path.join(b.root, "staging"));
    await swapInCopy(path.join(b.root, "staging"), b.roots, path.join(b.root, "kept"), copy!);
    expect((await readFile(path.join(b.moduleFiles, OWNER, "big.png"))).equals(big)).toBe(true);
  });

  it("answers null without a copy, and is gone after Delete", async () => {
    const key = newCopyKey();
    const { client } = await service();
    const a = await pc({ "library.json": "{}" });
    expect(await client().remote()).toBeNull();
    expect(await client().download(key, a.roots, path.join(a.root, "staging"))).toBeNull();
    await client().upload(key, a.roots, EMPTY_STATE);
    await client().remove();
    expect(await client().remote()).toBeNull();
  });

  it("needs a sign-in", async () => {
    const copy = new CloudCopy(new ServiceStorage({ baseUrl: "http://tavora.test/v1/account", fetch: fetch, token: () => null }));
    await expect(copy.remote()).rejects.toBeInstanceOf(CopyError);
    await expect(copy.remote()).rejects.toMatchObject({ reason: "signed-out" });
  });

  it("notices changes by size and date", async () => {
    const a = await pc({ "library.json": "{}" });
    const file = path.join(a.userData, "library.json");
    await utimes(file, 1000, 1000);
    const state: CopyState = { version: 1, pictures: true, files: { "library.json": { size: 2, mtimeMs: 1_000_000, sha256: "0".repeat(64), parts: [] } } };
    expect(await hasLocalChanges(a.roots, state)).toBe(false);
    await writeFile(path.join(a.userData, "profile.json"), "{}");
    expect(await hasLocalChanges(a.roots, state)).toBe(true);
  });
});

describe("paths in a copy", () => {
  it("only takes paths under the copy's own parts", async () => {
    const { roots } = await pc();
    expect(safeCopyPath("library.json", roots)).toBe("library.json");
    expect(safeCopyPath("module-data/a/b.json", roots)).toBe("module-data/a/b.json");
    expect(safeCopyPath(`module-blobs/${OWNER}/x.png`, roots)).toBe(`module-blobs/${OWNER}/x.png`);
    for (const bad of ["../library.json", "module-data/../../x", "module-data", "library.json/x", "elsewhere/x", "/library.json", "module-data//x", "module-data/a\\b", "module-blobs/photo.jpg", "C:/x", 5]) {
      expect(safeCopyPath(bad, roots)).toBeNull();
    }
  });
});
