import { describe, expect, it } from "vitest";
import { addOrRestoreWorkspace, gameCopyFinder } from "./game-copy";
import {
  closeActionOf,
  setCloseAction,
  setTrayNoticeShown,
  trayNoticeShown,
  addWorkspace,
  switchStyle,
  MAX_STYLE_THEMES,
  iconFileShared,
  createFolder,
  deleteFolder,
  placeOf,
  undeleteFolder,
  untrashWorkspaces,
  deleteTrashedWorkspace,
  emptyLibrary,
  markIconOffered,
  workspacesNeedingIcon,
  LibraryError,
  markIconShared,
  markOpened,
  openedTimes,
  monogram,
  moveDevelopmentFolder,
  moveFolder,
  setDevelopmentFolderCollapsed,
  moveWorkspace,
  placeFavorite,
  purgeExpired,
  RAIL,
  recentWorkspaces,
  recordIcon,
  removeFavorite,
  renameWorkspace,
  restoreWorkspace,
  sanitizeLibrary,
  searchCatalog,
  setWorkspaceLabel,
  setRail,
  sortedRoot,
  trashWorkspace,
  useOriginalWorkspaceIcon,
  setWorkspaceImage,
  type Library,
  MAX_SITES,
  moduleLinksOf,
  gameProgramOf,
  gameProgramsOf,
  setGameProgram,
  setModuleLinks,
  setSiteListed,
} from "./library";

const day = (n: number) => new Date(Date.UTC(2026, 9, n, 12));

function libraryWith(...names: string[]): Library {
  const library = emptyLibrary();
  names.forEach((name, index) => addWorkspace(library, { name }, day(1 + index)));
  return library;
}

const rootIds = (library: Library) => library.root.map((item) => `${item.kind}:${item.id}`);

