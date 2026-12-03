// New modules for the user's games (new-modules.ts, decided 2026-12-03): which catalog modules count, told about once,
// the first look marking everything as seen, the setting, and what is kept in this PC's settings.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { CatalogEntry } from "./catalog-client";
import { GameNames } from "./game-names";
import { Installed } from "./installed-modules";
import { addWorkspace, emptyLibrary, sanitizeLibrary, trashWorkspace, type Library } from "./library";
import { ModuleCatalog, type CatalogPort } from "./module-catalog";
import { findNewModules, markSeen, MAX_SEEN_MODULES, newModulesOn, noteIndex, seenKey, seenModules, setNewModulesOn, yourGames } from "./new-modules";
import type { InstalledModule } from "./registry";

const NOW = new Date("2026-12-03T12:00:00Z");
const OWNER = "b".repeat(32);

function entry(id: string, games: string[], more: Partial<CatalogEntry> = {}): CatalogEntry {
  return { id, owner: OWNER, name: id, description: null, version: "1.0.0", zip: { sha256: "c".repeat(64) }, shots: [], icon: null, games, gameInfo: [], personalWorkspaces: false, translations: {}, ...more } as unknown as CatalogEntry;
}

const nothingInstalled = new Set<string>();
const ids = (found: { entry: CatalogEntry }[]) => found.map(({ entry }) => entry.id);

describe("which modules are new for the user", () => {
  it("names a game of a workspace, never any game, Tavora's own or one installed here", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "valheim" }, NOW);
    const index = [
      entry("maker.map", ["valheim"]),
      entry("maker.anygame", []),
      entry("maker.other", ["enshrouded"]),
      entry("tavora.notes", ["valheim"]),
      entry("maker.have", ["valheim"]),
    ];
    const found = findNewModules(index, { games: yourGames(library), installed: new Set(["maker.have"]), seen: new Set() });
    expect(ids(found)).toEqual(["maker.map"]);
    expect(found[0]!.game).toMatchObject({ id: "valheim", workspaceIds: [expect.any(String)] });
  });

  it("counts a game the user asked a module for, also after its workspace is gone", () => {
    const library = emptyLibrary();
    const valheim = addWorkspace(library, { online: { id: "valheim-like", name: "Valheim Like", steamAppId: 892970 } }, NOW);
    trashWorkspace(library, valheim, NOW);
    library.askedModules = ["steam:892970", "game:enshrouded", "name:palworld"];
    const index = [
      entry("maker.bysteam", ["valheim"], { gameInfo: [{ id: "valheim", name: "Valheim", steamAppId: 892970 }] }),
      entry("maker.byid", ["enshrouded"]),
      entry("maker.byname", ["palworld"], { gameInfo: [{ id: "palworld", name: "Palworld", steamAppId: null }] }),
      entry("maker.none", ["satisfactory"], { gameInfo: [{ id: "satisfactory", name: "Satisfactory", steamAppId: 526870 }] }),
    ];
    const found = findNewModules(index, { games: yourGames(library), installed: nothingInstalled, seen: new Set() });
    expect(ids(found)).toEqual(["maker.bysteam", "maker.byid", "maker.byname"]);
    // No workspace of it: no dot on the rail, the game by the listing's name.
    expect(found[0]!.game).toEqual({ id: "valheim", name: "Valheim", workspaceIds: [] });
  });

  it("tells about each module once, by owner and id", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "valheim" }, NOW);
    const games = yourGames(library);
    const index = [entry("maker.map", ["valheim"])];
    expect(ids(findNewModules(index, { games, installed: nothingInstalled, seen: new Set([seenKey(OWNER, "maker.map")]) }))).toEqual([]);
    // Another account's module with the same id is another module.
    expect(ids(findNewModules(index, { games, installed: nothingInstalled, seen: new Set([seenKey("f".repeat(32), "maker.map")]) }))).toEqual(["maker.map"]);
    // A later key of the same account is the same owner.
    const firstKey = (key: string) => (key === OWNER ? "f".repeat(32) : key);
    expect(ids(findNewModules(index, { games, installed: nothingInstalled, seen: new Set([seenKey("f".repeat(32), "maker.map")]), firstKey }))).toEqual([]);
  });
});

