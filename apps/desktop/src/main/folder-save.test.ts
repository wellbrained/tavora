import { mkdir, mkdtemp, readdir, readFile, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { BUILT_IN_FILE_RULES, folderKey, type FileRules, type FolderAccess } from "@tavora/module-schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostError } from "./errors";
import { planSave, readSaveItems, undoSave, writeSave, type SaveItem } from "./folder-save-files";
import { FolderSaveService, serveFolderSave } from "./folder-save-host";
import { FolderSaveStore, KEEP_SAVES, sha256 } from "./folder-save-store";
import { PendingQuestions } from "./pending-questions";
import type { InstalledModule } from "./registry";

const ENTRY: FolderAccess = { path: "Documents/StarCraft II", read: ["sc2hotkeys"], save: ["Accounts/*/Hotkeys/*.SC2Hotkeys", "*.SC2Hotkeys"] };
const ACCOUNT = "Accounts/2-S2-1-4417781";

let dir: string;
let base: string;
let userData: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "tavora-save-"));
  base = path.join(dir, "StarCraft II");
  userData = path.join(dir, "data");
  await mkdir(path.join(base, ACCOUNT, "Hotkeys"), { recursive: true });
  await mkdir(userData);
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const at = (inside: string) => path.join(base, ...inside.split("/"));
async function put(inside: string, text: string): Promise<number> {
  await mkdir(path.dirname(at(inside)), { recursive: true });
  await writeFile(at(inside), text);
  // A whole second back, so a later write always has another time.
  const when = new Date(Date.now() - 5_000);
  await utimes(at(inside), when, when);
  return Math.floor((await stat(at(inside))).mtimeMs);
}
const item = (inside: string, data: string, ifModified: number | null, label?: string): { item: SaveItem; data: Buffer } => ({
  item: readSaveItems([{ path: inside, size: Buffer.byteLength(data), text: true, ifModified, ...(label ? { label } : {}) }])[0]!,
  data: Buffer.from(data),
});
const plan = (files: ReturnType<typeof item>[]) => planSave(base, ENTRY, files.map((file) => file.item), files.map((file) => file.data));
async function failsWith(run: Promise<unknown>, code: string): Promise<HostError> {
  const error = await run.then(() => null, (thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(HostError);
  expect((error as HostError).code).toBe(code);
  return error as HostError;
}

describe("the list a module sends", () => {
  it("takes paths inside the folder, each once, never one inside another's place", () => {
    expect(readSaveItems([{ path: "a/b.ini", size: 3, text: true, ifModified: null, label: "  EU\u0007 · Nik‮ " }])).toEqual([{ path: "a/b.ini", parts: ["a", "b.ini"], size: 3, text: true, ifModified: null, label: "EU · Nik" }]);
    for (const files of [[], [{ path: "../x.ini", size: 1, text: true, ifModified: null }], [{ path: "x.ini", size: -1, text: true, ifModified: null }], [{ path: "x.ini", size: 1, text: "yes", ifModified: null }], [{ path: "x.ini", size: 1, text: true, ifModified: 1.5 }]]) {
      expect(() => readSaveItems(files), JSON.stringify(files)).toThrow(HostError);
    }
    expect(() => readSaveItems([{ path: "X.ini", size: 1, text: true, ifModified: null }, { path: "x.INI", size: 1, text: true, ifModified: null }])).toThrow("listed twice");
    expect(() => readSaveItems([{ path: "a.ini", size: 1, text: true, ifModified: null }, { path: "a.ini/b.ini", size: 1, text: true, ifModified: null }])).toThrow("as a folder");
    expect(() => readSaveItems([{ path: "a.ini", size: 51 * 1024 * 1024, text: false, ifModified: null }])).toThrow("50 MB");
    for (const name of ["CONFIG~1.INI", "a\u202Eini.txt", "a\u200Bb.ini", `${"a".repeat(201)}.ini`]) expect(() => readSaveItems([{ path: name, size: 1, text: true, ifModified: null }]), name).toThrow("hidden marks");
  });
});

describe("saving files into a folder", () => {
  it("saves new files and replaces the one the module read, keeping it for Undo", async () => {
    const read = await put(`${ACCOUNT}/Hotkeys/Nik.SC2Hotkeys`, "Stop/Marine=S\n");
    const plans = await plan([item(`${ACCOUNT}/Hotkeys/Nik.SC2Hotkeys`, "Stop/Marine=D\n", read, "EU · Nik"), item("Nik.SC2Hotkeys", "copy\n", null)]);
    expect(plans.map((one) => [one.item.path, one.old?.toString() ?? null])).toEqual([[`${ACCOUNT}/Hotkeys/Nik.SC2Hotkeys`, "Stop/Marine=S\n"], ["Nik.SC2Hotkeys", null]]);
    const store = new FolderSaveStore(userData, "local", "local.hotkeys");
    const id = await writeSave(store, base, ENTRY.path, "Save hotkey profile", plans);
    expect(await readFile(at(`${ACCOUNT}/Hotkeys/Nik.SC2Hotkeys`), "utf8")).toBe("Stop/Marine=D\n");
    expect(await readFile(at("Nik.SC2Hotkeys"), "utf8")).toBe("copy\n");
    // No temp file is left, and none would show to the module (a name starting with a dot).
    expect((await readdir(base)).sort()).toEqual(["Accounts", "Nik.SC2Hotkeys"]);
    const [saved] = await store.list();
    expect(saved).toMatchObject({ id, state: "saved", title: "Save hotkey profile", files: [{ label: "EU · Nik", oldSize: 14 }, { oldSize: null }] });

    expect(await undoSave(store, saved!)).toEqual({ changed: [], held: [] });
    expect(await readFile(at(`${ACCOUNT}/Hotkeys/Nik.SC2Hotkeys`), "utf8")).toBe("Stop/Marine=S\n");
    await expect(stat(at("Nik.SC2Hotkeys"))).rejects.toThrow();
    expect((await store.list())[0]).toMatchObject({ id, state: "undone" });
    await expect(undoSave(store, (await store.list())[0]!)).rejects.toThrow("can't be undone");
  });

  it("makes the folders a pattern names, never one for *, and Undo takes them away again", async () => {
    await failsWith(plan([item("Accounts/9-S2-1-1/Hotkeys/Nik.SC2Hotkeys", "x", null)]), "BAD_REQUEST");
    await rm(path.join(base, ACCOUNT, "Hotkeys"), { recursive: true });
    const plans = await plan([item(`${ACCOUNT}/Hotkeys/Nik.SC2Hotkeys`, "x", null)]);
    expect(plans[0]!.make).toEqual([[...ACCOUNT.split("/"), "Hotkeys"]]);
    const store = new FolderSaveStore(userData, "local", "local.hotkeys");
    await writeSave(store, base, ENTRY.path, null, plans);
    expect(await readFile(at(`${ACCOUNT}/Hotkeys/Nik.SC2Hotkeys`), "utf8")).toBe("x");
    expect(await undoSave(store, (await store.list())[0]!)).toEqual({ changed: [], held: [] });
    expect(await readdir(at(ACCOUNT))).toEqual([]);
  });

  it("saves nothing when a file changed since the module read it, or a new one is there by now", async () => {
    const read = await put(`${ACCOUNT}/Hotkeys/A.SC2Hotkeys`, "old");
    await put("B.SC2Hotkeys", "there");
    const error = await failsWith(plan([item(`${ACCOUNT}/Hotkeys/A.SC2Hotkeys`, "new", read - 1000), item("B.SC2Hotkeys", "new", null), item("C.SC2Hotkeys", "new", 5)]), "CONFLICT");
    expect(error.extra.paths).toEqual([`${ACCOUNT}/Hotkeys/A.SC2Hotkeys`, "B.SC2Hotkeys", "C.SC2Hotkeys"]);
  });

  it("never deletes a file it didn't write when a save fails before it wrote anything", async () => {
    const plans = await plan([item("Same.SC2Hotkeys", "same", null)]);
    // The user copies the very same file into place while asked: the save fails, and their copy stays.
    await writeFile(at("Same.SC2Hotkeys"), "same");
    const store = new FolderSaveStore(userData, "local", "local.hotkeys");
    await failsWith(writeSave(store, base, ENTRY.path, null, plans), "CONFLICT");
    expect(await readFile(at("Same.SC2Hotkeys"), "utf8")).toBe("same");
  });

  it("keeps a save and its old files while a file it has to put back is held", async () => {
    const read = await put("A.SC2Hotkeys", "old A");
    const store = new FolderSaveStore(userData, "local", "local.hotkeys");
    await writeSave(store, base, ENTRY.path, null, await plan([item("A.SC2Hotkeys", "new A", read)]));
    const [saved] = await store.list();
    // What Tavora kept of the old file can't be read right now (as when another program holds a file).
    await rm(store.oldFile(saved!.id, 0));
    expect(await undoSave(store, saved!)).toEqual({ changed: [], held: ["A.SC2Hotkeys"] });
    expect((await store.list())[0]).toMatchObject({ id: saved!.id, state: "saved" });
    expect(await readFile(at("A.SC2Hotkeys"), "utf8")).toBe("new A");
  });

  it("puts back a save that couldn't be put back before saving again into the folder", async () => {
    const read = await put("A.SC2Hotkeys", "old A");
    const store = new FolderSaveStore(userData, "local", "local.hotkeys");
    // A save that failed and couldn't be put back (a file was held): it is still `writing`, and A holds its content.
    const plans = await plan([item("A.SC2Hotkeys", "new A", read)]);
    await store.begin({ title: null, folder: ENTRY.path, base, files: [{ path: "A.SC2Hotkeys", label: null, size: 5, sha256: sha256(Buffer.from("new A")), oldSize: 5, oldSha256: sha256(Buffer.from("old A")) }], created: [] }, plans.map((one) => one.old));
    await writeFile(at("A.SC2Hotkeys"), "new A");
    const { module, service } = setUpService(true);
    const { upload } = await service.of(module, { panel: "p1" }, "poe2").start("Documents/StarCraft II", [{ path: "B.SC2Hotkeys", size: 1, text: true, ifModified: null }], undefined);
    const answer = await serveFolderSave(new Request(`tavora-module://local.hotkeys/_folders/save/${upload}`, { method: "POST", body: "b" }), upload, { owner: "local", moduleId: "local.hotkeys", workspaceId: "poe2" });
    expect(answer.status).toBe(200);
    // The stuck save went back first, so it can never take back a later one at the next start.
    expect(await readFile(at("A.SC2Hotkeys"), "utf8")).toBe("old A");
    expect((await store.list()).map((save) => save.state)).toEqual(["saved"]);
  });

  it("checks again right before it writes, and puts back what it wrote when one fails", async () => {
    const read = await put("A.SC2Hotkeys", "old A");
    const plans = await plan([item("New.SC2Hotkeys", "new", null), item("A.SC2Hotkeys", "new A", read)]);
    // The game writes the file while the user is asked.
    await writeFile(at("A.SC2Hotkeys"), "game wrote this");
    const store = new FolderSaveStore(userData, "local", "local.hotkeys");
    const error = await failsWith(writeSave(store, base, ENTRY.path, null, plans), "CONFLICT");
    expect(error.extra.paths).toEqual(["A.SC2Hotkeys"]);
    expect(await readFile(at("A.SC2Hotkeys"), "utf8")).toBe("game wrote this");
    await expect(stat(at("New.SC2Hotkeys"))).rejects.toThrow();
    expect(await store.list()).toEqual([]);
  });

  it("leaves a file the game changed after the save as it is, and says so", async () => {
    const read = await put("A.SC2Hotkeys", "old A");
    const store = new FolderSaveStore(userData, "local", "local.hotkeys");
    await writeSave(store, base, ENTRY.path, null, await plan([item("A.SC2Hotkeys", "new A", read), item("B.SC2Hotkeys", "new B", null)]));
    await writeFile(at("A.SC2Hotkeys"), "the game saved its own");
    expect(await undoSave(store, (await store.list())[0]!)).toEqual({ changed: ["A.SC2Hotkeys"], held: [] });
    expect(await readFile(at("A.SC2Hotkeys"), "utf8")).toBe("the game saved its own");
    await expect(stat(at("B.SC2Hotkeys"))).rejects.toThrow();
  });

  it("never saves what the patterns don't name, through a link, or in a browser's profile", async () => {
    await failsWith(plan([item("Accounts/x/Other/Nik.SC2Hotkeys", "x", null)]), "PERMISSION_DENIED");
    await failsWith(plan([item("Nik.ini", "x", null)]), "PERMISSION_DENIED");
    const outside = path.join(dir, "outside");
    await mkdir(path.join(outside, "Hotkeys"), { recursive: true });
    await symlink(outside, path.join(base, "Accounts", "linked"), "junction");
    await failsWith(plan([item("Accounts/linked/Hotkeys/Nik.SC2Hotkeys", "x", null)]), "PERMISSION_DENIED");
    expect(await readdir(path.join(outside, "Hotkeys"))).toEqual([]);
  });
});

describe("what Tavora keeps of saves", () => {
  it("drops the oldest saves once the old files of the newer ones fill what is kept", async () => {
    let now = 1_000_000;
    const store = new FolderSaveStore(userData, "local", "local.hotkeys", () => now);
    const record = (oldSize: number) => ({ title: null, folder: ENTRY.path, base, files: [{ path: "a.SC2Hotkeys", label: null, size: 1, sha256: "a".repeat(64), oldSize, oldSha256: "b".repeat(64) }], created: [] });
    const ids: string[] = [];
    // Oldest first: a small one, one too big to fit after the newer ones, then the newer ones.
    for (const size of [10, 600 * 1024 * 1024, 300 * 1024 * 1024, 300 * 1024 * 1024]) {
      now += 1000;
      const id = await store.begin(record(size), [Buffer.from("o")]);
      await store.settle(id, "saved");
      ids.push(id);
    }
    await store.prune();
    expect((await store.list()).map((save) => save.id)).toEqual([ids[3], ids[2]]);
  });

  it("keeps the newest saves only, and drops their old files with them", async () => {
    let now = 1_000_000;
    const store = new FolderSaveStore(userData, "local", "local.hotkeys", () => now);
    const record = { title: null, folder: ENTRY.path, base, files: [{ path: "a.SC2Hotkeys", label: null, size: 1, sha256: "a".repeat(64), oldSize: 1, oldSha256: "b".repeat(64) }], created: [] };
    const ids: string[] = [];
    for (let i = 0; i < KEEP_SAVES + 2; i++) {
      now += 1000;
      const id = await store.begin(record, [Buffer.from("o")]);
      await store.settle(id, "saved");
      ids.push(id);
    }
    expect(await store.prune()).toBe(true);
    const kept = (await store.list()).map((save) => save.id);
    expect(kept).toEqual(ids.slice(2).reverse());
    expect((await readdir(store.dir)).filter((name) => name !== "saves.json").sort()).toEqual([...kept].sort());
  });
});

/** A service for the module that saves into ENTRY, answering each of Tavora's questions with `answer`. */
function setUpService(answer: boolean) {
  const module = { owner: "local", manifest: { id: "local.hotkeys", permissions: { network: [], folders: [ENTRY] } } } as unknown as InstalledModule;
  const questions = new PendingQuestions({ installedOwner: () => "local", queued: ["folderSave"] });
  const asked: unknown[] = [];
  const service: FolderSaveService = new FolderSaveService({
    userData,
    modules: () => new Map([["local.hotkeys", module]]),
    grants: () => ({ allowed: () => ({ network: [], connectors: [], folders: [folderKey(ENTRY)] }) }),
    questions,
    find: async () => base,
    rules: () => BUILT_IN_FILE_RULES,
    changed: () => {
      const open = questions.shown("folderSave");
      if (open && !asked.includes(open.id)) {
        asked.push(open.id);
        asked.push(open.payload.question);
        queueMicrotask(() => service.answer(open.id, answer));
      }
    },
  });
  return { module, service, asked };
}

describe("saving for a module, with Tavora's question", () => {
  // A save prunes and re-reads its list in the background: wait for that before the folder goes away.
  const services: FolderSaveService[] = [];
  afterEach(async () => {
    await Promise.all(services.splice(0).map((service) => service.idle()));
  });
  function setUp(answer: boolean) {
    const module = { owner: "local", manifest: { id: "local.hotkeys", permissions: { network: [], folders: [ENTRY] } } } as unknown as InstalledModule;
    const questions = new PendingQuestions({ installedOwner: () => "local" });
    const asked: unknown[] = [];
    const service = new FolderSaveService({
      userData,
      modules: () => new Map([["local.hotkeys", module]]),
      grants: () => ({ allowed: () => ({ network: [], connectors: [], folders: [folderKey(ENTRY)] }) }),
      questions,
      find: async () => base,
      rules: () => BUILT_IN_FILE_RULES,
      changed: () => {
        const open = questions.peek("folderSave");
        if (open && !asked.includes(open.id)) {
          asked.push(open.id);
          asked.push(open.payload.question);
          queueMicrotask(() => service.answer(open.id, answer));
        }
      },
    });
    services.push(service);
    return { module, service, asked };
  }
  const who = { owner: "local", moduleId: "local.hotkeys", workspaceId: "poe2" };
  const send = (upload: string, body: string, to = who) => serveFolderSave(new Request(`tavora-module://local.hotkeys/_folders/save/${upload}`, { method: "POST", body }), upload, to);

  it("asks with every file and its changes, and saves after the yes", async () => {
    const read = await put("Nik.SC2Hotkeys", "Stop=S\nPassword=hunter2\n");
    const { module, service, asked } = setUp(true);
    const { upload } = await service.of(module, { panel: "p1" }, "poe2").start("Documents/StarCraft II", [{ path: "Nik.SC2Hotkeys", size: 24, text: true, ifModified: read, label: "EU" }], "Save profile");
    const answer = await send(upload, "Stop=D\nPassword=hunter3\n");
    expect(await answer.json()).toEqual({ saved: [{ path: "Nik.SC2Hotkeys", replaced: true }] });
    expect(await readFile(at("Nik.SC2Hotkeys"), "utf8")).toBe("Stop=D\nPassword=hunter3\n");
    const question = asked[1] as { title: string; files: { diff: { kind: string; lines: { text?: string; secrets?: number[][] }[] } }[] };
    expect(question.title).toBe("Save profile");
    expect(question.files[0]!.diff.lines.filter((line) => line.secrets).map((line) => line.text)).toEqual(["Password=hunter2", "Password=hunter3"]);
    expect(service.notice).toMatchObject({ seq: 1, moduleId: "local.hotkeys", files: 1, folder: "Documents/StarCraft II" });
    // An upload is good once.
    expect((await send(upload, "Stop=D\nPassword=hunter3\n")).status).toBe(400);
  });

  it("refuses a text file that isn't UTF-8 text, so the dialog can always show it", async () => {
    const { module, service } = setUp(true);
    const { upload } = await service.of(module, { panel: "p1" }, "poe2").start("Documents/StarCraft II", [{ path: "New.SC2Hotkeys", size: 2, text: true, ifModified: null }], undefined);
    const answer = await serveFolderSave(new Request(`tavora-module://local.hotkeys/_folders/save/${upload}`, { method: "POST", body: new Uint8Array([0xff, 0x41]) }), upload, who);
    expect(answer.status).toBe(400);
    expect(((await answer.json()) as { error: { code: string } }).error.code).toBe("INVALID_PARAMS");
  });

  it("saves nothing after a no", async () => {
    const { module, service } = setUp(false);
    const { upload } = await service.of(module, { panel: "p1" }, "poe2").start("Documents/StarCraft II", [{ path: "New.SC2Hotkeys", size: 1, text: true, ifModified: null }], undefined);
    expect(await (await send(upload, "x")).json()).toEqual({ saved: null });
    await expect(stat(at("New.SC2Hotkeys"))).rejects.toThrow();
  });

  it("takes bytes only for its own module and workspace, and only the sizes it listed", async () => {
    const { module, service } = setUp(true);
    const start = () => service.of(module, { panel: "p1" }, "poe2").start("Documents/StarCraft II", [{ path: "New.SC2Hotkeys", size: 2, text: true, ifModified: null }], undefined);
    expect((await send((await start()).upload, "xx", { ...who, workspaceId: "other" })).status).toBe(400);
    expect((await send((await start()).upload, "xxx")).status).toBe(413);
    expect((await send((await start()).upload, "x")).status).toBe(400);
    await expect(stat(at("New.SC2Hotkeys"))).rejects.toThrow();
  });

  it("refuses a folder without save, or a file its patterns don't name, before any byte", async () => {
    const { module, service } = setUp(true);
    const saves = service.of(module, { panel: "p1" }, "poe2");
    await failsWith(saves.start("Documents/Other", [{ path: "a.SC2Hotkeys", size: 1, text: true, ifModified: null }], undefined), "PERMISSION_DENIED");
    await failsWith(saves.start("Documents/StarCraft II", [{ path: "a.exe", size: 1, text: false, ifModified: null }], undefined), "PERMISSION_DENIED");
  });

  it("puts back a save a crash left half done, at the next start", async () => {
    const read = await put("A.SC2Hotkeys", "old");
    const store = new FolderSaveStore(userData, "local", "local.hotkeys");
    const plans = await plan([item("A.SC2Hotkeys", "new", read)]);
    // As if Tavora stopped right after it wrote the file: the save is still `writing`.
    await store.begin({ title: null, folder: ENTRY.path, base, files: [{ path: "A.SC2Hotkeys", label: null, size: 3, sha256: (await import("./folder-save-store")).sha256(Buffer.from("new")), oldSize: 3, oldSha256: (await import("./folder-save-store")).sha256(Buffer.from("old")) }], created: [] }, plans.map((one) => one.old));
    await writeFile(at("A.SC2Hotkeys"), "new");
    await setUp(true).service.recover();
    expect(await readFile(at("A.SC2Hotkeys"), "utf8")).toBe("old");
    expect(await store.list()).toEqual([]);
  });
});

describe("saving under the file rules", () => {
  const OWNER = "0123456789abcdef0123456789abcdef";
  function service(rules: FileRules, owner = OWNER, developmentFolder?: string) {
    const module = { owner, ...(developmentFolder ? { developmentFolder } : {}), manifest: { id: "acme.hotkeys", permissions: { network: [], folders: [ENTRY] } } } as unknown as InstalledModule;
    return {
      module,
      service: new FolderSaveService({
        userData,
        modules: () => new Map([["acme.hotkeys", module]]),
        grants: () => ({ allowed: () => ({ network: [], connectors: [], folders: [folderKey(ENTRY)] }) }),
        questions: new PendingQuestions({ installedOwner: () => owner }),
        find: async () => base,
        rules: () => rules,
        changed: () => undefined,
      }),
    };
  }
  const file = [{ path: "B.SC2Hotkeys", size: 1, text: true, ifModified: null }];

  it("refuses a type the rules took out, while the grant stays", async () => {
    const { module, service: saving } = service({ ...BUILT_IN_FILE_RULES, save: ["ini"] });
    await expect(saving.of(module, { panel: "p1" }, "poe2").start("Documents/StarCraft II", file, undefined)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("saves a type the rules allow", async () => {
    const { module, service: saving } = service(BUILT_IN_FILE_RULES);
    await expect(saving.of(module, { panel: "p1" }, "poe2").start("Documents/StarCraft II", file, undefined)).resolves.toMatchObject({ upload: expect.any(String) });
  });

  it("lets a module from a development folder save any type its manifest names, never an unsigned one put in by hand", async () => {
    const dev = service({ ...BUILT_IN_FILE_RULES, save: [] }, "local", "D:/dev/hotkeys");
    await expect(dev.service.of(dev.module, { panel: "p1" }, "poe2").start("Documents/StarCraft II", file, undefined)).resolves.toMatchObject({ upload: expect.any(String) });
    const unsigned = service({ ...BUILT_IN_FILE_RULES, save: [] }, "local");
    await expect(unsigned.service.of(unsigned.module, { panel: "p1" }, "poe2").start("Documents/StarCraft II", file, undefined)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });
});
