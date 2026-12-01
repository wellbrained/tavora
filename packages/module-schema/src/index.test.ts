import { glob, readFile } from "node:fs/promises";
describe("file rules", () => {
  const rules = (over: Partial<FileRules> = {}): FileRules => ({ ...BUILT_IN_FILE_RULES, ...over });

  it("ships a built-in copy within the hard limits, the same as 1.0.15 had", () => {
    expect(fileRulesProblem(BUILT_IN_FILE_RULES)).toBeNull();
    expect(BUILT_IN_FILE_RULES.save).toEqual(SAVE_TYPES_BEFORE_RULES);
    expect(BUILT_IN_FILE_RULES.organize.map((rule) => rule.type)).toEqual(ORGANIZE_TYPES_BEFORE_RULES);
    expect(BUILT_IN_FILE_RULES.organize[0]).toEqual({ type: "sc2replay", home: ["Replays", "Multiplayer"], roots: ["Documents", "Saved Games"] });
    expect(LAST_TAVORA_WITHOUT_FILE_RULES).toBe("1.0.15");
  });

  it("never allows what a hard limit refuses", () => {
    for (const type of ["exe", "dll", "ps1", "lnk", "url", "pem", "reg", "EXE", ".ini", "", "a".repeat(17)]) {
      expect(isRuleFileType(type), type).toBe(false);
      expect(fileRulesProblem(rules({ save: [type] })), type).not.toBeNull();
      expect(fileRulesProblem(rules({ organize: [{ type, home: ["Replays"], roots: ["Documents"] }] })), type).not.toBeNull();
    }
    expect(fileRulesProblem(rules({ save: ["png", "png"] }))).toBe("save names a type twice");
    expect(fileRulesProblem(rules({ organize: [{ type: "png", home: ["Shots"], roots: ["AppData/Roaming" as "Documents"] }] }))).toMatch(/only be organized in Documents or Saved Games/);
    expect(fileRulesProblem(rules({ organize: [{ type: "png", home: ["Shots"], roots: [] }] }))).not.toBeNull();
    for (const home of [[], [".git"], ["a", "b", "c", "d", "e"], ["*"], ["Cookies"], ["CON"], ["a/b"], [".."]]) {
      expect(fileRulesProblem(rules({ organize: [{ type: "png", home, roots: ["Documents"] }] })), JSON.stringify(home)).not.toBeNull();
    }
    expect(fileRulesProblem(rules({ secretWords: ["ab"] }))).not.toBeNull();
    expect(fileRulesProblem(rules({ secretWords: ["Pass Word"] }))).not.toBeNull();
    expect(fileRulesProblem(rules({ secretEndings: ["x"] }))).not.toBeNull();
    // Words that would hide every key binding.
    for (const word of ["key", "hotkey", "bind", "bindings", "keybindings", "mapping", "actionmappings"]) expect(fileRulesProblem(rules({ secretWords: [word] })), word).not.toBeNull();
    for (const ending of ["ey", "key", "ing", "cut", "gs", "ings", "keys"]) expect(fileRulesProblem(rules({ secretEndings: [ending] })), ending).not.toBeNull();
    for (const type of ["docm", "xlsm", "iso", "vhdx", "rdp", "theme", "website", "cer"]) expect(isRuleFileType(type), type).toBe(false);
    expect(fileRulesProblem(rules({ save: ["png"], organize: [{ type: "png", home: ["Screenshots"], roots: ["Documents"] }], secretWords: ["steamguard"], secretEndings: ["pw"] }))).toBeNull();
  });

  it("adds secret words to Tavora's own, never takes one away", () => {
    expect(isSecretKeyName("SteamGuard")).toBe(false);
    expect(isSecretKeyName("SteamGuard", rules({ secretWords: ["steamguard"] }))).toBe(true);
    expect(isSecretKeyName("user_pw", rules({ secretEndings: ["pw"] }))).toBe(true);
    expect(isSecretKeyName("password", rules())).toBe(true);
  });

  it("says what a manifest asks that the rules don't allow, and lets only allowed patterns and types through", () => {
    const manifest = {
      permissions: {
        network: [],
        folders: [{ path: "Documents/Game", read: ["ini", "png", "sc2replay"], save: ["Config/*.ini", "Shots/*.png"] }],
        organize: [{ path: "Documents/Game", types: ["sc2replay", "png"] }],
      },
    };
    expect(fileRulesGaps(manifest, rules())).toEqual(["png"]);
    expect(fileRulesGaps(manifest, rules({ save: ["ini", "png"], organize: [...BUILT_IN_FILE_RULES.organize, { type: "png", home: ["Shots"], roots: ["Documents"] }] }))).toEqual([]);
    // A type allowed only in Saved Games isn't allowed in Documents.
    expect(fileRulesGaps(manifest, rules({ save: ["ini", "png"], organize: [{ type: "sc2replay", home: ["Replays"], roots: ["Saved Games"] }, { type: "png", home: ["Shots"], roots: ["Documents"] }] }))).toEqual(["sc2replay"]);
    expect(allowedSavePatterns(manifest.permissions.folders[0]!.save, rules())).toEqual(["Config/*.ini"]);
    expect(allowedSavePatterns(manifest.permissions.folders[0]!.save, rules({ save: [] }))).toEqual([]);
    expect(allowedOrganizeTypes(manifest.permissions.organize[0]!, rules())).toEqual(["sc2replay"]);
  });

  it("asks a newer minTavora for a type 1.0.15 doesn't know", () => {
    const save = (minTavora: string) => ({ ...valid, minTavora, permissions: { network: [], folders: [{ path: "Documents/Game", read: ["png"], save: ["*.png"] }] } });
    expect(validateManifest(save("1.0.16")).ok).toBe(true);
    expect(validateManifest(save("1.0.15"))).toEqual({ ok: false, errors: ["save of a type other than sc2hotkeys, ini, cfg, json, xml, txt needs a minTavora newer than 1.0.15, because older Tavoras refuse it"] });
    const organize = (minTavora: string) => ({ ...valid, minTavora, permissions: { network: [], folders: [{ path: "Documents/Game", read: ["png"] }], organize: [{ path: "Documents/Game", types: ["png"] }] } });
    expect(validateManifest(organize("1.0.16")).ok).toBe(true);
    expect(validateManifest(organize("1.0.15"))).toEqual({ ok: false, errors: ["organizing a type other than sc2replay needs a minTavora newer than 1.0.15, because older Tavoras refuse it"] });
    // A hard limit holds whatever minTavora says.
    expect(validateManifest({ ...valid, minTavora: "1.0.16", permissions: { network: [], folders: [{ path: "Documents/Game", read: ["png"] }], organize: [{ path: "Documents/Game", types: ["exe"] }] } }).ok).toBe(false);
  });
});

import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import schema from "../schema/tavora.module.schema.json" with { type: "json" };
import { allowedOrganizeTypes, allowedSavePatterns, BUILT_IN_FILE_RULES, fileRulesGaps, fileRulesProblem, isRuleFileType, isSecretKeyName, LAST_TAVORA_WITHOUT_FILE_RULES, ORGANIZE_TYPES_BEFORE_RULES, SAVE_TYPES_BEFORE_RULES, type FileRules, GAME_ROOT, readsSecretFiles, reachesOut, SECRET_FILE_TYPES, isSavePattern, LAST_TAVORA_WITHOUT_FOLDER_SAVE, REFUSED_SAVE_TYPES, SAVE_TYPES, saveMatch, savePatternType, installFileMatches, installFolderLeads, isExactInstallPath, isGameInstall, isInstallFilePath, LAST_TAVORA_WITHOUT_GAME_FOLDERS, LAST_TAVORA_WITHOUT_ORGANIZE, organizeKey, parseOrganizeKey, isSecretFileName, isSteamCloudGameFolder, LAST_TAVORA_WITHOUT_STEAM_CLOUD_FOLDERS, STEAM_CLOUD_REFUSED_APPS, allowsPersonalWorkspaces, APPDATA_REFUSED_FOLDERS, folderFileMatches, isAppDataGameFolder, isConfirmedFolder, isFolderFilePattern, LAST_TAVORA_WITHOUT_APPDATA_FOLDERS, LOCALLOW_REFUSED_FOLDERS, BLOCKED_LOCAL_PORTS, catalogListingProblem, MAX_VERSION_DIGITS, MAX_LISTED_GAMES, MAX_LISTED_VERSION, folderAccessProblem, folderKey, isFolderFileName, isFolderName, isFolderPath, isTavoraOwnFolder, isWindowsDeviceName, isLocalLowGameFolder, isLocalPort, LAST_TAVORA_WITHOUT_FOLDER_FILES, LAST_TAVORA_WITHOUT_LOCAL_PORTS, LAST_TAVORA_WITHOUT_LOCALLOW_FOLDERS, parseFolderKey, splitFolderPath, localPortOf, CHANGELOG_LIMITS, connectorsAtAdd, continuingPanelType, firstKeyOf, isOfficialSigner, manifestFiles, validateChangelog, isGameId, isModuleId, isOwnerId, isReleaseVersion, LAST_TAVORA_WITHOUT_GAME_OVERLAYS, LAST_TAVORA_WITHOUT_BOARD_NAMES, LAST_TAVORA_WITHOUT_LEADERBOARDS, LAST_TAVORA_WITHOUT_MODULE_IN_GAME, LAST_TAVORA_WITHOUT_PANEL_LAYOUT, LAST_TAVORA_WITHOUT_PERSONAL_WORKSPACES, LAST_TAVORA_WITHOUT_TRANSLATIONS, LAST_TAVORA_WITHOUT_WIDE_LAYOUT, LAST_TAVORA_WITHOUT_WITH_GAME_PANELS, needsNewerTavora, panelTypes, withGamePanelType, translateManifest, validateManifest, type ModuleManifest } from "./index";

const valid = {
  id: "community.example.campaign-companion",
  name: "Campaign Companion",
  version: "1.0.0",
  apiVersion: "1",
  entry: "dist/index.html",
  games: ["poe2"],
  viewport: { minWidth: 320, minHeight: 240, preferredWidth: 720 },
  permissions: { network: [] },
};

describe("catalogListingProblem", () => {
  const games = (count: number) => Array.from({ length: count }, (_, index) => `game-${index}`);

  it("passes a manifest right at the limits", () => {
    expect(catalogListingProblem({ version: `1.0.0-${"a".repeat(MAX_LISTED_VERSION - 6)}`, games: games(MAX_LISTED_GAMES) })).toBeNull();
  });

  it("names what the catalog can't list", () => {
    expect(catalogListingProblem({ version: "1.0.0", games: games(MAX_LISTED_GAMES + 1) })).toMatch(/at most 100/);
    expect(catalogListingProblem({ version: `1.0.${"1".repeat(MAX_LISTED_VERSION)}`, games: [] })).toMatch(/longer than 64/);
  });

  it("refuses a version number of more than 15 digits, which older Tavoras compare as equal to its neighbours", () => {
    expect(catalogListingProblem({ version: "999999999999999.0.1", games: [] })).toBeNull();
    expect(catalogListingProblem({ version: "1.9007199254740993.0", games: [] })).toMatch(/at most 15 digits/);
    expect(catalogListingProblem({ version: `1.${"9".repeat(MAX_VERSION_DIGITS)}.0`, games: [] })).toBeNull();
  });

  it("leaves validateManifest alone, so a module past the limits keeps running where it is installed", () => {
    expect(validateManifest({ ...valid, games: games(MAX_LISTED_GAMES + 1) }).ok).toBe(true);
    expect(validateManifest({ ...valid, version: `1.0.${"1".repeat(MAX_LISTED_VERSION)}` }).ok).toBe(true);
    expect(validateManifest({ ...valid, version: "1.9007199254740993.0" }).ok).toBe(true);
  });
});

describe("permissions.organize", () => {
  const read = { path: "Documents/StarCraft II", read: ["sc2replay"], names: ["lnk"] };
  const organize = { path: "Documents/StarCraft II", types: ["sc2replay"] };
  const manifest = (folders: unknown[] | undefined, list: unknown[], minTavora = "1.0.10") => ({ ...valid, minTavora, permissions: { network: [], ...(folders ? { folders } : {}), organize: list } });

  it("needs a folder the module reads, written the same way, with the type in read", () => {
    expect(validateManifest(manifest([read], [organize])).ok).toBe(true);
    const missing = { ok: false, errors: ["permissions.organize[0] path must be one of permissions.folders, written the same way"] };
    expect(validateManifest(manifest(undefined, [organize]))).toEqual(missing);
    expect(validateManifest(manifest([{ ...read, path: "Documents/Other" }], [organize]))).toEqual(missing);
    expect(validateManifest(manifest([read], [{ ...organize, path: "Documents/starcraft ii" }]))).toEqual(missing);
    expect(validateManifest(manifest([{ path: read.path, names: ["sc2replay"] }], [organize]))).toEqual({
      ok: false,
      errors: ["permissions.organize[0] types may only list extensions that folder has in read"],
    });
    expect(validateManifest(manifest([read], [organize, organize]))).toEqual({ ok: false, errors: ["permissions.organize lists a folder twice"] });
  });

  it("needs a newer Tavora than the last one without it", () => {
    expect(validateManifest(manifest([read], [organize], LAST_TAVORA_WITHOUT_ORGANIZE))).toEqual({
      ok: false,
      errors: [`permissions.organize needs a minTavora newer than ${LAST_TAVORA_WITHOUT_ORGANIZE}, because older Tavoras refuse it`],
    });
  });

  it("has keys of its own: a key to read a folder is never one to organize it, nor the other way round", () => {
    const key = organizeKey(organize);
    expect(key).toBe("Documents/StarCraft II|sc2replay");
    expect(parseOrganizeKey(key)).toEqual(organize);
    expect(parseFolderKey(key)).toBeNull();
    expect(parseOrganizeKey(folderKey(read))).toBeNull();
    for (const wrong of ["", "Documents/StarCraft II", "Documents/StarCraft II|", "Documents/StarCraft II|exe", "Documents|sc2replay", "AppData/Roaming/Game|sc2replay", "Documents/../x|sc2replay", "Documents/Tavora|sc2replay", "Documents/Game|sc2replay,sc2replay", null, 1]) {
      expect(parseOrganizeKey(wrong), String(wrong)).toBeNull();
    }
  });
});