describe("adding games", () => {
  it("adds a built-in game under its canonical id with an empty placement at the end", () => {
    const library = libraryWith("Custom One");
    expect(addWorkspace(library, { catalogId: "poe2" }, day(3))).toBe("poe2");
    expect(library.workspaces.poe2).toMatchObject({
      id: "poe2",
      catalogId: "poe2",
      name: "Path of Exile 2",
      icon: { kind: "monogram", text: "PE2" },
      trashedAt: null,
      lastOpenedAt: null,
    });
    expect(rootIds(library)).toEqual(["workspace:local-custom-one", "workspace:poe2"]);
  });

  it("gives custom games a path-safe local- id that never collides", () => {
    const library = emptyLibrary();
    expect(addWorkspace(library, { name: "  My  Game!! " }, day(1))).toBe("local-my-game");
    expect(addWorkspace(library, { name: "my game" }, day(1))).toBe("local-my-game-2");
    expect(addWorkspace(library, { name: "日本語" }, day(1))).toBe("local-workspace");
    expect(addWorkspace(library, { name: "x".repeat(80) }, day(1))).toMatch(/^local-x{48}$/);
    expect(library.workspaces["local-my-game"]!.name).toBe("My Game!!");
  });

  it("refuses a built-in game that is already there, pointing at Trash when it is trashed", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "elden-ring" }, day(1));
    expect(() => addWorkspace(library, { catalogId: "elden-ring" }, day(2))).toThrow("already in your library");
    trashWorkspace(library, "elden-ring", day(2));
    expect(() => addWorkspace(library, { catalogId: "elden-ring" }, day(3))).toThrow("is in Trash");
    expect(() => addWorkspace(library, { catalogId: "not-a-game" }, day(3))).toThrow(LibraryError);
  });

  it.each([[""], ["   "], ["x".repeat(81)], [42]])("refuses the name %j", (name) => {
    expect(() => addWorkspace(emptyLibrary(), { name } as { name: string }, day(1))).toThrow(LibraryError);
  });

  it("adds an online game under the service's id", () => {
    const library = emptyLibrary();
    const online = { id: "hades", name: " Hades  Remastered " };
    expect(addWorkspace(library, { online }, day(1))).toBe("hades");
    expect(library.workspaces.hades).toMatchObject({
      id: "hades",
      catalogId: null,
      name: "Hades Remastered",
      icon: { kind: "monogram", text: "HR" },
    });
    expect(rootIds(library)).toEqual(["workspace:hades"]);
  });

  it("treats a built-in game found online as that built-in game", () => {
    const library = emptyLibrary();
    addWorkspace(library, { online: { id: "elden-ring", name: "ELDEN RING" } }, day(1));
    expect(library.workspaces["elden-ring"]).toMatchObject({ catalogId: "elden-ring", name: "Elden Ring" });
  });

  it("refuses an online game that is already there, an unsafe id and a local- id", () => {
    const library = emptyLibrary();
    const online = { id: "doom-2016", name: "Doom" };
    addWorkspace(library, { online }, day(1));
    expect(() => addWorkspace(library, { online }, day(2))).toThrow("already in your library");
    trashWorkspace(library, "doom-2016", day(2));
    expect(() => addWorkspace(library, { online }, day(3))).toThrow("is in Trash");
    expect(() => addWorkspace(library, { online: { ...online, id: "../x" } }, day(3))).toThrow(LibraryError);
    expect(() => addWorkspace(library, { online: { id: "local-doom", name: "Doom" } }, day(3))).toThrow(LibraryError);
  });

  it("brings a game's copy back from Trash instead of adding another: by Tavora's id, Steam's app id or name", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "elden-ring" }, day(1));
    addWorkspace(library, { name: "9 Kings", steamAppId: 2784470 }, day(1));
    addWorkspace(library, { name: "Hollow Knight™" }, day(1));
    for (const id of ["elden-ring", "local-9-kings", "local-hollow-knight"]) trashWorkspace(library, id, day(2));
    expect(addOrRestoreWorkspace(library, { catalogId: "elden-ring" }, day(3))).toEqual({ id: "elden-ring", restored: true });
    expect(addOrRestoreWorkspace(library, { online: { id: "9-kings", name: "Nine Kings", steamAppId: 2784470 } }, day(3))).toEqual({ id: "local-9-kings", restored: true, learned: true });
    // The copy added by name now knows it is the game picked online, so modules for that game go in it.
    expect(library.workspaces["local-9-kings"]!.gameId).toBe("9-kings");
    expect(addOrRestoreWorkspace(library, { name: "hollow knight" }, day(3))).toEqual({ id: "local-hollow-knight", restored: true });
    expect(Object.values(library.workspaces).map((workspace) => [workspace.id, workspace.trashedAt])).toEqual([
      ["elden-ring", null],
      ["local-9-kings", null],
      ["local-hollow-knight", null],
    ]);
    expect(rootIds(library)).toEqual(["workspace:elden-ring", "workspace:local-9-kings", "workspace:local-hollow-knight"]);
  });

  it("adds a new game as before, and answers a game in use with that copy instead of a second one", () => {
    const library = emptyLibrary();
    expect(addOrRestoreWorkspace(library, { name: "Rust", steamAppId: 252490 }, day(1))).toEqual({ id: "local-rust" });
    expect(library.workspaces["local-rust"]!.steamAppId).toBe(252490);
    expect(addOrRestoreWorkspace(library, { online: { id: "rust", name: "Rust", steamAppId: 252490 } }, day(2))).toEqual({ id: "local-rust", existing: true, learned: true });
    expect(library.workspaces["local-rust"]!.gameId).toBe("rust");
    expect(addOrRestoreWorkspace(library, { catalogId: "elden-ring" }, day(2))).toEqual({ id: "elden-ring" });
    // Typed by hand: "Elden Ring" is the built-in game already there, not a new local-elden-ring.
    expect(addOrRestoreWorkspace(library, { name: "elden ring" }, day(3))).toEqual({ id: "elden-ring", existing: true });
    expect(addOrRestoreWorkspace(library, { catalogId: "elden-ring" }, day(3))).toEqual({ id: "elden-ring", existing: true });
    expect(Object.keys(library.workspaces)).toEqual(["local-rust", "elden-ring"]);
  });

  it("goes by Steam's app id when both have one: a game of the same name with another id is another game", () => {
    const library = emptyLibrary();
    addWorkspace(library, { name: "Doom", steamAppId: 2280 }, day(1));
    trashWorkspace(library, "local-doom", day(2));
    const added = addOrRestoreWorkspace(library, { name: "DOOM", steamAppId: 379720 }, day(3));
    expect(added.restored).toBeUndefined();
    expect(added.id).not.toBe("local-doom");
    expect(library.workspaces["local-doom"]!.trashedAt).not.toBeNull();
    // Without an app id on one side, the name still finds it.
    expect(gameCopyFinder(library)({ id: null, steamAppId: null, name: "doom" })?.steamAppId).toBe(379720);
    expect(gameCopyFinder(library)({ id: null, steamAppId: 2280, name: "Something else" })?.id).toBe("local-doom");
  });

  it("gives a copy found by its name the Steam id of the game added, in use or in Trash", () => {
    const library = emptyLibrary();
    addWorkspace(library, { name: "9 Kings" }, day(1));
    expect(addOrRestoreWorkspace(library, { name: "9 kings", steamAppId: 2784470 }, day(2))).toEqual({ id: "local-9-kings", existing: true, learned: true });
    expect(library.workspaces["local-9-kings"]!.steamAppId).toBe(2784470);
    // Once it has one, it keeps it.
    expect(addOrRestoreWorkspace(library, { name: "9 Kings" }, day(3))).toEqual({ id: "local-9-kings", existing: true });
    expect(library.workspaces["local-9-kings"]!.steamAppId).toBe(2784470);

    addWorkspace(library, { name: "Hades" }, day(4));
    trashWorkspace(library, "local-hades", day(5));
    expect(addOrRestoreWorkspace(library, { online: { id: "hades", name: "Hades", steamAppId: 1145360 } }, day(6))).toEqual({ id: "local-hades", restored: true, learned: true });
    expect(library.workspaces["local-hades"]!.steamAppId).toBe(1145360);
    // An id that isn't a Steam id is not taken.
    addWorkspace(library, { name: "Rust" }, day(7));
    expect(addOrRestoreWorkspace(library, { name: "Rust", steamAppId: -1 }, day(8))).toEqual({ id: "local-rust", existing: true });
    expect(library.workspaces["local-rust"]!.steamAppId).toBeNull();
  });

  it("never takes a personal workspace for a game's copy", () => {
    const library = emptyLibrary();
    const notes = addWorkspace(library, { personal: "Fortnite" }, day(1));
    trashWorkspace(library, notes, day(2));
    expect(gameCopyFinder(library)({ id: null, steamAppId: null, name: "Fortnite" })).toBeUndefined();
    expect(addOrRestoreWorkspace(library, { name: "Fortnite" }, day(3)).restored).toBeUndefined();
  });

  it("finds the copy in use before one in Trash", () => {
    const library = emptyLibrary();
    addWorkspace(library, { name: "Valheim" }, day(1));
    trashWorkspace(library, "local-valheim", day(2));
    addWorkspace(library, { catalogId: "valheim" }, day(3));
    expect(gameCopyFinder(library)({ id: null, steamAppId: 892970, name: "Valheim" })?.id).toBe("valheim");
  });

  it("has automatic updates on by default and keeps only a real setting", () => {
    expect(emptyLibrary().autoUpdate).toBe(true);
    expect(emptyLibrary().autoUpdateModules).toBe(false);
    expect(sanitizeLibrary({ autoUpdateModules: true }).autoUpdateModules).toBe(true);
    expect(sanitizeLibrary({ autoUpdateModules: "yes" }).autoUpdateModules).toBe(false);
    expect(sanitizeLibrary({ autoUpdate: false }).autoUpdate).toBe(false);
    expect(sanitizeLibrary({ autoUpdate: "no" }).autoUpdate).toBe(true);
  });

  it("keeps the interface font's id, also one this Tavora doesn't know, and Inter as the user's own pick", () => {
    expect(sanitizeLibrary({ font: "saira" }).font).toBe("saira");
    // A font a newer Tavora has: kept, so it comes back there; this one shows Inter meanwhile.
    expect(sanitizeLibrary({ font: "future-font" }).font).toBe("future-font");
    // No font is "Style default".
    expect(sanitizeLibrary({}).font).toBeUndefined();
    // Inter is an override too: in a style with another font it is the user's own pick.
    expect(sanitizeLibrary({ font: "inter" }).font).toBe("inter");
    for (const bad of ["Saira", "../x", "", 3, null]) expect(sanitizeLibrary({ font: bad }).font, String(bad)).toBeUndefined();
  });

  it("keeps the design style, left out for Classic, and one this Tavora doesn't have", () => {
    expect(sanitizeLibrary({}).styleId).toBeUndefined();
    expect("styleId" in sanitizeLibrary({})).toBe(false);
    expect(sanitizeLibrary({ styleId: "tavora.hardware" }).styleId).toBe("tavora.hardware");
    // A style a newer Tavora has: kept, so it comes back there; this one shows Classic meanwhile.
    expect(sanitizeLibrary({ styleId: "community.future" }).styleId).toBe("community.future");
    expect(sanitizeLibrary({ styleId: "tavora.classic" }).styleId).toBeUndefined();
    for (const bad of ["Hardware", "../x", "", 3, null]) expect(sanitizeLibrary({ styleId: bad }).styleId, String(bad)).toBeUndefined();
  });

  it("gives each style its own theme: a style never used starts with its first, and going back brings the last one", () => {
    const installed = new Set(["tavora.default", "tavora.nightfall", "tavora.hardware", "tavora.glass", "tavora.nothing"]);
    const go = (from: string, to: string, first: string) => switchStyle(library, { from, to, first: { id: first, variation: "dark" }, hasTheme: (id) => installed.has(id) });
    const library = emptyLibrary();
    library.theme = { id: "tavora.nightfall", variation: "light" };
    go("tavora.classic", "tavora.hardware", "tavora.hardware");
    expect([library.styleId, library.theme]).toEqual(["tavora.hardware", { id: "tavora.hardware", variation: "dark" }]);
    library.theme = { id: "tavora.nothing", variation: "dark" };
    go("tavora.hardware", "tavora.glass", "tavora.glass");
    expect(library.theme).toEqual({ id: "tavora.glass", variation: "dark" });
    // Back to Classic: the theme it had before styles; back to Hardware: the one picked there, not its first.
    go("tavora.glass", "tavora.classic", "tavora.default");
    expect([library.styleId, library.theme]).toEqual([undefined, { id: "tavora.nightfall", variation: "light" }]);
    go("tavora.classic", "tavora.hardware", "tavora.hardware");
    expect(library.theme).toEqual({ id: "tavora.nothing", variation: "dark" });
    // Picking the style in use changes nothing.
    go("tavora.hardware", "tavora.hardware", "tavora.hardware");
    expect(library.theme).toEqual({ id: "tavora.nothing", variation: "dark" });
    // A remembered theme that is gone: the style's own first theme instead.
    installed.delete("tavora.glass");
    library.styleThemes = { ...library.styleThemes, "tavora.glass": { id: "tavora.gone", variation: "dark" } };
    go("tavora.hardware", "tavora.glass", "tavora.glass");
    expect(library.theme).toEqual({ id: "tavora.glass", variation: "dark" });
  });

  it("remembers the theme under the style shown, and keeps the newest when the list is full", () => {
    // A saved style that isn't installed shows Classic: picking Classic clears it and keeps the theme.
    const library = emptyLibrary();
    library.styleId = "tavora.rabbit";
    library.theme = { id: "tavora.nightfall", variation: "dark" };
    switchStyle(library, { from: "tavora.classic", to: "tavora.classic", first: { id: "tavora.default", variation: "dark" }, hasTheme: () => true });
    expect([library.styleId, library.theme.id]).toEqual([undefined, "tavora.nightfall"]);
    // The style just left is never the one dropped.
    library.styleThemes = Object.fromEntries(Array.from({ length: MAX_STYLE_THEMES }, (_, i) => [`local.s${i}`, { id: "tavora.default", variation: "dark" }]));
    library.styleId = "local.s0";
    switchStyle(library, { from: "local.s0", to: "tavora.hardware", first: { id: "tavora.hardware", variation: "dark" }, hasTheme: () => true });
    expect(Object.keys(library.styleThemes ?? {})).toHaveLength(MAX_STYLE_THEMES);
    expect(library.styleThemes?.["local.s0"]?.id).toBe("tavora.nightfall");
  });

  it("keeps each style's theme across a save, left out while no style was switched, and drops broken entries", () => {
    expect("styleThemes" in sanitizeLibrary({})).toBe(false);
    const saved = sanitizeLibrary({ styleThemes: { "tavora.hardware": { id: "tavora.hardware", variation: "dark" }, "../x": { id: "a.b", variation: "dark" }, "tavora.glass": { id: 3 } } });
    expect(saved.styleThemes).toEqual({ "tavora.hardware": { id: "tavora.hardware", variation: "dark" } });
    expect(sanitizeLibrary(JSON.parse(JSON.stringify(saved))).styleThemes).toEqual(saved.styleThemes);
  });

  it("takes a corner radius from 0 to 16 over the style's, and null for the style's", () => {
    for (const radius of [0, 3, 6, 12, 16]) expect(sanitizeLibrary({ radius }).radius, String(radius)).toBe(radius);
    for (const bad of [-1, 17, 6.5, "8", undefined]) expect(sanitizeLibrary({ radius: bad }).radius, String(bad)).toBeNull();
  });

  it("reads a library from before styles as it looked: Classic, the theme's radius or the user's, the font as saved", () => {
    const old = sanitizeLibrary({ theme: { id: "tavora.nightfall", variation: "light" }, followSystem: false, radius: 6, font: "allo", panelStyle: "folders" });
    expect([old.styleId, old.radius, old.font, old.panelStyle, old.theme.id]).toEqual([undefined, 6, "allo", "folders", "tavora.nightfall"]);
    const plain = sanitizeLibrary({ radius: null });
    expect([plain.styleId, plain.radius, plain.font]).toEqual([undefined, null, undefined]);
  });

  it("writes what a Tavora from before styles reads back: the style is an extra field it keeps", () => {
    const now = sanitizeLibrary({ styleId: "tavora.hardware", radius: 4, font: "saira" });
    const json = JSON.parse(JSON.stringify(now)) as Record<string, unknown>;
    expect([json.styleId, json.radius, json.font]).toEqual(["tavora.hardware", 4, "saira"]);
    // The previous version's reader keeps fields it doesn't know (unknownFields) and reads radius and font as before.
    expect(sanitizeLibrary(json).styleId).toBe("tavora.hardware");
  });

  it("marks running games by default and keeps only a real choice", () => {
    expect(emptyLibrary().gameStart).toBe("show");
    expect(sanitizeLibrary({ gameStart: "ask" }).gameStart).toBe("ask");
    expect(sanitizeLibrary({ gameStart: "always" }).gameStart).toBe("show");
  });

  it("keeps the workspace to go back to only while it is a live personal workspace", () => {
    const library = emptyLibrary();
    const notes = addWorkspace(library, { personal: "Notes" }, day(1));
    addWorkspace(library, { catalogId: "poe2" }, day(1));
    const saved = JSON.parse(JSON.stringify(library)) as Record<string, unknown>;
    expect(sanitizeLibrary({ ...saved, gameEndWorkspaceId: notes }).gameEndWorkspaceId).toBe(notes);
    expect(sanitizeLibrary({ ...saved, gameEndWorkspaceId: "poe2" }).gameEndWorkspaceId).toBeNull();
    expect(sanitizeLibrary({ ...saved, gameEndWorkspaceId: "gone" }).gameEndWorkspaceId).toBeNull();
    trashWorkspace(library, notes, day(2));
    expect(sanitizeLibrary({ ...JSON.parse(JSON.stringify(library)), gameEndWorkspaceId: notes }).gameEndWorkspaceId).toBeNull();
  });

  it("has online search on by default and keeps only a real setting", () => {
    expect(emptyLibrary().onlineSearch).toBe(true);
    expect(sanitizeLibrary({ onlineSearch: false }).onlineSearch).toBe(false);
    expect(sanitizeLibrary({ onlineSearch: "no" }).onlineSearch).toBe(true);
  });
});
describe("personal workspaces", () => {
  it("adds a workspace by name, never linked to a built-in game", () => {
    const library = emptyLibrary();
    expect(addWorkspace(library, { personal: "Path of Exile 2" }, day(1))).toBe("local-path-of-exile-2");
    expect(library.workspaces["local-path-of-exile-2"]).toMatchObject({
      kind: "personal",
      catalogId: null,
      steamAppId: null,
      useOriginalIcon: false,
      showNews: false,
      icon: { kind: "monogram" },
    });
    expect(rootIds(library)).toEqual(["workspace:local-path-of-exile-2"]);
  });

  it("looks up no icon for a workspace and keeps it on letters", () => {
    const library = emptyLibrary();
    const id = addWorkspace(library, { personal: "Notes" }, day(1));
    addWorkspace(library, { name: "Notes" }, day(1));
    expect(workspacesNeedingIcon(library, day(2)).map((game) => game.id)).toEqual(["local-notes-2"]);
    useOriginalWorkspaceIcon(library, id);
    expect(library.workspaces[id]!.useOriginalIcon).toBe(false);
  });

  it("keeps a workspace through saving, and never makes a built-in game one", () => {
    const library = emptyLibrary();
    const id = addWorkspace(library, { personal: "Personal" }, day(1));
    addWorkspace(library, { catalogId: "poe2" }, day(1));
    const saved = JSON.parse(JSON.stringify(library));
    saved.workspaces.poe2.kind = "personal";
    saved.workspaces[id].steamAppId = 570;
    const loaded = sanitizeLibrary(saved);
    expect(loaded.workspaces[id]).toMatchObject({ kind: "personal", steamAppId: null, catalogId: null });
    expect(loaded.workspaces.poe2).toMatchObject({ kind: "game", catalogId: "poe2" });
  });
});