describe("what was seen", () => {
  function valheimLibrary(): Library {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "valheim" }, NOW);
    return library;
  }
  const input = (library: Library) => ({ games: yourGames(library), installed: nothingInstalled });
  const newNow = (library: Library, index: CatalogEntry[]) => ids(findNewModules(index, { ...input(library), seen: seenModules(library) ?? new Set() }));

  it("marks the whole catalog as seen at the first look, so nobody starts with a flood", () => {
    const library = valheimLibrary();
    const index = [entry("maker.map", ["valheim"]), entry("maker.other", ["enshrouded"])];
    expect(seenModules(library)).toBeNull();
    expect(noteIndex(library, index, input(library))).toBe(true);
    expect(newNow(library, index)).toEqual([]);

    // Published later: new, until seen.
    const later = [...index, entry("maker.planner", ["valheim"])];
    expect(noteIndex(library, later, input(library))).toBe(false);
    expect(newNow(library, later)).toEqual(["maker.planner"]);
    expect(newNow(library, later)).toEqual(["maker.planner"]);
    expect(markSeen(library, [seenKey(OWNER, "maker.planner")])).toBe(true);
    expect(markSeen(library, [seenKey(OWNER, "maker.planner")])).toBe(false);
    expect(newNow(library, later)).toEqual([]);
  });

  it("counts a module for a game the user doesn't have as seen, so adding the game later brings no old ones", () => {
    const library = valheimLibrary();
    noteIndex(library, [], input(library));
    const index = [entry("maker.base", ["enshrouded"])];
    noteIndex(library, index, input(library));
    addWorkspace(library, { catalogId: "enshrouded" }, NOW);
    expect(newNow(library, index)).toEqual([]);
  });

  it("keeps modules no longer listed, so one listed again is no news; only the oldest go past the cap", () => {
    const library = valheimLibrary();
    expect(markSeen(library, [seenKey(OWNER, "maker.map")])).toBe(false);
    expect(library.pc).toEqual({});
    noteIndex(library, [entry("maker.map", ["valheim"]), entry("maker.gone", ["valheim"])], input(library));
    expect(noteIndex(library, [entry("maker.map", ["valheim"])], input(library))).toBe(false);
    const back = [entry("maker.map", ["valheim"]), entry("maker.gone", ["valheim"])];
    noteIndex(library, back, input(library));
    expect(newNow(library, back)).toEqual([]);

    const many = Array.from({ length: MAX_SEEN_MODULES }, (_, n) => entry(`maker.m${n}`, []));
    noteIndex(library, many, input(library));
    const seen = [...seenModules(library)!];
    expect(seen).toHaveLength(MAX_SEEN_MODULES);
    expect(seen).not.toContain(seenKey(OWNER, "maker.map"));
    expect(seen.at(-1)).toBe(seenKey(OWNER, `maker.m${MAX_SEEN_MODULES - 1}`));
  });

  it("takes an empty index for no answer: it neither marks a first look nor changes what was seen", () => {
    const library = valheimLibrary();
    expect(noteIndex(library, [], input(library))).toBe(false);
    expect(seenModules(library)).toBeNull();
    noteIndex(library, [entry("maker.map", ["valheim"])], input(library));
    expect(noteIndex(library, [], input(library))).toBe(false);
    expect([...seenModules(library)!]).toEqual([seenKey(OWNER, "maker.map")]);
  });

  it("turned off, looks at nothing and forgets what was seen; on again starts from a first look", () => {
    const library = valheimLibrary();
    noteIndex(library, [entry("maker.map", ["valheim"])], input(library));
    expect(newModulesOn(library)).toBe(true);
    expect(setNewModulesOn(library, false)).toBe(true);
    expect(setNewModulesOn(library, false)).toBe(false);
    expect(newModulesOn(library)).toBe(false);
    expect(library.pc).toEqual({ newModules: { off: true } });
    expect(noteIndex(library, [entry("maker.planner", ["valheim"])], input(library))).toBe(false);
    expect(seenModules(library)).toBeNull();
    expect(setNewModulesOn(library, true)).toBe(true);
    expect(library.pc).toEqual({});
  });

  it("is kept in this PC's settings next to others, read back whole, and only well-formed keys count", () => {
    const library = valheimLibrary();
    library.pc = { keepVersion: [`${OWNER}:maker.kept`], later: { kept: 1 } };
    noteIndex(library, [entry("maker.map", ["valheim"])], input(library));
    const read = sanitizeLibrary(JSON.parse(JSON.stringify(library)));
    expect([...seenModules(read)!]).toEqual([seenKey(OWNER, "maker.map")]);
    expect(read.pc.later).toEqual({ kept: 1 });
    expect(read.pc.keepVersion).toEqual([`${OWNER}:maker.kept`]);

    read.pc = { newModules: { seen: [seenKey(OWNER, "maker.map"), 4, "no-colon", `${OWNER}:Bad Id`, "short:maker.map", seenKey(OWNER, "maker.map")] } };
    expect([...seenModules(read)!]).toEqual([seenKey(OWNER, "maker.map")]);
    // Something a newer Tavora might write that this one can't read counts as never looked: no flood, as at a first look.
    read.pc = { newModules: "later" };
    expect(seenModules(read)).toBeNull();
    expect(newModulesOn(read)).toBe(true);
  });
});