describe("validateManifest", () => {
  it("takes a panelLayout only of the module's own panel types, each once, from a minTavora that knows it", () => {
    const panels = [
      { id: "map", name: "Map" },
      { id: "bosses", name: "Bosses" },
    ];
    const base = { ...valid, minTavora: "0.23.29", panels };
    const two = { row: [{ panel: "map" }, { panel: "bosses" }] };
    expect(validateManifest({ ...base, panelLayout: two }).ok).toBe(true);
    expect(validateManifest({ ...base, minTavora: LAST_TAVORA_WITHOUT_PANEL_LAYOUT, panelLayout: two })).toEqual({
      ok: false,
      errors: [`panelLayout needs a minTavora newer than ${LAST_TAVORA_WITHOUT_PANEL_LAYOUT}, because older Tavoras refuse it`],
    });
    expect(validateManifest({ ...base, minTavora: undefined, panelLayout: two }).ok).toBe(false);
    // Tavora's own modules ship with the app.
    expect(validateManifest({ ...base, id: "tavora.notes", minTavora: undefined, panelLayout: two }).ok).toBe(true);
    expect(validateManifest({ ...base, panelLayout: { row: [{ panel: "map" }, { panel: "loot" }] } })).toEqual({
      ok: false,
      errors: ["panelLayout.row[1].panel must be the id of one of the module's panels"],
    });
    expect(validateManifest({ ...base, panelLayout: { row: [{ panel: "map" }, { column: [{ panel: "bosses" }, { panel: "map" }] }] } })).toEqual({
      ok: false,
      errors: ["panelLayout places map twice"],
    });
    expect(validateManifest({ ...valid, minTavora: "0.23.29", panelLayout: two })).toEqual({ ok: false, errors: ["panelLayout needs panels: it places the module's panel types"] });
  });

  it("says where a panelLayout goes too deep or runs the same way twice", () => {
    const panels = ["a", "b", "c", "d", "e"].map((id) => ({ id, name: id.toUpperCase() }));
    const base = { ...valid, minTavora: "0.23.29", panels };
    const deep = { row: [{ panel: "a" }, { column: [{ panel: "b" }, { row: [{ panel: "c" }, { column: [{ panel: "d" }, { panel: "e" }] }] }] }] };
    expect(validateManifest({ ...base, panelLayout: deep })).toEqual({
      ok: false,
      errors: ["panelLayout may hold at most 3 rows and columns inside each other"],
    });
    expect(validateManifest({ ...base, panelLayout: { column: [{ panel: "a" }, { column: [{ panel: "b" }, { panel: "c" }] }] } })).toEqual({
      ok: false,
      errors: ["panelLayout.column[1] is a column inside a column; put its parts in the outer one"],
    });
  });

  it("refuses workspaces, which was renamed personalWorkspaces", () => {
    expect(validateManifest({ ...valid, games: [], workspaces: false })).toEqual({ ok: false, errors: ["workspaces was renamed personalWorkspaces; use that"] });
  });

  it("takes AppData/LocalLow in permissions.folders only from a minTavora that knows it", () => {
    const low = { ...valid, permissions: { network: [], folders: [{ path: "AppData/LocalLow/SadSocket/9Kings", read: ["json"] }] } };
    expect(validateManifest({ ...low, minTavora: "0.24.44" }).ok).toBe(true);
    expect(validateManifest({ ...low, minTavora: LAST_TAVORA_WITHOUT_LOCALLOW_FOLDERS })).toEqual({
      ok: false,
      errors: [`AppData/LocalLow in permissions.folders needs a minTavora newer than ${LAST_TAVORA_WITHOUT_LOCALLOW_FOLDERS}, because older Tavoras refuse it`],
    });
    expect(validateManifest({ ...low, minTavora: undefined }).ok).toBe(false);
    // Documents and Saved Games still need only a minTavora newer than 0.23.112.
    expect(validateManifest({ ...low, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game", read: ["json"] }] } }).ok).toBe(true);
    expect(validateManifest({ ...low, id: "tavora.notes", minTavora: undefined }).ok).toBe(true);
  });

  it("splits a folder path at its root, which may have two parts, and keeps AppData/LocalLow to a game's folder", () => {
    expect(splitFolderPath("AppData/LocalLow/SadSocket/9Kings")).toEqual({ root: "AppData/LocalLow", names: ["SadSocket", "9Kings"] });
    expect(splitFolderPath("Saved Games/Game")).toEqual({ root: "Saved Games", names: ["Game"] });
    expect(splitFolderPath("AppData/Local/X")).toEqual({ root: "AppData/Local", names: ["X"] });
    expect(splitFolderPath("AppData/LocalX/Y")).toBeNull();
    expect(splitFolderPath("AppData/LocalLow")).toBeNull();
    expect(isLocalLowGameFolder(["SadSocket", "9Kings"])).toBe(true);
    expect(isLocalLowGameFolder(["SadSocket"])).toBe(false);
    for (const name of ["Microsoft", "SUN", "oracle", "Adobe", "google", "Mozilla", "Intel", "NVIDIA", "Apple", "temp"]) expect(isLocalLowGameFolder([name, "X"])).toBe(false);
    expect(isFolderPath("AppData/LocalLow/NVIDIA/PerDriverVersion")).toBe(false);
    for (const dots of ["Documents/.git", "Documents/Game/.git", "Saved Games/.a/Game", "AppData/LocalLow/Studio/.Game"]) {
      expect(isFolderPath(dots), dots).toBe(false);
      expect(folderAccessProblem({ path: dots, read: ["json"] }), dots).toBe("path can't go through a folder that starts with a dot, such as .git");
      expect(parseFolderKey(`${dots}|json|`), dots).toBeNull();
    }
    expect(isFolderPath("Documents/My.Game/v1.0")).toBe(true);
    const entry = { path: "AppData/LocalLow/SadSocket/9Kings", read: ["json"] };
    expect(parseFolderKey(folderKey(entry))).toEqual(entry);
    expect(parseFolderKey("AppData/LocalLow/Microsoft/X|json|")).toBeNull();
  });

  it("refuses Tavora's own folder and key files in read with a short message, but still parses a stored grant", () => {
    expect(isTavoraOwnFolder("Documents/Tavora")).toBe(true);
    expect(isTavoraOwnFolder("Documents/tAVORA/a")).toBe(true);
    expect(isTavoraOwnFolder("Documents/Tavoras")).toBe(false);
    expect(isTavoraOwnFolder("Saved Games/Tavora")).toBe(false);
    expect(folderAccessProblem({ path: "Documents/Tavora/Keys", read: ["json"] })).toBe("path can't be Tavora's own folder (Documents/Tavora) or one below it");
    expect(folderAccessProblem({ path: "Documents/Game", read: ["pem"] })).toBe("may list key files (pem, key, p12, pfx, ppk) only in names, not read");
    expect(folderAccessProblem({ path: "Documents/Game", read: ["txt"], names: ["pem"] })).toBeNull();
    expect(validateManifest({ ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game", read: ["key"] }] } })).toEqual({
      ok: false,
      errors: ["permissions.folders[0] may list key files (pem, key, p12, pfx, ppk) only in names, not read"],
    });
    expect(parseFolderKey("Documents/Tavora|json|")).not.toBeNull();
    expect(parseFolderKey("Documents/Game|pem|")).not.toBeNull();
  });

  it("takes file names in permissions.folders only from a minTavora that knows them", () => {
    const named = { ...valid, permissions: { network: [], folders: [{ path: "Documents/Game", files: ["mapcache"] }] } };
    expect(LAST_TAVORA_WITHOUT_FOLDER_FILES).toBe("1.0.0");
    expect(validateManifest({ ...named, minTavora: "1.0.1" }).ok).toBe(true);
    expect(validateManifest({ ...named, minTavora: LAST_TAVORA_WITHOUT_FOLDER_FILES })).toEqual({
      ok: false,
      errors: ["files in permissions.folders needs a minTavora newer than 1.0.0, because older Tavoras refuse it"],
    });
    expect(validateManifest({ ...named, minTavora: undefined }).ok).toBe(false);
    expect(validateManifest({ ...named, id: "tavora.notes", minTavora: undefined }).ok).toBe(true);
  });

  it("says what is wrong with file names, also the same name in another case", () => {
    const problem = (files: unknown) => folderAccessProblem({ path: "Documents/Game", files });
    expect(problem(["map", "Map"])).toBe("files lists a name twice (case doesn't count)");
    expect(problem([])).toBe("files must list 1 to 16 file names or patterns");
    for (const bad of ["a**", "a*b*c*", "a*.sav"]) expect(problem([bad]), bad).toMatch(/^a pattern in files takes 1 to 2 \*/);
    expect(problem(["a/b"])).toMatch(/^files must list exact file names/);
    expect(problem(["map", "id.pem"])).toMatch(/^files can't name a file starting with a dot, shortcuts or key files \(lnk, url, pem, key, p12, pfx, ppk\), SSH host keys, or cookies, /);
    expect(problem(["map", "Login Data"])).toMatch(/^files can't name/);
    expect(folderAccessProblem({ path: "Documents/Game" })).toBe("must list extensions in read or names, or file names or patterns in files");
    expect(isFolderFileName("cacheMinimapMask")).toBe(true);
    expect(isFolderFileName(undefined)).toBe(false);
  });

  it("takes a game's folder in AppData/Local and AppData/Roaming only from a minTavora that knows them, never another program's", () => {
    expect(LAST_TAVORA_WITHOUT_APPDATA_FOLDERS).toBe("1.0.0");
    for (const root of ["AppData/Local", "AppData/Roaming"]) {
      const game = { ...valid, permissions: { network: [], folders: [{ path: `${root}/Game`, read: ["sav"] }] } };
      expect(validateManifest({ ...game, minTavora: "1.0.1" }).ok).toBe(true);
      expect(validateManifest({ ...game, minTavora: "1.0.0" })).toEqual({
        ok: false,
        errors: ["AppData/Local and AppData/Roaming in permissions.folders need a minTavora newer than 1.0.0, because older Tavoras refuse them"],
      });
      expect(folderAccessProblem({ path: `${root}/discord`, read: ["json"] })).toBe(`path below ${root} must name the game's own folder, such as ${root}/Game, never discord, which belongs to Windows or another program`);
      expect(parseFolderKey(`${root}/Game|sav|`)).toEqual({ path: `${root}/Game`, read: ["sav"] });
      expect(parseFolderKey(`${root}/Slack|json|`)).toBeNull();
      expect(isConfirmedFolder({ path: `${root}/Game` })).toBe(true);
    }
    for (const path of ["Documents/Game", "Saved Games/Game", "AppData/LocalLow/Studio/Game", "AppData/LocalX/Game"]) expect(isConfirmedFolder({ path }), path).toBe(false);
    expect(isAppDataGameFolder([""])).toBe(false);
    expect(isAppDataGameFolder([])).toBe(false);
    for (const name of [...LOCALLOW_REFUSED_FOLDERS, "Packages", "Programs", "BraveSoftware", "Opera Software", "Vivaldi", "Chromium", "Comms", "Discord", "Slack", "Code", "Spotify", "Steam", "EpicGamesLauncher", "Battle.net", "Ubisoft Game Launcher", "Electron", "npm", "1Password", "Bitwarden", "Keybase", "Signal", "Telegram Desktop", "WhatsApp", "D3DSCache", "CrashDumps"]) {
      expect(isAppDataGameFolder([name, "Game"]), name).toBe(false);
    }
  });

  it("takes one game's Steam cloud folder by its app id, only from a minTavora that knows it, never Steam's own", () => {
    expect(LAST_TAVORA_WITHOUT_STEAM_CLOUD_FOLDERS).toBe("1.0.0");
    expect(STEAM_CLOUD_REFUSED_APPS).toEqual(["7", "760"]);
    const valheim = { ...valid, permissions: { network: [], folders: [{ path: "Steam cloud/892970", read: ["fch"] }] } };
    expect(validateManifest({ ...valheim, minTavora: "1.0.1" }).ok).toBe(true);
    expect(validateManifest({ ...valheim, minTavora: "1.0.0" })).toEqual({
      ok: false,
      errors: ["Steam cloud in permissions.folders needs a minTavora newer than 1.0.0, because older Tavoras refuse it"],
    });
    expect(splitFolderPath("Steam cloud/892970/worlds")).toEqual({ root: "Steam cloud", names: ["892970", "worlds"] });
    expect(isConfirmedFolder({ path: "Steam cloud/892970/worlds" })).toBe(true);
    for (const app of ["7", "760", "0", "0892970", "1234567890", "8929a", "", "-1", "\u0661"]) {
      expect(isSteamCloudGameFolder([app]), app).toBe(false);
      expect(folderAccessProblem({ path: `Steam cloud/${app}`, read: ["fch"] }), app).toBe(
        "path below Steam cloud must start with the game's Steam app id, such as Steam cloud/892970, never 7 or 760, which are Steam's own",
      );
      expect(parseFolderKey(`Steam cloud/${app}|fch|`), app).toBeNull();
    }
    expect(isSteamCloudGameFolder([])).toBe(false);
    expect(folderKey({ path: "Steam cloud/892970", read: ["fch"] })).toBe("Steam cloud/892970|fch|");
    expect(parseFolderKey("Steam cloud/892970|fch|")).toEqual({ path: "Steam cloud/892970", read: ["fch"] });
  });

  it("takes a game's install folder by the game's name, with paths inside it, only from a minTavora that knows it", () => {
    expect(LAST_TAVORA_WITHOUT_GAME_FOLDERS).toBe("1.0.11");
    const files = [".build.info", "SC2Data/config/**", "SC2Data/data/*.idx", "SC2Data/data/data.###"];
    const sc2 = { ...valid, permissions: { network: [], folders: [{ path: "Game/StarCraft II", files }] } };
    expect(validateManifest({ ...sc2, minTavora: "1.0.12" }).ok).toBe(true);
    expect(validateManifest({ ...sc2, minTavora: "1.0.11" })).toEqual({ ok: false, errors: ["Game/ in permissions.folders needs a minTavora newer than 1.0.11, because older Tavoras refuse it"] });
    expect(splitFolderPath("Game/StarCraft II")).toEqual({ root: GAME_ROOT, names: ["StarCraft II"] });
    expect(isConfirmedFolder({ path: "Game/StarCraft II" })).toBe(true);
    expect(isGameInstall({ path: "Game/StarCraft II" })).toBe(true);
    expect(isGameInstall({ path: "Documents/Game" })).toBe(false);
    expect(folderKey({ path: "Game/StarCraft II", files })).toBe("Game/StarCraft II|||.build.info,SC2Data/config/**,SC2Data/data/*.idx,SC2Data/data/data.###");
    expect(parseFolderKey("Game/StarCraft II|||.build.info,SC2Data/data/*.idx")).toEqual({ path: "Game/StarCraft II", files: [".build.info", "SC2Data/data/*.idx"] });
    expect(folderAccessProblem({ path: "Game/StarCraft II", read: ["idx"], files })).toBe("a Game/ folder lists paths in files only, never read or names");
    expect(folderAccessProblem({ path: "Game/StarCraft II", files: ["SC2Data/data/*.idx"] })).toBe("files must name at least one file exactly (no *, # or **), so Tavora can tell the folder is the game's");
    expect(folderAccessProblem({ path: "Game/StarCraft II", files: ["a.txt", "A.TXT"] })).toBe("files lists a path twice (case doesn't count)");
    for (const path of ["Game", "Game/", "Game/A/B", "Game/.hidden", "Game/..", "Game/a\\b", "game/StarCraft II"]) expect(folderAccessProblem({ path, files: ["a.txt"] }), path).not.toBeNull();
  });

  it("takes save patterns on a folder it reads, only of types Tavora saves, from a minTavora that knows them", () => {
    expect(LAST_TAVORA_WITHOUT_FOLDER_SAVE).toBe("1.0.12");
    const entry = { path: "Documents/StarCraft II", read: ["sc2hotkeys"], save: ["Accounts/*/Hotkeys/*.SC2Hotkeys", "*.SC2Hotkeys"] };
    const sc2 = { ...valid, permissions: { network: [], folders: [entry] } };
    expect(validateManifest({ ...sc2, minTavora: "1.0.13" }).ok).toBe(true);
    expect(validateManifest({ ...sc2, minTavora: "1.0.12" })).toEqual({ ok: false, errors: ["save in permissions.folders needs a minTavora newer than 1.0.12, because older Tavoras refuse it"] });
    expect(folderAccessProblem(entry)).toBeNull();
    expect(folderKey(entry)).toBe("Documents/StarCraft II|sc2hotkeys|||*.SC2Hotkeys,Accounts/*/Hotkeys/*.SC2Hotkeys");
    expect(parseFolderKey(folderKey(entry))).toEqual({ ...entry, save: ["*.SC2Hotkeys", "Accounts/*/Hotkeys/*.SC2Hotkeys"] });
    // A grant to read alone is another key, so it never covers saving.
    expect(folderKey({ path: entry.path, read: entry.read })).not.toBe(folderKey(entry));
    expect(folderAccessProblem({ ...entry, read: ["txt"] })).toBe("save may only write file types the folder lists in read too (.sc2hotkeys)");
    expect(folderAccessProblem({ path: "Documents/Game", read: ["exe"], save: ["*.exe"] })).toBe("save can never write .exe files: no programs, libraries, scripts or shortcuts");
    // Which types Tavora saves is up to the file rules where it runs; the manifest only keeps to the hard limits.
    expect(folderAccessProblem({ path: "Documents/Game", read: ["sav"], save: ["*.sav"] })).toBeNull();
    expect(folderAccessProblem({ ...entry, save: ["*.SC2Hotkeys", "*.sc2hotkeys"] })).toBe("save lists a path twice (case doesn't count)");
    expect(folderAccessProblem({ path: "Game/StarCraft II", files: [".build.info"], save: ["*.ini"] })).toBe("nothing can be saved in a Game/ folder: it holds the game itself");
    // The rules may have allowed a type since a grant was made: its key still reads. A refused type never does.
    expect(parseFolderKey("Documents/Game|sav|||*.sav")).toEqual({ path: "Documents/Game", read: ["sav"], save: ["*.sav"] });
    expect(parseFolderKey("Documents/Game|dll|||*.dll")).toBeNull();
    for (const type of ["exe", "dll", "ps1", "bat", "js", "lnk", "reg", "asi"]) expect(REFUSED_SAVE_TYPES, type).toContain(type);
    for (const type of SAVE_TYPES) expect(REFUSED_SAVE_TYPES, type).not.toContain(type);
  });

  it("lets a module that reads or saves files that can hold passwords reach only this PC", () => {
    const settings = { path: "AppData/Local/MyGame", read: ["ini"] };
    const manifest = (permissions: object) => ({ ...valid, minTavora: "1.0.13", permissions: { network: [], ...permissions } });
    expect(validateManifest(manifest({ folders: [settings], network: ["localhost:6119"], connectors: ["media", "ai-usage", "system-info"] })).ok).toBe(true);
    for (const out of [{ network: ["api.example.com"] }, { connectors: ["discord"] }, { connectors: ["leaderboards"] }, { connectors: ["stream-overlay"], onRequest: ["stream-overlay"] }]) {
      const result = validateManifest(manifest({ folders: [settings], ...out }));
      expect(result.ok, JSON.stringify(out)).toBe(false);
      expect(result.ok ? [] : result.errors.join(" "), JSON.stringify(out)).toMatch(/may only reach this PC/);
    }
    // Only names, or types that hold no settings, don't count.
    expect(validateManifest(manifest({ folders: [{ path: "Documents/StarCraft II", read: ["sc2replay"], names: ["ini"] }], network: ["api.example.com"] })).ok).toBe(true);
    expect(readsSecretFiles({ path: "Documents/Game", read: ["sav"] })).toBe(false);
    for (const type of SECRET_FILE_TYPES) expect(readsSecretFiles({ path: "Documents/Game", read: [type] }), type).toBe(true);
    expect(readsSecretFiles({ path: "Documents/Game", read: ["sav"], save: ["Config/*.json"] })).toBe(true);
    expect(readsSecretFiles({ path: "Documents/Game", files: ["settings.cfg"] })).toBe(true);
    expect(readsSecretFiles({ path: "Documents/Game", files: ["cacheMinimap*"] })).toBe(false);
    // In a game's install folder, a path that can match such a file counts: ** and a name with * and no fixed type.
    expect(readsSecretFiles({ path: "Game/StarCraft II", files: [".build.info", "SC2Data/config/**"] })).toBe(true);
    expect(readsSecretFiles({ path: "Game/StarCraft II", files: [".build.info", "SC2Data/data/*.idx", "SC2Data/data/data.###"] })).toBe(false);
    expect(readsSecretFiles({ path: "Game/StarCraft II", files: [".build.info", "Config*"] })).toBe(true);
    expect(readsSecretFiles({ path: "Game/StarCraft II", files: [".build.info", "Data/x.JSON"] })).toBe(true);
    // * stands for any run of characters, dots too: only a type after the last * is fixed.
    for (const item of ["Config/*ni", "*xt", "*son", "*fg", "*.*i", "*.tx*t", "a.i*i", "Config/*i"]) expect(readsSecretFiles({ path: "Game/StarCraft II", files: [".build.info", item] }), item).toBe(true);
    for (const item of ["*.idx", "data.###", "Xjson", "readme-txt"]) expect(readsSecretFiles({ path: "Game/StarCraft II", files: [".build.info", item] }), item).toBe(false);
    // A name's every type counts, and the launcher and log types too.
    expect(readsSecretFiles({ path: "Documents/Game", files: ["settings.ini.old"] })).toBe(true);
    for (const type of ["env", "config", "vdf", "log", "jsonc"]) expect(readsSecretFiles({ path: "Documents/Game", read: [type] }), type).toBe(true);
    expect(reachesOut({ network: ["localhost:6119", "api.example.com"], connectors: ["media", "discord"] })).toEqual(["api.example.com", "the discord connector"]);
  });

  it("knows which save patterns there can be, and what they match", () => {
    for (const item of ["*.ini", "Config/GameUserSettings.ini", "Accounts/*/Hotkeys/*.SC2Hotkeys", "a/b/c/d/e/f/g/h/x.txt", "Save*_*.json", "my file.v2.cfg"]) expect(isSavePattern(item), item).toBe(true);
    for (const item of ["", "*", "*.*", "**.ini", "a/**/b.ini", "a**.ini", "*a*b*c.ini", ".env.ini", "a/.git/x.ini", "../x.ini", "a//x.ini", "a/x.ini/", "desktop.ini", "Desktop.INI", "a/b*c/x.ini", "x.ini ", "con.ini", "a\\x.ini","x.lnk", "id_rsa.txt.pem", "a/b/c/d/e/f/g/h/i/x.txt", "x.inï"]) expect(isSavePattern(item), item).toBe(false);
    expect(savePatternType("Accounts/*/Hotkeys/*.SC2Hotkeys")).toBe("sc2hotkeys");
    const save = ["Accounts/*/Hotkeys/*.SC2Hotkeys", "*.SC2Hotkeys", "Config/Game*.ini"];
    const match = (path: string) => saveMatch(save, path.split("/"));
    expect(match("Accounts/2-S2-1-4417781/Hotkeys/Nik.SC2Hotkeys")).toBe("Accounts/*/Hotkeys/*.SC2Hotkeys");
    expect(match("accounts/x/HOTKEYS/nik.sc2hotkeys")).toBe("Accounts/*/Hotkeys/*.SC2Hotkeys");
    expect(match("Nik.SC2Hotkeys")).toBe("*.SC2Hotkeys");
    expect(match("config/GameUserSettings.ini")).toBe("Config/Game*.ini");
    for (const path of ["Accounts/Hotkeys/Nik.SC2Hotkeys", "Accounts/x/y/Hotkeys/Nik.SC2Hotkeys", "Accounts/.x/Hotkeys/Nik.SC2Hotkeys", "Accounts/x/Hotkeys/.SC2Hotkeys", "Nik.SC2Hotkeys.exe", "Config/User.ini", "Config/desktop.ini", "Config/Game.ini.lnk", "Config/Game.ini:stream"]) expect(match(path), path).toBeNull();
    expect(saveMatch(["*.ini"], ["desktop.ini"])).toBeNull();
    expect(saveMatch(["*.txt"], ["credentials.txt"])).toBe("*.txt");
    expect(saveMatch(["*.json"], ["logins.json"])).toBeNull();
  });

  it("knows which paths a game's install folder may list, and what they match", () => {
    for (const path of [".build.info", "SC2Data/config/**", "SC2Data/data/*.idx", "SC2Data/data/data.###", "a/b/c/d/e/f/g/h/file.txt", "a/.hidden", "Data/*_old*", "x"]) expect(isInstallFilePath(path), path).toBe(true);
    for (const path of ["*/**", "a/*/**", "a/data.#/**", "*", "*.*", "a/#", "a/*.lnk", "a/*.ovpn", "a/*.KDBX", ".envrc", ".env_local", ".vault-token", ".terraformrc", "", "**", "*/**/x", "a/**/b", ".git/config", "a/../b", "./a", "a//b", "a/b/", ".env", ".ENV.local", ".npmrc", ".git-credentials", ".cookies", "x.pem", "a/game.lnk", "Cookies", "a/***", "a/*b*c*d", "a/b/c/d/e/f/g/h/i/file.txt", "con/x.txt", "a\\b", "x".repeat(201)]) expect(isInstallFilePath(path), path).toBe(false);
    expect(isExactInstallPath(".build.info")).toBe(true);
    expect(isExactInstallPath("data/data.###")).toBe(false);
    const matches = (item: string, path: string) => installFileMatches(item, path.split("/"));
    expect(matches("SC2Data/config/**", "SC2Data/config/1d/23/1d231af579faf03e61a364722a3b87b4")).toBe(true);
    expect(matches("SC2Data/config/**", "SC2Data/config")).toBe(false);
    expect(matches("SC2Data/data/data.###", "sc2data/DATA/data.025")).toBe(true);
    expect(matches("SC2Data/data/data.###", "SC2Data/data/data.0251")).toBe(false);
    expect(matches("SC2Data/data/*.idx", "SC2Data/data/0a00000025.IDX")).toBe(true);
    expect(matches(".build.info", ".BUILD.INFO")).toBe(true);
    expect(matches(".build.info", "x/.build.info")).toBe(false);
    // A pattern never matches a name starting with a dot, one that holds secrets, a shortcut or a key, or goes through a dot-folder.
    for (const path of ["SC2Data/config/.env", "SC2Data/config/.build.info", "SC2Data/config/Cookies", "SC2Data/config/a.lnk", "SC2Data/config/id.pem", "SC2Data/config/.git/x", "SC2Data/data/.idx"]) {
      expect(matches(path.startsWith("SC2Data/data") ? "SC2Data/data/*.idx" : "SC2Data/config/**", path), path).toBe(false);
    }
    // A pattern never takes in what another program keeps for the user; only a path naming it exactly does.
    for (const name of ["accounts.json", "Tokens.json", "vpn.ovpn", "safe.kdbx", "auth.txt", "config.inc.php"]) {
      expect(matches("Config/**", `Config/${name}`), name).toBe(false);
      expect(matches("Config/*", `Config/${name}`), name).toBe(false);
    }
    expect(isInstallFilePath("Config/accounts.json")).toBe(true);
    expect(matches("Config/accounts.json", "config/Accounts.json")).toBe(true);
    const files = [".build.info", "SC2Data/config/**", "SC2Data/data/*.idx"];
    expect(installFolderLeads(files, ["SC2Data"])).toBe(true);
    expect(installFolderLeads(files, ["SC2Data", "config", "1d", "23"])).toBe(true);
    expect(installFolderLeads(files, ["sc2data", "DATA"])).toBe(true);
    expect(installFolderLeads(files, ["SC2Data", "data", "x"])).toBe(false);
    expect(installFolderLeads(files, ["Versions"])).toBe(false);
  });

  it("knows the names that often hold a secret, with an extension too", () => {
    for (const name of [".env", ".env.local", "Cookies", "login data-journal", "credentials", "id_rsa", "ssh_host_rsa_key.pub", "Tabs_13370000000000000", "cookies.sqlite", "Cookies.sqlite-wal", "logins.json", "logins-backup.json", "key4.db", "key3.db", "signedInUser.json", "sessionstore.jsonlz4", "recovery.baklz4", "previous.jsonlz4", "webappsstore.sqlite", "WebAppsStore.sqlite-shm", "upgrade.jsonlz4-20261124093000", "Upgrade.JSONLZ4-1"]) expect(isSecretFileName(name), name).toBe(true);
    for (const name of ["save.json", "cookies.json", "id.pem", "game.lnk", "ssh_host", "logins.jsonx", "key5.db", "cookies.sqlite.bak", "upgrade.jsonlz4", "upgrade.jsonlz4-", "upgrade.jsonlz4-1a", "my upgrade.jsonlz4-1", "previous.json"]) expect(isSecretFileName(name), name).toBe(false);
  });

  it("matches a pattern only with names without an extension, in any case, and never a secret's", () => {
    const matches = (item: string, ...names: string[]) => names.filter((name) => folderFileMatches(item, name));
    expect(matches("cacheMinimap*", "cacheMinimapMask", "CACHEMINIMAPmeta", "cacheMinimap", "cacheMinima", "xcacheMinimapMask", "cacheMinimapMask.old", "cacheMinimap.")).toEqual(["cacheMinimapMask", "CACHEMINIMAPmeta", "cacheMinimap"]);
    expect(matches("*", "Farm_123456789", "H\u00f6hle 1", "a", "a.sav", ".hidden", "", " a", "a ", "a/b", "a\\b", "CON", "a:b")).toEqual(["Farm_123456789", "H\u00f6hle 1", "a"]);
    expect(matches("a*b*c", "abc", "aXbYc", "AbbC", "ac", "abX", "aXc", "acb")).toEqual(["abc", "aXbYc", "AbbC"]);
    // The parts never share characters.
    expect(matches("ab*ba", "aba", "abba", "abXba")).toEqual(["abba", "abXba"]);
    expect(matches("a*ab*b", "aabb", "aab", "ab")).toEqual(["aabb"]);
    expect(matches("*_old", "Farm_old", "_old", "old")).toEqual(["Farm_old", "_old"]);
    expect(matches("mas*k", "mas\u212a", "mask")).toEqual(["mask"]);
    for (const secret of ["Cookies", "cookies-journal", "Login Data", "Web Data", "Local State", "Current Session", "Session_13370000000000000", "Last Tabs", "credentials", "_netrc", "id_rsa", "ID_ED25519", "ssh_host_rsa_key"]) {
      expect(matches("*", secret), secret).toEqual([]);
      expect(matches(`${secret.slice(0, 3)}*`, secret), secret).toEqual([]);
      expect(matches(secret, secret), secret).toEqual([]);
    }
    // Names stay exact, with or without an extension; what isn't a name or pattern matches nothing.
    expect(matches("player.log", "Player.LOG", "player", "player.log2")).toEqual(["Player.LOG"]);
    for (const bad of ["**", "a/*", "../x", "*.sav"]) expect(matches(bad, "a", "x", "../x", "a.sav", bad), bad).toEqual([]);
    expect(isFolderFilePattern("map")).toBe(false);
  });

  it("asks again for a new pattern, which is part of the key", () => {
    const entry = { path: "AppData/Roaming/StardewValley", files: ["Farm_*", "*"] };
    expect(folderKey(entry)).toBe("AppData/Roaming/StardewValley|||*,Farm_*");
    expect(parseFolderKey(folderKey(entry))).toEqual({ path: entry.path, files: ["*", "Farm_*"] });
    expect(folderKey({ ...entry, files: ["Farm_*"] })).not.toBe(folderKey(entry));
    for (const key of ["Documents/Game|||**", "Documents/Game|||*.sav", "Documents/Game|||a*b*c*"]) expect(parseFolderKey(key), key).toBeNull();
  });

  it("asks again for a new file name, and keeps the keys of entries without any", () => {
    const entry = { path: "Documents/Game", read: ["sav"], names: ["lnk"] };
    expect(folderKey(entry)).toBe("Documents/Game|sav|lnk");
    expect(folderKey({ ...entry, files: [] })).toBe("Documents/Game|sav|lnk");
    expect(folderKey({ ...entry, files: ["b", "a 1"] })).toBe("Documents/Game|sav|lnk|a 1,b");
    expect(folderKey({ ...entry, files: ["a"] })).not.toBe(folderKey({ ...entry, files: ["a", "b"] }));
    expect(parseFolderKey("Documents/Game|sav|lnk")).toEqual(entry);
    expect(parseFolderKey("Documents/Game|sav|lnk|a 1,b")).toEqual({ ...entry, files: ["a 1", "b"] });
    expect(parseFolderKey("Documents/Game|||a")).toEqual({ path: "Documents/Game", files: ["a"] });
    for (const key of ["Documents/Game|sav||", "Documents/Game|||", "Documents/Game|sav||b,a", "Documents/Game|sav||a,A", "Documents/Game|sav||../a", "Documents/Game|sav||id.pem", "Documents/Game|sav||a|b"]) {
      expect(parseFolderKey(key), key).toBeNull();
    }
  });

  it("names the company and game rule only when that is what a LocalLow path breaks", () => {
    const errorsFor = (folder: string) => {
      const result = validateManifest({ ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: folder, read: ["json"] }] } });
      return result.ok ? [] : result.errors;
    };
    for (const folder of ["AppData/LocalLow/SadSocket", "AppData/LocalLow/webviewdata/2", "AppData/LocalLow/Microsoft/X"]) {
      expect(errorsFor(folder)).toEqual([expect.stringContaining("must name the company and the game folder")]);
    }
    for (const folder of ["AppData/LocalLow/Studio/Game.", "AppData/LocalLow/Studio/..", "AppData/LocalLow/a/b/c/d/e/f/g", "AppData/LocalLow/"]) {
      expect(errorsFor(folder)).toEqual([expect.stringContaining("path must start at Documents, Saved Games, AppData/LocalLow")]);
    }
  });

  it("takes localhost:<port> in permissions.network only from a minTavora that knows it", () => {
    const local = { ...valid, permissions: { network: ["localhost:6119"] } };
    expect(validateManifest({ ...local, minTavora: "0.23.112" }).ok).toBe(true);
    expect(validateManifest({ ...local, minTavora: LAST_TAVORA_WITHOUT_LOCAL_PORTS })).toEqual({
      ok: false,
      errors: [`localhost:<port> in permissions.network needs a minTavora newer than ${LAST_TAVORA_WITHOUT_LOCAL_PORTS}, because older Tavoras refuse it`],
    });
    expect(validateManifest({ ...local, minTavora: undefined }).ok).toBe(false);
    expect(isLocalPort("localhost:6119")).toBe(true);
    expect(localPortOf("localhost:6119")).toBe(6119);
    expect(localPortOf("api.example.com")).toBeNull();
    for (const port of BLOCKED_LOCAL_PORTS) expect(isLocalPort(`localhost:${port}`)).toBe(false);
  });

  it("takes personalWorkspaces as a boolean, true only for a module for any game, from a minTavora that knows it", () => {
    const anyGame = { ...valid, games: [], minTavora: "0.21.43" };
    expect(validateManifest({ ...anyGame, personalWorkspaces: false }).ok).toBe(true);
    expect(validateManifest({ ...anyGame, personalWorkspaces: "no" })).toEqual({ ok: false, errors: ["personalWorkspaces must be true or false"] });
    expect(validateManifest({ ...anyGame, games: ["poe2"], personalWorkspaces: true })).toEqual({ ok: false, errors: ["personalWorkspaces can only be true for a module made for any game (games is empty)"] });
    expect(validateManifest({ ...anyGame, minTavora: LAST_TAVORA_WITHOUT_PERSONAL_WORKSPACES, personalWorkspaces: false }).ok).toBe(false);
    expect(validateManifest({ ...anyGame, minTavora: undefined, id: "tavora.notes", personalWorkspaces: false }).ok).toBe(true);
  });

  it("lets a module into personal workspaces when it is for any game and did not opt out", () => {
    expect(allowsPersonalWorkspaces({ games: [] })).toBe(true);
    expect(allowsPersonalWorkspaces({ games: ["poe2"] })).toBe(false);
    expect(allowsPersonalWorkspaces({ games: [], personalWorkspaces: false })).toBe(false);
    expect(allowsPersonalWorkspaces({ games: [], personalWorkspaces: true })).toBe(true);
  });

  it("accepts a valid manifest", () => {
    expect(validateManifest(valid)).toEqual({ ok: true, manifest: valid });
  });

  it.each([
    ["../escape.html"],
    ["dist/../../x.html"],
    ["/abs/index.html"],
    ["dist\\index.html"],
    ["https://evil.example/index.html"],
    ["dist//index.html"],
    ["./index.html"],
    ["dist/index.js"],
  ])("rejects unsafe entry %s", (entry) => {
    expect(validateManifest({ ...valid, entry }).ok).toBe(false);
  });

  it("accepts exact public hosts as network permissions", () => {
    const manifest = { ...valid, permissions: { network: ["api.example.com", "cdn.discordapp.com", "xn--mller-kva.de"] } };
    expect(validateManifest(manifest)).toEqual({ ok: true, manifest });
  });

  it("names the hosts it refuses", () => {
    expect(validateManifest({ ...valid, permissions: { network: ["https://api.example.com", "*.example.com"] } })).toEqual({
      ok: false,
      errors: ["permissions.network must list exact public host names such as api.example.com (lowercase, no scheme, port or wildcard) or a program on this PC as localhost:<port> (1024 to 65535, not a blocked port): https://api.example.com, *.example.com"],
    });
    expect(validateManifest({ ...valid, permissions: { network: ["a.example", "a.example"] } })).toEqual({ ok: false, errors: ["permissions.network lists a host twice"] });
  });

  it("accepts the WebAssembly permission as a true or false, and nothing else in its place", () => {
    const official = { ...valid, id: "tavora.whiteboard" };
    expect(validateManifest({ ...official, permissions: { network: [], webAssembly: true } }).ok).toBe(true);
    expect(validateManifest({ ...valid, permissions: { network: [], webAssembly: false } }).ok).toBe(true);
    expect(validateManifest({ ...valid, permissions: { network: [], webAssembly: "yes" } })).toEqual({ ok: false, errors: ["permissions.webAssembly must be true or false"] });
  });

  it("refuses the WebAssembly permission for a module that is not Tavora's own, since Tavora would never load it", () => {
    expect(validateManifest({ ...valid, permissions: { network: [], webAssembly: true } })).toEqual({ ok: false, errors: ["permissions.webAssembly is only for Tavora's own modules"] });
  });

  it("rejects unknown fields and permissions instead of ignoring them", () => {
    expect(validateManifest({ ...valid, nodeIntegration: true }).ok).toBe(false);
    expect(validateManifest({ ...valid, permissions: { network: [], filesystem: ["/"] } }).ok).toBe(false);
  });

  it("rejects bad viewport sizes", () => {
    expect(validateManifest({ ...valid, viewport: { minWidth: 0, minHeight: 240 } }).ok).toBe(false);
    expect(validateManifest({ ...valid, viewport: { minWidth: 1.5, minHeight: 240 } }).ok).toBe(false);
  });

  it("rejects non-objects", () => {
    expect(validateManifest(null).ok).toBe(false);
    expect(validateManifest([]).ok).toBe(false);
  });

  it("accepts the optional $schema, description and icon fields", () => {
    const full = {
      ...valid,
      $schema: "./node_modules/@tavora/module-schema/schema/tavora.module.schema.json",
      description: "Tracks campaign progress.",
      icon: "assets/icon.png",
    };
    expect(validateManifest(full)).toEqual({ ok: true, manifest: full });
  });

  it("rejects unknown viewport fields", () => {
    expect(validateManifest({ ...valid, viewport: { minWidth: 320, minHeight: 240, maxWidth: 9 } })).toEqual({
      ok: false,
      errors: ["unknown viewport fields: maxWidth"],
    });
  });
});

const leaderboards = {
  ...valid,
  minTavora: "0.21.97",
  permissions: { network: [], connectors: ["leaderboards"] },
  leaderboards: {
    boards: [
      { id: "unlimited", name: "Winning streak", kind: "streak" },
      { id: "daily", name: "Daily streak", kind: "streak", daily: true },
      { id: "fastest-easy", name: "Fastest easy solve", kind: "score", order: "low", unit: "s" },
      { id: "solved", name: "Puzzles solved", kind: "total" },
      { id: "average", name: "Average time", kind: "average", order: "low", minGames: 5, unit: "s" },
      { id: "wins", name: "Win rate", kind: "rate", minGames: 20 },
    ],
  },
};
const board = (fields: Record<string, unknown>) => ({ ...leaderboards, leaderboards: { boards: [{ id: "a", name: "A", kind: "score", ...fields }] } });

const palworld = {
  ...valid,
  minTavora: "0.23.29",
  panels: [
    { id: "map", name: "Map" },
    { id: "bosses", name: "Bosses" },
    { id: "paldeck", name: "Paldeck" },
    { id: "breeding", name: "Breeding" },
  ],
  panelLayout: { row: [{ size: 50, column: [{ panel: "map", size: 60 }, { panel: "bosses", size: 40 }] }, { size: 50, panel: "paldeck" }] },
};
const layout = (panelLayout: unknown) => ({ ...palworld, panelLayout });

// Every case is checked by the validator and by the JSON Schema, and both
// must agree, so editors flag exactly what Tavora refuses to load.
const cases: [string, unknown, boolean][] = [
  ["minimal", valid, true],
  ["a folder to save in", { ...valid, minTavora: "1.0.13", permissions: { network: [], folders: [{ path: "Documents/StarCraft II", read: ["sc2hotkeys"], save: ["Accounts/*/Hotkeys/*.SC2Hotkeys", "*.SC2Hotkeys"] }] } }, true],
  ["a save pattern with **", { ...valid, minTavora: "1.0.13", permissions: { network: [], folders: [{ path: "Documents/Game", read: ["ini"], save: ["a**.ini"] }] } }, false],
  ["a panel layout", palworld, true],
  ["a panel layout as a column, sizes left out", layout({ column: [{ panel: "map" }, { panel: "bosses" }] }), true],
  ["a panel layout three deep", layout({ row: [{ panel: "map" }, { column: [{ panel: "bosses" }, { row: [{ panel: "paldeck" }, { panel: "breeding" }] }] }] }), true],
  ["a panel layout four deep", layout({ row: [{ panel: "map" }, { column: [{ panel: "bosses" }, { row: [{ panel: "paldeck" }, { column: [{ panel: "breeding" }, { panel: "map" }] }] }] }] }), false],
  ["a panel layout of one panel", layout({ panel: "map" }), false],
  ["a panel layout with a size at the top", layout({ size: 2, row: [{ panel: "map" }, { panel: "bosses" }] }), false],
  ["a panel layout row with one part", layout({ row: [{ panel: "map" }] }), false],
  ["a panel layout with a row in a row", layout({ row: [{ panel: "map" }, { row: [{ panel: "bosses" }, { panel: "paldeck" }] }] }), false],
  ["a panel layout slot with a row and a panel", layout({ row: [{ panel: "map", column: [{ panel: "bosses" }, { panel: "paldeck" }] }, { panel: "breeding" }] }), false],
  ["a panel layout with a tab list", layout({ row: [{ panel: ["map", "bosses"] }, { panel: "paldeck" }] }), false],
  ["a panel layout size of 0", layout({ row: [{ panel: "map", size: 0 }, { panel: "bosses" }] }), false],
  ["a panel layout size as text", layout({ row: [{ panel: "map", size: "50%" }, { panel: "bosses" }] }), false],
  ["a panel layout with an unknown field", layout({ row: [{ panel: "map", tabs: true }, { panel: "bosses" }] }), false],
  ["a panel layout without panels", { ...valid, minTavora: "0.23.29", panelLayout: { row: [{ panel: "map" }, { panel: "bosses" }] } }, false],
  ["translations", { ...valid, minTavora: "0.21.0", panels: [{ id: "planner", name: "Planner" }], translations: { de: { name: "Begleiter", description: "Plant Builds.", panels: { planner: "Planer" } }, "pt-br": {} } }, true],
  ["translations with an upper-case code", { ...valid, minTavora: "0.21.0", translations: { DE: { name: "Begleiter" } } }, false],
  ["translations empty", { ...valid, minTavora: "0.21.0", translations: {} }, false],
  ["translation with an unknown field", { ...valid, minTavora: "0.21.0", translations: { de: { readme: "LIESMICH.md" } } }, false],
  ["translated panel name too long", { ...valid, minTavora: "0.21.0", panels: [{ id: "planner", name: "Planner" }], translations: { de: { panels: { planner: "x".repeat(25) } } } }, false],
  ["translated action name on two lines", { ...valid, minTavora: "0.21.0", actions: [{ id: "reset", name: "Reset" }], translations: { de: { actions: { reset: "Zurück\nsetzen" } } } }, false],
  ["leaderboards", leaderboards, true],
  ["a wide layout", { ...valid, minTavora: "0.21.94", viewport: { minWidth: 320, minHeight: 440, wide: { minWidth: 500, minHeight: 300 } } }, true],
  ["a panel type's wide layout", { ...valid, minTavora: "0.21.94", panels: [{ id: "grid", name: "Grid", viewport: { minWidth: 320, minHeight: 440, wide: { minWidth: 500, minHeight: 300 } } }] }, true],
  ["a wide layout without a height", { ...valid, minTavora: "0.21.94", viewport: { minWidth: 320, minHeight: 440, wide: { minWidth: 500 } } }, false],
  ["a wide layout with a preferred size", { ...valid, minTavora: "0.21.94", viewport: { minWidth: 320, minHeight: 440, wide: { minWidth: 500, minHeight: 300, preferredWidth: 800 } } }, false],
  ["leaderboards without the connector", { ...leaderboards, permissions: { network: [] } }, false],
  ["the leaderboards connector without leaderboards", { ...leaderboards, leaderboards: undefined }, false],
  ["leaderboards without boards", { ...leaderboards, leaderboards: { boards: [] } }, false],
  ["leaderboards with 21 boards", { ...leaderboards, leaderboards: { boards: Array.from({ length: 21 }, (_, i) => ({ id: `b${i}`, kind: "score" })) } }, false],
  ["a leaderboard id with capitals", board({ id: "Daily" }), false],
  ["a leaderboard id with a double hyphen", board({ id: "a--b" }), false],
  ["a leaderboard without a name", board({ name: undefined }), false],
  ["a leaderboard name too long", board({ name: "x".repeat(41) }), false],
  ["a leaderboard name on two lines", board({ name: "Daily\nstreak" }), false],
  ["a leaderboard of an unknown kind", board({ kind: "time" }), false],
  ["a daily score board", board({ daily: true }), false],
  ["a streak board with an order", board({ kind: "streak", order: "low" }), false],
  ["a streak board with a unit", board({ kind: "streak", unit: "days" }), false],
  ["a score board ordered sideways", board({ order: "middle" }), false],
  ["a score board with minGames", board({ minGames: 5 }), false],
  ["a total board with an order", board({ kind: "total", order: "low" }), false],
  ["a rate board with a unit", board({ kind: "rate", unit: "%" }), false],
  ["a rate board wanting no games", board({ kind: "rate", minGames: 0 }), false],
  ["an average board wanting too many games", board({ kind: "average", minGames: 1001 }), false],
  ["an average board wanting half a game", board({ kind: "average", minGames: 2.5 }), false],
  ["a unit too long", board({ unit: "x".repeat(11) }), false],
  ["an empty unit", board({ unit: " " }), false],
  ["leaderboards with an unknown field", { ...leaderboards, leaderboards: { boards: [{ id: "a", name: "A", kind: "score" }], public: true } }, false],
  ["translated board names", { ...leaderboards, translations: { de: { boards: { daily: "Tagesserie" } } } }, true],
  ["a translated board name too long", { ...leaderboards, translations: { de: { boards: { daily: "x".repeat(41) } } } }, false],
  ["full", { ...valid, $schema: "x", description: "Plans builds.", icon: "assets/icon.webp" }, true],
  ["any game", { ...valid, games: [] }, true],
  ["an id starting with a Windows device name", { ...valid, id: "con.tool" }, false],
  ["an id starting with com1", { ...valid, id: "com1.a" }, false],
  ["an id with a device name after the first part", { ...valid, id: "tools.con" }, true],
  // Bug hunt 2026-11-25, D L10: the schema counts characters, so the validator does too (an emoji is one).
  ["a name of 80 emoji", { ...valid, name: "😀".repeat(80) }, true],
  ["a name of 81 emoji", { ...valid, name: "😀".repeat(81) }, false],
  ["a homepage of 300 characters with emoji in it", { ...valid, homepage: `https://example.com/${"😀".repeat(280)}` }, true],
  // D L11: names only a private network has.
  ["a host on a .lan", { ...valid, permissions: { network: ["printer.lan"] } }, false],
  ["a host on .localdomain", { ...valid, permissions: { network: ["pc.localdomain"] } }, false],
  ["a host on .home", { ...valid, permissions: { network: ["nas.home"] } }, false],
  ["a host with lan inside a name", { ...valid, permissions: { network: ["lan.example.com"] } }, true],
  ["changelog", { ...valid, changelog: "changelog.json" }, true],
  ["changelog not json", { ...valid, changelog: "CHANGELOG.md" }, false],
  ["changelog outside the package", { ...valid, changelog: "../changelog.json" }, false],
  ["homepage", { ...valid, homepage: "https://example.com/my-module?tab=1#top" }, true],
  ["http homepage", { ...valid, homepage: "http://example.com" }, true],
  ["javascript homepage", { ...valid, homepage: "javascript:alert(1)" }, false],
  ["file homepage", { ...valid, homepage: "file:///C:/x" }, false],
  ["homepage with a sign-in", { ...valid, homepage: "https://user:pass@example.com/" }, false],
  ["homepage with a space", { ...valid, homepage: "https://example.com/a b" }, false],
  ["long homepage", { ...valid, homepage: `https://example.com/${"a".repeat(300)}` }, false],
  ["https support", { ...valid, support: "https://example.com/feedback?tab=1" }, true],
  ["email support", { ...valid, support: "feedback@example.com" }, true],
  ["email support with a plus", { ...valid, support: "dev.name+tavora@mail.example.org" }, true],
  ["http support", { ...valid, support: "http://example.com/feedback" }, false],
  ["javascript support", { ...valid, support: "javascript:alert(1)" }, false],
  ["data support", { ...valid, support: "data:text/html,hi" }, false],
  ["mailto support", { ...valid, support: "mailto:feedback@example.com" }, false],
  ["support with a sign-in", { ...valid, support: "https://user:pass@example.com/" }, false],
  ["support with a space", { ...valid, support: "https://example.com/a b" }, false],
  ["email with a query", { ...valid, support: "a?cc=x@example.com" }, false],
  ["email with an encoded query", { ...valid, support: "a%3Fcc=x@example.com" }, false],
  ["email with a line break", { ...valid, support: "a@example.com\nbcc=x@example.com" }, false],
  ["email without a dot", { ...valid, support: "a@localhost" }, false],
  ["junk support", { ...valid, support: "call me" }, false],
  ["empty support", { ...valid, support: "" }, false],
  ["long support", { ...valid, support: `https://example.com/${"a".repeat(300)}` }, false],
  ["readme", { ...valid, readme: "README.md" }, true],
  ["text readme", { ...valid, readme: "docs/about.txt" }, true],
  ["html readme", { ...valid, readme: "README.html" }, false],
  ["readme outside the package", { ...valid, readme: "../README.md" }, false],
  ["screenshots", { ...valid, screenshots: ["assets/one.png", "assets/two.webp"] }, true],
  ["no screenshots", { ...valid, screenshots: [] }, false],
  ["six screenshots", { ...valid, screenshots: ["1", "2", "3", "4", "5", "6"].map((n) => `${n}.png`) }, false],
  ["screenshot twice", { ...valid, screenshots: ["a.png", "a.png"] }, false],
  ["svg screenshot", { ...valid, screenshots: ["a.svg"] }, false],
  ["screenshot outside the package", { ...valid, screenshots: ["../a.png"] }, false],
  ["prerelease version", { ...valid, version: "2.0.0-beta.1" }, true],
  ["nested entry", { ...valid, entry: "a/b/c/index.html" }, true],
  ["dotted file name", { ...valid, entry: "dist/.index.html" }, true],
  ["missing id", { ...valid, id: undefined }, false],
  ["one-part id", { ...valid, id: "notes" }, false],
  ["uppercase id", { ...valid, id: "Community.example" }, false],
  ["long id", { ...valid, id: `a.${"b".repeat(127)}` }, false],
  ["blank name", { ...valid, name: "   " }, false],
  ["long name", { ...valid, name: "n".repeat(81) }, false],
  ["blank description", { ...valid, description: "" }, false],
  ["long description", { ...valid, description: "d".repeat(301) }, false],
  ["numeric $schema", { ...valid, $schema: 1 }, false],
  ["two-part version", { ...valid, version: "1.0" }, false],
  ["leading zero version", { ...valid, version: "01.0.0" }, false],
  ["api version 2", { ...valid, apiVersion: "2" }, false],
  ["numeric api version", { ...valid, apiVersion: 1 }, false],
  ["entry with ..", { ...valid, entry: "dist/../index.html" }, false],
  ["entry with .", { ...valid, entry: "./index.html" }, false],
  ["absolute entry", { ...valid, entry: "/index.html" }, false],
  ["entry with backslash", { ...valid, entry: "dist\\index.html" }, false],
  ["entry with scheme", { ...valid, entry: "https://x.example/index.html" }, false],
  ["entry with empty segment", { ...valid, entry: "dist//index.html" }, false],
  ["entry with null byte", { ...valid, entry: "dist/\u0000.html" }, false],
  ["entry with a percent sign", { ...valid, entry: "dist/50%.html" }, false],
  ["entry with a hash", { ...valid, entry: "dist/a#b.html" }, false],
  ["entry with a question mark", { ...valid, entry: "dist/a?b.html" }, false],
  ["entry with a star", { ...valid, entry: "dist/a*b.html" }, false],
  ["entry with angle brackets", { ...valid, entry: "dist/<a>.html" }, false],
  ["entry with a quote", { ...valid, entry: 'dist/a"b.html' }, false],
  ["entry with a pipe", { ...valid, entry: "dist/a|b.html" }, false],
  ["entry with a control character", { ...valid, entry: "dist/a\u0007b.html" }, false],
  ["entry with a line break", { ...valid, entry: "dist/a\nb.html" }, false],
  ["entry in a folder ending with a dot", { ...valid, entry: "dist./index.html" }, false],
  ["entry in a folder ending with a space", { ...valid, entry: "dist /index.html" }, false],
  ["entry named like a Windows device", { ...valid, entry: "dist/con.html" }, false],
  ["entry in a folder named like a Windows device", { ...valid, entry: "dist/NUL/index.html" }, false],
  ["entry named like a device with spaces", { ...valid, entry: "dist/COM1 .html" }, false],
  ["entry named like a superscript device", { ...valid, entry: "dist/lpt\u00b9.html" }, false],
  ["entry that only starts like a device", { ...valid, entry: "dist/console.html" }, true],
  ["entry with a space in the middle", { ...valid, entry: "dist/my page.html" }, true],
  ["icon with a hash", { ...valid, icon: "assets/a#b.png" }, false],
  ["webAssembly from a community module", { ...valid, permissions: { network: [], webAssembly: true } }, false],
  ["webAssembly from an official module", { ...valid, id: "tavora.whiteboard", permissions: { network: [], webAssembly: true } }, true],
  ["webAssembly switched off", { ...valid, permissions: { network: [], webAssembly: false } }, true],
  ["script entry", { ...valid, entry: "dist/index.js" }, false],
  ["svg icon", { ...valid, icon: "icon.svg" }, false],
  ["icon outside package", { ...valid, icon: "../icon.png" }, false],
  ["remote icon", { ...valid, icon: "https://x.example/icon.png" }, false],
  ["games not an array", { ...valid, games: "poe2" }, false],
  ["bad game id", { ...valid, games: ["Poe 2"] }, false],
  ["missing viewport", { ...valid, viewport: undefined }, false],
  ["zero width", { ...valid, viewport: { minWidth: 0, minHeight: 240 } }, false],
  ["fractional width", { ...valid, viewport: { minWidth: 1.5, minHeight: 240 } }, false],
  ["huge height", { ...valid, viewport: { minWidth: 320, minHeight: 10_001 } }, false],
  ["bad preferred size", { ...valid, viewport: { minWidth: 320, minHeight: 240, preferredHeight: -1 } }, false],
  ["unknown viewport field", { ...valid, viewport: { minWidth: 320, minHeight: 240, x: 1 } }, false],
  ["missing permissions", { ...valid, permissions: undefined }, false],
  ["network host", { ...valid, permissions: { network: ["api.example.com"] } }, true],
  ["network host that is a hex IPv4", { ...valid, permissions: { network: ["169.254.169.0xfe"] } }, false],
  ["network host with hex pieces", { ...valid, permissions: { network: ["0x7f.0x1"] } }, false],
  ["network host with a hex last label", { ...valid, permissions: { network: ["example.0x1f"] } }, false],
  ["network host with a bare 0x last label", { ...valid, permissions: { network: ["example.0x"] } }, false],
  ["network host with hex letters in a name", { ...valid, permissions: { network: ["example.0xyz"] } }, true],
  ["network host with a hex first label", { ...valid, permissions: { network: ["0x7f.example.com"] } }, true],
  ["32 network hosts", { ...valid, permissions: { network: Array.from({ length: 32 }, (_, i) => `h${i}.example.com`) } }, true],
  ["33 network hosts", { ...valid, permissions: { network: Array.from({ length: 33 }, (_, i) => `h${i}.example.com`) } }, false],
  ["host twice", { ...valid, permissions: { network: ["api.example.com", "api.example.com"] } }, false],
  ["host with scheme", { ...valid, permissions: { network: ["https://api.example.com"] } }, false],
  ["host with port", { ...valid, permissions: { network: ["api.example.com:443"] } }, false],
  ["host with path", { ...valid, permissions: { network: ["api.example.com/v1"] } }, false],
  ["wildcard host", { ...valid, permissions: { network: ["*.example.com"] } }, false],
  ["uppercase host", { ...valid, permissions: { network: ["API.example.com"] } }, false],
  ["single-label host", { ...valid, permissions: { network: ["intranet"] } }, false],
  ["trailing dot host", { ...valid, permissions: { network: ["api.example.com."] } }, false],
  ["ipv4 host", { ...valid, permissions: { network: ["93.184.216.34"] } }, false],
  ["ipv6 host", { ...valid, permissions: { network: ["[::1]"] } }, false],
  ["localhost", { ...valid, permissions: { network: ["localhost"] } }, false],
  ["a program on this PC", { ...valid, minTavora: "0.23.112", permissions: { network: ["localhost:6119", "api.example.com"] } }, true],
  ["the lowest and highest local port", { ...valid, minTavora: "0.23.112", permissions: { network: ["localhost:1024", "localhost:65535"] } }, true],
  ["a system port on this PC", { ...valid, minTavora: "0.23.112", permissions: { network: ["localhost:80"] } }, false],
  ["local port 1023", { ...valid, minTavora: "0.23.112", permissions: { network: ["localhost:1023"] } }, false],
  ["local port too high", { ...valid, minTavora: "0.23.112", permissions: { network: ["localhost:65536"] } }, false],
  ["local port with a leading zero", { ...valid, minTavora: "0.23.112", permissions: { network: ["localhost:06119"] } }, false],
  ["a debugger port", { ...valid, minTavora: "0.23.112", permissions: { network: ["localhost:9222"] } }, false],
  ["Discord's local port", { ...valid, minTavora: "0.23.112", permissions: { network: ["localhost:6463"] } }, false],
  ["Docker's port", { ...valid, minTavora: "0.23.112", permissions: { network: ["localhost:2375"] } }, false],
  ["Tavora's overlay port", { ...valid, minTavora: "0.23.112", permissions: { network: ["localhost:47820"] } }, false],
  ["127.0.0.1 with a port", { ...valid, minTavora: "0.23.112", permissions: { network: ["127.0.0.1:6119"] } }, false],
  ["localhost with a scheme", { ...valid, minTavora: "0.23.112", permissions: { network: ["http://localhost:6119"] } }, false],
  ["localhost with a path", { ...valid, minTavora: "0.23.112", permissions: { network: ["localhost:6119/game"] } }, false],
  ["LOCALHOST uppercase", { ...valid, minTavora: "0.23.112", permissions: { network: ["LOCALHOST:6119"] } }, false],
  ["a local name with a port", { ...valid, minTavora: "0.23.112", permissions: { network: ["printer.local:6119"] } }, false],
  ["dev.localhost", { ...valid, permissions: { network: ["dev.localhost"] } }, false],
  [".local host", { ...valid, permissions: { network: ["printer.local"] } }, false],
  ["hyphen-edged label", { ...valid, permissions: { network: ["-api.example.com"] } }, false],
  ["long label", { ...valid, permissions: { network: [`${"a".repeat(64)}.example.com`] } }, false],
  ["unicode host", { ...valid, permissions: { network: ["müller.de"] } }, false],
  ["non-string host", { ...valid, permissions: { network: [7] } }, false],
  ["ai-usage connector", { ...valid, permissions: { network: [], connectors: ["ai-usage"] } }, true],
  ["no connectors", { ...valid, permissions: { network: [], connectors: [] } }, true],
  ["discord connector", { ...valid, permissions: { network: [], connectors: ["discord", "ai-usage"] } }, true],
  ["unknown connector", { ...valid, permissions: { network: [], connectors: ["steam"] } }, false],
  ["system-info connector", { ...valid, permissions: { network: [], connectors: ["system-info"] } }, true],
  ["media connector", { ...valid, permissions: { network: [], connectors: ["media"] } }, true],
  ["connector twice", { ...valid, permissions: { network: [], connectors: ["ai-usage", "ai-usage"] } }, false],
  ["connectors not a list", { ...valid, permissions: { network: [], connectors: "ai-usage" } }, false],
  ["shared data permission", { ...valid, permissions: { network: [], sharedData: { consume: [] } } }, false],
  ["unknown field", { ...valid, nodeIntegration: true }, false],
  ["minTavora", { ...valid, minTavora: "0.18.0" }, true],
  ["minTavora with a pre-release", { ...valid, minTavora: "0.18.0-beta" }, false],
  ["minTavora with two parts", { ...valid, minTavora: "0.18" }, false],
  ["minTavora with a leading zero", { ...valid, minTavora: "0.018.0" }, false],
  ["minTavora as a number", { ...valid, minTavora: 18 }, false],
  ["one panel type", { ...valid, panels: [{ id: "planner", name: "Build planner" }] }, true],
  [
    "full panel type",
    { ...valid, panels: [{ id: "map-tracker", name: "Map tracker", entry: "dist/map.html", icon: "map.webp", viewport: { minWidth: 200, minHeight: 100 }, continues: true }] },
    true,
  ],
  ["16 panel types", { ...valid, panels: Array.from({ length: 16 }, (_, i) => ({ id: `p${i}`, name: `Panel ${i}` })) }, true],
  ["17 panel types", { ...valid, panels: Array.from({ length: 17 }, (_, i) => ({ id: `p${i}`, name: `Panel ${i}` })) }, false],
  ["no panel types", { ...valid, panels: [] }, false],
  ["overlay with its connector", { ...valid, overlay: "dist/overlay.html", permissions: { network: [], connectors: ["stream-overlay"] } }, true],
  ["overlay asked for on request", { ...valid, overlay: "dist/overlay.html", permissions: { network: [], connectors: ["stream-overlay"], onRequest: ["stream-overlay"] } }, true],
  ["on request: a connector that can't be", { ...valid, permissions: { network: [], connectors: ["discord"], onRequest: ["discord"] } }, false],
  ["on request: not a list", { ...valid, overlay: "dist/overlay.html", permissions: { network: [], connectors: ["stream-overlay"], onRequest: "stream-overlay" } }, false],
  ["overlay without its connector, for game overlays", { ...valid, minTavora: "0.20.51", overlay: "dist/overlay.html" }, true],
  ["overlay without its connector, from Tavora itself", { ...valid, id: "tavora.clock-counter", overlay: "dist/overlay.html" }, true],
  ["overlay with its connector needs no minTavora", { ...valid, overlay: "dist/overlay.html", permissions: { network: [], connectors: ["stream-overlay"] } }, true],
  ["overlay connector without a page", { ...valid, permissions: { network: [], connectors: ["stream-overlay"] } }, false],
  ["overlay not html", { ...valid, overlay: "dist/overlay.js", permissions: { network: [], connectors: ["stream-overlay"] } }, false],
  ["overlay outside the package", { ...valid, overlay: "../overlay.html", permissions: { network: [], connectors: ["stream-overlay"] } }, false],
  ["actions", { ...valid, actions: [{ id: "start-pause", name: "Start/Pause" }, { id: "reset", name: "Reset" }] }, true],
  ["16 actions", { ...valid, actions: Array.from({ length: 16 }, (_, i) => ({ id: `a${i}`, name: `Action ${i}` })) }, true],
  ["17 actions", { ...valid, actions: Array.from({ length: 17 }, (_, i) => ({ id: `a${i}`, name: `Action ${i}` })) }, false],
  ["no actions", { ...valid, actions: [] }, false],
  ["action id uppercase", { ...valid, actions: [{ id: "Reset", name: "Reset" }] }, false],
  ["action name empty", { ...valid, actions: [{ id: "reset", name: " " }] }, false],
  ["action name too long", { ...valid, actions: [{ id: "reset", name: "x".repeat(41) }] }, false],
  ["action name with a line break", { ...valid, actions: [{ id: "reset", name: "Re\nset" }] }, false],
  ["unknown action field", { ...valid, actions: [{ id: "reset", name: "Reset", key: "F1" }] }, false],
  ["panels not a list", { ...valid, panels: { id: "planner", name: "Planner" } }, false],
  ["panel type without a name", { ...valid, panels: [{ id: "planner" }] }, false],
  ["panel name of 24 characters", { ...valid, panels: [{ id: "planner", name: "n".repeat(24) }] }, true],
  ["panel name of 25 characters", { ...valid, panels: [{ id: "planner", name: "n".repeat(25) }] }, false],
  ["blank panel name", { ...valid, panels: [{ id: "planner", name: " " }] }, false],
  ["uppercase panel id", { ...valid, panels: [{ id: "Planner", name: "Planner" }] }, false],
  ["panel id with a dot", { ...valid, panels: [{ id: "build.planner", name: "Planner" }] }, false],
  ["panel id of 33 characters", { ...valid, panels: [{ id: `p${"a".repeat(32)}`, name: "Planner" }] }, false],
  ["panel entry outside the package", { ...valid, panels: [{ id: "planner", name: "Planner", entry: "../x.html" }] }, false],
  ["panel entry not a page", { ...valid, panels: [{ id: "planner", name: "Planner", entry: "dist/x.js" }] }, false],
  ["svg panel icon", { ...valid, panels: [{ id: "planner", name: "Planner", icon: "x.svg" }] }, false],
  ["panel viewport without a height", { ...valid, panels: [{ id: "planner", name: "Planner", viewport: { minWidth: 100 } }] }, false],
  ["panel continues as a string", { ...valid, panels: [{ id: "planner", name: "Planner", continues: "yes" }] }, false],
  ["panel inGame", { ...valid, minTavora: "0.21.3", panels: [{ id: "planner", name: "Planner", inGame: true }] }, true],
  ["module inGame", { ...valid, minTavora: "0.21.5", inGame: true }, true],
  ["panel inGame false", { ...valid, panels: [{ id: "planner", name: "Planner", inGame: false }] }, true],
  ["panel inGame as a string", { ...valid, minTavora: "0.21.3", panels: [{ id: "planner", name: "Planner", inGame: "yes" }] }, false],
  ["panel withGame", { ...valid, minTavora: "0.24.131", panels: [{ id: "history", name: "History", withGame: true }] }, true],
  ["panel withGame false", { ...valid, panels: [{ id: "history", name: "History", withGame: false }] }, true],
  ["panel withGame as a string", { ...valid, minTavora: "0.24.131", panels: [{ id: "history", name: "History", withGame: "yes" }] }, false],
  ["files to organize", { ...valid, minTavora: "1.0.10", permissions: { network: [], folders: [{ path: "Documents/StarCraft II", read: ["sc2replay"], names: ["lnk"] }], organize: [{ path: "Documents/StarCraft II", types: ["sc2replay"] }] } }, true],
  ["files to organize in Saved Games", { ...valid, minTavora: "1.0.10", permissions: { network: [], folders: [{ path: "Saved Games/My Game", read: ["sc2replay"] }], organize: [{ path: "Saved Games/My Game", types: ["sc2replay"] }] } }, true],
  ["files to organize in AppData", { ...valid, minTavora: "1.0.10", permissions: { network: [], folders: [{ path: "AppData/LocalLow/Company/Game", read: ["sc2replay"] }], organize: [{ path: "AppData/LocalLow/Company/Game", types: ["sc2replay"] }] } }, false],
  ["files to organize in Steam's cloud saves", { ...valid, minTavora: "1.0.10", permissions: { network: [], folders: [{ path: "Steam cloud/892970", read: ["sc2replay"] }], organize: [{ path: "Steam cloud/892970", types: ["sc2replay"] }] } }, false],
  ["files to organize in Tavora's own folder", { ...valid, minTavora: "1.0.10", permissions: { network: [], folders: [{ path: "Documents/StarCraft II", read: ["sc2replay"], names: ["lnk"] }], organize: [{ path: "Documents/tavora", types: ["sc2replay"] }] } }, false],
  ["files to organize in a dot-folder", { ...valid, minTavora: "1.0.10", permissions: { network: [], folders: [{ path: "Documents/StarCraft II", read: ["sc2replay"], names: ["lnk"] }], organize: [{ path: "Documents/.git", types: ["sc2replay"] }] } }, false],
  ["a file type 1.0.15 doesn't organize, from a minTavora with file rules", { ...valid, minTavora: "1.0.16", permissions: { network: [], folders: [{ path: "Documents/My Game", read: ["sav"] }], organize: [{ path: "Documents/My Game", types: ["sav"] }] } }, true],
  ["a file type to organize in capitals", { ...valid, minTavora: "1.0.10", permissions: { network: [], folders: [{ path: "Documents/StarCraft II", read: ["sc2replay"], names: ["lnk"] }], organize: [{ path: "Documents/StarCraft II", types: ["SC2Replay"] }] } }, false],
  ["a file type to organize twice", { ...valid, minTavora: "1.0.10", permissions: { network: [], folders: [{ path: "Documents/StarCraft II", read: ["sc2replay"], names: ["lnk"] }], organize: [{ path: "Documents/StarCraft II", types: ["sc2replay", "sc2replay"] }] } }, false],
  ["nothing to organize", { ...valid, minTavora: "1.0.10", permissions: { network: [], folders: [{ path: "Documents/StarCraft II", read: ["sc2replay"], names: ["lnk"] }], organize: [] } }, false],
  ["a folder to organize without types", { ...valid, minTavora: "1.0.10", permissions: { network: [], folders: [{ path: "Documents/StarCraft II", read: ["sc2replay"], names: ["lnk"] }], organize: [{ path: "Documents/StarCraft II" }] } }, false],
  ["a folder to organize with an unknown field", { ...valid, minTavora: "1.0.10", permissions: { network: [], folders: [{ path: "Documents/StarCraft II", read: ["sc2replay"], names: ["lnk"] }], organize: [{ path: "Documents/StarCraft II", types: ["sc2replay"], write: true }] } }, false],
  ["a folder to read", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/StarCraft II", read: ["sc2replay"], names: ["lnk"] }] } }, true],
  ["a folder in Saved Games, names only", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Saved Games/My Game/Saves", names: ["sav"] }] } }, true],
  ["a folder in AppData", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "AppData/Roaming/Discord", read: ["ldb"] }] } }, false],
  ["the Documents folder itself", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents", read: ["txt"] }] } }, false],
  ["a folder path going up", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/../AppData", read: ["txt"] }] } }, false],
  ["a folder path with a backslash", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents\Game", read: ["txt"] }] } }, false],
  ["a folder path with a drive", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "C:/Users", read: ["txt"] }] } }, false],
  ["a folder name ending with a dot", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game.", read: ["txt"] }] } }, false],
  ["a folder seven deep", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/a/b/c/d/e/f/g", read: ["txt"] }] } }, false],
  ["a folder without extensions", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game" }] } }, false],
  ["a folder with empty read", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game", read: [], names: ["lnk"] }] } }, false],
  ["a folder extension with a dot", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game", read: [".txt"] }] } }, false],
  ["a folder extension in capitals", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game", read: ["SC2Replay"] }] } }, false],
  ["shortcuts to read", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game", read: ["lnk"] }] } }, false],
  ["key files to read", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game", read: ["txt", "pem"] }] } }, false],
  ["each key file type to read", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game", read: ["key"] }, { path: "Documents/B", read: ["p12"] }, { path: "Documents/C", read: ["pfx"] }, { path: "Documents/D", read: ["ppk"] }] } }, false],
  ["key files by name", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game", read: ["txt"], names: ["pem", "key", "p12", "pfx", "ppk"] }] } }, true],
  ["Tavora's own folder in Documents", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Tavora", read: ["json"] }] } }, false],
  ["Tavora's own folder in other case", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/TAVORA", names: ["json"] }] } }, false],
  ["a folder below Tavora's own", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/tavora/Modules/x", read: ["json"] }] } }, false],
  ["a folder named like Tavora's own", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Tavora Games", read: ["json"] }, { path: "Documents/Games/Tavora", read: ["json"] }, { path: "Saved Games/Tavora", read: ["json"] }] } }, true],
  ["a folder with an unknown field",{ ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Documents/Game", read: ["txt"], write: true }] } }, false],
  ["five folders", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: ["a","b","c","d","e"].map((name) => ({ path: `Documents/${name}`, read: ["txt"] })) } }, false],
  ["no folders", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [] } }, false],
  ["a game's folder in AppData/LocalLow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/SadSocket/9Kings", read: ["json"] }] } }, true],
  ["a folder six deep in AppData/LocalLow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/a/b/c/d/e/f", read: ["json"] }] } }, true],
  ["a folder seven deep in AppData/LocalLow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/a/b/c/d/e/f/g", read: ["json"] }] } }, false],
  ["a whole company in AppData/LocalLow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/SadSocket", read: ["json"] }] } }, false],
  ["AppData/LocalLow itself", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow", read: ["json"] }] } }, false],
  ["AppData/LocalLow with a slash only", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/", read: ["json"] }] } }, false],
  ["a folder in AppData/Local", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/Local/Temp/9Kings", read: ["json"] }] } }, false],
  ["a folder in AppData/Roaming", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/Roaming/Mozilla/9Kings", read: ["json"] }] } }, false],
  ["AppData/LocalLow in lowercase", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "appdata/locallow/SadSocket/9Kings", read: ["json"] }] } }, false],
  ["AppData/Locallow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/Locallow/SadSocket/9Kings", read: ["json"] }] } }, false],
  ["Microsoft in AppData/LocalLow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/Microsoft/X", read: ["json"] }] } }, false],
  ["microsoft in lowercase in AppData/LocalLow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/microsoft/Internet Explorer", read: ["json"] }] } }, false],
  ["Google in AppData/LocalLow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/GOOGLE/Chrome", read: ["json"] }] } }, false],
  ["Temp in AppData/LocalLow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/Temp/Game", read: ["json"] }] } }, false],
  ["a company starting like a refused one", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/Sunblink/HELLCARD", read: ["json"] }] } }, true],
  ["a game folder named like a refused one", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/SomeStudio/Temp", read: ["json"] }] } }, true],
  ["AppData/LocalLow going up", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/../Local/X", read: ["json"] }] } }, false],
  ["a WebView2 profile in AppData/LocalLow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/webviewdata/2", read: ["ldb", "log"] }] } }, false],
  ["Apple Computer in AppData/LocalLow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/Apple Computer/Safari", read: ["ldb", "log"] }] } }, false],
  ["AMD in AppData/LocalLow", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/amd/DxCache", read: ["ldb", "log"] }] } }, false],
  ["file names next to extensions", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/LocalLow/IronGate/Valheim", read: ["fch", "fwl2", "fwl"], files: ["cacheMinimapBiome", "cacheMinimapHeight", "cacheMinimapMask", "cacheMinimapMeta"] }] } }, true],
  ["a folder with only file names", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["mapcache"] }] } }, true],
  ["file names with every allowed character", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["Map 1_a-b.dat", "x", "_cache", "a..b", "CONSOLE", "com10", "nul_1", "key", "pem", "my.keys", "Cookies2", "my id_rsa", "Login"] }] } }, true],
  ["file names that only look like refused ones", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["config", "netrc", "credentials2", "ssh_host", "ssh_host_rsa_keys", "Session", "Session_12", "Tabs_2026", "MySession_13370000000000000", "upgrade.jsonlz4", "upgrade.jsonlz4-1a", "my upgrade.jsonlz4-1", "previous.json"] }] } }, true],
  ["a pattern for SSH host keys", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["ssh_host_*_key"] }] } }, false],
  ["a pattern for SSH host keys in capitals", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["SSH_HOST_*_KEY"] }] } }, false],
  ["patterns that only look like one for SSH host keys", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["ssh_host_*", "ssh_host_*_keys"] }] } }, true],
  ["file names in a dot-folder", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/repo/.git", files: ["config"] }] } }, false],
  ["file names below a dot-folder", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/.git/hooks", read: ["txt"], files: ["config"] }] } }, false],
  ["file names in a dot-folder in LocalLow", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/LocalLow/Company/Game/.cache", files: ["map"] }] } }, false],
  ["extensions in a dot-folder", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/repo/.git", read: ["txt"], names: ["log"] }] } }, false],
  ["a dot-folder right below a root", { ...valid, minTavora: "0.23.113", permissions: { network: [], folders: [{ path: "Saved Games/.game", read: ["sav"] }] } }, false],
  ["a company in LocalLow starting with a dot", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/.Company/Game", read: ["json"] }] } }, false],
  ["file names in a folder with a dot further in", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/My.Game/v1.0", files: ["map"] }] } }, true],
  ["no file names", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", read: ["txt"], files: [] }] } }, false],
  ["sixteen file names", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: Array.from({ length: 16 }, (_, index) => `map${index}`) }] } }, true],
  ["seventeen file names", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: Array.from({ length: 17 }, (_, index) => `map${index}`) }] } }, false],
  ["a file name of 64 characters", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["m".repeat(64)] }] } }, true],
  ["a file name of 65 characters", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["m".repeat(65)] }] } }, false],
  ["a file name listed twice", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["map", "map"] }] } }, false],
  ["file names that are no list", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: "map" }] } }, false],
  ["a file name that is no text", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: [1] }] } }, false],
  ...["", ".", "..", "map.", "map ", " map", "a/b", "a\\b", "../map", "C:map", "map:stream", "map?", "a|b", "a,b", "mäp", "map\n", "map\u0000", "map\u212a", "CON", "nul.dat", "com1", "Lpt0 .x", "id.pem", "id.KEY", ".pem", "a.b.ppk", "cert.p12", "cert.Pfx", "Game.lnk", "Game.URL", "Cookies", "cookies.sqlite", "Cookies.sqlite-wal", "logins.json", "Logins-Backup.json", "key4.db", "KEY3.DB", "signedInUser.json", "sessionstore.jsonlz4", "recovery.jsonlz4", "recovery.baklz4", "previous.jsonlz4", "Previous.JsonLz4", "webappsstore.sqlite", "WEBAPPSSTORE.SQLITE-wal", "upgrade.jsonlz4-20261124093000", "UPGRADE.jsonlz4-1", "COOKIES", "cookies-journal", "Login Data", "login data for account-WAL", "Web Data", "Local State", "Extension Cookies-shm", "id_rsa", "ID_ED25519", "id_ecdsa_sk", ".cache", ".env", ".git-credentials", ".netrc", ".npmrc", ".a", "_netrc", "_NETRC", "credentials", "Credentials", "Session_13370000000000000", "tabs_1337000000", "Account Web Data", "account web data-journal", "Safe Browsing Cookies", "Current Session", "ssh_host_rsa_key", "SSH_HOST_ED25519_KEY", "ssh_host_rsa_key.pub", "ssh_host_ecdsa_key.PUB", "ssh_host_key"].map((name): [string, unknown, boolean] => [
    `the file name ${JSON.stringify(name)}`,
    { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: [name] }] } },
    false,
  ]),
  ["a game's folder in AppData/Local", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/Local/Pal", read: ["sav"] }] } }, true],
  ["a game's folder in AppData/Roaming", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/Roaming/StardewValley", files: ["*"] }] } }, true],
  ["a folder six deep in AppData/Roaming", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/Roaming/a/b/c/d/e/f", read: ["sav"] }] } }, true],
  ["a folder seven deep in AppData/Local", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/Local/a/b/c/d/e/f/g", read: ["sav"] }] } }, false],
  ["AppData/Local itself", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/Local", read: ["sav"] }] } }, false],
  ["AppData/Roaming with a slash only", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/Roaming/", read: ["sav"] }] } }, false],
  ["AppData itself", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/Other/Game", read: ["sav"] }] } }, false],
  ["AppData/Roaming in lowercase", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "appdata/roaming/Game", read: ["sav"] }] } }, false],
  ["AppData/Roaming going up", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/Roaming/../Local/Game", read: ["sav"] }] } }, false],
  ["a dot-folder in AppData/Roaming", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/Roaming/.minecraft", read: ["dat"] }] } }, false],
  ["a folder that only starts like a refused one", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "AppData/Local/Steamworld", read: ["sav"] }, { path: "AppData/Roaming/Codename", read: ["sav"] }, { path: "AppData/Roaming/Game/Discord", read: ["sav"] }] } }, true],
  ["a game's Steam cloud folder", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Steam cloud/892970", read: ["fch"], files: ["*"] }] } }, true],
  ["a folder six deep in a Steam cloud folder", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Steam cloud/892970/a/b/c/d/e", read: ["sav"] }] } }, true],
  ["app ids that only start like refused ones", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Steam cloud/70", read: ["sav"] }, { path: "Steam cloud/7601", read: ["sav"] }, { path: "Steam cloud/892970/7", read: ["sav"] }, { path: "Steam cloud/999999999", read: ["sav"] }] } }, true],
  ...["", "/", "/7", "/760", "/760/screenshots", "/0", "/0892970", "/1234567890", "/Valheim", "/892970a", "/892970/", "/892970/..", "/../892970", "/892970/.git", "/.892970", "/892970/a/b/c/d/e/f", "/892970\\config", "/\u0661", "/*"].map((below): [string, unknown, boolean] => [
    `the Steam cloud path ${JSON.stringify(below)}`,
    { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: `Steam cloud${below}`, read: ["sav"] }] } },
    false,
  ]),
  ["a game's install folder", { ...valid, minTavora: "1.0.12", permissions: { network: [], folders: [{ path: "Game/StarCraft II", files: [".build.info", "SC2Data/config/**", "SC2Data/data/*.idx", "SC2Data/data/data.###"] }] } }, true],
  ["a game's install folder next to its saves", { ...valid, minTavora: "1.0.12", permissions: { network: [], folders: [{ path: "Documents/StarCraft II", read: ["sc2hotkeys"] }, { path: "Game/Battlefield™ 6", files: ["Data/version.txt"] }] } }, true],
  ...[
    ["**"],
    ["*.idx"],
    [".env"],
    [".npmrc", "x.txt"],
    [".git/config", "x.txt"],
    ["a/../b.txt"],
    ["x.pem"],
    ["a/**/b.txt", "x.txt"],
    ["a/***.x", "x.txt"],
    ["x.txt", "*"],
    ["x.txt", "*/**"],
    ["x.txt", ".envrc"],
  ].map((files): [string, unknown, boolean] => [`the game folder files ${JSON.stringify(files)}`, { ...valid, minTavora: "1.0.12", permissions: { network: [], folders: [{ path: "Game/StarCraft II", files }] } }, false]),
  ...["Game", "Game/", "Game/A/B", "Game/.hidden", "game/StarCraft II"].map((path): [string, unknown, boolean] => [`the game folder path ${JSON.stringify(path)}`, { ...valid, minTavora: "1.0.12", permissions: { network: [], folders: [{ path, files: ["x.txt"] }] } }, false]),
  ["a game folder with read", { ...valid, minTavora: "1.0.12", permissions: { network: [], folders: [{ path: "Game/StarCraft II", read: ["idx"], files: ["x.txt"] }] } }, false],
  ["Steam cloud in lowercase", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "steam cloud/892970", read: ["sav"] }] } }, false],
  ["a pattern", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["cacheMinimap*"] }] } }, true],
  ["patterns of every kind next to names", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["*", "Farm_*", "*_old", "a*b*c", "*mid*", "x -*", "map.dat", "map"] }] } }, true],
  ["the same pattern in one case twice", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: ["map*", "map*"] }] } }, false],
  ["a pattern of 64 characters", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: [`${"m".repeat(63)}*`] }] } }, true],
  ["a pattern of 65 characters", { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: [`${"m".repeat(64)}*`] }] } }, false],
  ...["**", "a**", "a*b*c*", "***", "*.sav", "a.*", ".*", "a/*", "a\\*", "* ", " *", "mäp*", "a?*", "a|*", "a,*", "*\n", "*\u212a"].map((name): [string, unknown, boolean] => [
    `the pattern ${JSON.stringify(name)}`,
    { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: "Documents/Game", files: [name] }] } },
    false,
  ]),
  ...["AppData/Local", "AppData/Roaming"].flatMap((root) =>
    APPDATA_REFUSED_FOLDERS.flatMap((name) => [name, name.toUpperCase()]).map((name): [string, unknown, boolean] => [
      `${root}/${name}`,
      { ...valid, minTavora: "1.0.1", permissions: { network: [], folders: [{ path: `${root}/${name}/Game`, read: ["json"] }] } },
      false,
    ]),
  ),
  ["AppData/LocalLow going up below the company", { ...valid, minTavora: "0.24.44", permissions: { network: [], folders: [{ path: "AppData/LocalLow/Studio/..", read: ["json"] }] } }, false],
  ["unknown panel field", { ...valid, panels: [{ id: "planner", name: "Planner", title: "x" }] }, false],
];