describe("Steam icons", () => {
  it("takes a game's Steam id from the built-in list, the service, or leaves it empty", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "elden-ring" }, day(1));
    addWorkspace(library, { online: { id: "hades", name: "Hades", steamAppId: 1145360 } }, day(1));
    // The service had no appid for a built-in game: the built-in list's is used.
    addWorkspace(library, { online: { id: "factorio", name: "Factorio", steamAppId: null } }, day(1));
    addWorkspace(library, { online: { id: "obscure-game", name: "Obscure Game" } }, day(1));
    addWorkspace(library, { name: "My Own Game" }, day(1));
    addWorkspace(library, { catalogId: "fortnite" }, day(1));
    expect(Object.fromEntries(Object.values(library.workspaces).map((game) => [game.id, game.steamAppId]))).toEqual({
      "elden-ring": 1245620,
      hades: 1145360,
      factorio: 427520,
      "obscure-game": null,
      "local-my-own-game": null,
      fortnite: null,
    });
    expect(library.workspaces.hades).toMatchObject({ iconFile: null, iconCheckedAt: null });
  });

  it("ignores a service appid that is not a real Steam id", () => {
    const library = emptyLibrary();
    addWorkspace(library, { online: { id: "odd-game", name: "Odd Game", steamAppId: -4 } }, day(1));
    expect(library.workspaces["odd-game"]!.steamAppId).toBeNull();
  });

  it("starts on the default theme and keeps a saved theme even if it is not installed", () => {
    expect(emptyLibrary().theme).toEqual({ id: "tavora.default", variation: "dark" });
    expect(sanitizeLibrary({ theme: { id: "community.ash", variation: "dusk" } }).theme).toEqual({ id: "community.ash", variation: "dusk" });
    expect(sanitizeLibrary({ theme: { id: "../ash", variation: "dusk" } }).theme).toEqual({ id: "tavora.default", variation: "dark" });
    expect(sanitizeLibrary({ theme: "ash" }).theme).toEqual({ id: "tavora.default", variation: "dark" });
  });

  it("corrects the Steam id Diablo IV was once saved with, and looks for its icon again", () => {
    const saved = (steamAppId: number) => ({
      workspaces: { "diablo-4": { id: "diablo-4", catalogId: "diablo-4", name: "Diablo IV", addedAt: "2026-10-14T23:17:34.035Z", steamAppId, iconFile: null, iconCheckedAt: "2026-10-15T12:14:18.118Z" } },
    });
    expect(sanitizeLibrary(saved(358090)).workspaces["diablo-4"]).toMatchObject({ steamAppId: 2344520, iconCheckedAt: null });
    expect(sanitizeLibrary(saved(2344520)).workspaces["diablo-4"]).toMatchObject({ steamAppId: 2344520, iconCheckedAt: "2026-10-15T12:14:18.118Z" });
  });

  it("has fetching on by default and keeps only a real setting", () => {
    expect(emptyLibrary().steamIcons).toBe(true);
    expect(sanitizeLibrary({ steamIcons: false }).steamIcons).toBe(false);
    expect(sanitizeLibrary({ steamIcons: "no" }).steamIcons).toBe(true);
    expect(emptyLibrary().moduleIcons).toBe(true);
    expect(sanitizeLibrary({ moduleIcons: false }).moduleIcons).toBe(false);
    expect(sanitizeLibrary({ moduleIcons: "no" }).moduleIcons).toBe(true);
    expect(emptyLibrary().toasts).toBe("bottom-center");
    expect(sanitizeLibrary({ toasts: "top-center" }).toasts).toBe("top-center");
    expect(sanitizeLibrary({ toasts: "left" }).toasts).toBe("bottom-center");
    expect(emptyLibrary().moduleFilesFolder).toBeNull();
    const folder = process.platform === "win32" ? "D:\\Pictures\\Tavora module files" : "/mnt/pictures/Tavora module files";
    expect(sanitizeLibrary({ moduleFilesFolder: folder }).moduleFilesFolder).toBe(folder);
    for (const bad of ["relative/folder", "", 4, null, "x".repeat(501)]) expect(sanitizeLibrary({ moduleFilesFolder: bad }).moduleFilesFolder).toBeNull();
    // The folders file dialogs open in: absolute paths, for the dialogs Tavora has.
    expect(emptyLibrary().dialogFolders).toEqual({});
    expect(sanitizeLibrary({ dialogFolders: { "install-module": folder, "workspace-image": "relative/x", other: folder, "module-files": 4 } }).dialogFolders).toEqual({ "install-module": folder });
    // The folder each module's file dialogs open in (files.saveJson, files.openJson): per owner:module id, absolute paths.
    expect(emptyLibrary().moduleFolders).toEqual({});
    expect(sanitizeLibrary({ moduleFolders: { "wellbrained:planner": folder, "wellbrained:other": "relative/x", "no-owner": folder, "a:b": 4 } }).moduleFolders).toEqual({ "wellbrained:planner": folder });
    // Development folders: absolute paths, each once, at most 20.
    expect(emptyLibrary().developmentFolders).toEqual([]);
    const project = process.platform === "win32" ? "D:\\Code\\my-tracker" : "/home/dev/my-tracker";
    expect(sanitizeLibrary({ developmentFolders: [project, project, "relative/x", 7, "", "x".repeat(501)] }).developmentFolders).toEqual([project]);
    const many = Array.from({ length: 25 }, (_, i) => (process.platform === "win32" ? `D:\\Code\\m${i}` : `/code/m${i}`));
    expect(sanitizeLibrary({ developmentFolders: many }).developmentFolders).toHaveLength(20);
    expect(sanitizeLibrary({ developmentFolders: "nope" }).developmentFolders).toEqual([]);
    // Closed development folders: only folders still in the list.
    expect(emptyLibrary().collapsedDevelopmentFolders).toEqual([]);
    expect(sanitizeLibrary({ developmentFolders: [many[0]], collapsedDevelopmentFolders: [many[0], many[1], 7] }).collapsedDevelopmentFolders).toEqual([many[0]]);
    expect(emptyLibrary().steamProfile).toBeNull();
    expect(sanitizeLibrary({ steamProfile: "  https://steamcommunity.com/id/me " }).steamProfile).toBe("https://steamcommunity.com/id/me");
    for (const bad of ["", "   ", 5, "x".repeat(201)]) expect(sanitizeLibrary({ steamProfile: bad }).steamProfile).toBeNull();
    // Ask for a module: a random install number kept on this PC, and the games asked for, each once.
    expect(emptyLibrary().installId).toBeNull();
    expect(emptyLibrary().askedModules).toEqual([]);
    expect(sanitizeLibrary({ installId: "a".repeat(64) }).installId).toBe("a".repeat(64));
    for (const bad of ["", "A".repeat(64), "a".repeat(63), 5]) expect(sanitizeLibrary({ installId: bad }).installId).toBeNull();
    expect(sanitizeLibrary({ askedModules: ["steam:892970", "steam:892970", "", 5, "x".repeat(201), "name:siedler3"] }).askedModules).toEqual(["steam:892970", "name:siedler3"]);
    expect(sanitizeLibrary({ askedModules: "nope" }).askedModules).toEqual([]);
    // Icons offered for games not in the library: known ids, each once.
    expect(emptyLibrary().iconsOffered).toEqual([]);
    expect(sanitizeLibrary({ iconsOffered: ["elden-ring", "elden-ring", "local-x", "../x", 5] }).iconsOffered).toEqual(["elden-ring"]);
    const offered = emptyLibrary();
    markIconOffered(offered, "a");
    markIconOffered(offered, "b");
    markIconOffered(offered, "a");
    expect(offered.iconsOffered).toEqual(["b", "a"]);
  });

  it("asks for every game that has no icon, and not again soon after a miss", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "elden-ring" }, day(1));
    addWorkspace(library, { catalogId: "fortnite" }, day(1));
    addWorkspace(library, { name: "My Own Game" }, day(1));
    expect(workspacesNeedingIcon(library, day(2)).map((game) => game.id)).toEqual(["elden-ring", "fortnite", "local-my-own-game"]);

    recordIcon(library, "elden-ring", { none: day(2) });
    recordIcon(library, "local-my-own-game", { none: day(2) });
    expect(workspacesNeedingIcon(library, day(3)).map((game) => game.id)).toEqual(["fortnite"]);
    expect(workspacesNeedingIcon(library, new Date(Date.UTC(2026, 11, 1))).map((game) => game.id)).toEqual([
      "elden-ring",
      "fortnite",
      "local-my-own-game",
    ]);
  });

  it("does not ask for games in Trash", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "elden-ring" }, day(1));
    trashWorkspace(library, "elden-ring", day(2));
    expect(workspacesNeedingIcon(library, day(3))).toEqual([]);
  });

  it("records a saved icon, and refuses a file that does not belong to the game", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "elden-ring" }, day(1));
    recordIcon(library, "elden-ring", { file: "999.ico" });
    expect(library.workspaces["elden-ring"]!.iconFile).toBeNull();
    recordIcon(library, "elden-ring", { file: "1245620.ico" });
    expect(library.workspaces["elden-ring"]).toMatchObject({ iconFile: "1245620.ico", iconCheckedAt: null });
    expect(workspacesNeedingIcon(library, day(2))).toEqual([]);
    recordIcon(library, "no-such-game", { file: "1.ico" });
  });

  it("records an icon read from the installed game, and the small Steam icon, but only under the game's own names", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "elden-ring" }, day(1));
    addWorkspace(library, { name: "My Own Game" }, day(1));
    recordIcon(library, "elden-ring", { file: "exe-someone-else.ico" });
    recordIcon(library, "local-my-own-game", { file: "1245620.ico" });
    expect(library.workspaces["elden-ring"]!.iconFile).toBeNull();
    expect(library.workspaces["local-my-own-game"]!.iconFile).toBeNull();

    recordIcon(library, "elden-ring", { file: "1245620.jpg" });
    expect(library.workspaces["elden-ring"]!.iconFile).toBe("1245620.jpg");
    recordIcon(library, "local-my-own-game", { file: "exe-local-my-own-game.ico" });
    expect(library.workspaces["local-my-own-game"]).toMatchObject({ iconFile: "exe-local-my-own-game.ico", iconCheckedAt: null });
    recordIcon(library, "local-my-own-game", { file: "hosted-elden-ring.png" });
    expect(library.workspaces["local-my-own-game"]!.iconFile).toBe("exe-local-my-own-game.ico");
    recordIcon(library, "elden-ring", { file: "hosted-elden-ring.png" });
    expect(library.workspaces["elden-ring"]!.iconFile).toBe("hosted-elden-ring.png");
  });

  it("knows when another game shares an icon file", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "elden-ring" }, day(1));
    addWorkspace(library, { online: { id: "elden-ring-again", name: "Elden Ring Again", steamAppId: 1245620 } }, day(1));
    recordIcon(library, "elden-ring", { file: "1245620.ico" });
    recordIcon(library, "elden-ring-again", { file: "1245620.ico" });
    expect(iconFileShared(library, "1245620.ico", "elden-ring")).toBe(true);
    deleteTrashedWorkspace(trashed(library, "elden-ring-again"), "elden-ring-again");
    expect(iconFileShared(library, "1245620.ico", "elden-ring")).toBe(false);
  });

  it("loads icons from a saved library, gives old games their Steam id and drops a forged file name", () => {
    const saved = (extra: Record<string, unknown>) => ({
      workspaces: {
        "elden-ring": {
          id: "elden-ring",
          catalogId: "elden-ring",
          name: "Elden Ring",
          icon: { kind: "monogram", text: "ER" },
          showNews: true,
          addedAt: "2026-10-01T10:00:00.000Z",
          lastOpenedAt: null,
          trashedAt: null,
          ...extra,
        },
      },
    });
    // Saved before Steam icons existed: the built-in list supplies the Steam id.
    expect(sanitizeLibrary(saved({})).workspaces["elden-ring"]).toMatchObject({ steamAppId: 1245620, iconFile: null, iconCheckedAt: null });
    expect(sanitizeLibrary(saved({ steamAppId: 1245620, iconFile: "1245620.ico" })).workspaces["elden-ring"]!.iconFile).toBe("1245620.ico");
    expect(sanitizeLibrary(saved({ steamAppId: 1245620, iconFile: "1245620.jpg" })).workspaces["elden-ring"]!.iconFile).toBe("1245620.jpg");
    expect(sanitizeLibrary(saved({ iconFile: "exe-elden-ring.ico" })).workspaces["elden-ring"]!.iconFile).toBe("exe-elden-ring.ico");
    expect(sanitizeLibrary(saved({ iconFile: "hosted-elden-ring.png" })).workspaces["elden-ring"]!.iconFile).toBe("hosted-elden-ring.png");
    for (const iconFile of ["../1245620.ico", "999.ico", "1245620.png", "exe-other.ico", "hosted-other.png", "hosted-../elden-ring.png", "exe-../elden-ring.ico", 7, null]) {
      expect(sanitizeLibrary(saved({ steamAppId: 1245620, iconFile })).workspaces["elden-ring"]!.iconFile).toBeNull();
    }
    expect(sanitizeLibrary(saved({ steamAppId: "5" })).workspaces["elden-ring"]!.steamAppId).toBe(1245620);
    expect(sanitizeLibrary(saved({ iconCheckedAt: "yesterday" })).workspaces["elden-ring"]!.iconCheckedAt).toBeNull();
    expect(sanitizeLibrary(saved({ iconCheckedAt: "2026-10-02T10:00:00.000Z" })).workspaces["elden-ring"]!.iconCheckedAt).toBe("2026-10-02T10:00:00.000Z");
  });
});

