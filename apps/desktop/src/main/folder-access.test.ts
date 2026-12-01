import { execSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { link, mkdir, mkdtemp, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FOLDER_ROOTS, folderKey, isConfirmedFolder, KEY_EXTENSIONS, type FolderAccess } from "@tavora/module-schema";
import { FOLDER_READ_BUDGET_BYTES, MAX_FOLDER_RANGE_BYTES, type FolderChange } from "@tavora/sdk/protocol";
import { FOLDER_ROOT_NAMES, folderView, KEY_EXTENSIONS as HOST_UI_KEY_EXTENSIONS } from "../shared/folder-keys";
import { chooseFolder, ChosenFolders, confirmFolders, findFolder, folderChoice, folderHost, folderRange, FolderWatch, guessInstall, holdsInstallFiles, insidePath, isLauncherRefused, isRefusedFolder, isRefusedInstall, kindOf, listFolder, MAX_FOLDER_LEVELS, readFolderFile, resetReadBudgets, revealTarget, serveFolderFile, spendReadBudget, type FolderPlaces } from "./folder-access";
import { steamFolderFinder } from "./steam-cloud";
import type { SteamDir } from "./steam-icons";

const replays: FolderAccess = { path: "Documents/Game", read: ["sc2replay"], names: ["lnk"] };

let root: string;
let places: FolderPlaces;
let game: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "tavora-folders-"));
  const home = path.join(root, "Users", "me");
  places = {
    roots: { Documents: path.join(home, "Documents"), "Saved Games": path.join(home, "Saved Games"), "AppData/LocalLow": path.join(home, "AppData", "LocalLow"), "AppData/Local": path.join(home, "AppData", "Local"), "AppData/Roaming": path.join(home, "AppData", "Roaming") },
    home,
    userData: path.join(home, "AppData", "Roaming", "Tavora"),
    known: [path.join(home, "Desktop"), path.join(home, "Downloads"), path.join(home, "OneDrive")],
    closed: [path.join(root, "ProgramData"), path.join(root, "Windows")],
  };
  game = path.join(places.roots.Documents, "Game");
  await mkdir(path.join(game, "Accounts", "1", "Replays"), { recursive: true });
  await writeFile(path.join(game, "Accounts", "1", "Replays", "Ladder.SC2Replay"), "replay");
  await writeFile(path.join(game, "Brain_844@2.lnk"), "C:\\Users\\someone\\Documents\\Game");
  await writeFile(path.join(game, "Variables.txt"), "secret");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("refused folders", () => {
  it("refuses drives, the user's folder and above, AppData and Tavora's data", () => {
    expect(isRefusedFolder(path.parse(root).root, places)).toBe(true);
    expect(isRefusedFolder(places.home, places)).toBe(true);
    expect(isRefusedFolder(path.dirname(places.home), places)).toBe(true);
    expect(isRefusedFolder(path.join(places.home, "AppData", "Local", "Discord"), places)).toBe(true);
    expect(isRefusedFolder(path.join(places.userData, "module-data"), places)).toBe(true);
    expect(isRefusedFolder(game, places)).toBe(false);
    expect(isRefusedFolder(path.join(places.home, "Downloads", "Saves"), places)).toBe(false);
  });

  it("refuses more than a manifest could name: the known folders themselves, dot-folders, other users, closed places, network paths", () => {
    expect(isRefusedFolder(places.roots.Documents, places)).toBe(true);
    expect(isRefusedFolder(places.roots["Saved Games"], places)).toBe(true);
    expect(isRefusedFolder(path.join(places.home, "Desktop"), places)).toBe(true);
    expect(isRefusedFolder(path.join(places.home, "OneDrive"), places)).toBe(true);
    expect(isRefusedFolder(path.join(places.home, ".ssh"), places)).toBe(true);
    expect(isRefusedFolder(path.join(places.home, ".docker", "contexts"), places)).toBe(true);
    expect(isRefusedFolder(path.join(path.dirname(places.home), "someone", "Documents", "Game"), places)).toBe(true);
    expect(isRefusedFolder(path.join(root, "ProgramData", "Game"), places)).toBe(true);
    if (process.platform === "win32") expect(isRefusedFolder("\\\\localhost\\c$\\Users\\me\\Documents\\Game", places)).toBe(true);
    expect(isRefusedFolder(path.join(places.home, "OneDrive", "Documents", "Game"), places)).toBe(false);
  });

  it("refuses Tavora's data folder and the folders holding it when it lives outside the user's folder", () => {
    const portable = { home: places.home, userData: path.join(root, "Portable", "Tavora", "data") };
    expect(isRefusedFolder(path.join(root, "Portable", "Tavora"), portable)).toBe(true);
    expect(isRefusedFolder(path.join(root, "Portable"), portable)).toBe(true);
    expect(isRefusedFolder(path.join(root, "Portable", "Tavora", "data", "grants"), portable)).toBe(true);
    expect(isRefusedFolder(path.join(root, "Portable", "Games"), portable)).toBe(false);
  });

  it("refuses Tavora's own save folders, anything in them and the folders holding them", () => {
    const tavora = path.join(places.roots.Documents, "Tavora");
    const copy = path.join(root, "Backups", "Copy");
    const own = { ...places, own: [tavora, path.join(places.home, "Pictures", "Tavora"), copy] };
    // Documents\Tavora holds exported key files and every module's saved files.
    expect(isRefusedFolder(tavora, own)).toBe(true);
    expect(isRefusedFolder(path.join(tavora, "Saves"), own)).toBe(true);
    expect(isRefusedFolder(path.join(places.home, "Pictures", "Tavora", "module"), own)).toBe(true);
    // One outside the user's folder, such as the cloud copy's, and the folder holding it.
    expect(isRefusedFolder(copy, own)).toBe(true);
    expect(isRefusedFolder(path.join(root, "Backups"), own)).toBe(true);
    // A game's folder next to them stays fine.
    expect(isRefusedFolder(game, own)).toBe(false);
    expect(isRefusedFolder(path.join(places.roots.Documents, "Tavora Game"), own)).toBe(false);
    expect(isRefusedFolder(path.join(root, "Games"), own)).toBe(false);
  });

  it("ignores a drive given as one of Tavora's own folders", () => {
    expect(isRefusedFolder(game, { ...places, own: [path.parse(root).root] })).toBe(false);
  });

  it("refuses Documents\\Tavora made after it was first looked at, behind a junction", async () => {
    // The real Documents is elsewhere, reached through a junction; Documents\Tavora isn't there yet.
    const real = path.join(root, "Elsewhere", "Documents");
    await mkdir(real, { recursive: true });
    const linked = path.join(root, "Linked");
    await symlink(path.join(root, "Elsewhere"), linked, "junction");
    const own = { ...places, own: [path.join(linked, "Documents", "Tavora")] };
    expect(isRefusedFolder(path.join(real, "Game"), own)).toBe(false);
    await mkdir(path.join(real, "Tavora"));
    expect(isRefusedFolder(realpathSync.native(path.join(linked, "Documents", "Tavora")), own)).toBe(true);
  });

  it("finds no folder for a manifest path into Documents\\Tavora, and refuses it when picked", async () => {
    const tavora = path.join(places.roots.Documents, "Tavora");
    await mkdir(tavora, { recursive: true });
    await writeFile(path.join(tavora, "publisher-key-1234abcd.pem"), "-----BEGIN PRIVATE KEY-----");
    const own = { ...places, own: [tavora] };
    const keys: FolderAccess = { path: "Documents/Tavora", read: ["pem"] };
    const chosen = new ChosenFolders(places.userData, "local", "local.game");
    expect(await findFolder(keys, chosen, own)).toBeNull();
    // Shown by the user for another manifest path: refused all the same.
    await chosen.set(replays.path, tavora);
    expect(await findFolder(replays, chosen, own)).toBeNull();
  });
});

describe("a folder the user picks by its 8.3 short name", () => {
  // The short-name refusal is for paths a module passes in; a folder the user chose is resolved to its long name.
  it.runIf(process.platform === "win32")("is read under its long name", async () => {
    const long = path.join(places.roots.Documents, "Long Game Folder");
    await mkdir(long, { recursive: true });
    const short = execSync(`cmd /c for %I in ("${long}") do @echo %~sI`, { encoding: "utf8" }).trim();
    // 8.3 names can be turned off for a drive; then there is nothing to check.
    if (short.toLowerCase() === long.toLowerCase() || !short.includes("~")) return;
    const chosen = new ChosenFolders(places.userData, "local", "local.game");
    await chosen.set(replays.path, short);
    expect(await findFolder(replays, chosen, places)).toBe(realpathSync.native(long));
  });
});