describe("panel types", () => {
  const two = (extra: object = {}) => ({ ...valid, panels: [{ id: "inventory", name: "Inventory" }, { id: "planner", name: "Build planner", ...extra }] });

  // Neither rule fits in the JSON Schema, so only the validator checks them.
  it("refuses an id given twice", () => {
    const result = validateManifest({ ...valid, panels: [{ id: "planner", name: "A" }, { id: "planner", name: "B" }] });
    expect(result).toEqual({ ok: false, errors: ["panels lists the id planner twice"] });
  });

  it("takes a module-level inGame only without panel types and with a newer minTavora", () => {
    expect(validateManifest({ ...valid, inGame: true }).ok).toBe(false);
    expect(validateManifest({ ...valid, minTavora: "0.21.3", inGame: true, panels: [{ id: "planner", name: "Planner" }] }).ok).toBe(false);
    expect(validateManifest({ ...valid, minTavora: "0.21.5", inGame: true }).ok).toBe(true);
  });

  it("needs a minTavora newer than 0.21.4 for the module-level inGame, which 0.21.3 and 0.21.4 refuse as unknown", () => {
    expect(validateManifest({ ...valid, minTavora: "0.21.3", inGame: true })).toEqual({ ok: false, errors: [expect.stringContaining("inGame needs a minTavora newer than 0.21.4")] });
    expect(validateManifest({ ...valid, minTavora: "0.21.4", inGame: true }).ok).toBe(false);
    expect(validateManifest({ ...valid, minTavora: "0.21.5", inGame: true }).ok).toBe(true);
    expect(validateManifest({ ...valid, id: "tavora.planner", inGame: true }).ok).toBe(true);
    expect(LAST_TAVORA_WITHOUT_MODULE_IN_GAME).toBe("0.21.4");
  });

  it("needs a minTavora newer than 0.21.2 for inGame, except Tavora's own modules", () => {
    const panels = [{ id: "planner", name: "Planner", inGame: true }];
    const refused = validateManifest({ ...valid, panels });
    expect(refused).toEqual({ ok: false, errors: [expect.stringContaining("panels[0].inGame needs a minTavora newer than 0.21.2")] });
    expect(validateManifest({ ...valid, minTavora: "0.21.2", panels })).toMatchObject({ ok: false });
    expect(validateManifest({ ...valid, minTavora: "0.21.3", panels })).toMatchObject({ ok: true });
    expect(validateManifest({ ...valid, id: "tavora.planner", panels })).toMatchObject({ ok: true });
  });

  it("takes overlaySize with an overlay page and a minTavora newer than 0.21.27", () => {
    const overlay = { ...valid, minTavora: "0.21.28", overlay: "dist/overlay.html", permissions: { network: [], connectors: ["stream-overlay"] } };
    expect(validateManifest({ ...overlay, overlaySize: { width: 440, height: 100 } }).ok).toBe(true);
    expect(validateManifest({ ...overlay, minTavora: "0.21.27", overlaySize: { width: 440, height: 100 } })).toEqual({ ok: false, errors: [expect.stringContaining("overlaySize needs a minTavora newer than 0.21.27")] });
    expect(validateManifest({ ...valid, minTavora: "0.21.28", overlaySize: { width: 440, height: 100 } })).toEqual({ ok: false, errors: ["overlaySize needs an overlay page"] });
    expect(validateManifest({ ...overlay, overlaySize: { width: 440 } })).toEqual({ ok: false, errors: ["overlaySize must be { width, height } in pixels"] });
    expect(validateManifest({ ...overlay, overlaySize: { width: 440, height: 100, depth: 1 } }).ok).toBe(false);
  });

  it("takes withGame on one panel type of a module for named games, from a minTavora newer than the last without it", () => {
    const panels = [{ id: "history", name: "History", withGame: true }, { id: "stats", name: "Stats" }];
    const newer = { ...valid, minTavora: "0.24.131", panels };
    expect(validateManifest(newer)).toMatchObject({ ok: true });
    expect(validateManifest({ ...newer, minTavora: LAST_TAVORA_WITHOUT_WITH_GAME_PANELS })).toEqual({
      ok: false,
      errors: [`panels[0].withGame needs a minTavora newer than ${LAST_TAVORA_WITHOUT_WITH_GAME_PANELS}, because older Tavoras refuse it`],
    });
    // Built-in modules can't run with a game (they have no grant to ask with).
    expect(validateManifest({ ...valid, id: "tavora.history", panels })).toEqual({ ok: false, errors: ["panels[0].withGame is not for Tavora's built-in modules"] });
    expect(validateManifest({ ...newer, games: [] })).toEqual({ ok: false, errors: ["panels[0].withGame needs games to name the module's games: it runs while one of them runs"] });
    expect(validateManifest({ ...newer, panels: [panels[0], { ...panels[1], withGame: true }] })).toEqual({ ok: false, errors: ["only one panel type may set withGame"] });
  });

  it("passes withGame on to the resolved type and names that type", () => {
    const manifest = { ...valid, minTavora: "0.24.131", panels: [{ id: "a", name: "A" }, { id: "b", name: "B", withGame: true }] } as ModuleManifest;
    expect(panelTypes(manifest).map((type) => type.withGame)).toEqual([undefined, true]);
    expect(withGamePanelType(manifest)).toBe("b");
    expect(withGamePanelType(valid as ModuleManifest)).toBeNull();
  });

  it("passes inGame on to the resolved type", () => {
    const types = panelTypes({ ...valid, minTavora: "0.21.3", panels: [{ id: "a", name: "A", inGame: true }, { id: "b", name: "B" }] } as ModuleManifest);
    expect(types.map((type) => type.inGame)).toEqual([true, undefined]);
  });

  it("refuses two continuing types", () => {
    const result = validateManifest({ ...valid, panels: [{ id: "a", name: "A", continues: true }, { id: "b", name: "B", continues: true }] });
    expect(result).toEqual({ ok: false, errors: ["only one panel type may set continues"] });
  });

  it("fills in the module's entry, icon and viewport", () => {
    const manifest = { ...two({ entry: "dist/planner.html", viewport: { minWidth: 500, minHeight: 400 } }), icon: "icon.png" } as ModuleManifest;
    expect(panelTypes(manifest)).toEqual([
      { id: "inventory", name: "Inventory", entry: "dist/index.html", icon: "icon.png", viewport: valid.viewport },
      { id: "planner", name: "Build planner", entry: "dist/planner.html", icon: "icon.png", viewport: { minWidth: 500, minHeight: 400 } },
    ]);
    expect(panelTypes(valid as ModuleManifest)).toEqual([]);
  });

  it("continues older panels as the marked type, else the first", () => {
    expect(continuingPanelType(two({ continues: true }) as ModuleManifest)).toBe("planner");
    expect(continuingPanelType(two() as ModuleManifest)).toBe("inventory");
    expect(continuingPanelType(valid as ModuleManifest)).toBeNull();
  });
});