/** Puts a workspace in Trash so it can be deleted for good, and returns the library. */
function trashed(library: Library, id: string): Library {
  trashWorkspace(library, id, day(5));
  return library;
}

describe("monogram", () => {
  it.each([
    ["Path of Exile 2", "PE2"],
    ["Satisfactory", "SAT"],
    ["The Witcher 3: Wild Hunt", "TW3"],
    ["Baldur's Gate 3", "BG3"],
    ["Ōkami", "OKA"],
    ["!!!", "?"],
  ])("%s → %s", (name, expected) => expect(monogram(name)).toBe(expected));
});

describe("renaming and labels", () => {
  it("changes the display name, never the id", () => {
    const library = libraryWith("Old");
    renameWorkspace(library, "local-old", "New name");
    expect(library.workspaces["local-old"]!.name).toBe("New name");
    expect(() => renameWorkspace(library, "local-old", " ")).toThrow(LibraryError);
  });

  it("sets and resets the monogram", () => {
    const library = libraryWith("Hollow Knight");
    setWorkspaceLabel(library, "local-hollow-knight", "HK");
    expect(library.workspaces["local-hollow-knight"]!.icon).toEqual({ kind: "monogram", text: "HK" });
    setWorkspaceLabel(library, "local-hollow-knight", null);
    expect(library.workspaces["local-hollow-knight"]!.icon).toEqual({ kind: "monogram", text: "HK" });
    expect(() => setWorkspaceLabel(library, "local-hollow-knight", "LONG")).toThrow(LibraryError);
  });
});