describe("AppData\\LocalLow", () => {
  const settings: FolderAccess = { path: "AppData/LocalLow/SadSocket/9Kings", read: ["json"] };
  const lowOf = (...names: string[]) => path.join(places.roots["AppData/LocalLow"], ...names);
  const chosen = () => new ChosenFolders(places.userData, "local", "local.game");

  it("is a root the host UI knows too", () => {
    expect(FOLDER_ROOT_NAMES).toEqual(FOLDER_ROOTS);
    expect(FOLDER_ROOT_NAMES.filter((name) => folderView(`${name}/1/2|sav|`)!.confirmed)).toEqual(FOLDER_ROOTS.filter((name) => isConfirmedFolder({ path: `${name}/1/2` })));
  });

  it("lists the same key file types as the manifest rules", () => {
    expect(HOST_UI_KEY_EXTENSIONS).toEqual(KEY_EXTENSIONS);
  });

  it("takes a game's folder in LocalLow, never LocalLow itself, a whole company, a system folder or the rest of AppData", () => {
    expect(isRefusedFolder(lowOf("SadSocket", "9Kings"), places)).toBe(false);
    expect(isRefusedFolder(lowOf("SadSocket", "9Kings", "Saves"), places)).toBe(false);
    expect(isRefusedFolder(lowOf(), places)).toBe(true);
    expect(isRefusedFolder(lowOf("SadSocket"), places)).toBe(true);
    for (const vendor of ["Microsoft", "microsoft", "Sun", "Oracle", "Adobe", "Google", "Mozilla", "Intel", "NVIDIA", "AMD", "Apple", "Apple Computer", "Temp", "webviewdata"]) {
      expect(isRefusedFolder(lowOf(vendor, "Anything"), places)).toBe(true);
    }
    expect(isRefusedFolder(path.join(places.home, "AppData"), places)).toBe(true);
    expect(isRefusedFolder(path.join(places.home, "AppData", "LocalLowish", "SadSocket", "9Kings"), places)).toBe(true);
  });

  it("finds, lists and reads a game's folder in LocalLow", async () => {
    await mkdir(lowOf("SadSocket", "9Kings"), { recursive: true });
    await writeFile(lowOf("SadSocket", "9Kings", "9KingsSettings.json"), "{}");
    expect(await findFolder(settings, chosen(), places)).toBe(realpathSync.native(lowOf("SadSocket", "9Kings")));
    const granted = folderHost({
      folders: () => [settings],
      allowed: () => new Set([folderKey(settings)]),
      chosen: chosen(),
      places: () => places,
      pick: async () => undefined,
      refused: vi.fn(),
      scope: "local/local.game",
    });
    expect((await granted.list(settings.path)).files.map((file) => file.path)).toEqual(["9KingsSettings.json"]);
    expect((await granted.read(settings.path, "9KingsSettings.json")).toString()).toBe("{}");
  });

  it("never reaches Local or Roaming through a junction in LocalLow, at the game or the company", async () => {
    const discord = path.join(places.home, "AppData", "Roaming", "discord", "Local Storage");
    const local = path.join(places.home, "AppData", "Local", "Google", "Chrome");
    await mkdir(discord, { recursive: true });
    await mkdir(local, { recursive: true });
    await writeFile(path.join(discord, "settings.json"), "{\"token\":\"secret\"}");
    await mkdir(lowOf("SadSocket"), { recursive: true });
    await symlink(discord, lowOf("SadSocket", "9Kings"), "junction");
    expect(await findFolder(settings, chosen(), places)).toBeNull();
    // The company folder itself a junction into Local.
    await symlink(path.dirname(local), lowOf("Evil"), "junction");
    expect(await findFolder({ path: "AppData/LocalLow/Evil/Chrome", read: ["json"] }, chosen(), places)).toBeNull();
    // Picked by the user: refused all the same, and the module is never told where it led.
    const refused = vi.fn();
    const granted = folderHost({
      folders: () => [settings],
      allowed: () => new Set([folderKey(settings)]),
      chosen: chosen(),
      places: () => places,
      pick: async () => lowOf("Evil", "Chrome"),
      refused,
      scope: "local/local.game",
    });
    expect(await granted.choose(settings.path)).toBe(false);
    expect(refused).toHaveBeenCalledOnce();
    await expect(granted.read(settings.path, "settings.json")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("never reaches Local through LocalLow when LocalLow itself is a junction there", async () => {
    const local = path.join(places.home, "AppData", "Local");
    await mkdir(path.join(local, "SadSocket", "9Kings"), { recursive: true });
    await symlink(local, lowOf(), "junction");
    expect(await findFolder(settings, chosen(), places)).toBeNull();
  });

  it("keeps the system folders shut when LocalLow lives elsewhere through a junction", async () => {
    const elsewhere = path.join(root, "D", "LocalLow");
    await mkdir(path.join(elsewhere, "SadSocket", "9Kings"), { recursive: true });
    await mkdir(path.join(elsewhere, "Microsoft", "CryptnetUrlCache"), { recursive: true });
    await mkdir(path.join(places.home, "AppData"), { recursive: true });
    await symlink(elsewhere, lowOf(), "junction");
    expect(await findFolder(settings, chosen(), places)).toBe(realpathSync.native(path.join(elsewhere, "SadSocket", "9Kings")));
    expect(isRefusedFolder(realpathSync.native(path.join(elsewhere, "Microsoft", "CryptnetUrlCache")), places)).toBe(true);
    expect(isRefusedFolder(realpathSync.native(path.join(elsewhere, "SadSocket")), places)).toBe(true);
  });

  it("refuses a game's folder that is a junction into a system folder in LocalLow", async () => {
    const crypt = lowOf("Microsoft", "CryptnetUrlCache");
    await mkdir(crypt, { recursive: true });
    await mkdir(lowOf("SadSocket"), { recursive: true });
    await symlink(crypt, lowOf("SadSocket", "9Kings"), "junction");
    expect(await findFolder(settings, chosen(), places)).toBeNull();
  });

  it("refuses a system folder in LocalLow even for an entry no manifest could hold, or when the user picks it", async () => {
    const crypt = lowOf("Microsoft", "CryptnetUrlCache");
    await mkdir(crypt, { recursive: true });
    expect(await findFolder({ path: "AppData/LocalLow/Microsoft/CryptnetUrlCache", read: ["dat"] }, chosen(), places)).toBeNull();
    await chosen().set(settings.path, crypt);
    expect(await findFolder(settings, chosen(), places)).toBeNull();
  });
});

describe("AppData\\Local and AppData\\Roaming", () => {
  const stardew: FolderAccess = { path: "AppData/Roaming/StardewValley", read: ["xml"], files: ["*"] };
  const pal: FolderAccess = { path: "AppData/Local/Pal/Saved", read: ["sav"] };
  const local = (...names: string[]) => path.join(places.roots["AppData/Local"], ...names);
  const roaming = (...names: string[]) => path.join(places.roots["AppData/Roaming"], ...names);
  const real = (folder: string) => realpathSync.native(folder);
  let chosen: ChosenFolders;
  let refused: ReturnType<typeof vi.fn<() => void>>;
  let starts: (string | undefined)[];

  beforeEach(async () => {
    chosen = new ChosenFolders(places.userData, "local", "local.game");
    refused = vi.fn<() => void>();
    starts = [];
    // As in host.ts: the closed places hold Local and Roaming themselves.
    places.closed = [...places.closed!, places.roots["AppData/Local"], places.roots["AppData/Roaming"]];
    await mkdir(roaming("StardewValley", "Saves", "Farm_123"), { recursive: true });
    await writeFile(roaming("StardewValley", "Saves", "Farm_123", "Farm_123"), "save");
    await writeFile(roaming("StardewValley", "prefs.xml"), "<x/>");
    await mkdir(local("Pal", "Saved"), { recursive: true });
    await writeFile(local("Pal", "Saved", "world.sav"), "world");
  });

  const picker = (...answers: (string | undefined)[]) => ({
    places: () => places,
    pick: async (start: string | undefined) => {
      starts.push(start);
      return answers.shift();
    },
    refused,
  });
  const host = (entry: FolderAccess, ...answers: (string | undefined)[]) =>
    folderHost({ folders: () => [entry], allowed: () => new Set([folderKey(entry)]), chosen, scope: "local/local.game", ...picker(...answers) });

  it("lets a game's own folder be one, and nothing else in AppData", async () => {
    for (const fine of [local("Pal"), local("Pal", "Saved"), roaming("StardewValley"), roaming("StardewValley", "Saves")]) expect(isRefusedFolder(fine, places), fine).toBe(false);
    const shut = [
      path.join(places.home, "AppData"), path.join(places.home, "AppData", "Other", "Game"), local(), roaming(), places.userData, path.join(places.userData, "modules"),
      roaming("StardewValley", ".git"), roaming(".minecraft"), local(".cache", "Game"),
      ...["Microsoft", "PACKAGES", "programs", "Temp", "Google", "Discord", "discord", "Steam", "Code", "1Password", "@tavora"].flatMap((name) => [local(name), roaming(name, "Game")]),
    ];
    for (const folder of shut) expect(isRefusedFolder(folder, places), folder).toBe(true);
    // Without knowing the roots, where they are in the user's folder counts.
    const { roots: _roots, ...bare } = places;
    expect(isRefusedFolder(roaming("Discord"), bare)).toBe(true);
    expect(isRefusedFolder(local(), bare)).toBe(true);
    expect(isRefusedFolder(path.dirname(places.userData), { ...places, userData: roaming("Maker", "Tavora") })).toBe(true);
    expect(isRefusedFolder(roaming("Maker"), { ...places, userData: roaming("Maker", "Tavora") })).toBe(true);
  });

  it("keeps a closed place shut that isn't one of them, also an app data folder elsewhere", () => {
    const elsewhere = path.join(root, "Other", "Roaming");
    expect(isRefusedFolder(path.join(elsewhere, "Game"), { ...places, closed: [elsewhere] })).toBe(true);
    // Moved there, with Windows saying so: the same rules as in the usual place.
    const moved = { ...places, roots: { ...places.roots, "AppData/Roaming": elsewhere }, closed: [elsewhere] };
    expect(isRefusedFolder(path.join(elsewhere, "Game"), moved)).toBe(false);
    expect(isRefusedFolder(path.join(elsewhere, "Discord"), moved)).toBe(true);
    expect(isRefusedFolder(elsewhere, moved)).toBe(true);
  });

  it("reads nothing until the user chose the folder, also with a grant", async () => {
    expect(await findFolder(stardew, chosen, places)).toBeNull();
    const granted = host(stardew);
    expect(await granted.state(stardew.path)).toEqual({ found: false, reason: "missing" });
    await expect(granted.list(stardew.path)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(granted.read(stardew.path, "prefs.xml")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await granted.watch(stardew.path, () => undefined)).toBeNull();
  });

  it("confirms each one in the folder dialog, opened at the folder the manifest names, and reads exactly that one", async () => {
    const picks = await confirmFolders([replays, stardew, pal], picker(roaming("StardewValley"), local("Pal", "Saved")));
    expect([...picks!]).toEqual([[stardew.path, real(roaming("StardewValley"))], [pal.path, real(local("Pal", "Saved"))]]);
    expect(starts).toEqual([real(roaming("StardewValley")), real(local("Pal", "Saved"))]);
    expect(refused).not.toHaveBeenCalled();
    for (const [folder, place] of picks!) await chosen.set(folder, place);
    const granted = host(stardew);
    expect((await granted.list(stardew.path)).files.map((file) => file.path).sort()).toEqual(["Saves/Farm_123/Farm_123", "prefs.xml"]);
    expect((await granted.read(stardew.path, "Saves/Farm_123/Farm_123")).toString()).toBe("save");
    // Only for this publisher and module.
    for (const other of [new ChosenFolders(places.userData, "0123456789abcdef0123456789abcdef", "local.game"), new ChosenFolders(places.userData, "local", "local.other")]) {
      expect(await findFolder(stardew, other, places)).toBeNull();
    }
  });

  it("gets nothing when the dialog is closed, without a message, and asks for no further folder", async () => {
    expect(await confirmFolders([stardew, pal], picker(undefined))).toBeNull();
    expect(starts).toHaveLength(1);
    expect(await confirmFolders([stardew, pal], picker(roaming("StardewValley"), undefined))).toBeNull();
    expect(refused).not.toHaveBeenCalled();
    expect(await confirmFolders([replays], picker())).toEqual(new Map());
  });

  it("takes only that folder, not one of its name elsewhere, and says when it can't", async () => {
    const copy = path.join(root, "D", "Games", "stardewvalley");
    await mkdir(copy, { recursive: true });
    await mkdir(roaming("Discord", "StardewValley"), { recursive: true });
    await mkdir(roaming("OtherGame", "StardewValley"), { recursive: true });
    await mkdir(local("StardewValley"), { recursive: true });
    const wrong = [copy, local("StardewValley"), roaming("OtherGame", "StardewValley"), roaming(), roaming("OtherGame"), roaming("Discord", "StardewValley"), local("Pal"), game, places.home];
    for (const pick of wrong) expect(await confirmFolders([stardew], picker(pick)), pick).toBeNull();
    expect(refused).toHaveBeenCalledTimes(wrong.length);
    // The module's own folders.choose follows the same rule.
    expect(await host(stardew, roaming("OtherGame")).choose(stardew.path)).toBe(false);
    expect(await findFolder(stardew, chosen, places)).toBeNull();
    expect(await host(stardew, roaming("StardewValley")).choose(stardew.path)).toBe(true);
    expect(starts.at(-1)).toBe(real(roaming("StardewValley")));
    expect(await findFolder(stardew, chosen, places)).toBe(real(roaming("StardewValley")));
  });

  it("takes the folder for a folder picked inside it, as the dialog opens in it", async () => {
    await mkdir(roaming("StardewValley", "Saves", "Farm_1"), { recursive: true });
    expect(await confirmFolders([stardew], picker(roaming("StardewValley", "Saves", "Farm_1")))).toEqual(new Map([[stardew.path, real(roaming("StardewValley"))]]));
    expect(await host(stardew, roaming("StardewValley", "Saves")).choose(stardew.path)).toBe(true);
    expect(await findFolder(stardew, chosen, places)).toBe(real(roaming("StardewValley")));
    // Chosen before or written into the file, a folder inside it still counts for nothing.
    await chosen.set(stardew.path, real(roaming("StardewValley", "Saves")));
    expect(await findFolder(stardew, chosen, places)).toBeNull();
    expect(refused).not.toHaveBeenCalled();
  });

  it("takes folders chosen in the folder step without opening the dialog again, while they are still the folder", async () => {
    const before = starts.length;
    const chosenNow = real(roaming("StardewValley"));
    expect(await confirmFolders([stardew], picker(undefined), new Map([[stardew.path, chosenNow]]))).toEqual(new Map([[stardew.path, chosenNow]]));
    expect(starts).toHaveLength(before);
    // One that is no longer the folder (here: one it may not read) opens the dialog as before.
    await mkdir(roaming("OtherGame"), { recursive: true });
    expect(await confirmFolders([stardew], picker(undefined), new Map([[stardew.path, real(roaming("OtherGame"))]]))).toBeNull();
    expect(starts).toHaveLength(before + 1);
  });

  it("says where each folder stands before the grant", async () => {
    expect(await folderChoice(stardew, chosen, places)).toBe("choose");
    expect(await folderChoice({ path: "AppData/Local/NotInstalled", read: ["sav"] }, chosen, places)).toBe("missing");
  });

  it("never takes another program's folder of the same last name, picked, behind a link above it or chosen before", async () => {
    await mkdir(local("Vault", "Saved"), { recursive: true });
    expect(await confirmFolders([pal], picker(local("Vault", "Saved")))).toBeNull();
    await chosen.set(pal.path, real(local("Vault", "Saved")));
    expect(await findFolder(pal, chosen, places)).toBeNull();
    await chosen.set(pal.path, null);
    // Behind a link to Vault's folder, the game's folder counts as not there: no dialog, nothing to read, and the rest
    // of the grant isn't held up. Choosing it later is refused.
    await rm(local("Pal"), { recursive: true });
    await symlink(local("Vault"), local("Pal"), "junction");
    const before = starts.length;
    expect(await confirmFolders([pal], picker(local("Pal", "Saved")))).toEqual(new Map([[pal.path, null]]));
    expect(starts).toHaveLength(before);
    expect(await host(pal, local("Pal", "Saved")).choose(pal.path)).toBe(false);
    expect(await findFolder(pal, chosen, places)).toBeNull();
    expect(refused).toHaveBeenCalledTimes(2);
    // A game's folder moved to another drive by a link above it is fine.
    await mkdir(path.join(root, "D", "Pal", "Saved"), { recursive: true });
    await rm(local("Pal"), { recursive: true });
    await symlink(path.join(root, "D", "Pal"), local("Pal"), "junction");
    expect((await confirmFolders([pal], picker(local("Pal", "Saved"))))?.get(pal.path)).toBe(real(path.join(root, "D", "Pal", "Saved")));
  });

  it("asks nothing when the game's folder isn't there: nothing is read until the user chooses it, and an earlier choice is forgotten", async () => {
    await rm(roaming("StardewValley"), { recursive: true });
    expect(await confirmFolders([stardew, pal], picker(local("Pal", "Saved")))).toEqual(new Map([[stardew.path, null], [pal.path, real(local("Pal", "Saved"))]]));
    expect(starts).toEqual([real(local("Pal", "Saved"))]);
    expect(await host(stardew).state(stardew.path)).toEqual({ found: false, reason: "missing" });
    // folders.choose starts at Roaming then, and takes the folder once it is there.
    expect(await host(stardew, undefined).choose(stardew.path)).toBe(false);
    expect(starts.at(-1)).toBe(places.roots["AppData/Roaming"]);
    await mkdir(roaming("StardewValley"));
    expect(await host(stardew).state(stardew.path)).toEqual({ found: false, reason: "missing" });
    expect(await host(stardew, roaming("StardewValley")).choose(stardew.path)).toBe(true);
    expect(await host(stardew).state(stardew.path)).toEqual({ found: true });
  });

  it("takes a game's folder that is a link, as the folder really there, but never a link into another program's", async () => {
    const moved = path.join(root, "D", "Saves");
    await mkdir(moved, { recursive: true });
    await rm(roaming("StardewValley"), { recursive: true });
    await symlink(moved, roaming("StardewValley"), "junction");
    expect((await confirmFolders([stardew], picker(roaming("StardewValley"))))?.get(stardew.path)).toBe(real(moved));
    for (const target of [local("Google", "Chrome"), roaming("Discord"), path.join(places.home, ".ssh"), path.join(places.userData, "modules"), roaming("OtherGame")]) {
      await mkdir(target, { recursive: true });
      await rm(roaming("StardewValley"), { recursive: true });
      await symlink(target, roaming("StardewValley"), "junction");
      // Not the game's folder: it counts as not there, so nothing is asked and nothing can be read there.
      expect(await confirmFolders([stardew], picker(roaming("StardewValley"))), target).toEqual(new Map([[stardew.path, null]]));
      expect(await findFolder(stardew, chosen, places), target).toBeNull();
    }
    expect(starts).toHaveLength(1);
    expect(refused).not.toHaveBeenCalled();
  });

  it("asks nothing for a game's folder that looks like a browser profile, and still grants the rest", async () => {
    // Electron and NW.js games keep a Local State file in their folder, as browsers do.
    await writeFile(roaming("StardewValley", "Local State"), "{}");
    expect(await confirmFolders([stardew, pal], picker(local("Pal", "Saved")))).toEqual(new Map([[stardew.path, null], [pal.path, real(local("Pal", "Saved"))]]));
    expect(starts).toEqual([real(local("Pal", "Saved"))]);
    expect(refused).not.toHaveBeenCalled();
    expect(await host(stardew).state(stardew.path)).toEqual({ found: false, reason: "missing" });
    await expect(host(stardew).read(stardew.path, "prefs.xml")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("stops reading when a link takes the chosen folder's place, also to another game's folder", async () => {
    await chosen.set(stardew.path, real(roaming("StardewValley")));
    expect(await findFolder(stardew, chosen, places)).toBe(real(roaming("StardewValley")));
    await mkdir(roaming("OtherGame"));
    await rm(roaming("StardewValley"), { recursive: true });
    await symlink(roaming("OtherGame"), roaming("StardewValley"), "junction");
    expect(await findFolder(stardew, chosen, places)).toBeNull();
  });

  it("stays out of reach for every other entry, by a link, a pick or an earlier choice", async () => {
    await symlink(roaming("StardewValley"), path.join(places.roots.Documents, "Linked"), "junction");
    await mkdir(path.join(places.roots["AppData/LocalLow"], "Studio"), { recursive: true });
    await symlink(local("Pal"), path.join(places.roots["AppData/LocalLow"], "Studio", "Game"), "junction");
    for (const entry of [{ path: "Documents/Linked", read: ["xml"] }, { path: "AppData/LocalLow/Studio/Game", read: ["sav"] }]) expect(await findFolder(entry, chosen, places), entry.path).toBeNull();
    expect(await host(replays, roaming("StardewValley")).choose(replays.path)).toBe(false);
    expect(refused).toHaveBeenCalledOnce();
    await chosen.set(replays.path, real(roaming("StardewValley")));
    expect(await findFolder(replays, chosen, places)).toBeNull();
  });

  it("refuses one that is a browser profile when it is chosen later, or was before", async () => {
    await writeFile(roaming("StardewValley", "Local State"), "{}");
    expect(await host(stardew, roaming("StardewValley")).choose(stardew.path)).toBe(false);
    expect(refused).toHaveBeenCalledOnce();
    await chosen.set(stardew.path, real(roaming("StardewValley")));
    expect(await findFolder(stardew, chosen, places)).toBeNull();
  });
});

describe("Steam's cloud saves", () => {
  const valheim: FolderAccess = { path: "Steam cloud/892970", read: ["fch"], files: ["*"] };
  const worlds: FolderAccess = { path: "Steam cloud/892970/worlds", read: ["fwl"] };
  const real = (folder: string) => realpathSync.native(folder);
  let steam: string;
  let chosen: ChosenFolders;
  let refused: ReturnType<typeof vi.fn<() => void>>;
  let starts: (string | undefined)[];

  const at = (account: string, ...names: string[]) => path.join(steam, "userdata", account, ...names);
  const remote = (account: string, ...names: string[]) => at(account, "892970", "remote", ...names);
  const picker = (...answers: (string | undefined)[]) => ({
    places: async () => places,
    pick: async (start: string | undefined) => {
      starts.push(start);
      return answers.shift();
    },
    refused,
  });
  const host = (entry: FolderAccess, ...answers: (string | undefined)[]) =>
    folderHost({ folders: () => [entry], allowed: () => new Set([folderKey(entry)]), chosen, scope: "local/local.game", ...picker(...answers) });

  beforeEach(async () => {
    steam = path.join(root, "Steam");
    chosen = new ChosenFolders(places.userData, "local", "local.game");
    refused = vi.fn<() => void>();
    starts = [];
    places.steam = steam;
    await mkdir(remote("111", "worlds"), { recursive: true });
    await writeFile(remote("111", "hero.fch"), "hero");
    await writeFile(remote("111", "notes"), "notes");
    await writeFile(remote("111", "worlds", "w.fwl"), "world");
    await writeFile(at("111", "892970", "remotecache.vdf"), "cache");
    // What else is there: the account's settings, Steam's own, screenshots, another game.
    for (const other of [["config"], ["7", "remote"], ["760", "remote"], ["1145350", "remote"]]) await mkdir(at("111", ...other), { recursive: true });
    await writeFile(at("111", "config", "localconfig"), "secret");
    // Folders that are no account.
    for (const name of ["0", "anonymous", "ac"]) await mkdir(remote(name), { recursive: true });
  });

  it("finds the game's folder in the one account that has it, and reads it only once the user chose it", async () => {
    await mkdir(at("222", "1145350", "remote"), { recursive: true });
    const granted = host(valheim);
    expect(await granted.state(valheim.path)).toEqual({ found: false, reason: "missing" });
    await expect(granted.list(valheim.path)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(granted.read(valheim.path, "hero.fch")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(await granted.watch(valheim.path, () => undefined)).toBeNull();
    const picks = await confirmFolders([valheim, worlds], picker(remote("111"), remote("111", "worlds")));
    expect(starts).toEqual([real(remote("111")), real(remote("111", "worlds"))]);
    expect([...picks!]).toEqual([[valheim.path, real(remote("111"))], [worlds.path, real(remote("111", "worlds"))]]);
    expect(refused).not.toHaveBeenCalled();
    for (const [folder, place] of picks!) await chosen.set(folder, place);
    const listing = await granted.list(valheim.path);
    expect(listing.files.map((file) => file.path).sort()).toEqual(["hero.fch", "notes"]);
    expect((await granted.read(valheim.path, "hero.fch")).toString()).toBe("hero");
    expect((await host(worlds).list(worlds.path)).files.map((file) => file.path)).toEqual(["w.fwl"]);
    // Nothing the module gets says which account it is.
    // (Timestamps are left out: a number like 1796111899619 would match "111" by chance.)
    const seen = JSON.stringify([listing, await granted.state(valheim.path)], (key, value) => (key === "modifiedAt" ? undefined : value));
    expect(seen).not.toMatch(/111|userdata|Steam/);
  });

  it("grants nothing when the dialog is closed, without a message", async () => {
    expect(await confirmFolders([valheim], picker(undefined))).toBeNull();
    expect(starts).toHaveLength(1);
    expect(refused).not.toHaveBeenCalled();
    expect(await findFolder(valheim, chosen, places)).toBeNull();
  });

  it("takes exactly that folder: nothing above or below it, in another place, or of another app id", async () => {
    const copy = path.join(root, "D", "892970", "remote");
    await mkdir(copy, { recursive: true });
    const wrong = [
      steam, path.join(steam, "userdata"), at("111"), at("111", "config"), at("111", "892970"), at("111", "7", "remote"), at("111", "760", "remote"), at("111", "1145350", "remote"),
      remote("0"), remote("anonymous"), remote("ac"), copy, game, places.home,
    ];
    for (const pick of wrong) {
      expect(await confirmFolders([valheim], picker(pick)), pick).toBeNull();
      expect(await host(valheim, pick).choose(valheim.path), pick).toBe(false);
      // Nor one chosen before, or written into the file.
      await chosen.set(valheim.path, real(pick));
      expect(await findFolder(valheim, chosen, places), pick).toBeNull();
      await chosen.set(valheim.path, null);
    }
    expect(refused).toHaveBeenCalledTimes(2 * wrong.length);
    expect(await confirmFolders([worlds], picker(remote("111")))).toBeNull();
  });

  it("takes the game's folder for one picked inside it, such as worlds", async () => {
    expect(await confirmFolders([valheim], picker(remote("111", "worlds")))).toEqual(new Map([[valheim.path, real(remote("111"))]]));
    expect(await host(valheim, remote("111", "worlds")).choose(valheim.path)).toBe(true);
    expect(await findFolder(valheim, chosen, places)).toBe(real(remote("111")));
    expect(refused).not.toHaveBeenCalled();
  });

  it("never takes Steam's own app ids, also for an entry no manifest could hold", async () => {
    for (const app of ["7", "760"]) {
      const entry: FolderAccess = { path: `Steam cloud/${app}`, files: ["*"] };
      await chosen.set(entry.path, real(at("111", app, "remote")));
      expect(await findFolder(entry, chosen, places), app).toBeNull();
      expect(await host(entry, at("111", app, "remote")).choose(entry.path), app).toBe(false);
    }
  });

  it("opens at the account that used the game last when several have it, and takes either", async () => {
    await mkdir(remote("222"), { recursive: true });
    await writeFile(at("222", "892970", "remotecache.vdf"), "cache");
    const now = Date.now() / 1000;
    await utimes(at("111", "892970", "remotecache.vdf"), now, now - 1000);
    await utimes(at("222", "892970", "remotecache.vdf"), now, now);
    expect((await confirmFolders([valheim], picker(remote("111"))))?.get(valheim.path)).toBe(real(remote("111")));
    await utimes(at("111", "892970", "remotecache.vdf"), now, now + 1000);
    expect((await confirmFolders([valheim], picker(remote("222"))))?.get(valheim.path)).toBe(real(remote("222")));
    expect(starts).toEqual([real(remote("222")), real(remote("111"))]);
    // The choice stays, whoever plays next, until the user changes it.
    await chosen.set(valheim.path, real(remote("222")));
    expect(await findFolder(valheim, chosen, places)).toBe(real(remote("222")));
    expect(await host(valheim, remote("111")).choose(valheim.path)).toBe(true);
    expect(starts.at(-1)).toBe(real(remote("222")));
    expect(await findFolder(valheim, chosen, places)).toBe(real(remote("111")));
  });

  it("ends a watch at the next change once the user chose another account, and tells nothing of the old one", { timeout: 15_000 }, async () => {
    await mkdir(remote("222"), { recursive: true });
    await chosen.set(valheim.path, real(remote("111")));
    const changes: FolderChange[] = [];
    const granted = host(valheim, remote("222"));
    const watcher = (await granted.watch(valheim.path, (change) => changes.push(change)))!;
    try {
      await writeFile(remote("111", "first.fch"), "x");
      await vi.waitFor(() => expect(changes.flatMap((change) => change.changed).map((file) => file.path)).toContain("first.fch"), { timeout: 5000 });
      expect(await granted.choose(valheim.path)).toBe(true);
      await writeFile(remote("111", "second.fch"), "x");
      await vi.waitFor(() => expect(watcher.watching).toBe(false), { timeout: 5000 });
      expect(JSON.stringify(changes)).not.toContain("second");
      expect((await granted.list(valheim.path)).files).toEqual([]);
    } finally {
      watcher.close();
    }
  });

  it("never shares a listing of the account chosen before", async () => {
    await mkdir(remote("222"), { recursive: true });
    await writeFile(remote("222", "other.fch"), "x");
    await chosen.set(valheim.path, real(remote("111")));
    const granted = host(valheim);
    const before = granted.list(valheim.path);
    await chosen.set(valheim.path, real(remote("222")));
    const after = granted.list(valheim.path);
    expect((await after).files.map((file) => file.path)).toEqual(["other.fch"]);
    await before;
  });

  it("says missing without Steam or the folder: nothing to choose, so no dialog, and an earlier choice is forgotten", async () => {
    const without: (() => Promise<unknown>)[] = [
      async () => (places.steam = null),
      async () => (places.steam = path.join(root, "Gone")),
      async () => {
        places.steam = steam;
        await rm(at("111", "892970"), { recursive: true });
      },
    ];
    for (const change of without) {
      await change();
      expect(await confirmFolders([valheim], picker(remote("111")))).toEqual(new Map([[valheim.path, null]]));
      expect(await host(valheim).state(valheim.path)).toEqual({ found: false, reason: "missing" });
      await expect(host(valheim).list(valheim.path)).rejects.toMatchObject({ code: "BAD_REQUEST", message: "Can't find this folder. Show Tavora where it is." });
    }
    expect(starts).toEqual([]);
    // Nothing is read once the folder comes, until the user chooses it.
    await mkdir(remote("111"), { recursive: true });
    expect(await findFolder(valheim, chosen, places)).toBeNull();
    expect(await host(valheim, remote("111")).choose(valheim.path)).toBe(true);
    expect(await host(valheim).state(valheim.path)).toEqual({ found: true });
    // Steam gone again: the choice counts for nothing.
    expect(await findFolder(valheim, chosen, { ...places, steam: null })).toBeNull();
  });

  it("asks for the other folders when Steam's isn't there, and grants nothing when one of them isn't confirmed", async () => {
    const roaming: FolderAccess = { path: "AppData/Roaming/Game", read: ["sav"] };
    const folder = path.join(places.roots["AppData/Roaming"], "Game");
    await mkdir(folder, { recursive: true });
    places.steam = null;
    expect(await confirmFolders([valheim, roaming], picker(folder))).toEqual(new Map([[valheim.path, null], [roaming.path, real(folder)]]));
    expect(await confirmFolders([valheim, roaming], picker(undefined))).toBeNull();
  });

  it("never follows a link out, at the account, the game, remote or below it, also to another account", async () => {
    const outside = path.join(root, "Outside");
    await mkdir(path.join(outside, "892970", "remote", "worlds"), { recursive: true });
    await mkdir(path.join(outside, "remote", "worlds"), { recursive: true });
    await mkdir(path.join(outside, "worlds"), { recursive: true });
    await mkdir(remote("222", "worlds"), { recursive: true });
    await chosen.set(worlds.path, real(remote("111", "worlds")));
    expect(await findFolder(worlds, chosen, places)).toBe(real(remote("111", "worlds")));
    const links: [string, string][] = [
      [at("111"), outside], [at("111", "892970"), path.join(outside)], [remote("111"), outside], [remote("111", "worlds"), path.join(outside, "worlds")],
      [remote("111"), at("111", "config")], [at("111"), at("222")], [remote("111"), remote("222")],
    ];
    const kept = path.join(root, "Kept");
    for (const [place, target] of links) {
      const picked = path.join(steam, "userdata", "111", "892970", "remote", "worlds");
      await rename(place, kept);
      await symlink(target.startsWith(place) ? path.join(kept, path.relative(place, target)) : target, place, "junction");
      expect(await findFolder(worlds, chosen, places), `${place} -> ${target}`).toBeNull();
      // Offered in the dialog, it is never the link: only the other account's real folder.
      starts = [];
      const answer = await confirmFolders([worlds], picker(picked));
      expect(starts, `${place} -> ${target}`).toEqual([real(remote("222", "worlds"))]);
      // What a link to the other account's folder picks is that folder itself, which the user may choose.
      expect(answer?.get(worlds.path) ?? null, `${place} -> ${target}`).toBe(target === at("222") || target === remote("222") ? real(remote("222", "worlds")) : null);
      await rm(place);
      await rename(kept, place);
    }
    // Below the folder, links are left out as anywhere.
    await writeFile(path.join(outside, "stolen.fch"), "x");
    await symlink(outside, remote("111", "linked"), "junction");
    await chosen.set(valheim.path, real(remote("111")));
    expect((await host(valheim).list(valheim.path)).files.map((file) => file.path).sort()).toEqual(["hero.fch", "notes"]);
    await expect(host(valheim).read(valheim.path, "linked/stolen.fch")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    for (const up of ["../remotecache.vdf", "..\\remotecache.vdf", "../../config/localconfig"]) await expect(host(valheim).read(valheim.path, up)).rejects.toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("works when Steam's folder or its userdata is a link to another drive", async () => {
    const moved = path.join(root, "D", "userdata");
    await mkdir(path.dirname(moved), { recursive: true });
    await rename(path.join(steam, "userdata"), moved);
    const linked = path.join(root, "LinkedSteam");
    await mkdir(linked);
    await symlink(moved, path.join(linked, "userdata"), "junction");
    places.steam = linked;
    const folder = path.join(moved, "111", "892970", "remote");
    expect((await confirmFolders([valheim], picker(path.join(linked, "userdata", "111", "892970", "remote"))))?.get(valheim.path)).toBe(real(folder));
    expect(starts).toEqual([real(folder)]);
  });

  it("is out of reach for every other entry, with the folders holding it, by a link, a pick or an earlier choice", async () => {
    await symlink(remote("111"), path.join(places.roots.Documents, "Linked"), "junction");
    expect(await findFolder({ path: "Documents/Linked", read: ["fch"] }, chosen, places)).toBeNull();
    const roaming: FolderAccess = { path: "AppData/Roaming/remote", read: ["fch"] };
    for (const entry of [replays, roaming]) {
      for (const pick of [remote("111"), at("111", "760", "remote"), at("111"), path.join(steam, "userdata"), steam]) {
        expect(await host(entry, pick).choose(entry.path), pick).toBe(false);
        await chosen.set(entry.path, real(pick));
        expect(await findFolder(entry, chosen, places), pick).toBeNull();
      }
      await chosen.set(entry.path, null);
    }
    // A game installed in Steam's folder stays fine.
    const installed = path.join(steam, "steamapps", "common", "Game");
    await mkdir(installed, { recursive: true });
    expect(await host(replays, installed).choose(replays.path)).toBe(true);
  });

  it("keeps the userdata of a Steam folder found before shut when a lookup finds another, as an old copy or Steam moved", async () => {
    // Steam's real folder was found first; then a lookup (the registry busy) found an old copy in Program Files.
    const old = path.join(root, "Program Files (x86)", "Steam");
    await mkdir(path.join(old, "userdata"), { recursive: true });
    const moved = { ...places, steam: old, steamSeen: [steam, old] };
    const other = (...answers: (string | undefined)[]) =>
      folderHost({ folders: () => [replays], allowed: () => new Set([folderKey(replays)]), chosen, scope: "local/local.game", ...picker(...answers), places: async () => moved });
    for (const pick of [at("111", "config"), remote("111"), path.join(steam, "userdata"), steam]) {
      expect(await other(pick).choose(replays.path), pick).toBe(false);
      await chosen.set(replays.path, real(pick));
      expect(await findFolder(replays, chosen, moved), pick).toBeNull();
    }
    // Without the folders seen before, the real one's userdata would be open to it.
    expect(await findFolder(replays, chosen, { ...moved, steamSeen: [old] })).toBe(real(steam));
  });

  it("is where a file picker can start, without a grant: the chosen account's, else the one that used the game last", async () => {
    const near = (entry: FolderAccess, inside?: string) =>
      folderHost({ folders: () => [valheim, worlds], allowed: () => new Set(), chosen, scope: "local/local.game", ...picker() }).pickerStart({ folder: entry.path, ...(inside ? { path: inside } : {}) })();
    expect(await near(valheim)).toBe(real(remote("111")));
    expect(await near(valheim, "worlds")).toBe(real(remote("111", "worlds")));
    expect(await near(worlds)).toBe(real(remote("111", "worlds")));
    await mkdir(remote("222"), { recursive: true });
    await writeFile(at("222", "892970", "remotecache.vdf"), "cache");
    const now = Math.floor(Date.now() / 1000);
    const synced = (account: string, when: number) => utimes(at(account, "892970", "remotecache.vdf"), when, when);
    await synced("111", now - 10);
    await synced("222", now);
    expect(await near(valheim)).toBe(real(remote("222")));
    // Both at the same time: nothing says which one.
    await synced("111", now);
    expect(await near(valheim)).toBeUndefined();
    // Only one of them has this folder.
    expect(await near(worlds)).toBe(real(remote("111", "worlds")));
    await chosen.set(valheim.path, real(remote("111")));
    expect(await near(valheim)).toBe(real(remote("111")));
    // The chosen one gone, it isn't another account's.
    await rename(remote("111"), at("111", "892970", "gone"));
    expect(await near(valheim)).toBeUndefined();
    await chosen.set(valheim.path, null);
    expect(await near(valheim)).toBe(real(remote("222")));
    places.steam = null;
    expect(await near(valheim)).toBeUndefined();
    expect(starts).toEqual([]);
    expect(refused).not.toHaveBeenCalled();
  });

  it("stays out of AppData, Tavora's data and dot-folders, wherever Steam says it is", async () => {
    for (const place of [path.join(places.roots["AppData/Local"], "Studio"), path.join(places.home, ".steam"), path.join(places.userData, "Steam"), path.join(root, "Windows")]) {
      const folder = path.join(place, "userdata", "111", "892970", "remote");
      await mkdir(folder, { recursive: true });
      const there = { ...places, steam: place, closed: [...places.closed!, places.roots["AppData/Local"]] };
      await chosen.set(valheim.path, real(folder));
      expect(await findFolder(valheim, chosen, there), place).toBeNull();
      // Nor is it offered: there is nothing to choose.
      expect(await confirmFolders([valheim], { ...picker(folder), places: async () => there }), place).toEqual(new Map([[valheim.path, null]]));
    }
    await mkdir(remote("111", ".git"));
    await writeFile(remote("111", ".git", "a.fch"), "x");
    await writeFile(remote("111", "credentials"), "x");
    await writeFile(remote("111", ".env.fch"), "x");
    await chosen.set(valheim.path, real(remote("111")));
    expect((await host(valheim).list(valheim.path)).files.map((file) => file.path).sort()).toEqual(["hero.fch", "notes"]);
  });
});

describe("finding Steam's folder", () => {
  it("asks again after five minutes, or one when there was none, and keeps what it found when a later lookup fails", async () => {
    vi.useFakeTimers();
    try {
      const answers: (string | null | Error)[] = [null, "C:\\Steam", null, new Error("busy"), "D:\\Steam"];
      const find = vi.fn(async () => {
        const answer = answers.shift()!;
        if (answer instanceof Error) throw answer;
        return answer === null ? null : { dir: answer, guessed: false };
      });
      const ask = steamFolderFinder(find);
      const now = async () => (await ask()).current;
      expect(await Promise.all([now(), now()])).toEqual([null, null]);
      expect(find).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(60_000);
      expect(await now()).toBe("C:\\Steam");
      vi.advanceTimersByTime(5 * 60_000 - 1);
      expect(await now()).toBe("C:\\Steam");
      expect(find).toHaveBeenCalledTimes(2);
      vi.advanceTimersByTime(1);
      expect(await now()).toBe("C:\\Steam");
      vi.advanceTimersByTime(60_000);
      expect(await now()).toBe("C:\\Steam");
      vi.advanceTimersByTime(60_000);
      // Another one found: the one before still counts as seen, so its userdata stays shut.
      expect(await ask()).toEqual({ current: "D:\\Steam", seen: ["C:\\Steam", "D:\\Steam"] });
      expect(find).toHaveBeenCalledTimes(5);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks again after a minute when it only guessed, and never takes a guess over what the registry named", async () => {
    vi.useFakeTimers();
    try {
      const guess = { dir: "C:\\Old\\Steam", guessed: true };
      const real = { dir: "D:\\Steam", guessed: false };
      const answers: SteamDir[] = [guess, real, guess, real];
      const find = vi.fn(async () => answers.shift()!);
      const ask = steamFolderFinder(find);
      // The registry was busy: an old copy in Program Files counts only for a minute, then Steam's real folder is seen.
      expect(await ask()).toEqual({ current: guess.dir, seen: [guess.dir] });
      vi.advanceTimersByTime(60_000 - 1);
      expect(await ask()).toEqual({ current: guess.dir, seen: [guess.dir] });
      expect(find).toHaveBeenCalledTimes(1);
      vi.advanceTimersByTime(1);
      expect(await ask()).toEqual({ current: real.dir, seen: [guess.dir, real.dir] });
      vi.advanceTimersByTime(5 * 60_000 - 1);
      await ask();
      expect(find).toHaveBeenCalledTimes(2);
      // Busy again later: the real one stays, and is asked for again after a minute.
      vi.advanceTimersByTime(1);
      expect(await ask()).toEqual({ current: real.dir, seen: [guess.dir, real.dir] });
      expect(find).toHaveBeenCalledTimes(3);
      vi.advanceTimersByTime(60_000);
      expect((await ask()).current).toBe(real.dir);
      expect(find).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("takes another guess while there is nothing better", async () => {
    vi.useFakeTimers();
    try {
      const answers: SteamDir[] = [{ dir: "C:\\A\\Steam", guessed: true }, { dir: "C:\\B\\Steam", guessed: true }];
      const ask = steamFolderFinder(async () => answers.shift()!);
      await ask();
      vi.advanceTimersByTime(60_000);
      expect(await ask()).toEqual({ current: "C:\\B\\Steam", seen: ["C:\\A\\Steam", "C:\\B\\Steam"] });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("browser profiles", () => {
  const leveldb = ["EBWebView", "Default", "Local Storage", "leveldb"];
  const tokens: FolderAccess = { path: "Documents/Game", read: ["ldb", "log", "json"] };
  const chosen = () => new ChosenFolders(places.userData, "local", "local.game");

  it("finds no folder that is a browser profile or lies in one, under any root", async () => {
    // A WebView2 profile: the EBWebView folder holds Local State.
    const profile = path.join(places.roots.Documents, "Launcher", "EBWebView");
    await mkdir(path.join(profile, "Default", "Local Storage", "leveldb"), { recursive: true });
    await writeFile(path.join(profile, "Local State"), "{}");
    await writeFile(path.join(profile, "Default", "Local Storage", "leveldb", "000003.ldb"), "token");
    expect(await findFolder({ path: "Documents/Launcher/EBWebView", read: ["ldb"] }, chosen(), places)).toBeNull();
    expect(await findFolder({ path: "Documents/Launcher/EBWebView/Default", read: ["ldb"] }, chosen(), places)).toBeNull();
    // Named like a profile's folder, without Local State.
    await mkdir(path.join(places.roots.Documents, "Game2", "user data", "Default"), { recursive: true });
    expect(await findFolder({ path: "Documents/Game2/user data/Default", read: ["ldb"] }, chosen(), places)).toBeNull();
    // A folder holding Local State, whatever it is called.
    await writeFile(path.join(game, "Local State"), "{}");
    expect(await findFolder(tokens, chosen(), places)).toBeNull();
  });

  it("refuses a picked folder that is a browser profile", async () => {
    const profile = path.join(root, "D", "Browser", "User Data");
    await mkdir(profile, { recursive: true });
    const refused = vi.fn();
    const granted = folderHost({
      folders: () => [tokens],
      allowed: () => new Set([folderKey(tokens)]),
      chosen: chosen(),
      places: () => places,
      pick: async () => profile,
      refused,
      scope: "local/local.game",
    });
    expect(await granted.choose(tokens.path)).toBe(false);
    expect(refused).toHaveBeenCalledOnce();
  });

  it("lists a game's own files but nothing in a profile inside it, and reads none of those", async () => {
    await mkdir(path.join(game, ...leveldb), { recursive: true });
    await writeFile(path.join(game, ...leveldb, "x.ldb"), "token");
    await writeFile(path.join(game, "EBWebView", "Local State"), "{}");
    // A profile folder by another name, known by its Local State.
    await mkdir(path.join(game, "Web", "Default"), { recursive: true });
    await writeFile(path.join(game, "Web", "Local State"), "{}");
    await writeFile(path.join(game, "Web", "Default", "y.ldb"), "token");
    // Folders named like a profile's, anywhere below.
    for (const name of ["local storage", "Session Storage", "IndexedDB", "Network", "Cookies"]) {
      await mkdir(path.join(game, "Data", name), { recursive: true });
      await writeFile(path.join(game, "Data", name, "z.ldb"), "token");
    }
    await writeFile(path.join(game, "save.ldb"), "save");
    await writeFile(path.join(game, "Data", "settings.json"), "{}");
    const paths = (await listFolder(game, tokens)).files.map((file) => file.path).sort();
    expect(paths).toEqual(["Data/settings.json", "save.ldb"]);
    for (const hidden of [[...leveldb, "x.ldb"].join("/"), "Web/Default/y.ldb", "Data/Cookies/z.ldb", "Data/indexeddb/z.ldb"]) {
      await expect(readFolderFile(game, tokens, hidden, "test")).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await revealTarget(game, tokens, hidden)).toBeNull();
    }
    expect((await readFolderFile(game, tokens, "save.ldb", "test")).toString()).toBe("save");
  });

  it("never tells about changes in a profile inside the folder", { timeout: 10_000 }, async () => {
    await mkdir(path.join(game, ...leveldb), { recursive: true });
    const changes: FolderChange[] = [];
    const watcher = new FolderWatch("Documents/Game", game, tokens, (change) => changes.push(change));
    if (!watcher.watching) return;
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await writeFile(path.join(game, ...leveldb, "x.ldb"), "token");
      await writeFile(path.join(game, "save.ldb"), "save");
      await vi.waitFor(() => expect(changes.flatMap((change) => change.changed.map((file) => file.path))).toContain("save.ldb"), { timeout: 5000 });
      await new Promise((resolve) => setTimeout(resolve, 600));
      const told = changes.flatMap((change) => [...change.changed.map((file) => file.path), ...change.removed]);
      expect(told.some((item) => item.includes("EBWebView"))).toBe(false);
    } finally {
      watcher.close();
    }
  });

  // Only Windows sees Game and game as one folder.
  it.runIf(process.platform === "win32")("keeps watching the folder once only its case changed", { timeout: 15_000 }, async () => {
    const granted = folderHost({
      folders: () => [tokens],
      allowed: () => new Set([folderKey(tokens)]),
      chosen: chosen(),
      places: () => places,
      pick: async () => undefined,
      refused: vi.fn(),
      scope: "local/local.game",
    });
    const changes: FolderChange[] = [];
    const watcher = (await granted.watch(tokens.path, (change) => changes.push(change)))!;
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await writeFile(path.join(game, "first.json"), "{}");
      await vi.waitFor(() => expect(changes.flatMap((change) => change.changed).map((file) => file.path)).toContain("first.json"), { timeout: 5000 });
      const lower = path.join(path.dirname(game), "game");
      await rename(game, lower);
      expect(await findFolder(tokens, chosen(), places)).toBe(realpathSync.native(lower));
      await writeFile(path.join(lower, "second.json"), "{}");
      await vi.waitFor(() => expect(changes.flatMap((change) => change.changed).map((file) => file.path)).toContain("second.json"), { timeout: 5000 });
      expect(watcher.watching).toBe(true);
    } finally {
      watcher.close();
    }
  });
});

describe("files by pattern", () => {
  const valheim: FolderAccess = { path: "Documents/Game", names: ["old"], files: ["cacheMinimap*", "player.log"] };
  const any: FolderAccess = { path: "Documents/Game", files: ["*"] };
  const secrets = ["Cookies", "Login Data", "credentials", "_netrc", "id_rsa", "id_ed25519", "ssh_host_rsa_key", ".env", ".netrc"];

  beforeEach(async () => {
    for (const dir of [["worlds", "Midgard"], [".git"], ["cef"], ["EBWebView"]]) await mkdir(path.join(game, ...dir), { recursive: true });
    for (const name of ["cacheMinimapBiome", "cacheMinimapHEIGHT", "cacheminimap", "cacheMinimapMask.old", "otherCache"]) await writeFile(path.join(game, "worlds", "Midgard", name), name);
    for (const file of [".git/config", ".git/cacheMinimapX", "EBWebView/cacheMinimapY", "player.log", "H\u00f6hle", ...secrets.map((name) => `cef/${name}`)]) await writeFile(path.join(game, ...file.split("/")), "x");
  });

  it("lists and reads what a pattern matches: only files without an extension, at any depth", async () => {
    const files = (await listFolder(game, valheim)).files.map(({ path, readable }) => `${path} ${readable}`).sort();
    expect(files).toEqual(["player.log true", "worlds/Midgard/cacheMinimapBiome true", "worlds/Midgard/cacheMinimapHEIGHT true", "worlds/Midgard/cacheMinimapMask.old false", "worlds/Midgard/cacheminimap true"].sort());
    expect((await readFolderFile(game, valheim, "worlds/Midgard/cacheMinimapBiome", "test")).toString()).toBe("cacheMinimapBiome");
    expect(await revealTarget(realpathSync.native(game), valheim, "worlds/Midgard/cacheMinimapBiome")).toMatchObject({ kind: "file" });
    for (const file of ["worlds/Midgard/otherCache", "worlds/Midgard/cacheMinimapMask.old", ".git/cacheMinimapX"]) {
      await expect(readFolderFile(game, valheim, file, "test"), file).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    }
    await expect(readFolderFile(game, valheim, "EBWebView/cacheMinimapY", "test")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("takes every file without an extension with * alone, but never a secret, a dot file, a dot-folder or a profile", async () => {
    const files = (await listFolder(game, any)).files.map((file) => file.path).sort();
    expect(files).toEqual(["H\u00f6hle", "worlds/Midgard/cacheMinimapBiome", "worlds/Midgard/cacheMinimapHEIGHT", "worlds/Midgard/cacheminimap", "worlds/Midgard/otherCache"].sort());
    for (const file of [".git/config", "player.log", ...secrets.map((name) => `cef/${name}`)]) {
      await expect(readFolderFile(game, any, file, "test"), file).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      await expect(revealTarget(game, any, file), file).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    }
    await expect(readFolderFile(game, any, "worlds/../H\u00f6hle", "test")).rejects.toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("never leads out through a link, a hard link or a Windows short name", async (context) => {
    const outside = path.join(root, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "secretfile"), "outside");
    await symlink(outside, path.join(game, "Linked"), "junction");
    expect((await listFolder(game, any)).files.some((file) => file.path.includes("secretfile"))).toBe(false);
    await expect(readFolderFile(game, any, "Linked/secretfile", "test")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // `CREDEN~1` has no dot and is no secret's name, but stands for one.
    await expect(readFolderFile(game, any, "cef/CREDEN~1", "test")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    try {
      await link(path.join(outside, "secretfile"), path.join(game, "hardlinked"));
    } catch {
      context.skip("this drive has no hard links");
    }
    await expect(readFolderFile(game, any, "hardlinked", "test")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("tells about changes to what it matches, and asks for a new listing when one or a folder goes", { timeout: 20_000 }, async () => {
    const changes: FolderChange[] = [];
    const watcher = new FolderWatch("Documents/Game", realpathSync.native(game), any, (change) => changes.push(change));
    if (!watcher.watching) return;
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      for (const file of ["cef/Cookies", "cef/credentials", ".git/config"]) await writeFile(path.join(game, ...file.split("/")), "changed");
      await writeFile(path.join(game, "worlds", "Midgard", "otherCache"), "changed");
      await vi.waitFor(() => expect(changes.flatMap((change) => change.changed.map((file) => file.path))).toContain("worlds/Midgard/otherCache"), { timeout: 5000 });
      expect(JSON.stringify(changes)).not.toMatch(/Cookies|credentials|\.git/);
      changes.length = 0;
      await rename(path.join(game, "worlds", "Midgard"), path.join(root, "moved-out"));
      await vi.waitFor(() => expect(changes.some((change) => change.rescan)).toBe(true), { timeout: 5000 });
      expect(changes.flatMap((change) => change.removed)).toEqual([]);
    } finally {
      watcher.close();
    }
  });
});

describe("dot-folders", () => {
  const json: FolderAccess = { path: "Documents/Game", read: ["json"], names: ["log"], files: ["config"] };
  const hidden = [[".git", "x.json"], [".git", "x.log"], [".git", "config"], ["Saves", ".data", "deep", "y.json"], [".v1.0", "z.json"]];

  beforeEach(async () => {
    for (const parts of [...hidden, ["Saves", "y.json"], ["v1.0", "z.json"], [".settings.json"]]) {
      await mkdir(path.join(game, ...parts.slice(0, -1)), { recursive: true });
      await writeFile(path.join(game, ...parts), "before");
    }
  });

  it("shows nothing in one, by extension or by name: not listed, read or shown in Explorer", async () => {
    const base = realpathSync.native(game);
    // A dot further in is no dot-folder. A dot file doesn't show either.
    expect((await listFolder(base, json)).files.map((file) => file.path).sort()).toEqual(["Saves/y.json", "v1.0/z.json"]);
    for (const file of [...hidden.map((parts) => parts.join("/")), ".git/missing.json", ".nowhere/x.json"]) {
      expect(kindOf(file.split("/"), json), file).toBeNull();
      await expect(readFolderFile(base, json, file, "test"), file).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      await expect(revealTarget(base, json, file), file).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    }
    expect((await readFolderFile(base, json, "Saves/y.json", "test")).toString()).toBe("before");
  });

  it("can't be reached through a link or a Windows short name", async () => {
    const base = realpathSync.native(game);
    await symlink(path.join(game, ".git"), path.join(game, "plain"), "junction");
    expect((await listFolder(base, json)).files.some((file) => file.path.startsWith("plain"))).toBe(false);
    for (const file of ["plain/x.json", "GIT~1/x.json"]) await expect(readFolderFile(base, json, file, "test"), file).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("refuses a folder that is one or lies in one, also when picked or behind a link, but not below the user's own places", async () => {
    for (const inside of [path.join(game, ".git"), path.join(game, ".git", "hooks"), path.join(places.home, "Desktop", ".x", "Game"), path.join(places.home, "Games", ".x"), path.join(root, "D", ".games", "Game")]) {
      expect(isRefusedFolder(inside, places), inside).toBe(true);
    }
    expect(isRefusedFolder(path.join(root, "D", "My.Game", "v1.0"), places)).toBe(false);
    // Documents, or the whole user's folder, moved into a dot-folder.
    const moved = path.join(root, "D", ".data", "Documents");
    const redirected = { ...places, roots: { ...places.roots, Documents: moved } };
    expect(isRefusedFolder(path.join(moved, "Game"), redirected)).toBe(false);
    expect(isRefusedFolder(path.join(moved, "Game", ".git"), redirected)).toBe(true);
    expect(isRefusedFolder(path.join(root, "D", ".data", "Other"), redirected)).toBe(true);
    const home = path.join(root, ".users", "me");
    expect(isRefusedFolder(path.join(home, "Games", "Game"), { home, userData: path.join(home, "AppData", "Roaming", "Tavora") })).toBe(false);

    const chosen = new ChosenFolders(places.userData, "local", "local.game");
    const refused = vi.fn();
    const host = folderHost({
      folders: () => [json],
      allowed: () => new Set([folderKey(json)]),
      chosen,
      places: () => places,
      pick: async () => path.join(game, ".git"),
      refused,
      scope: "local/local.game",
    });
    expect(await host.choose(json.path)).toBe(false);
    expect(refused).toHaveBeenCalledOnce();
    // One picked before this rule, and a manifest's folder that is a link into one.
    await chosen.set(json.path, path.join(game, ".git"));
    expect(await host.state(json.path)).toEqual({ found: false, reason: "missing" });
    await expect(host.read(json.path, "x.json")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await symlink(path.join(game, ".git"), path.join(places.roots.Documents, "Linked"), "junction");
    expect(await findFolder({ path: "Documents/Linked", read: ["json"] }, new ChosenFolders(places.userData, "local", "local.other"), places)).toBeNull();
  });

  it("tells nothing about changes in one, or about one that comes or goes", { timeout: 15_000 }, async () => {
    const changes: FolderChange[] = [];
    const watcher = new FolderWatch("Documents/Game", realpathSync.native(game), json, (change) => changes.push(change));
    if (!watcher.watching) return;
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      for (const parts of hidden) await writeFile(path.join(game, ...parts), "after it");
      await writeFile(path.join(game, ".git", "HEAD"), "new");
      await writeFile(path.join(game, ".git", "new.json"), "new");
      await rm(path.join(game, ".git", "x.json"));
      await mkdir(path.join(game, ".cache"));
      await rename(path.join(game, ".cache"), path.join(root, "moved-out"));
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      expect(changes).toEqual([]);
      await writeFile(path.join(game, "Saves", "y.json"), "after it");
      await vi.waitFor(() => expect(changes.flatMap((change) => change.changed.map((file) => file.path))).toContain("Saves/y.json"), { timeout: 5000 });
      expect(changes.some((change) => change.rescan)).toBe(false);
      expect(JSON.stringify(changes)).not.toMatch(/\.git|\.data|\.v1|\.cache/);
    } finally {
      watcher.close();
    }
  });
});

describe("names that often hold a secret", () => {
  it("never shows one by its extension either, readable or by name", async () => {
    const entry: FolderAccess = { path: "Documents/Game", read: ["local", "json"], names: ["pub", "lnk"] };
    for (const name of [".env.local", ".npmrc.json", ".hidden.lnk", "ssh_host_rsa_key.pub"]) {
      await writeFile(path.join(game, name), "secret");
      expect(kindOf([name], entry), name).toBeNull();
      await expect(readFolderFile(game, entry, name, "x"), name).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      await expect(revealTarget(game, entry, name), name).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    }
    await writeFile(path.join(game, "save.json"), "{}");
    expect((await listFolder(game, entry)).files.map((file) => file.path).sort()).toEqual(["Brain_844@2.lnk", "save.json"]);
  });
});

describe("key files", () => {
  it("never reads a key or certificate file, even when the manifest asks to: it is only a name", async () => {
    await writeFile(path.join(game, "publisher-key-1234abcd.pem"), "-----BEGIN PRIVATE KEY-----");
    const keys: FolderAccess = { path: "Documents/Game", read: ["pem", "key", "pfx", "txt"] };
    const listing = await listFolder(game, keys);
    expect(listing.files.find((file) => file.path === "publisher-key-1234abcd.pem")?.readable).toBe(false);
    expect(listing.files.find((file) => file.path === "Variables.txt")?.readable).toBe(true);
    await expect(readFolderFile(game, keys, "publisher-key-1234abcd.pem", "test")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });
});

describe("files by exact name", () => {
  const named: FolderAccess = { path: "Documents/Game", read: ["fch"], names: ["log"], files: ["cacheMinimapMask", "player.log"] };
  const world = ["worlds_local", "Midgard"];
  const mask = [...world, "cacheMinimapMask"].join("/");

  beforeEach(async () => {
    await mkdir(path.join(game, ...world), { recursive: true });
    await writeFile(path.join(game, ...world, "cacheMinimapMask"), "mask");
    await writeFile(path.join(game, ...world, "cacheMinimapMask2"), "other");
    await writeFile(path.join(game, ...world, "cacheMinimapMask.old"), "old");
    await writeFile(path.join(game, ...world, "cacheMinimapBiome"), "not named");
    await writeFile(path.join(game, "player.log"), "log");
    await writeFile(path.join(game, "other.log"), "log");
  });

  it("goes by the whole name in any case, before the extension", () => {
    for (const name of ["cacheMinimapMask", "CACHEMINIMAPMASK", "player.log", "Player.LOG"]) expect(kindOf([name], named), name).toBe("read");
    expect(kindOf(["other.log"], named)).toBe("name");
    expect(kindOf(["a.fch"], named)).toBe("read");
    for (const name of ["cacheMinimapMas", "cacheMinimapMask2", "cacheMinimapMask.old", "cacheMinimapMask.", "cacheMinimapMask ", "cacheMinimapMas\u212a", "cacheMinimapMask:stream", "player", "log", ""]) {
      expect(kindOf([name], named), JSON.stringify(name)).toBeNull();
    }
  });

  it("never takes a path for a name", () => {
    for (const name of ["a/cacheMinimapMask", "a\\cacheMinimapMask", "../cacheMinimapMask", "cacheMinimapMask/", "cacheMinimapMask/x"]) expect(kindOf([name], named), name).toBeNull();
    // Not even for an entry no manifest could hold.
    const paths: FolderAccess = { path: "Documents/Game", files: ["../secret", "a/b", "a\\b", ".."] };
    for (const name of paths.files!) expect(kindOf([name], paths), name).toBeNull();
  });

  it("never reads a key file or shortcut by its name, even for an entry no manifest could hold", async () => {
    const keys: FolderAccess = { path: "Documents/Game", names: ["lnk"], files: ["id.pem", "ID.KEY", ".ppk", "Brain_844.lnk"] };
    for (const name of ["id.pem", "id.key", ".ppk"]) expect(kindOf([name], keys), name).toBeNull();
    expect(kindOf(["Brain_844.lnk"], keys)).toBe("name");
    await writeFile(path.join(game, "id.pem"), "-----BEGIN PRIVATE KEY-----");
    await expect(readFolderFile(game, keys, "id.pem", "test")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("lists them as readable at any depth, and reads them", async () => {
    await writeFile(path.join(game, "CACHEMINIMAPMASK"), "top");
    const files = (await listFolder(game, named)).files.map(({ path, readable }) => ({ path, readable }));
    expect(files.sort((a, b) => a.path.localeCompare(b.path))).toEqual(
      [
        { path: "CACHEMINIMAPMASK", readable: true },
        { path: "other.log", readable: false },
        { path: "player.log", readable: true },
        { path: mask, readable: true },
      ].sort((a, b) => a.path.localeCompare(b.path)),
    );
    expect((await readFolderFile(game, named, mask, "test")).toString()).toBe("mask");
    expect((await readFolderFile(game, named, "player.log", "test")).toString()).toBe("log");
    await expect(readFolderFile(game, named, "other.log", "test")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(readFolderFile(game, named, [...world, "cacheMinimapBiome"].join("/"), "test")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await revealTarget(realpathSync.native(game), named, mask)).toEqual({ path: realpathSync.native(path.join(game, ...world, "cacheMinimapMask")), kind: "file" });
  });

  it("only goes as deep as any listing, and only for files", async () => {
    const deep = path.join(game, ...Array.from({ length: MAX_FOLDER_LEVELS }, (_, i) => `d${i}`));
    await mkdir(path.join(deep, "too"), { recursive: true });
    await writeFile(path.join(deep, "cacheMinimapMask"), "x");
    await writeFile(path.join(deep, "too", "cacheMinimapMask"), "x");
    // A folder with the name is a folder like any other.
    await mkdir(path.join(game, "cacheMinimapMask"));
    await writeFile(path.join(game, "cacheMinimapMask", "inside.fch"), "x");
    const paths = (await listFolder(game, named)).files.map((file) => file.path);
    expect(paths.filter((item) => item.startsWith("d0/"))).toEqual([expect.stringMatching(/d7\/cacheMinimapMask$/)]);
    expect(paths).not.toContain("cacheMinimapMask");
    expect(paths).toContain("cacheMinimapMask/inside.fch");
    await expect(readFolderFile(game, named, "cacheMinimapMask", "test")).rejects.toMatchObject({ code: expect.stringMatching(/^(BAD_REQUEST|INVALID_PARAMS)$/) as string });
  });

  it("never leads out of the folder or tells where it is", async (context) => {
    const outside = path.join(root, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "cacheMinimapMask"), "outside");
    await symlink(outside, path.join(game, "Linked"), "junction");
    expect(JSON.stringify(await listFolder(game, named))).not.toContain("Linked");
    const failed = await readFolderFile(game, named, "Linked/cacheMinimapMask", "test").catch((error: unknown) => error as Error);
    expect(failed).toMatchObject({ code: "BAD_REQUEST" });
    expect(String((failed as Error).message)).not.toContain(root);
    for (const bad of ["../outside/cacheMinimapMask", "..\\outside\\cacheMinimapMask", "C:/cacheMinimapMask", "/cacheMinimapMask", "cacheMinimapMask:stream", "cacheMinimapMask.", "cacheMinimapMask "]) {
      await expect(readFolderFile(game, named, bad, "test"), bad).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    }
    // A file link by that name, to a file outside or to one inside the module may not see.
    await mkdir(path.join(game, "links"));
    try {
      await symlink(path.join(outside, "cacheMinimapMask"), path.join(game, "links", "cacheMinimapMask"), "file");
      await symlink(path.join(game, "Variables.txt"), path.join(game, "links", "player.log"), "file");
    } catch {
      context.skip("this account can't make a link to a file");
    }
    expect((await listFolder(game, named)).files.some((file) => file.path.startsWith("links/"))).toBe(false);
    for (const file of ["links/cacheMinimapMask", "links/player.log"]) await expect(readFolderFile(game, named, file, "test")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("doesn't read one that is a hard link", async (context) => {
    const outside = path.join(root, "outside-mask");
    await writeFile(outside, "outside");
    await mkdir(path.join(game, "hard"));
    try {
      await link(outside, path.join(game, "hard", "cacheMinimapMask"));
    } catch {
      context.skip("this drive has no hard links");
    }
    await expect(readFolderFile(game, named, "hard/cacheMinimapMask", "test")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("shows none in a browser profile", async () => {
    const history: FolderAccess = { path: "Documents/Game", files: ["History"] };
    await mkdir(path.join(game, "Web", "Default"), { recursive: true });
    await writeFile(path.join(game, "Web", "Local State"), "{}");
    await writeFile(path.join(game, "Web", "Default", "History"), "secret");
    await mkdir(path.join(game, "EBWebView"));
    await writeFile(path.join(game, "EBWebView", "History"), "secret");
    expect((await listFolder(game, history)).files).toEqual([]);
    for (const file of ["Web/Default/History", "EBWebView/History"]) {
      await expect(readFolderFile(game, history, file, "test"), file).rejects.toMatchObject({ code: "BAD_REQUEST" });
      expect(await revealTarget(game, history, file), file).toBeNull();
    }
  });

  it("never reads dot files, sign-ins or SSH keys, also where nothing looks like a profile", async () => {
    const secrets: FolderAccess = { path: "Documents/Game", files: ["Cookies", "Cookies-journal", "Login Data", "Web Data", "Current Session", "credentials", "_netrc", ".env", "id_rsa", "id_ed25519", "ssh_host_rsa_key", "ssh_host_rsa_key.pub"] };
    // A browser inside a game can keep its files in a plain cache folder.
    await mkdir(path.join(game, "cef_cache"));
    for (const name of secrets.files!) {
      await writeFile(path.join(game, "cef_cache", name), "secret");
      expect(kindOf([name], secrets), name).toBeNull();
      await expect(readFolderFile(game, secrets, `cef_cache/${name}`, "test"), name).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    }
    expect((await listFolder(game, secrets)).files).toEqual([]);
  });

  it("never matches config or credentials in repo/.git under a Documents grant", async () => {
    // Both names as a module could ask for them; `credentials` is one no manifest can hold.
    const repos: FolderAccess = { path: "Documents/Game", files: ["config", "credentials"] };
    const base = realpathSync.native(game);
    for (const dir of [["repo", ".git"], ["repo", ".git", "modules", "sub"], [".aws"], ["repo"]]) {
      await mkdir(path.join(game, ...dir), { recursive: true });
      for (const name of repos.files!) await writeFile(path.join(game, ...dir, name), "token");
    }
    expect((await listFolder(base, repos)).files.map((file) => file.path)).toEqual(["repo/config"]);
    expect((await readFolderFile(base, repos, "repo/config", "test")).toString()).toBe("token");
    for (const hidden of ["repo/.git/config", "repo/.git/credentials", "repo/.git/modules/sub/config", ".aws/credentials", ".aws/config", "repo/credentials", "repo/.git/missing/config"]) {
      await expect(readFolderFile(base, repos, hidden, "test"), hidden).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      await expect(revealTarget(base, repos, hidden), hidden).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    }
  });

  it("needs a grant for exactly these names", async () => {
    const host = (allowed: FolderAccess) =>
      folderHost({
        folders: () => [named],
        allowed: () => new Set([folderKey(allowed)]),
        chosen: new ChosenFolders(places.userData, "local", "local.game"),
        places: () => places,
        pick: async () => undefined,
        refused: vi.fn(),
        scope: "local/local.game",
      });
    expect((await host(named).read("Documents/Game", mask)).toString()).toBe("mask");
    const { files: _files, ...before } = named;
    for (const other of [before, { ...named, files: ["player.log"] }, { ...named, files: [...named.files!, "another"] }]) {
      await expect(host(other).read("Documents/Game", mask)).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      await expect(host(other).list("Documents/Game")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    }
  });
});

describe("listing", () => {
  it("lists only the extensions the manifest names, subfolders too, case aside", async () => {
    const { files, truncated } = await listFolder(game, replays);
    expect(truncated).toBe(false);
    expect(files.map(({ path, readable }) => ({ path, readable })).sort((a, b) => a.path.localeCompare(b.path))).toEqual([
      { path: "Accounts/1/Replays/Ladder.SC2Replay", readable: true },
      { path: "Brain_844@2.lnk", readable: false },
    ]);
    expect(files.find((file) => file.readable)?.size).toBe(6);
  });

  it(`goes ${MAX_FOLDER_LEVELS} folders deep and no deeper`, async () => {
    const deep = path.join(game, ...Array.from({ length: MAX_FOLDER_LEVELS }, (_, i) => `d${i}`));
    await mkdir(path.join(deep, "too"), { recursive: true });
    await writeFile(path.join(deep, "last.SC2Replay"), "x");
    await writeFile(path.join(deep, "too", "deeper.SC2Replay"), "x");
    const paths = (await listFolder(game, replays)).files.map((file) => file.path);
    expect(paths.some((item) => item.endsWith("/last.SC2Replay"))).toBe(true);
    expect(paths.some((item) => item.endsWith("deeper.SC2Replay"))).toBe(false);
  });

  it("never follows a link or junction out of the folder", async () => {
    const outside = path.join(root, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "Stolen.SC2Replay"), "x");
    await symlink(outside, path.join(game, "Linked"), "junction");
    const paths = (await listFolder(game, replays)).files.map((file) => file.path);
    expect(paths.some((item) => item.includes("Stolen"))).toBe(false);
    // The same answer as a file that isn't there, so a link can't tell what lies behind it.
    await expect(readFolderFile(game, replays, "Linked/Stolen.SC2Replay", "test")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("names", () => {
  it("lists and reads files with long names", async () => {
    const long = `${"Ladder game on a map with a very long name, ".repeat(3)}.SC2Replay`;
    await writeFile(path.join(game, long), "long");
    expect((await listFolder(game, replays)).files.map((file) => file.path)).toContain(long);
    expect((await readFolderFile(game, replays, long, "test")).toString()).toBe("long");
  });

  it("never reads another file through a Windows short name", async () => {
    if (process.platform !== "win32") return;
    const secret = path.join(game, "passwords.txtbackup");
    await writeFile(secret, "secret");
    let short = "";
    try {
      const line = execSync(`for %I in ("${secret}") do @echo %~sI`, { encoding: "utf8", shell: "cmd.exe" });
      short = path.basename(line.trim());
    } catch {
      return;
    }
    // Short names are off on this drive: nothing to try.
    if (!short || short.toLowerCase() === "passwords.txtbackup") return;
    const text = { path: "Documents/Game", read: ["txt"] };
    await expect(readFolderFile(game, text, short, "test")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(readFolderFile(game, text, "missing.txt", "test")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("hard links", () => {
  it("doesn't read a file that has another name somewhere else", async () => {
    const outside = path.join(root, "outside.SC2Replay");
    await writeFile(outside, "outside");
    try {
      await link(outside, path.join(game, "hl.SC2Replay"));
    } catch {
      return;
    }
    await expect(readFolderFile(game, replays, "hl.SC2Replay", "test")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});

describe("reading", () => {
  it("reads a file of a read extension", async () => {
    expect((await readFolderFile(game, replays, "Accounts/1/Replays/Ladder.SC2Replay", "test")).toString()).toBe("replay");
  });

  it("refuses names-only files, other kinds and paths that leave the folder", async () => {
    await expect(readFolderFile(game, replays, "Brain_844@2.lnk", "test")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(readFolderFile(game, replays, "Variables.txt", "test")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    for (const bad of ["../Other/x.SC2Replay", "..\\x.SC2Replay", "C:/x.SC2Replay", "/x.SC2Replay", "a//x.SC2Replay", "", "x.SC2Replay\u0000"]) {
      await expect(readFolderFile(game, replays, bad, "test")).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    }
    expect(insidePath("Accounts/1/x.SC2Replay")).toEqual(["Accounts", "1", "x.SC2Replay"]);
  });
});

describe("the module's folders", () => {
  const host = (allowed: string[], pick?: string, refused = vi.fn()) =>
    folderHost({
      folders: () => [replays],
      allowed: () => new Set(allowed),
      chosen: new ChosenFolders(places.userData, "local", "local.game"),
      places: () => places,
      pick: async () => pick,
      refused,
      scope: "local/local.game",
    });

  it("answers nothing for a folder the user did not allow, or one the manifest doesn't name", async () => {
    await expect(host([]).list("Documents/Game")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(host([folderKey(replays)]).list("Documents/Other")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await host([]).state("Documents/Game")).toEqual({ found: false, reason: "not-granted" });
    // A grant for other extensions than the manifest asks for now is no grant.
    expect(await host([folderKey({ ...replays, read: ["txt"] })]).state("Documents/Game")).toEqual({ found: false, reason: "not-granted" });
  });

  it("finds the folder where the manifest says, or where the user showed it", async () => {
    const granted = host([folderKey(replays)]);
    expect(await granted.state("Documents/Game")).toEqual({ found: true });
    await rm(game, { recursive: true });
    expect(await granted.state("Documents/Game")).toEqual({ found: false, reason: "missing" });
    const moved = path.join(root, "D", "Games", "Game");
    expect(await host([folderKey(replays)], places.roots.Documents).choose("Documents/Game")).toBe(false);
    await mkdir(moved, { recursive: true });
    await writeFile(path.join(moved, "Moved.SC2Replay"), "x");
    expect(await host([folderKey(replays)], moved).choose("Documents/Game")).toBe(true);
    expect((await granted.list("Documents/Game")).files.map((file) => file.path)).toEqual(["Moved.SC2Replay"]);
  });

  it("lists a folder once at a time, giving calls made meanwhile the same answer", async () => {
    const granted = host([folderKey(replays)]);
    const [a, b] = await Promise.all([granted.list("Documents/Game"), granted.list("Documents/Game")]);
    expect(a).toEqual(b);
    expect(a.files).toHaveLength(2);
  });

  it("won't take a folder no module may read, and says so", async () => {
    const refused = vi.fn();
    expect(await host([folderKey(replays)], places.home, refused).choose("Documents/Game")).toBe(false);
    expect(refused).toHaveBeenCalledOnce();
    expect(await findFolder(replays, new ChosenFolders(places.userData, "local", "local.game"), places)).toBe(game);
  });

  describe("where a file picker starts (files.pickReadOnly's near.folder)", () => {
    const roaming: FolderAccess = { path: "AppData/Roaming/Game", read: ["sav"] };
    const start = (entry: FolderAccess, inside?: string) =>
      folderHost({
        folders: () => [replays, roaming],
        // Never granted: it only chooses where the dialog opens.
        allowed: () => new Set(),
        chosen: new ChosenFolders(places.userData, "local", "local.game"),
        places: () => places,
        pick: async () => expect.fail("no folder dialog"),
        refused: () => expect.fail("no message"),
        scope: "local/local.game",
      }).pickerStart({ folder: entry.path, ...(inside === undefined ? {} : { path: inside }) });
    const choose = (entry: FolderAccess, place: string) => new ChosenFolders(places.userData, "local", "local.game").set(entry.path, realpathSync.native(place));

    it("is where the manifest says or the user chose, without a grant, and folders inside it", async () => {
      expect(await start(replays)()).toBe(realpathSync.native(game));
      expect(await start(replays, "Accounts/1/Replays")()).toBe(realpathSync.native(path.join(game, "Accounts", "1", "Replays")));
      // One the user would confirm too, as its dialog would open there.
      const folder = path.join(places.roots["AppData/Roaming"], "Game");
      expect(await start(roaming)()).toBeUndefined();
      await mkdir(folder, { recursive: true });
      expect(await start(roaming)()).toBe(realpathSync.native(folder));
      const moved = path.join(root, "D", "Game");
      await mkdir(path.join(moved, "Saves"), { recursive: true });
      await choose(replays, moved);
      expect(await start(replays, "Saves")()).toBe(realpathSync.native(path.join(moved, "Saves")));
      expect(await start(replays, "Accounts")()).toBeUndefined();
    });

    it("says nothing when it isn't there: not the folder, one inside it, or the one chosen", async () => {
      expect(await start(replays, "Other")()).toBeUndefined();
      expect(await start(replays, "Accounts/1/Replays/Ladder.SC2Replay")()).toBeUndefined();
      const moved = path.join(root, "D", "Game");
      await mkdir(moved, { recursive: true });
      await choose(replays, moved);
      await rm(moved, { recursive: true });
      expect(await start(replays)()).toBeUndefined();
      await rm(game, { recursive: true });
      expect(await start(replays)()).toBeUndefined();
    });

    it("never is a folder the entry may not read, a browser profile or behind a link inside it", async () => {
      const outside = path.join(root, "Outside");
      await mkdir(path.join(outside, "in"), { recursive: true });
      await symlink(outside, path.join(game, "linked"), "junction");
      expect(await start(replays, "linked")()).toBeUndefined();
      expect(await start(replays, "linked/in")()).toBeUndefined();
      await mkdir(path.join(game, "cache", "Local Storage"), { recursive: true });
      expect(await start(replays, "cache")()).toBe(realpathSync.native(path.join(game, "cache")));
      expect(await start(replays, "cache/Local Storage")()).toBeUndefined();
      await writeFile(path.join(game, "cache", "Local State"), "{}");
      expect(await start(replays, "cache")()).toBeUndefined();
      for (const place of [places.home, places.roots.Documents]) {
        await choose(replays, place);
        expect(await start(replays)(), place).toBeUndefined();
      }
      // A link into another program's folder, where the manifest names the game's.
      const discord = path.join(places.roots["AppData/Roaming"], "discord");
      await mkdir(discord, { recursive: true });
      await symlink(discord, path.join(places.roots["AppData/Roaming"], "Game"), "junction");
      expect(await start(roaming)()).toBeUndefined();
    });

    it("refuses a folder the manifest doesn't list, and a path that isn't inside it, without looking at the PC", async () => {
      const looked = vi.fn(() => places);
      const host = folderHost({ folders: () => [replays], allowed: () => new Set(), chosen: new ChosenFolders(places.userData, "local", "local.game"), places: looked, pick: async () => undefined, refused: () => undefined, scope: "x" });
      for (const folder of ["Documents/Other", "documents/game", "Documents/Game/Accounts", "Documents", "", game]) {
        expect(() => host.pickerStart({ folder }), folder).toThrow(expect.objectContaining({ code: "BAD_REQUEST" }));
      }
      for (const inside of ["", "..", "../Other", "Accounts/..", "Accounts//1", "/Accounts", "Accounts/", "Accounts\\1", ".git", "Accounts/.git", "C:", "C:/Windows", "//server/share"]) {
        expect(() => host.pickerStart({ folder: replays.path, path: inside }), inside).toThrow(expect.objectContaining({ code: "INVALID_PARAMS" }));
      }
      host.pickerStart({ folder: replays.path });
      expect(looked).not.toHaveBeenCalled();
      // Nor does it fail when the places can't be told.
      looked.mockImplementation(() => {
        throw new Error("busy");
      });
      expect(await host.pickerStart({ folder: replays.path })()).toBeUndefined();
    });
  });

  it("serves a read over HTTP only as POST with a folder and path", async () => {
    const granted = host([folderKey(replays)]);
    const post = (body: string) => new Request("tavora-module://local.game/_folders/read", { method: "POST", body });
    const ok = await serveFolderFile(post(JSON.stringify({ folder: "Documents/Game", path: "Accounts/1/Replays/Ladder.SC2Replay" })), granted);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("replay");
    expect((await serveFolderFile(new Request("tavora-module://local.game/_folders/read"), granted)).status).toBe(405);
    expect((await serveFolderFile(post("not json"), granted)).status).toBe(400);
    expect((await serveFolderFile(post(JSON.stringify({ folder: "Documents/Game", path: "x".repeat(9000) })), granted)).status).toBe(400);
    expect((await serveFolderFile(post(JSON.stringify({ folder: "Documents/Game", path: "Brain_844@2.lnk" })), granted)).status).toBe(403);
    expect((await serveFolderFile(post(JSON.stringify({ folder: "Documents/Game", path: "x.SC2Replay" })), host([]))).status).toBe(403);
  });
});

describe("showing a file in its folder", () => {
  const real = (...parts: string[]) => realpathSync.native(path.join(game, ...parts));

  it("shows a file of a read or a names extension, as it really is", async () => {
    expect(await revealTarget(realpathSync.native(game), replays, "Accounts/1/Replays/Ladder.SC2Replay")).toEqual({ path: real("Accounts", "1", "Replays", "Ladder.SC2Replay"), kind: "file" });
    expect(await revealTarget(realpathSync.native(game), replays, "Brain_844@2.lnk")).toEqual({ path: real("Brain_844@2.lnk"), kind: "file" });
  });

  // Windows paths don't care about case; the real name is shown, not the case the module wrote.
  it.skipIf(process.platform !== "win32")("shows the file's real name when the module wrote another case", async () => {
    expect(await revealTarget(realpathSync.native(game), replays, "accounts/1/replays/LADDER.sc2replay")).toEqual({ path: real("Accounts", "1", "Replays", "Ladder.SC2Replay"), kind: "file" });
  });

  it("shows nothing for a kind the listing leaves out", async () => {
    await expect(revealTarget(game, replays, "Variables.txt")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(revealTarget(game, replays, "Accounts")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("refuses paths that can't be inside the folder", async () => {
    const bad = [
      "../Other/x.SC2Replay", "..\\x.SC2Replay", "Accounts/../../x.SC2Replay", "C:/x.SC2Replay", "C:x.SC2Replay", "/x.SC2Replay", "\\\\server\\share\\x.SC2Replay",
      "a//x.SC2Replay", "", "x.SC2Replay\u0000", "Ladder.SC2Replay:stream", "Ladder.SC2Replay::$DATA", "Ladder.SC2Replay.", "Ladder.SC2Replay ", "CON/x.SC2Replay", "x".repeat(2700), 42, null, undefined,
    ];
    for (const item of bad) await expect(revealTarget(game, replays, item), String(item)).rejects.toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("shows the folder a file was in when it is gone, the granted folder for one at the top", async () => {
    expect(await revealTarget(realpathSync.native(game), replays, "Accounts/1/Replays/Gone.SC2Replay")).toEqual({ path: real("Accounts", "1", "Replays"), kind: "folder" });
    expect(await revealTarget(realpathSync.native(game), replays, "Gone.SC2Replay")).toEqual({ path: realpathSync.native(game), kind: "folder" });
  });

  it("answers null, not an error, when even its folder is gone, so the answer doesn't tell which subfolders exist", async () => {
    const base = realpathSync.native(game);
    expect(await revealTarget(base, replays, "Nowhere/Gone.SC2Replay")).toBeNull();
    expect(await revealTarget(base, replays, "Accounts/9/Replays/Gone.SC2Replay")).toBeNull();
    // A subfolder that is there shows it, one that is not shows nothing: neither is an error.
    expect(await revealTarget(base, replays, "Accounts/1/Gone.SC2Replay")).toEqual({ path: real("Accounts", "1"), kind: "folder" });
  });

  it("doesn't show a folder that only carries a file's name", async () => {
    await mkdir(path.join(game, "Folder.SC2Replay"));
    expect(await revealTarget(realpathSync.native(game), replays, "Folder.SC2Replay")).toEqual({ path: realpathSync.native(game), kind: "folder" });
  });

  it("never leads out through a junction, for the file or for the folder it was in", async () => {
    const outside = path.join(root, "outside");
    await mkdir(outside);
    await writeFile(path.join(outside, "Stolen.SC2Replay"), "x");
    await symlink(outside, path.join(game, "Linked"), "junction");
    const base = realpathSync.native(game);
    expect(await revealTarget(base, replays, "Linked/Stolen.SC2Replay")).toBeNull();
    expect(await revealTarget(base, replays, "Linked/Gone.SC2Replay")).toBeNull();
    // A junction with a file's name isn't a file inside the folder: the granted folder is shown, never where it leads.
    await symlink(outside, path.join(game, "Named.SC2Replay"), "junction");
    await expect(revealTarget(base, replays, "Named.SC2Replay")).resolves.toEqual({ path: base, kind: "folder" });
  });

  it("never leads out through a link to a file", async (context) => {
    const outside = path.join(root, "outside.SC2Replay");
    await writeFile(outside, "outside");
    try {
      await symlink(outside, path.join(game, "Shortcut.SC2Replay"), "file");
    } catch {
      // Links to files need a right this account may not have.
      context.skip("this account can't make a link to a file");
    }
    const base = realpathSync.native(game);
    const target = await revealTarget(base, replays, "Shortcut.SC2Replay");
    expect(target).toEqual({ path: base, kind: "folder" });
  });

  it.skipIf(process.platform !== "win32")("never shows another file through a Windows short name", async (context) => {
    const secret = path.join(game, "passwords.txtbackup");
    await writeFile(secret, "secret");
    let short = "";
    try {
      const line = execSync(`for %I in ("${secret}") do @echo %~sI`, { encoding: "utf8", shell: "cmd.exe" });
      short = path.basename(line.trim());
    } catch {
      context.skip("can't ask Windows for a short name");
    }
    if (!short || short.toLowerCase() === "passwords.txtbackup") context.skip("short names are off on this drive");
    const text = { path: "Documents/Game", read: ["txt"] };
    // Not the file the short name stands for: the folder it is in.
    expect(await revealTarget(realpathSync.native(game), text, short)).toEqual({ path: realpathSync.native(game), kind: "folder" });
  });

  describe("for the module", () => {
    let granted: Set<string>;
    const host = () =>
      folderHost({
        folders: () => [replays],
        allowed: () => granted,
        chosen: new ChosenFolders(places.userData, "local", "local.game"),
        places: () => places,
        pick: async () => undefined,
        refused: vi.fn(),
        scope: "local/local.game",
      });
    beforeEach(() => {
      granted = new Set([folderKey(replays)]);
    });

    it("answers nothing for a folder the user did not allow, or one the manifest doesn't name", async () => {
      granted.clear();
      await expect(host().reveal("Documents/Game", "Brain_844@2.lnk")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      granted.add(folderKey(replays));
      await expect(host().reveal("Documents/Other", "Brain_844@2.lnk")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      await expect(host().reveal(undefined, "Brain_844@2.lnk")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
      // A grant for other extensions than the manifest asks for now is no grant.
      granted = new Set([folderKey({ ...replays, read: ["txt"] })]);
      await expect(host().reveal("Documents/Game", "Brain_844@2.lnk")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    });

    it("shows a file of the granted folder, and says so when the folder isn't there", async () => {
      expect(await host().reveal("Documents/Game", "Accounts/1/Replays/Ladder.SC2Replay")).toEqual({ path: real("Accounts", "1", "Replays", "Ladder.SC2Replay"), kind: "file" });
      await rm(game, { recursive: true });
      await expect(host().reveal("Documents/Game", "Accounts/1/Replays/Ladder.SC2Replay")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    });

    it("shows nothing once the grant is taken back while it looks", async () => {
      const asking = host().reveal("Documents/Game", "Accounts/1/Replays/Ladder.SC2Replay");
      granted.clear();
      await expect(asking).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    });

    it("looks in the folder the user showed Tavora, not where the manifest says", async () => {
      const moved = path.join(root, "D", "Games", "Game");
      await mkdir(moved, { recursive: true });
      await writeFile(path.join(moved, "Moved.SC2Replay"), "x");
      const chosen = new ChosenFolders(places.userData, "local", "local.game");
      await chosen.set("Documents/Game", realpathSync.native(moved));
      const target = await host().reveal("Documents/Game", "Moved.SC2Replay");
      expect(target).toEqual({ path: path.join(realpathSync.native(moved), "Moved.SC2Replay"), kind: "file" });
    });
  });
});

describe("watching", () => {
  it("ends when another folder takes the watched one's place, and tells nothing more", { timeout: 15_000 }, async () => {
    const changes: FolderChange[] = [];
    const other = path.join(root, "Other");
    await mkdir(other);
    let calls = 0;
    const host = folderHost({
      folders: () => [replays],
      allowed: () => new Set([folderKey(replays)]),
      chosen: new ChosenFolders(places.userData, "local", "local.game"),
      places: async () => {
        // The second time is when the change is about to be told: the swap happens right then, on every system.
        if (++calls === 2) {
          await rename(game, path.join(root, "Before"));
          await rename(other, game);
        }
        return places;
      },
      pick: async () => undefined,
      refused: () => undefined,
      scope: "local/local.game",
    });
    const watcher = (await host.watch(replays.path, (change) => changes.push(change)))!;
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await writeFile(path.join(game, "New.SC2Replay"), "new");
      await vi.waitFor(() => expect(watcher.watching).toBe(false), { timeout: 5000 });
      expect(changes).toEqual([]);
    } finally {
      watcher.close();
    }
  });

  it("ends when the chosen link leads to the watched folder under a new name, and another folder took the old one", { timeout: 15_000 }, async () => {
    // The user chose Link, which led to A. A is renamed to B, Link now leads to B, and a new A appears: the folder read
    // is still the watched one, but the watch reads its changes at A, now another folder.
    const changes: FolderChange[] = [];
    const first = path.join(root, "A");
    const renamed = path.join(root, "B");
    const linked = path.join(root, "Link");
    await mkdir(first);
    await symlink(first, linked, "junction");
    const chosen = new ChosenFolders(places.userData, "local", "local.game");
    await chosen.set("Documents/Game", linked);
    let calls = 0;
    const host = folderHost({
      folders: () => [replays],
      allowed: () => new Set([folderKey(replays)]),
      chosen,
      places: async () => {
        if (++calls === 2) {
          await rename(first, renamed);
          await rm(linked, { recursive: true });
          await symlink(renamed, linked, "junction");
          await mkdir(first);
        }
        return places;
      },
      pick: async () => undefined,
      refused: () => undefined,
      scope: "local/local.game",
    });
    const watcher = await host.watch(replays.path, (change) => changes.push(change));
    expect(watcher).not.toBeNull();
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await writeFile(path.join(first, "New.SC2Replay"), "new");
      await vi.waitFor(() => expect(watcher!.watching).toBe(false), { timeout: 5000 });
      expect(changes).toEqual([]);
    } finally {
      watcher!.close();
    }
  });

  it("tells about new files the module may see, and nothing else", { timeout: 10_000 }, async () => {
    const changes: FolderChange[] = [];
    const watcher = new FolderWatch("Documents/Game", game, replays, (change) => changes.push(change));
    if (!watcher.watching) return;
    try {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await writeFile(path.join(game, "Accounts", "1", "Replays", "New.SC2Replay"), "new");
      await writeFile(path.join(game, "Variables.txt"), "changed");
      await vi.waitFor(() => expect(changes.flatMap((change) => change.changed.map((file) => file.path))).toContain("Accounts/1/Replays/New.SC2Replay"), { timeout: 5000 });
      expect(changes.flatMap((change) => change.changed.map((file) => file.path)).some((item) => item.endsWith(".txt"))).toBe(false);
      expect(changes.some((change) => change.rescan)).toBe(false);
    } finally {
      watcher.close();
    }
  });

  describe("files by exact name", () => {
    const named: FolderAccess = { path: "Documents/Game", read: ["fch"], files: ["cacheMinimapMask"] };
    const watched = async (act: (changes: FolderChange[]) => Promise<void>) => {
      const changes: FolderChange[] = [];
      const watcher = new FolderWatch("Documents/Game", realpathSync.native(game), named, (change) => changes.push(change));
      if (!watcher.watching) return;
      try {
        await new Promise((resolve) => setTimeout(resolve, 100));
        await act(changes);
      } finally {
        watcher.close();
      }
    };

    it("tells about one added and saved over, and asks for a new listing once it is gone", { timeout: 20_000 }, () =>
      watched(async (changes) => {
        const file = path.join(game, "Accounts", "cacheMinimapMask");
        const seen = { path: "Accounts/cacheMinimapMask", readable: true };
        await writeFile(file, "one");
        await vi.waitFor(() => expect(changes.flatMap((change) => change.changed)).toContainEqual(expect.objectContaining({ ...seen, size: 3 })), { timeout: 5000 });
        // As a game saves: another file, renamed over it.
        await writeFile(`${file}.new`, "three");
        await rename(`${file}.new`, file);
        await vi.waitFor(() => expect(changes.flatMap((change) => change.changed)).toContainEqual(expect.objectContaining({ ...seen, size: 5 })), { timeout: 5000 });
        expect(changes.some((change) => change.rescan)).toBe(false);
        // Node's recursive watch on Linux finds a file removed after a rename over it only by polling, seconds later;
        // Tavora runs on Windows, where the system says so at once.
        if (process.platform !== "win32") return;
        // What is gone may have been a folder by that name: a new listing tells, not `removed`.
        await rm(file);
        await vi.waitFor(() => expect(changes).toContainEqual({ folder: "Documents/Game", changed: [], removed: [], rescan: true }), { timeout: 5000 });
        expect(changes.flatMap((change) => change.removed)).toEqual([]);
        expect(JSON.stringify(changes)).not.toContain(".new");
      }),
    );

    it("asks for a new listing when a folder with the name is moved out, with the files in it", { timeout: 10_000 }, async () => {
      const inside = path.join(game, "cacheMinimapMask");
      await mkdir(inside);
      await writeFile(path.join(inside, "a.fch"), "x");
      expect((await listFolder(game, named)).files.map((file) => file.path)).toContain("cacheMinimapMask/a.fch");
      await watched(async (changes) => {
        await rename(inside, path.join(root, "moved-out"));
        await vi.waitFor(() => expect(changes.some((change) => change.rescan)).toBe(true), { timeout: 5000 });
        expect((await listFolder(game, named)).files.some((file) => file.path.endsWith("a.fch"))).toBe(false);
      });
    });

    it("asks for a new listing when a folder with the name comes", { timeout: 10_000 }, () =>
      watched(async (changes) => {
        const outside = path.join(root, "moved");
        await mkdir(outside);
        await writeFile(path.join(outside, "a.fch"), "x");
        await rename(outside, path.join(game, "cacheMinimapMask"));
        await vi.waitFor(() => expect(changes.some((change) => change.rescan)).toBe(true), { timeout: 5000 });
      }),
    );
  });
});

describe("a game's install folder", () => {
  const files = [".build.info", "SC2Data/config/**", "SC2Data/data/*.idx", "SC2Data/data/data.###"];
  const sc2: FolderAccess = { path: "Game/StarCraft II", files };
  const games = (...names: string[]) => path.join(root, "Games", ...names);
  const install = (...names: string[]) => games("StarCraft II", ...names);
  const programs = (...names: string[]) => path.join(root, "Program Files", ...names);
  const real = (folder: string) => realpathSync.native(folder);
  let chosen: ChosenFolders;
  let refused: ReturnType<typeof vi.fn<(entry: FolderAccess) => void>>;
  let starts: (string | undefined)[];
  let installed: string | undefined;

  beforeEach(async () => {
    chosen = new ChosenFolders(places.userData, "local", "local.sc2");
    refused = vi.fn<(entry: FolderAccess) => void>();
    starts = [];
    places.programFiles = [programs()];
    await mkdir(install("SC2Data", "config", "1d", "23"), { recursive: true });
    await mkdir(install("SC2Data", "data"), { recursive: true });
    await mkdir(install("Versions", "Base1"), { recursive: true });
    await writeFile(install(".build.info"), "Branch!STRING:0|Active!DEC:1\neu|1");
    await writeFile(install(".env"), "TOKEN=secret");
    await writeFile(install("SC2Data", "config", "1d", "23", "1d231af5"), "config");
    await writeFile(install("SC2Data", "config", ".secret"), "secret");
    await writeFile(install("SC2Data", "data", "0a00000025.idx"), "index");
    await writeFile(install("SC2Data", "data", "data.000"), "0123456789");
    await writeFile(install("SC2Data", "data", "shmem"), "memory");
    await writeFile(install("Versions", "Base1", "SC2.exe"), "program");
    installed = install();
  });

  afterEach(() => resetReadBudgets());

  const picker = (...answers: (string | undefined)[]) => ({
    places: () => places,
    pick: async (start: string | undefined) => {
      starts.push(start);
      return answers.shift();
    },
    refused,
    installFolder: async () => installed,
  });
  const host = (entry: FolderAccess, ...answers: (string | undefined)[]) =>
    folderHost({ folders: () => [entry], allowed: () => new Set([folderKey(entry)]), chosen, scope: "local/local.sc2", ...picker(...answers) });

  it("is anywhere on a local drive, never a drive, Program Files itself, Windows' folders there, AppData or the user's own folders", () => {
    for (const fine of [install(), programs("StarCraft II"), path.join(places.home, "Games", "StarCraft II")]) expect(isRefusedInstall(fine, places), fine).toBe(false);
    const shut = [
      path.parse(root).root, programs(), programs("WindowsApps", "Game"), programs("Common Files", "Game"), programs("microsoft", "Game"), places.home, places.roots.Documents,
      path.join(places.home, "AppData"), path.join(places.home, "AppData", "Local", "Game"), path.join(places.home, "AppData", "LocalLow", "Company", "Game"), path.join(places.home, ".games", "x"),
      path.join(root, "ProgramData", "Game"), path.join(root, "Windows", "Game"), places.userData,
    ];
    for (const folder of shut) expect(isRefusedInstall(folder, places), folder).toBe(true);
  });

  it("is never a launcher's own folder, only a game's folder in its games folder", async () => {
    const steam = path.join(root, "Steam");
    await mkdir(path.join(steam, "steamapps", "common", "Path of Exile 2"), { recursive: true });
    await mkdir(path.join(steam, "config"), { recursive: true });
    await writeFile(path.join(steam, "Steam.exe"), "steam");
    const battle = programs("Battle.net");
    await mkdir(path.join(battle, "x"), { recursive: true });
    await writeFile(path.join(battle, "Battle.net.exe"), "launcher");
    await mkdir(programs("Epic Games", "Launcher", "Portal"), { recursive: true });
    await mkdir(programs("Epic Games", "Fortnite"), { recursive: true });
    for (const folder of [steam, path.join(steam, "config"), path.join(steam, "steamapps"), path.join(steam, "steamapps", "common"), battle, path.join(battle, "x"), programs("Epic Games", "Launcher", "Portal")]) {
      expect(await isLauncherRefused(folder), folder).toBe(true);
    }
    for (const folder of [path.join(steam, "steamapps", "common", "Path of Exile 2"), programs("Epic Games", "Fortnite"), install()]) expect(await isLauncherRefused(folder), folder).toBe(false);
    // Steam's folder as Tavora knows it, its userdata too.
    const known = { ...places, steam };
    expect(isRefusedInstall(steam, known)).toBe(true);
    expect(isRefusedInstall(path.join(steam, "userdata", "1", "730"), known)).toBe(true);
    expect(isRefusedInstall(path.join(steam, "steamapps", "common", "Path of Exile 2"), known)).toBe(false);
  });

  it("is the game's only when it holds every file the entry names exactly", async () => {
    expect(await holdsInstallFiles(install(), sc2)).toBe(true);
    expect(await holdsInstallFiles(install("SC2Data"), sc2)).toBe(false);
    expect(await holdsInstallFiles(install(), { ...sc2, files: [".build.info", "SC2Data/missing.txt"] })).toBe(false);
    // Only patterns: no file says it is the game's.
    expect(await holdsInstallFiles(install(), { ...sc2, files: ["SC2Data/data/*.idx"] })).toBe(false);
  });

  it("finds the folder a launcher names, or the one chosen before, only when it is usable", async () => {
    expect(await guessInstall(sc2, chosen, picker())).toBe(real(install()));
    installed = install("SC2Data");
    expect(await guessInstall(sc2, chosen, picker())).toBeNull();
    installed = programs();
    expect(await guessInstall(sc2, chosen, picker())).toBeNull();
    installed = undefined;
    expect(await guessInstall(sc2, chosen, picker())).toBeNull();
    await chosen.set(sc2.path, real(install()));
    expect(await guessInstall(sc2, chosen, picker())).toBe(real(install()));
    // Not for any other root.
    expect(await guessInstall(replays, chosen, picker())).toBeNull();
  });

  it("reads nothing until the user confirmed the folder, which is never taken without them", async () => {
    expect(await findFolder(sc2, chosen, places)).toBeNull();
    expect(await folderChoice(sc2, chosen, places)).toBe("missing");
    // Without a folder from the folder step there is nothing to grant it, and no dialog opens.
    expect(await confirmFolders([sc2], picker(install()))).toEqual(new Map([[sc2.path, null]]));
    expect(starts).toEqual([]);
    expect(await confirmFolders([sc2], picker(), new Map([[sc2.path, real(install())]]))).toEqual(new Map([[sc2.path, real(install())]]));
    // One the step showed that isn't the game's anymore grants nothing, so the step can show where it stands now.
    expect(await confirmFolders([sc2], picker(), new Map([[sc2.path, real(install("SC2Data"))]]))).toBeNull();
  });

  it("takes exactly the folder picked, never one holding it, and says when a pick isn't the game's", async () => {
    expect(await chooseFolder(sc2, picker(install()))).toBe(real(install()));
    expect(starts).toEqual([undefined]);
    expect(await chooseFolder(sc2, picker(install()), real(install()))).toBe(real(install()));
    expect(starts.at(-1)).toBe(real(install()));
    expect(refused).not.toHaveBeenCalled();
    // A folder inside it isn't the game's, and Tavora doesn't climb to one holding it: that could be more than the user saw.
    expect(await chooseFolder(sc2, picker(install("SC2Data", "data")))).toBeNull();
    expect(refused).toHaveBeenLastCalledWith(sc2);
    const outer: FolderAccess = { path: "Game/StarCraft II", files: ["StarCraft II/.build.info"] };
    expect(await chooseFolder(outer, picker(install()))).toBeNull();
    expect(await chooseFolder(sc2, picker(games()))).toBeNull();
    await expect(chooseFolder(sc2, picker(programs()))).resolves.toBeNull();
  });

  it("shows nothing of a launcher's or a browser's folder inside it", async () => {
    await chosen.set(sc2.path, real(install()));
    const all: FolderAccess = { path: "Game/StarCraft II", files: [".build.info", "SC2Data/config/**"] };
    const granted = folderHost({ folders: () => [all], allowed: () => new Set([folderKey(all)]), chosen, scope: "local/local.sc2", ...picker() });
    for (const [folder, marker] of [["mmc", "MultiMC.exe"], ["fx", "prefs.js"]] as const) {
      await mkdir(install("SC2Data", "config", folder), { recursive: true });
      await writeFile(install("SC2Data", "config", folder, marker), "x");
      await writeFile(install("SC2Data", "config", folder, "times.json"), "{}");
      await writeFile(install("SC2Data", "config", folder, "accounts"), "token");
    }
    await mkdir(install("SC2Data", "config", "Epic Games", "Launcher"), { recursive: true });
    await writeFile(install("SC2Data", "config", "Epic Games", "Launcher", "token"), "token");
    const listed = (await granted.list(all.path)).files.map((file) => file.path);
    expect(listed.filter((file) => /mmc|fx|Epic/.test(file))).toEqual([]);
    for (const file of ["SC2Data/config/mmc/accounts", "SC2Data/config/fx/accounts", "SC2Data/config/Epic Games/Launcher/token"]) {
      await expect(granted.read(all.path, file), file).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  });

  it("checks the path and its kind before it looks for the folder", async () => {
    const granted = host(sc2);
    // Not chosen yet: a path it may never read says so without looking.
    await expect(granted.read(sc2.path, ".env")).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(granted.read(sc2.path, "../x")).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    await expect(granted.read(sc2.path, ".build.info")).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("lists and reads only the paths it names: no secret, dot file or other folder, and stops reading when it isn't the game's", async () => {
    await chosen.set(sc2.path, real(install()));
    expect(await folderChoice(sc2, chosen, places)).toBe("found");
    const granted = host(sc2);
    expect(await granted.state(sc2.path)).toEqual({ found: true });
    expect((await granted.list(sc2.path)).files.map((file) => file.path).sort()).toEqual([".build.info", "SC2Data/config/1d/23/1d231af5", "SC2Data/data/0a00000025.idx", "SC2Data/data/data.000"]);
    expect((await granted.read(sc2.path, ".build.info")).toString()).toContain("Branch");
    for (const other of [".env", "SC2Data/config/.secret", "SC2Data/data/shmem", "Versions/Base1/SC2.exe"]) await expect(granted.read(sc2.path, other), other).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    // A launcher's folder inside it shows nothing.
    await mkdir(install("SC2Data", "config", "ab"), { recursive: true });
    await writeFile(install("SC2Data", "config", "ab", "steam.exe"), "steam");
    await writeFile(install("SC2Data", "config", "ab", "token"), "secret");
    expect((await granted.list(sc2.path)).files.map((file) => file.path)).not.toContain("SC2Data/config/ab/token");
    await expect(granted.read(sc2.path, "SC2Data/config/ab/token")).rejects.toMatchObject({ code: "BAD_REQUEST" });
    // Once the game's file is gone, it isn't the game's folder.
    await rm(install(".build.info"));
    expect(await granted.state(sc2.path)).toEqual({ found: false, reason: "missing" });
  });

  it("reads part of a file, within the file and 16 MB, and says when the file changed", async () => {
    await chosen.set(sc2.path, real(install()));
    const granted = host(sc2);
    const data = "SC2Data/data/data.000";
    const listed = (await granted.list(sc2.path)).files.find((file) => file.path === data)!;
    expect((await granted.readRange(sc2.path, data, { offset: 2, length: 3 })).toString()).toBe("234");
    expect((await granted.readRange(sc2.path, data, { offset: 8, length: 100, ifModified: listed.modifiedAt })).toString()).toBe("89");
    expect((await granted.readRange(sc2.path, data, { offset: 10, length: 1 })).length).toBe(0);
    await expect(granted.readRange(sc2.path, data, { offset: 11, length: 1 })).rejects.toMatchObject({ code: "INVALID_PARAMS" });
    await expect(granted.readRange(sc2.path, data, { offset: 0, length: 1, ifModified: listed.modifiedAt - 1000 })).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(granted.readRange(sc2.path, ".env", { offset: 0, length: 1 })).rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    for (const range of [{ offset: -1, length: 1 }, { offset: 0.5, length: 1 }, { offset: 0, length: 0 }, { offset: "0", length: 1 }, { offset: 0, length: 1, ifModified: "x" }]) {
      expect(() => folderRange(range), JSON.stringify(range)).toThrow(expect.objectContaining({ code: "INVALID_PARAMS" }));
    }
    expect(() => folderRange({ offset: 0, length: MAX_FOLDER_RANGE_BYTES + 1 })).toThrow(expect.objectContaining({ code: "QUOTA_EXCEEDED" }));
    expect(folderRange({ offset: 0, length: MAX_FOLDER_RANGE_BYTES })).toEqual({ offset: 0, length: MAX_FOLDER_RANGE_BYTES });
  });

  it("serves part of a file over HTTP, with CONFLICT and QUOTA_EXCEEDED as their own answers", async () => {
    await chosen.set(sc2.path, real(install()));
    const granted = host(sc2);
    const post = (body: object) => new Request("tavora-module://local.sc2/_folders/read", { method: "POST", body: JSON.stringify(body) });
    const ok = await serveFolderFile(post({ folder: sc2.path, path: "SC2Data/data/data.000", offset: 1, length: 2 }), granted);
    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("12");
    expect((await serveFolderFile(post({ folder: sc2.path, path: "SC2Data/data/data.000", offset: 0, length: 1, ifModified: 1 }), granted)).status).toBe(409);
    expect((await serveFolderFile(post({ folder: sc2.path, path: "SC2Data/data/data.000", offset: 0, length: MAX_FOLDER_RANGE_BYTES + 1 }), granted)).status).toBe(429);
    expect((await serveFolderFile(post({ folder: sc2.path, path: "SC2Data/data/data.000", length: 1 }), granted)).status).toBe(400);
    // What the SDK sends for a range left out: refused, never the whole file.
    expect((await serveFolderFile(post({ folder: sc2.path, path: "SC2Data/data/data.000", offset: null, length: null }), granted)).status).toBe(400);
  });

  it("counts every module's reads against its own budget per minute", () => {
    spendReadBudget("a", FOLDER_READ_BUDGET_BYTES - 10, 1_000);
    expect(() => spendReadBudget("a", 11, 2_000)).toThrow(expect.objectContaining({ code: "QUOTA_EXCEEDED" }));
    spendReadBudget("b", 11, 2_000);
    spendReadBudget("a", 10, 3_000);
    expect(() => spendReadBudget("a", 1, 60_999)).toThrow(expect.objectContaining({ code: "QUOTA_EXCEEDED" }));
    spendReadBudget("a", FOLDER_READ_BUDGET_BYTES, 61_000);
  });
});