describe("permissions.onRequest", () => {
  it("only lists connectors the module also lists", () => {
    const result = validateManifest({ ...valid, permissions: { network: [], onRequest: ["stream-overlay"] } });
    expect(result).toEqual({ ok: false, errors: ["permissions.onRequest may only list connectors that permissions.connectors lists"] });
  });

  it("leaves connectors asked for on request out of what is asked when the module is added", () => {
    expect(connectorsAtAdd({ network: [], connectors: ["discord", "stream-overlay"], onRequest: ["stream-overlay"] })).toEqual(["discord"]);
    expect(connectorsAtAdd({ network: [], connectors: ["stream-overlay"] })).toEqual(["stream-overlay"]);
    expect(connectorsAtAdd({ network: [] })).toEqual([]);
  });
});

describe("actions", () => {
  it("refuses an id given twice", () => {
    const result = validateManifest({ ...valid, actions: [{ id: "reset", name: "Reset" }, { id: "reset", name: "Again" }] });
    expect(result).toEqual({ ok: false, errors: ["actions lists the id reset twice"] });
  });

  it("counts the overlay page among the files a package must hold", () => {
    const manifest = { ...valid, overlay: "dist/overlay.html", permissions: { network: [], connectors: ["stream-overlay"] } } as ModuleManifest;
    expect(manifestFiles(manifest).entries).toEqual([valid.entry, "dist/overlay.html"]);
  });
});