describe("Trash", () => {
  it("takes a workspace out of the rail and favorites, and restores it at the end", () => {
    const library = libraryWith("A", "B", "C");
    placeFavorite(library, "local-a");
    markOpened(library, "local-a", day(5));
    trashWorkspace(library, "local-a", day(6));
    expect(rootIds(library)).toEqual(["workspace:local-b", "workspace:local-c"]);
    expect(library.favorites).toEqual([]);
    expect(library.lastWorkspaceId).toBeNull();
    expect(() => markOpened(library, "local-a", day(7))).toThrow(LibraryError);

    restoreWorkspace(library, "local-a");
    expect(rootIds(library)).toEqual(["workspace:local-b", "workspace:local-c", "workspace:local-a"]);
    expect(library.workspaces["local-a"]!.trashedAt).toBeNull();
  });

  it("purges workspaces after 7 days, not before", () => {
    const library = libraryWith("A", "B");
    trashWorkspace(library, "local-a", day(1));
    trashWorkspace(library, "local-b", day(3));
    expect(purgeExpired(library, new Date(Date.UTC(2026, 9, 8, 11)))).toEqual([]);
    expect(purgeExpired(library, new Date(Date.UTC(2026, 9, 8, 12))).map((game) => game.id)).toEqual(["local-a"]);
    expect(library.workspaces["local-a"]).toBeUndefined();
    expect(library.workspaces["local-b"]).toBeDefined();
  });

  it("deletes a trashed workspace on request, and only a trashed one", () => {
    const library = libraryWith("A");
    expect(() => deleteTrashedWorkspace(library, "local-a")).toThrow(LibraryError);
    trashWorkspace(library, "local-a", day(2));
    expect(deleteTrashedWorkspace(library, "local-a").id).toBe("local-a");
    expect(library.workspaces).toEqual({});
  });
});