describe("ModuleCatalog's new modules", () => {
  function setup(library = emptyLibrary(), installed: string[] = [], more: { keysKnown?: () => boolean; check?: () => Promise<{ updated: never[]; waiting: never[] }> } = {}) {
    const calls: string[] = [];
    const modules = new Map(installed.map((id) => [id, { owner: OWNER, root: `/modules/${id}`, provenance: "catalog", manifest: { id, name: id, version: "1.0.0" } } as unknown as InstalledModule]));
    const details = async (id: string) => ({ entry: entry(id, []), versions: [], readme: null });
    const catalog = new ModuleCatalog({
      library,
      gameNames: new GameNames(path.join(mkdtempSync(path.join(tmpdir(), "tavora-new-modules-")), "game-names.json")),
      saveLibrary: () => void calls.push("saved"),
      installed: new Installed({ modules, blocked: new Map(), catalog: new Set(), info: new Map(), problems: [] }, (manifest) => manifest),
      catalog: { details, picture: async () => null } as unknown as CatalogPort,
      userData: "/nowhere",
      token: () => null,
      waitingVersions: async () => [],
      updates: { check: more.check ?? (async () => ({ updated: [], waiting: [] })) },
      language: () => "en",
      shownWorkspace: () => null,
      openLink: () => {},
      openExternal: null,
      sendRequest: async () => true,
      notify: () => {},
      changed: () => void calls.push("changed"),
      changedSoon: () => void calls.push("changed soon"),
      checks: false,
      ...(more.keysKnown ? { keysKnown: more.keysKnown } : {}),
    });
    return { catalog, calls, library };
  }

  it("finds them in each index a check read, and opening a module's page counts as seen", async () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "valheim" }, NOW);
    const { catalog, calls } = setup(library, ["maker.have"]);
    expect(catalog.wantsIndex()).toBe(true);
    catalog.readIndex([entry("maker.old", ["valheim"])]);
    expect(calls).toEqual(["saved"]);
    catalog.readIndex([entry("maker.old", ["valheim"]), entry("maker.map", ["valheim"]), entry("maker.have", ["valheim"])]);
    expect(catalog.newModules().map(({ entry }) => entry.id)).toEqual(["maker.map"]);

    await catalog.page("maker.map");
    expect(catalog.newModules()).toEqual([]);
    expect(calls.slice(-2)).toEqual(["saved", "changed soon"]);
  });

  it("Mark as seen clears them", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "valheim" }, NOW);
    const { catalog } = setup(library);
    catalog.readIndex([entry("maker.old", [])]);
    catalog.readIndex([entry("maker.map", ["valheim"]), entry("maker.planner", ["valheim"])]);
    catalog.seeNewModules(["maker.map", "maker.planner", "maker.unknown"]);
    expect(catalog.newModules()).toEqual([]);
  });

  it("shows none and reads no index while the setting or online features are off", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "valheim" }, NOW);
    const { catalog } = setup(library);
    catalog.readIndex([entry("maker.old", [])]);
    catalog.readIndex([entry("maker.map", ["valheim"])]);
    library.onlineSearch = false;
    expect(catalog.wantsIndex()).toBe(false);
    expect(catalog.newModules()).toEqual([]);
    library.onlineSearch = true;
    expect(catalog.newModules()).toHaveLength(1);

    catalog.setNewModules(false);
    expect(catalog.wantsIndex()).toBe(false);
    expect(catalog.newModules()).toEqual([]);
    catalog.readIndex([entry("maker.map", ["valheim"])]);
    expect(catalog.newModules()).toEqual([]);
    expect(seenModules(library)).toBeNull();
  });

  it("waits for the key successions: before them a seen module could look new", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "valheim" }, NOW);
    const known = { now: false };
    const { catalog } = setup(library, [], { keysKnown: () => known.now });
    catalog.readIndex([entry("maker.map", ["valheim"])]);
    expect(seenModules(library)).toBeNull();
    known.now = true;
    catalog.readIndex([entry("maker.map", ["valheim"])]);
    catalog.readIndex([entry("maker.map", ["valheim"]), entry("maker.planner", ["valheim"])]);
    expect(catalog.newModules().map(({ entry }) => entry.id)).toEqual(["maker.planner"]);
    known.now = false;
    expect(catalog.newModules()).toEqual([]);
  });

  it("turned on while a check goes, looks again once it is over", async () => {
    let finish!: () => void;
    const checks: string[] = [];
    const check = () => {
      checks.push("check");
      return checks.length === 1 ? new Promise<{ updated: never[]; waiting: never[] }>((done) => (finish = () => done({ updated: [], waiting: [] }))) : Promise.resolve({ updated: [], waiting: [] });
    };
    const library = emptyLibrary();
    const { catalog } = setup(library, [], { check });
    catalog.setNewModules(false);
    const going = catalog.checkUpdates();
    catalog.setNewModules(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(checks).toEqual(["check"]);
    finish();
    await going;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(checks).toEqual(["check", "check"]);
  });
});