describe("translations", () => {
  const translated = {
    ...valid,
    minTavora: "0.21.0",
    description: "Plans builds.",
    panels: [{ id: "tree", name: "Tree" }, { id: "gear", name: "Gear" }],
    actions: [{ id: "reset", name: "Reset" }],
    translations: {
      de: { name: "Begleiter", description: "Plant Builds.", panels: { tree: "Baum", gear: "Ausrüstung" }, actions: { reset: "Zurücksetzen" } },
      "de-at": { name: "Begleiter (AT)" },
    },
  } as ModuleManifest;

  // Neither rule fits in the JSON Schema, so only the validator checks them.
  it("only names panels and actions the manifest lists", () => {
    const result = validateManifest({ ...translated, translations: { de: { panels: { map: "Karte" }, actions: { lap: "Runde" } } } });
    expect(result).toEqual({ ok: false, errors: ["translations.de.panels names map, which panels does not list", "translations.de.actions names lap, which actions does not list"] });
    expect(validateManifest({ ...leaderboards, translations: { de: { boards: { weekly: "Wochenserie" } } } })).toEqual({ ok: false, errors: ["translations.de.boards names weekly, which boards does not list"] });
  });

  it("needs a Tavora newer than the last one without them, except for Tavora's own modules", () => {
    const error = { ok: false, errors: [`translations need a minTavora newer than ${LAST_TAVORA_WITHOUT_TRANSLATIONS}, because older Tavoras refuse them`] };
    expect(validateManifest({ ...translated, minTavora: undefined })).toEqual(error);
    expect(validateManifest({ ...translated, minTavora: LAST_TAVORA_WITHOUT_TRANSLATIONS })).toEqual(error);
    expect(validateManifest({ ...translated, minTavora: undefined, id: "tavora.companion" }).ok).toBe(true);
    expect(validateManifest(translated).ok).toBe(true);
  });

  it("shows the texts of the exact language, then its base language, then the plain fields", () => {
    const german = translateManifest(translated, "de");
    expect([german.name, german.description, german.panels!.map((type) => type.name), german.actions![0]!.name]).toEqual(["Begleiter", "Plant Builds.", ["Baum", "Ausrüstung"], "Zurücksetzen"]);
    const austrian = translateManifest(translated, "de-AT");
    expect([austrian.name, austrian.panels![0]!.name]).toEqual(["Begleiter (AT)", "Baum"]);
    expect(translateManifest(translated, "de-ch").name).toBe("Begleiter");
    expect(translateManifest(translated, "en")).toBe(translated);
    expect(translateManifest(valid as ModuleManifest, "de")).toBe(valid);
  });

  it("keeps the plain text where a translation leaves one out", () => {
    const partial = { ...translated, translations: { de: { panels: { gear: "Ausrüstung" } } } } as ModuleManifest;
    const german = translateManifest(partial, "de");
    expect([german.name, german.description, german.panels!.map((type) => type.name), german.actions![0]!.name]).toEqual(["Campaign Companion", "Plans builds.", ["Tree", "Ausrüstung"], "Reset"]);
  });
});
describe("needsNewerTavora", () => {
  it.each([
    [undefined, "0.17.0", false],
    ["0.18.0", "0.17.9", true],
    ["0.18.0", "0.18.0", false],
    ["0.18.0", "0.18.1", false],
    ["0.18.2", "0.18.10", false],
    ["1.0.0", "0.99.99", true],
    ["0.18.0", "0.19.0-dev", false],
    ["0.18.0", "0.18.0-dev", false],
  ] as const)("minTavora %s on Tavora %s needs a newer Tavora: %s", (minTavora, tavora, expected) => {
    expect(needsNewerTavora(minTavora === undefined ? {} : { minTavora }, tavora)).toBe(expected);
  });
});