describe("favorites", () => {
  it("are ordered shortcuts; the workspace keeps its own place", () => {
    const library = libraryWith("A", "B", "C");
    placeFavorite(library, "local-c");
    placeFavorite(library, "local-a", 0);
    expect(library.favorites).toEqual(["local-a", "local-c"]);
    placeFavorite(library, "local-a", 5);
    expect(library.favorites).toEqual(["local-c", "local-a"]);
    expect(rootIds(library)).toEqual(["workspace:local-a", "workspace:local-b", "workspace:local-c"]);
    removeFavorite(library, "local-c");
    expect(library.favorites).toEqual(["local-a"]);
  });

  it("stay favorites when the workspace moves", () => {
    const library = libraryWith("A", "B");
    placeFavorite(library, "local-b");
    placeFavorite(library, "local-a");
    const folderId = createFolder(library, "ARPGs", ["local-b"]);
    expect(library.favorites).toEqual(["local-b", "local-a"]);
    expect(library.folders[folderId]!.workspaces).toEqual(["local-b"]);
  });
});

describe("folders and placement", () => {
  it("creates a folder where its first workspace was and moves workspaces in", () => {
    const library = libraryWith("A", "B", "C");
    const id = createFolder(library, "Survival", ["local-b", "local-c"]);
    expect(rootIds(library)).toEqual(["workspace:local-a", `folder:${id}`]);
    expect(library.folders[id]).toMatchObject({ name: "Survival", workspaces: ["local-b", "local-c"] });
  });

  it("keeps each workspace in exactly one place", () => {
    const library = libraryWith("A", "B");
    const one = createFolder(library, "One", ["local-a"]);
    const two = createFolder(library, "Two");
    moveWorkspace(library, "local-a", { folderId: two });
    expect(library.folders[one]!.workspaces).toEqual([]);
    expect(library.folders[two]!.workspaces).toEqual(["local-a"]);
    moveWorkspace(library, "local-a", { folderId: null, index: 0 });
    expect(rootIds(library)).toEqual(["workspace:local-a", `folder:${one}`, "workspace:local-b", `folder:${two}`]);
    expect(library.folders[two]!.workspaces).toEqual([]);
  });

  it("reorders within a list", () => {
    const library = libraryWith("A", "B", "C");
    moveWorkspace(library, "local-a", { folderId: null, index: 2 });
    expect(rootIds(library)).toEqual(["workspace:local-b", "workspace:local-c", "workspace:local-a"]);
    const id = createFolder(library, "F");
    moveFolder(library, id, 0);
    expect(rootIds(library)[0]).toBe(`folder:${id}`);
  });

  it("returns a deleted folder's workspaces to its place without touching them", () => {
    const library = libraryWith("A", "B", "C");
    const id = createFolder(library, "F", ["local-b", "local-c"]);
    deleteFolder(library, id);
    expect(rootIds(library)).toEqual(["workspace:local-a", "workspace:local-b", "workspace:local-c"]);
    expect(Object.keys(library.workspaces)).toHaveLength(3);
  });
});

describe("sorting", () => {
  it("sorts the top level by most recently played, folders by their latest workspace", () => {
    const library = libraryWith("A", "B", "C", "D");
    const folder = createFolder(library, "F", ["local-c", "local-d"]);
    markOpened(library, "local-a", day(10));
    markOpened(library, "local-d", day(12));
    expect(sortedRoot(library).map((item) => item.id)).toEqual([folder, "local-a", "local-b"]);
    library.sort = "manual";
    expect(sortedRoot(library).map((item) => item.id)).toEqual(["local-a", "local-b", folder]);
  });

  it("keeps the order from startup when a workspace is played mid-session", () => {
    const library = libraryWith("A", "B", "C");
    markOpened(library, "local-a", day(10));
    const atStart = openedTimes(library);
    markOpened(library, "local-c", day(11));
    expect(sortedRoot(library, atStart).map((item) => item.id)).toEqual(["local-a", "local-b", "local-c"]);
    // The next start sorts by the new times.
    expect(sortedRoot(library, openedTimes(library)).map((item) => item.id)).toEqual(["local-c", "local-a", "local-b"]);
  });

  it("lists recent workspaces for the Welcome page", () => {
    const library = libraryWith("A", "B", "C");
    markOpened(library, "local-b", day(10));
    expect(recentWorkspaces(library, 2).map((game) => game.id)).toEqual(["local-b", "local-c"]);
  });
});