describe("overlay without the stream-overlay connector", () => {
  const overlay = { ...valid, overlay: "dist/overlay.html" };

  it("needs a minTavora newer than the last Tavora that refuses it, because older Tavoras refuse it", () => {
    const error = { ok: false, errors: [`overlay without the "stream-overlay" connector needs a minTavora newer than ${LAST_TAVORA_WITHOUT_GAME_OVERLAYS}, because older Tavoras refuse it`] };
    expect(validateManifest(overlay)).toEqual(error);
    expect(validateManifest({ ...overlay, minTavora: LAST_TAVORA_WITHOUT_GAME_OVERLAYS })).toEqual(error);
    expect(validateManifest({ ...overlay, minTavora: "0.20.51" }).ok).toBe(true);
  });
});

describe("leaderboards", () => {
  it("need a minTavora newer than the last Tavora that refuses them", () => {
    // Boards as the first leaderboards knew them, so only this check speaks.
    const first = { ...leaderboards, leaderboards: { boards: [{ id: "daily", kind: "streak", daily: true }] } };
    const error = { ok: false, errors: [`leaderboards need a minTavora newer than ${LAST_TAVORA_WITHOUT_LEADERBOARDS}, because older Tavoras refuse them`] };
    expect(validateManifest({ ...first, minTavora: undefined })).toEqual(error);
    expect(validateManifest({ ...first, minTavora: LAST_TAVORA_WITHOUT_LEADERBOARDS })).toEqual(error);
    expect(validateManifest({ ...leaderboards, id: "tavora.puzzle", minTavora: undefined }).ok).toBe(true);
  });

  it("refuses a board id listed twice", () => {
    expect(validateManifest({ ...leaderboards, leaderboards: { boards: [{ id: "daily", name: "Daily", kind: "streak" }, { id: "daily", name: "Daily", kind: "score" }] } })).toEqual({
      ok: false,
      errors: ["leaderboards lists the board daily twice"],
    });
  });

  it("loads an older manifest without board names, naming each board by its id", () => {
    // Like Sudoku 0.1.0: made for the first leaderboards, before boards had names.
    const older = { ...leaderboards, minTavora: LAST_TAVORA_WITHOUT_BOARD_NAMES, leaderboards: { boards: [{ id: "daily-easy", kind: "streak", daily: true }, { id: "fastest-easy", kind: "score", order: "low" }] } };
    const result = validateManifest(older);
    expect(result.ok && result.manifest.leaderboards!.boards.map((item) => item.name)).toEqual(["daily-easy", "fastest-easy"]);
    expect(older.leaderboards.boards[0]).not.toHaveProperty("name");
    expect(validateManifest({ ...older, minTavora: "0.21.97" })).toEqual({
      ok: false,
      errors: [0, 1].map((index) => `leaderboards.boards[${index}].name must be a non-empty string of at most 40 characters on one line`),
    });
  });

  it("refuses what the first leaderboards didn't know in a manifest for an older Tavora", () => {
    const older = { ...leaderboards, minTavora: LAST_TAVORA_WITHOUT_BOARD_NAMES };
    expect(validateManifest(older)).toEqual({
      ok: false,
      errors: [`leaderboards with name, unit, kind "total", minGames, kind "average", kind "rate" need a minTavora newer than ${LAST_TAVORA_WITHOUT_BOARD_NAMES}, because older Tavoras refuse them`],
    });
    const translated = { ...older, leaderboards: { boards: [{ id: "daily", kind: "streak", daily: true }] }, translations: { de: { boards: { daily: "Tagesserie" } } } };
    expect(validateManifest(translated)).toEqual({ ok: false, errors: [`translations.de.boards needs a minTavora newer than ${LAST_TAVORA_WITHOUT_BOARD_NAMES}, because older Tavoras refuse it`] });
    expect(validateManifest({ ...older, id: "tavora.puzzle" }).ok).toBe(true);
  });

  it("says which kinds there are, and which fields each takes", () => {
    expect(validateManifest(board({ kind: "time" }))).toEqual({ ok: false, errors: ['leaderboards.boards[0].kind must be one of "streak", "score", "total", "average", "rate"'] });
    expect(validateManifest(board({ kind: "rate", unit: "%" }))).toEqual({ ok: false, errors: ["unknown leaderboards.boards[0] fields: unit"] });
    expect(validateManifest(board({ kind: "average", minGames: 0 }))).toEqual({ ok: false, errors: ["leaderboards.boards[0].minGames must be a whole number from 1 to 1000"] });
  });

  it("shows board names in the user's language", () => {
    const manifest = { ...leaderboards, translations: { de: { boards: { daily: "Tagesserie" } } } };
    expect(validateManifest(manifest).ok).toBe(true);
    const german = translateManifest(manifest as ModuleManifest, "de");
    expect(german.leaderboards!.boards.map((item) => item.name)).toEqual(["Winning streak", "Tagesserie", "Fastest easy solve", "Puzzles solved", "Average time", "Win rate"]);
    expect(german.leaderboards!.boards[1]).toEqual({ id: "daily", name: "Tagesserie", kind: "streak", daily: true });
  });
});


describe("viewport.wide", () => {
  const tall = { minWidth: 320, minHeight: 440 };
  const wide = (viewport: object, extra: object = {}) => ({ ...valid, minTavora: "0.21.94", viewport, ...extra });

  it("needs a minTavora newer than the last Tavora that refuses it, except Tavora's own modules", () => {
    const viewport = { ...tall, wide: { minWidth: 500, minHeight: 300 } };
    const error = { ok: false, errors: [`viewport.wide needs a minTavora newer than ${LAST_TAVORA_WITHOUT_WIDE_LAYOUT}, because older Tavoras refuse it`] };
    expect(validateManifest(wide(viewport, { minTavora: undefined }))).toEqual(error);
    expect(validateManifest(wide(viewport, { minTavora: LAST_TAVORA_WITHOUT_WIDE_LAYOUT }))).toEqual(error);
    expect(validateManifest(wide(viewport)).ok).toBe(true);
    expect(validateManifest(wide(viewport, { id: "tavora.puzzle", minTavora: undefined })).ok).toBe(true);
    expect(validateManifest(wide(tall, { minTavora: undefined, panels: [{ id: "grid", name: "Grid", viewport }] }))).toEqual({
      ok: false,
      errors: [`panels[0].viewport.wide needs a minTavora newer than ${LAST_TAVORA_WITHOUT_WIDE_LAYOUT}, because older Tavoras refuse it`],
    });
  });

  it("refuses a wide minimum that is not wide, or a tall one that is wide", () => {
    expect(validateManifest(wide({ ...tall, wide: { minWidth: 300, minHeight: 300 } }))).toEqual({ ok: false, errors: ["viewport.wide.minWidth must be larger than viewport.wide.minHeight"] });
    expect(validateManifest(wide({ minWidth: 500, minHeight: 440, wide: { minWidth: 600, minHeight: 300 } }))).toEqual({
      ok: false,
      errors: ["viewport.minWidth must not be larger than viewport.minHeight when viewport.wide is set: it is the minimum while the panel is taller than wide"],
    });
    // A square tall minimum is fine: a square panel counts as tall.
    expect(validateManifest(wide({ minWidth: 400, minHeight: 400, wide: { minWidth: 600, minHeight: 300 } })).ok).toBe(true);
  });

  it("leaves a single minimum of any shape alone", () => {
    expect(validateManifest({ ...valid, viewport: { minWidth: 500, minHeight: 300 } }).ok).toBe(true);
  });
});
describe("translateManifest and inherited names (bug hunt 2026-11-25, D L9)", () => {
  it("never takes Object.prototype members for a translation", () => {
    const manifest = { ...valid, panels: [{ id: "constructor", name: "Main", entry: "dist/index.html" }], actions: [{ id: "toString", name: "Go" }], translations: { de: { name: "Hallo" } } } as unknown as ModuleManifest;
    const translated = translateManifest(manifest, "de");
    expect(translated.panels![0]!.name).toBe("Main");
    expect(translated.actions![0]!.name).toBe("Go");
    // A language named like an inherited member is no language either.
    expect(translateManifest(manifest, "constructor")).toBe(manifest);
    expect(translateManifest(manifest, "__proto__")).toBe(manifest);
  });
});