describe("catalog search", () => {
  it("matches names and aliases and hides games already in the library", () => {
    const library = emptyLibrary();
    expect(searchCatalog(library, "poe").map((game) => game.id)).toEqual(["path-of-exile", "poe2"]);
    addWorkspace(library, { catalogId: "poe2" }, day(1));
    expect(searchCatalog(library, "path").map((game) => game.id)).toEqual(["path-of-exile"]);
    expect(searchCatalog(library, "witcher").map((game) => game.id)).toEqual(["the-witcher-3"]);
    expect(searchCatalog(library, "zzzz")).toEqual([]);
  });

  it("still offers a game whose copy is in Trash: adding it brings that copy back", () => {
    const library = emptyLibrary();
    addWorkspace(library, { catalogId: "poe2" }, day(1));
    trashWorkspace(library, "poe2", day(2));
    expect(searchCatalog(library, "path").map((game) => game.id)).toEqual(["path-of-exile", "poe2"]);
  });

  it("lists the first games by the name shown when nothing is typed", () => {
    const names = searchCatalog(emptyLibrary(), "").map((game) => game.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(names).toHaveLength(8);
    expect(names.indexOf("Sid Meier's Civilization VI")).toBe(-1);
  });
});

describe("rail", () => {
  it("clamps the width to the allowed range", () => {
    const library = emptyLibrary();
    setRail(library, { width: 10, expanded: true });
    expect(library.rail).toEqual({ expanded: true, width: RAIL.minWidth });
    setRail(library, { width: 9999 });
    expect(library.rail.width).toBe(RAIL.maxWidth);
    setRail(library, { width: Number.NaN, expanded: "yes" });
    expect(library.rail).toEqual({ expanded: true, width: RAIL.maxWidth });
  });
});

describe("sanitizeLibrary", () => {
  it("round-trips a valid library", () => {
    const library = libraryWith("A", "B", "C");
    createFolder(library, "F", ["local-c"]);
    placeFavorite(library, "local-b");
    trashWorkspace(library, "local-a", day(9));
    expect(sanitizeLibrary(JSON.parse(JSON.stringify(library)))).toEqual(library);
  });

  it("drops broken entries and places every live workspace exactly once", () => {
    const library = sanitizeLibrary({
      workspaces: {
        a: { id: "a", name: "A", addedAt: "2026-10-01T00:00:00.000Z", icon: { kind: "image", file: "../x.png" } },
        b: { id: "b", name: "B", addedAt: "2026-10-02T00:00:00.000Z" },
        bad: { id: "../bad", name: "Bad", addedAt: "2026-10-01T00:00:00.000Z" },
        noname: { id: "noname", name: " ", addedAt: "2026-10-01T00:00:00.000Z" },
        t: { id: "t", name: "T", addedAt: "2026-10-01T00:00:00.000Z", trashedAt: "2026-10-05T00:00:00.000Z" },
      },
      folders: { f: { id: "f", name: "F", workspaces: ["a", "a", "t", "ghost"] } },
      root: [{ kind: "folder", id: "f" }, { kind: "workspace", id: "a" }, { kind: "workspace", id: "t" }, "junk"],
      favorites: ["b", "b", "t", "ghost"],
      sort: "bogus",
      rail: { width: 5 },
      lastWorkspaceId: "t",
    });
    expect(Object.keys(library.workspaces).sort()).toEqual(["a", "b", "t"]);
    expect(library.workspaces.a!.icon).toEqual({ kind: "monogram", text: "A" });
    expect(library.folders.f!.workspaces).toEqual(["a"]);
    expect(rootIds(library)).toEqual(["folder:f", "workspace:b"]);
    expect(library.favorites).toEqual(["b"]);
    expect(library.sort).toBe("recent");
    expect(library.rail.width).toBe(RAIL.minWidth);
    expect(library.lastWorkspaceId).toBeNull();
  });

  it("gives an empty library for anything else", () => {
    expect(sanitizeLibrary(null)).toEqual(emptyLibrary());
    expect(sanitizeLibrary("x")).toEqual(emptyLibrary());
  });
});


describe("which icon a game shows", () => {
  const picked = (library: Library, id: string) => setWorkspaceImage(library, id, "pick.png");

  it("starts with the game's own icon", () => {
    const library = libraryWith("Diablo IV");
    expect(library.workspaces["local-diablo-iv"]).toMatchObject({ useOriginalIcon: true, iconSharedAt: null });
  });

  it("stops showing the game's own icon when the user chooses letters, so their letters are what shows", () => {
    const library = libraryWith("Diablo IV");
    setWorkspaceLabel(library, "local-diablo-iv", "D4");
    expect(library.workspaces["local-diablo-iv"]).toMatchObject({ icon: { kind: "monogram", text: "D4" }, useOriginalIcon: false });
    setWorkspaceLabel(library, "local-diablo-iv", null);
    expect(library.workspaces["local-diablo-iv"]).toMatchObject({ icon: { kind: "monogram", text: "DI" }, useOriginalIcon: false });
  });

  it("goes back to the game's own icon from letters or from a picked image, and returns what was replaced", () => {
    const library = libraryWith("Diablo IV");
    setWorkspaceLabel(library, "local-diablo-iv", "D4");
    expect(useOriginalWorkspaceIcon(library, "local-diablo-iv")).toEqual({ kind: "monogram", text: "D4" });
    expect(library.workspaces["local-diablo-iv"]).toMatchObject({ icon: { kind: "monogram", text: "DI" }, useOriginalIcon: true });

    picked(library, "local-diablo-iv");
    expect(useOriginalWorkspaceIcon(library, "local-diablo-iv")).toEqual({ kind: "image", file: "pick.png" });
    expect(library.workspaces["local-diablo-iv"]).toMatchObject({ icon: { kind: "monogram", text: "DI" }, useOriginalIcon: true });
  });

  it("keeps the choice of letters when an image is picked and then dropped for letters again", () => {
    const library = libraryWith("Diablo IV");
    setWorkspaceLabel(library, "local-diablo-iv", "D4");
    picked(library, "local-diablo-iv");
    expect(library.workspaces["local-diablo-iv"]!.icon.kind).toBe("image");
    setWorkspaceLabel(library, "local-diablo-iv", "XY");
    expect(library.workspaces["local-diablo-iv"]).toMatchObject({ icon: { kind: "monogram", text: "XY" }, useOriginalIcon: false });
  });

  it("refuses a game that is not there", () => {
    const library = libraryWith("Diablo IV");
    expect(() => useOriginalWorkspaceIcon(library, "nope")).toThrow(LibraryError);
  });

  it("notes that an icon was offered, once per game, and ignores a game that is gone", () => {
    const library = libraryWith("Diablo IV");
    markIconShared(library, "local-diablo-iv", day(5));
    expect(library.workspaces["local-diablo-iv"]!.iconSharedAt).toBe(day(5).toISOString());
    markIconShared(library, "nope", day(5));
  });

  it("loads the choice and the offer from a saved library, with the original icon as the default", () => {
    const saved = (extra: Record<string, unknown>) => ({
      workspaces: {
        "elden-ring": {
          id: "elden-ring",
          catalogId: "elden-ring",
          name: "Elden Ring",
          icon: { kind: "monogram", text: "ER" },
          showNews: true,
          addedAt: "2026-10-01T10:00:00.000Z",
          lastOpenedAt: null,
          trashedAt: null,
          ...extra,
        },
      },
    });
    const game = (extra: Record<string, unknown>) => sanitizeLibrary(saved(extra)).workspaces["elden-ring"]!;
    expect(game({})).toMatchObject({ useOriginalIcon: true, iconSharedAt: null });
    expect(game({ useOriginalIcon: false })).toMatchObject({ useOriginalIcon: false });
    expect(game({ useOriginalIcon: "no" }).useOriginalIcon).toBe(true);
    expect(game({ iconSharedAt: "2026-10-02T10:00:00.000Z" }).iconSharedAt).toBe("2026-10-02T10:00:00.000Z");
    expect(game({ iconSharedAt: "yesterday" }).iconSharedAt).toBeNull();
    expect(game({ iconSharedAt: 5 }).iconSharedAt).toBeNull();
  });
});
describe("Browser sites", () => {
  it("keeps only valid, unique sites when read back", () => {
    const library = sanitizeLibrary({
      browser: { sharedSites: ["google.com", "google.com", "accounts.google.com", "a b", 5, "localhost"], adblockOff: "fandom.com" },
    });
    expect(library.browser).toEqual({ sharedSites: ["google.com", "localhost"], adblockOff: [] });
    expect(sanitizeLibrary({}).browser).toEqual({ sharedSites: [], adblockOff: [] });
  });

  it("adds and removes sites, up to the limit", () => {
    const library = sanitizeLibrary({});
    setSiteListed(library, "sharedSites", "google.com", true);
    setSiteListed(library, "sharedSites", "google.com", true);
    expect(library.browser.sharedSites).toEqual(["google.com"]);
    setSiteListed(library, "sharedSites", "google.com", false);
    expect(library.browser.sharedSites).toEqual([]);
    library.browser.adblockOff = Array.from({ length: MAX_SITES }, (_, i) => `site${i}.com`);
    expect(() => setSiteListed(library, "adblockOff", "one-more.com", true)).toThrow(LibraryError);
  });
});

describe("where links from modules open", () => {
  it("is Tavora unless the user's browser was picked", () => {
    expect(moduleLinksOf(emptyLibrary())).toBe("tavora");
    expect(moduleLinksOf(sanitizeLibrary({}))).toBe("tavora");
    expect(moduleLinksOf(sanitizeLibrary({ moduleLinks: "browser" }))).toBe("browser");
    for (const moduleLinks of ["tavora", "system", "", true, null, 1, ["browser"], { open: "browser" }]) {
      const library = sanitizeLibrary({ moduleLinks });
      expect(moduleLinksOf(library)).toBe("tavora");
      // A bad value is dropped, not passed through as a field this Tavora doesn't know.
      expect(library).not.toHaveProperty("moduleLinks");
    }
  });

  it("is saved only for the user's browser, so a library that never picked it, or went back, is written as before", () => {
    const library = emptyLibrary();
    const before = JSON.stringify(library);
    setModuleLinks(library, "browser");
    expect(moduleLinksOf(sanitizeLibrary(JSON.parse(JSON.stringify(library))))).toBe("browser");
    setModuleLinks(library, "tavora");
    expect(JSON.stringify(library)).toBe(before);
  });
});

describe("game on this PC", () => {
  const HADES = "D:\\itch\\Hades\\Hades.exe";

  it("keeps the program of a game in this PC's own settings, and leaves it out when none is set", () => {
    const library = libraryWith("Hades", "Celeste");
    const before = JSON.stringify(library);
    setGameProgram(library, "local-hades", HADES);
    expect(library.pc).toEqual({ gamePrograms: { "local-hades": HADES } });
    expect(gameProgramOf(sanitizeLibrary(JSON.parse(JSON.stringify(library))), "local-hades")).toBe(HADES);
    expect(gameProgramOf(library, "local-celeste")).toBeNull();
    setGameProgram(library, "local-hades", null);
    expect(JSON.stringify(library)).toBe(before);
    // Forgetting one that was never set changes nothing, and other settings of this PC stay.
    setGameProgram(library, "local-celeste", null);
    expect(JSON.stringify(library)).toBe(before);
    library.pc = { other: 1 };
    setGameProgram(library, "local-hades", HADES);
    setGameProgram(library, "local-hades", null);
    expect(library.pc).toEqual({ other: 1 });
  });

  it("keeps the programs of other games when one goes", () => {
    const library = libraryWith("Hades", "Celeste");
    setGameProgram(library, "local-hades", HADES);
    setGameProgram(library, "local-celeste", "D:\\itch\\Celeste\\Celeste.exe");
    setGameProgram(library, "local-hades", null);
    expect(library.pc).toEqual({ gamePrograms: { "local-celeste": "D:\\itch\\Celeste\\Celeste.exe" } });
  });

  it("reads only absolute Windows programs, and only for live games", () => {
    const library = libraryWith("Hades", "Celeste", "Gone");
    library.pc = { gamePrograms: { "local-hades": HADES, "local-celeste": "celeste.exe", "local-gone": "D:\\x\\Gone.exe", "local-nobody": "D:\\x\\y.exe", "local-other": 5 } };
    expect(gameProgramOf(library, "local-hades")).toBe(HADES);
    expect(gameProgramOf(library, "local-celeste")).toBeNull();
    expect(gameProgramOf(library, "local-other")).toBeNull();
    trashWorkspace(library, "local-gone", day(2));
    expect([...gameProgramsOf(library)]).toEqual([["local-hades", HADES]]);
    for (const gamePrograms of [null, "x", [HADES], 7]) {
      library.pc = { gamePrograms };
      expect(gameProgramOf(library, "local-hades")).toBeNull();
      expect(gameProgramsOf(library).size).toBe(0);
    }
  });

  it("reads a saved path in its normal form", () => {
    const library = libraryWith("Hades");
    library.pc = { gamePrograms: { "local-hades": "D:\\itch\\\\Hades\\.\\Hades.exe" } };
    expect(gameProgramOf(library, "local-hades")).toBe(HADES);
  });

  it("forgets the program of a game deleted for good, but keeps it in Trash", () => {
    const library = libraryWith("Hades");
    setGameProgram(library, "local-hades", HADES);
    trashWorkspace(library, "local-hades", day(2));
    expect(gameProgramOf(library, "local-hades")).toBe(HADES);
    deleteTrashedWorkspace(library, "local-hades");
    expect(library.pc).toEqual({});
  });
});

describe("development folders", () => {
  const [a, b, c] = ["a", "b", "c"].map((name) => (process.platform === "win32" ? `D:\\Code\\${name}` : `/code/${name}`)) as [string, string, string];

  it("moves a folder to another place", () => {
    const library = { ...emptyLibrary(), developmentFolders: [a, b, c] };
    moveDevelopmentFolder(library, c, 0);
    expect(library.developmentFolders).toEqual([c, a, b]);
    moveDevelopmentFolder(library, c, 99);
    expect(library.developmentFolders).toEqual([a, b, c]);
    moveDevelopmentFolder(library, "/not/added", 0);
    expect(library.developmentFolders).toEqual([a, b, c]);
  });

  it("closes and opens a folder", () => {
    const library = { ...emptyLibrary(), developmentFolders: [a, b] };
    setDevelopmentFolderCollapsed(library, b, true);
    setDevelopmentFolderCollapsed(library, b, true);
    setDevelopmentFolderCollapsed(library, "/not/added", true);
    expect(library.collapsedDevelopmentFolders).toEqual([b]);
    setDevelopmentFolderCollapsed(library, b, false);
    expect(library.collapsedDevelopmentFolders).toEqual([]);
  });
});

// Undo instead of "Are you sure?" (main/undo-shelf.ts): a workspace taken to Trash and a deleted folder come back exactly
// where they were, and each Undo only brings back its own thing.
describe("undo of trash and folder deletes", () => {
  it("puts a trashed workspace back in its folder, at its place, as a favorite and as the start workspace", () => {
    const library = libraryWith("A", "B", "C", "D");
    const folder = createFolder(library, "F", ["local-b", "local-c", "local-d"]);
    placeFavorite(library, "local-a");
    placeFavorite(library, "local-c");
    library.lastWorkspaceId = "local-c";
    const place = placeOf(library, "local-c");
    expect(place).toEqual({ id: "local-c", folderId: folder, index: 1, favorite: 1, last: true });
    trashWorkspace(library, "local-c", day(9));
    expect(untrashWorkspaces(library, [place])).toEqual(["local-c"]);
    expect(library.folders[folder]!.workspaces).toEqual(["local-b", "local-c", "local-d"]);
    expect(library.favorites).toEqual(["local-a", "local-c"]);
    expect(library.lastWorkspaceId).toBe("local-c");
    expect(library.workspaces["local-c"]!.trashedAt).toBeNull();
  });

  it("puts several back as they were, and only those that are still in Trash", () => {
    const library = libraryWith("A", "B", "C", "D");
    const places = ["local-a", "local-c", "local-d"].map((id) => placeOf(library, id));
    for (const place of places) trashWorkspace(library, place.id, day(9));
    expect(rootIds(library)).toEqual(["workspace:local-b"]);
    // Restored by hand from Trash meanwhile (it stays where that put it), and one deleted for good.
    restoreWorkspace(library, "local-d");
    deleteTrashedWorkspace(library, "local-c");
    expect(untrashWorkspaces(library, places)).toEqual(["local-a"]);
    expect(rootIds(library)).toEqual(["workspace:local-a", "workspace:local-b", "workspace:local-d"]);
    expect(untrashWorkspaces(library, places)).toEqual([]);
  });

  it("brings a workspace back to the top level when its folder was deleted after it", () => {
    const library = libraryWith("A", "B");
    const folder = createFolder(library, "F", ["local-a", "local-b"]);
    const place = placeOf(library, "local-a");
    trashWorkspace(library, "local-a", day(9));
    deleteFolder(library, folder);
    expect(untrashWorkspaces(library, [place])).toEqual(["local-a"]);
    expect(rootIds(library)).toEqual(["workspace:local-b", "workspace:local-a"]);
  });

  it("puts a deleted folder back with its id, name, letters and workspaces, where it was", () => {
    const library = libraryWith("A", "B", "C", "D");
    const folder = createFolder(library, "Souls", ["local-b", "local-c"]);
    library.folders[folder]!.label = "SO";
    const removed = deleteFolder(library, folder);
    expect(rootIds(library)).toEqual(["workspace:local-a", "workspace:local-b", "workspace:local-c", "workspace:local-d"]);
    expect(undeleteFolder(library, removed)).toBe(true);
    expect(rootIds(library)).toEqual(["workspace:local-a", `folder:${folder}`, "workspace:local-d"]);
    expect(library.folders[folder]).toEqual({ id: folder, name: "Souls", label: "SO", workspaces: ["local-b", "local-c"] });
    // A second Undo (the toast pressed twice) finds it back already.
    expect(undeleteFolder(library, removed)).toBe(false);
  });

  it("leaves a workspace where the user moved it since, and comes back even when all of them left", () => {
    const library = libraryWith("A", "B", "C");
    const folder = createFolder(library, "F", ["local-b", "local-c"]);
    const other = createFolder(library, "G");
    const removed = deleteFolder(library, folder);
    moveWorkspace(library, "local-b", { folderId: other });
    trashWorkspace(library, "local-c", day(9));
    expect(undeleteFolder(library, removed)).toBe(true);
    expect(library.folders[folder]!.workspaces).toEqual([]);
    expect(library.folders[other]!.workspaces).toEqual(["local-b"]);
    expect(rootIds(library)).toContain(`folder:${folder}`);
  });
});

describe("closing to the tray", () => {
  it("keeps Keep in tray out of the saved library, and Quit in this PC's own settings", () => {
    const library = sanitizeLibrary({});
    expect(closeActionOf(library)).toBe("tray");
    setCloseAction(library, "quit");
    expect(library.pc).toEqual({ closeAction: "quit" });
    expect(closeActionOf(sanitizeLibrary(JSON.parse(JSON.stringify(library))))).toBe("quit");
    setCloseAction(library, "tray");
    expect(library.pc).toEqual({});
  });

  it("remembers the notice once it was shown", () => {
    const library = sanitizeLibrary({});
    expect(trayNoticeShown(library)).toBe(false);
    setTrayNoticeShown(library);
    expect(trayNoticeShown(sanitizeLibrary(JSON.parse(JSON.stringify(library))))).toBe(true);
  });
});