describe("JSON Schema", () => {
  const ajv = new Ajv({ allErrors: true, strict: true });
  const validate = ajv.compile(schema);

  it.each(cases)("agrees with the validator: %s", (_name, manifest, expected) => {
    // Drop undefined fields the way JSON.parse would never produce them.
    const input = JSON.parse(JSON.stringify(manifest)) as unknown;
    expect(validateManifest(input).ok).toBe(expected);
    expect(validate(input)).toBe(expected);
  });

  it("validates every example and fixture manifest in the repo", async () => {
    const root = new URL("../../../", import.meta.url);
    let checked = 0;
    for await (const file of glob(["examples/*/tavora.module.json", "apps/desktop/test/fixtures/*/tavora.module.json"], {
      cwd: root,
    })) {
      checked++;
      const manifest = JSON.parse(await readFile(new URL(file, root), "utf8")) as unknown;
      expect(validateManifest(manifest), file).toMatchObject({ ok: true });
      expect(validate(manifest), file).toBe(true);
    }
    expect(checked).toBeGreaterThanOrEqual(4);
  });
});

describe("ids", () => {
  it.each(["local.example.vanilla-module", "tavora.notes", "community.someone.poe2-tracker"])(
    "accepts module id %s",
    (id) => expect(isModuleId(id)).toBe(true),
  );

  it.each(["notes", "Tavora.notes", "a..b", "a.b/../c", "a.b@c", "a.b c", "a.-b", ""])(
    "rejects module id %s",
    (id) => expect(isModuleId(id)).toBe(false),
  );

  it.each(["poe2", "satisfactory", "elden-ring"])("accepts game id %s", (id) => expect(isGameId(id)).toBe(true));

  it.each(["", "../poe2", "PoE2", "poe 2", "-x", "a".repeat(65)])("rejects game id %s", (id) =>
    expect(isGameId(id)).toBe(false),
  );
});

describe("isReleaseVersion", () => {
  it.each(["0.1.0", "1.2.3", "10.20.30"])("accepts %s", (version) => expect(isReleaseVersion(version)).toBe(true));

  it.each(["0.1.0-alpha.44", "2.0.0-beta.1", "1.0.0-rc.1", "1.0", "01.0.0", "", 1])("rejects %s", (version) => expect(isReleaseVersion(version)).toBe(false));
});

describe("isOwnerId", () => {
  it("accepts official, local and a key fingerprint", () => {
    expect(isOwnerId("official")).toBe(true);
    expect(isOwnerId("local")).toBe(true);
    expect(isOwnerId("0123456789abcdef0123456789abcdef")).toBe(true);
  });

  it.each(["", "Local", "tavora.notes", "0123456789ABCDEF0123456789ABCDEF", "0123456789abcdef", "../x", 7])("refuses %j", (value) => {
    expect(isOwnerId(value)).toBe(false);
  });
});

describe("validateChangelog", () => {
  it("takes versions newest first, each with plain lines", () => {
    const entries = [
      { version: "1.1.0", date: "2026-10-18", notes: ["Filters by tag."] },
      { version: "1.0.0", notes: ["First release."] },
    ];
    expect(validateChangelog(entries)).toEqual({ ok: true, entries });
  });

  it("refuses what Tavora could not show safely or would misread", () => {
    expect(validateChangelog({ version: "1.0.0" }).ok).toBe(false);
    expect(validateChangelog([{ version: "1.0", notes: ["x"] }])).toEqual({ ok: false, errors: ["changelog[0].version must be semver, e.g. 1.0.0"] });
    expect(validateChangelog([{ version: "1.0.0", notes: ["a"] }, { version: "1.0.0", notes: ["b"] }])).toEqual({ ok: false, errors: ["changelog[1].version 1.0.0 is listed twice"] });
    expect(validateChangelog([{ version: "1.0.0", date: "18.10.2026", notes: ["x"] }]).ok).toBe(false);
    expect(validateChangelog([{ version: "1.0.0", notes: [] }]).ok).toBe(false);
    expect(validateChangelog([{ version: "1.0.0", notes: ["two\nlines"] }]).ok).toBe(false);
    expect(validateChangelog([{ version: "1.0.0", notes: ["x".repeat(CHANGELOG_LIMITS.maxNoteLength + 1)] }]).ok).toBe(false);
    expect(validateChangelog([{ version: "1.0.0", notes: ["x"], html: "<b>" }]).ok).toBe(false);
  });
});

describe("the shared official-signer rules", () => {
  const pins = { key: "k0", account: "acc" };
  const succession = (old: string, next: string, account = "acc") => ({ old, new: next, account });

  it("follows successions to the first key, one account only", () => {
    expect(firstKeyOf([], "k0")).toEqual({ key: "k0", account: null });
    expect(firstKeyOf([succession("k0", "k1"), succession("k1", "k2")], "k2")).toEqual({ key: "k0", account: "acc" });
    // A step in another account stops the chain there.
    expect(firstKeyOf([succession("k0", "k1"), succession("k1", "k2", "other")], "k2")).toEqual({ key: "k1", account: "other" });
    // A key named as the successor of two keys has no clear owner.
    expect(firstKeyOf([succession("a", "k9"), succession("b", "k9")], "k9")).toEqual({ key: "k9", account: null });
  });

  it("trusts the pinned key and its successors in the pinned account, and nobody with empty pins or a revocation", () => {
    expect(isOfficialSigner({ key: "k0", account: null }, false, pins)).toBe(true);
    expect(isOfficialSigner({ key: "k0", account: "acc" }, false, pins)).toBe(true);
    expect(isOfficialSigner({ key: "k0", account: "other" }, false, pins)).toBe(false);
    expect(isOfficialSigner({ key: "k5", account: null }, false, pins)).toBe(false);
    expect(isOfficialSigner({ key: "k0", account: null }, true, pins)).toBe(false);
    expect(isOfficialSigner({ key: "", account: null }, false, { key: "", account: "" })).toBe(false);
  });
});

describe("Windows device names", () => {
  it("refuses device names, also with an extension, a superscript digit or as CONIN$ and CONOUT$", () => {
    for (const name of ["CON", "nul", "COM1.x", "NUL.a", "con.txt", "COM¹", "LPT².log", "CONIN$", "conout$", "CON .txt", "AUX."]) {
      expect(isWindowsDeviceName(name), name).toBe(true);
      expect(isFolderName(name), name).toBe(false);
    }
  });

  it("lets through names that only start like one", () => {
    for (const name of ["Console", "COM10", "nullify", "LPT", "conin", "my con.txt"]) {
      expect(isWindowsDeviceName(name), name).toBe(false);
      expect(isFolderName(name), name).toBe(true);
    }
  });
});
