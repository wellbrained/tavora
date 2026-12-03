// The module lifecycle: installing, updating and removing a module, and granting or taking back what
// it asks for. Each is a fixed order of steps the security model counts on (apps/docs/guide/security.md):
// a removed module's grants go with it, a revoke closes its panels before the grant goes, and an update
// that asks for more is granted only what the user was shown. The host lends it its panels, the
// recycle bin and the module list; the steps and their order live here.
import path from "node:path";
import { folderKey, isConfirmedFolder, isGameInstall, LOCAL_OWNER, OFFICIAL_OWNER, organizeKey, parseFolderKey, withGamePanelType, type Connector, type FolderAccess } from "@tavora/module-schema";
import type { CatalogClient, CatalogEntry } from "./catalog-client";
import { CatalogUpdater, asksNothing, newAsks, type CatalogInstalled } from "./catalog-updates";
import { compareModuleVersions } from "../shared/module-version";
import type { ConfirmedFolders, FolderChoice } from "./folder-access";
import { asksWithGame, type GrantStore } from "./grants";
import { checkZipData, dropOldCopies, forgetOwner, installZip, installZipData, type InstallOptions, type Installed } from "./installer";
import { LibraryError } from "./library";
import { UserError } from "./messages";
import { sameOwner } from "./module-owner";
import type { OfficialUpdates } from "./official-updates";
import { OFFICIAL_PREFIX, type InstalledModule } from "./registry";
import type { SafetyCheck } from "./safety-lists";

/** Running a panel while its game runs, as far as an installed version asks for it (catalog-updates.ts newAsks). */
function withGameAsk(module: InstalledModule): { withGame?: true } {
  return asksWithGame(module.manifest) ? { withGame: true } : {};
}

/** The installed version's games, so an update made for another game asks again (catalog-updates.ts newAsks). */
function gamesOf(module: InstalledModule): { games: string[] } {
  return { games: [...module.manifest.games] };
}

/** Names a module's copy in the folder step's choices: its owner and id. */
const pickedKey = (module: Pick<InstalledModule, "owner"> & { manifest: { id: string } }) => `${module.owner}/${module.manifest.id}`;

/** What the lifecycle may do to a module's open panels. */
export interface ModulePanels {
  /** Starts a module's open panels again, so they load a new version or connect with a new grant. */
  reload(moduleId: string): void;
  /** Closes a module's panels in every workspace, leaving their slots empty. */
  close(moduleId: string): void;
}

/** A module as a dialog or Settings showed it: its id and whose copy it was. */
export interface ShownModule {
  owner: string;
  id: string;
}

export interface ModuleLifecycleOptions {
  userData: string;
  tavoraVersion: string;
  /** The modules loaded now. */
  modules(): ReadonlyMap<string, InstalledModule>;
  /** The modules stopped because their zip is blocked or their folder changed; they still count as installed, so a good zip is their update. */
  blocked(): ReadonlyMap<string, InstalledModule>;
  /** The ids the installer recorded as installed from the catalog. */
  catalogIds(): ReadonlySet<string>;
  /** Whether a module is in the user's own modules folder, so they may remove it. */
  removable(moduleId: string): boolean;
  /** The user's modules folder (real path) and the newest safety lists, held ones when offline (C6, C14). */
  installRules(): Promise<{ userModules: string; safety?: SafetyCheck }>;
  /** What the user granted each module (grants.ts). */
  grants(): GrantStore;
  catalog: Pick<CatalogClient, "index" | "details" | "download" | "module" | "installed" | "updated">;
  /** Whether online features are on; the catalog is not asked otherwise. */
  online(): boolean;
  /** Whether catalog updates that ask for nothing new install by themselves. */
  autoUpdateModules(): boolean;
  /** The first key of a key's account by its successions (safety-lists.ts). */
  firstKey(key: string): string;
  /** Tavora's own modules downloaded from the catalogue (official-updates.ts); absent: they never update. */
  official?: OfficialUpdates;
  panels: ModulePanels;
  /** A catalog install is downloading: whole percent so far (0 to 100), called when it changes; null when it ended. */
  installProgress?(moduleId: string, percent: number | null): void;
  /** A module was removed from the user's modules folder: whatever Tavora keeps only while it is installed (game overlays) goes. */
  removed?(owner: string, moduleId: string): void;
  /** What a module is granted changed (granted, taken back, or removed with the module); things that run on a grant look again. */
  grantsChanged?(): void;
  /**
   * Asks the user to confirm each folder that needs it (isConfirmedFolder) in the system's folder dialog
   * (folder-access.ts confirmFolders): the folders chosen, or null when one wasn't.
   */
  confirmFolders(module: InstalledModule, folders: readonly FolderAccess[], picked: ReadonlyMap<string, string>): Promise<ConfirmedFolders | null>;
  /** Where a folder of the module stands before its grant (folder-access.ts folderChoice). */
  folderChoice(module: InstalledModule, folder: FolderAccess): Promise<FolderChoice>;
  /**
   * The system's folder dialog for one folder the user confirms (folder-access.ts chooseFolder), starting at `start`
   * when given: the real folder, or null.
   */
  chooseFolder(module: InstalledModule, folder: FolderAccess, start?: string): Promise<string | null>;
  /** A game's install folder Tavora finds by itself for the folder step (folder-access.ts guessInstall), or null. */
  guessInstall(module: InstalledModule, folder: FolderAccess): Promise<string | null>;
  /** Keeps the folders the user confirmed for this owner's module. */
  keepFolders(module: InstalledModule, folders: ConfirmedFolders): Promise<void>;
  /** Moves a module's folder to the recycle bin. */
  trash(dir: string): Promise<void>;
  /**
   * Looks for modules again, so `modules()` and `blocked()` say what is on disk now. Answers with the modules whose
   * open panels it already started again, because their folder moved (a built-in module's first update).
   */
  reload(): Promise<ReadonlySet<string>>;
  /** Learns the developer name of a publisher key, so an install can say it at once. */
  introduce(owner: string): Promise<void>;
  /** Whether the user keeps this owner's module at its version (Keep this version, library.ts): it never updates by itself. */
  versionKept?(owner: string, moduleId: string): boolean;
  /** Turns Keep this version on or off for this owner's module, and saves it. */
  keepVersion?(owner: string, moduleId: string, on: boolean): void;
  /** The update checks read the index also with nothing installed (catalog-updates.ts `wantsIndex`). */
  wantsIndex?(): boolean;
  /** Each index an update check read (catalog-updates.ts `readIndex`). */
  readIndex?(index: CatalogEntry[]): void;
  log?(line: string): void;
}

/** What an installed version asks for, as grant keys (catalog-updates.ts newAsks compares an update with it). */
function asksOf(module: InstalledModule): CatalogInstalled["asks"] {
  const { network, connectors = [], folders = [], organize = [] } = module.manifest.permissions;
  return { network: [...network], connectors: [...connectors], folders: folders.map(folderKey), ...(organize.length > 0 ? { organize: organize.map(organizeKey) } : {}), ...withGameAsk(module) };
}

export class ModuleLifecycle {
  /** The newest catalog install running for each module, so only it reports its progress. */
  private readonly installRuns = new Map<string, number>();
  private installRunCount = 0;
  /**
   * The folders the user chose in the consent dialog's folder step (chooseGrantFolder), per owner and module, by
   * manifest path: the grant or update that follows takes them instead of opening the dialog again. Kept until one
   * succeeds.
   */
  private readonly picked = new Map<string, Map<string, string>>();
  /** Which of `picked` are game install folders Tavora found by itself (guessInstall), shown as found, not chosen. */
  private readonly guessed = new Map<string, Set<string>>();
  /** The update the user said yes to, per module: a second press gets the same one, so grants and reloads run once. */
  private readonly applying = new Map<string, Promise<string | null>>();
  /** Keeps modules installed from the catalog up to date (catalog-updates.ts). */
  readonly updates: CatalogUpdater;

  constructor(private readonly options: ModuleLifecycleOptions) {
    this.updates = new CatalogUpdater({
      client: options.catalog,
      installed: () => this.catalogInstalled(),
      autoInstall: () => options.autoUpdateModules(),
      tavoraVersion: options.tavoraVersion,
      firstKey: (key) => options.firstKey(key),
      officialSigner: (key, sha256) => options.official?.signerTrusted(key, sha256) === true,
      official: () => options.official?.on === true,
      check: async (zip, expect, back) => checkZipData(zip, { ...(await this.installOptions(expect.id)), expect, ...(back ? { back } : {}) }),
      install: async (zip, expect, back) => {
        const installed = await installZipData(zip, { ...(await this.installOptions(expect.id)), expect, catalog: true, ...(back ? { back } : {}) });
        await this.finishInstall(installed);
        // Counted as an update, not an install: only the module id, once, so the totals per day can be charted.
        void this.options.catalog.updated(installed.manifest.id);
        return installed;
      },
      kept: (id) => {
        const module = options.modules().get(id) ?? options.blocked().get(id);
        return module !== undefined && options.versionKept?.(module.owner, id) === true;
      },
      wantsIndex: () => options.wantsIndex?.() === true,
      readIndex: (index) => options.readIndex?.(index),
      ...(options.log ? { log: options.log } : {}),
    });
  }

  /** Keep this version goes off for a module that left the catalog's care (removed, or installed again another way). */
  private forgetKept(owner: string, moduleId: string): void {
    if (this.options.versionKept?.(owner, moduleId)) this.options.keepVersion?.(owner, moduleId, false);
  }

  /**
   * Installs a module from a zip the user picked (installer.ts). An update from the same publisher
   * replaces the folder and reloads its open panels. Answers with the module's id.
   */
  async installFile(file: string): Promise<string> {
    const installed = await installZip(file, await this.installOptions());
    // Replaced by hand: the catalog no longer keeps it up to date, and an update it was waiting for is dropped.
    this.updates.forget(installed.manifest.id);
    this.forgetKept(installed.owner, installed.manifest.id);
    return this.finishInstall(installed);
  }

  /**
   * Install this version, on a catalog module's page: goes back to an older version the catalog still hands out. Only for
   * a module installed from the catalog (never Tavora's own, a development folder or a zip installed by hand). The
   * version's zip comes by the hash the module's page names, read again here, never from the host UI; a version its
   * developer took back is never one. The installer checks it like any update (signature by the module's owner key or a
   * successor, safety lists, minTavora) and turns only "newer" around, for this one zip. Its data and grants stay. One
   * that asks for more than the installed version waits for the user's yes (`asks`, apply-module-update) like an update;
   * once it is in, Keep this version is on, so it isn't updated again by itself.
   */
  async installCatalogVersion(moduleId: string, version: string): Promise<{ id: string; asks?: true }> {
    if (!this.options.online()) throw new UserError("error.catalogOff");
    const module = this.options.modules().get(moduleId) ?? this.options.blocked().get(moduleId);
    if (!module || moduleId.startsWith(OFFICIAL_PREFIX) || module.provenance !== "local" || module.developmentFolder !== undefined || module.owner === LOCAL_OWNER || !this.options.catalogIds().has(moduleId)) {
      throw new LibraryError("error.goBackOnlyCatalog");
    }
    const { entry, versions } = await this.options.catalog.details(moduleId);
    const picked = versions.find((item) => item.version === version);
    // Still the same publisher's module, still handed out, not taken back, and older than the installed one.
    if (this.options.firstKey(entry.owner) !== module.owner || !picked?.available || picked.pulled || !picked.zip) throw new LibraryError("error.goBackGone");
    if (!module.changed && compareModuleVersions(version, module.manifest.version) >= 0) throw new LibraryError("error.goBackGone");
    if (this.updates.busy(moduleId)) throw new LibraryError("error.goBackBusy");
    const zip = await this.options.catalog.download(picked.zip);
    const expect = { id: moduleId, owner: module.owner };
    const checked = await checkZipData(zip, { ...(await this.installOptions()), expect, back: picked.zip.sha256 });
    // Exactly the version the user picked, never another older one under its hash.
    if (checked.manifest.version !== version) throw new LibraryError("error.goBackGone");
    // The installed copy may have changed while the zip came: what it is compared with must be what is there now.
    const now = sameOwner(module, this.options.modules()) ?? sameOwner(module, this.options.blocked());
    if (!now || now.manifest.version !== module.manifest.version) throw new LibraryError("error.goBackGone");
    // An update may have started meanwhile: the user's pick never joins it (it may be another version).
    if (this.updates.busy(moduleId)) throw new LibraryError("error.goBackBusy");
    const asks = newAsks(module.changed ? { network: [], connectors: [], folders: [] } : asksOf(module), checked.manifest.permissions, withGamePanelType(checked.manifest) !== null, { before: module.manifest.games, after: checked.manifest.games });
    const going = this.updates.goBack({ id: moduleId, signer: checked.signer, owner: module.owner, from: module.manifest.version, version: checked.manifest.version, asks, notes: [], sha256: picked.zip.sha256, zip, back: "chosen" });
    if (!going) return { id: moduleId, asks: true };
    const { installed } = await going;
    // Kept only at the version the user picked.
    if (installed.manifest.version === version) this.options.keepVersion?.(installed.owner, moduleId, true);
    return { id: installed.manifest.id };
  }

  /** The user cancelled or closed the consent dialog for an older version they picked: it no longer waits. */
  forgetGoingBack(moduleId: string): void {
    this.updates.forgetGoingBack(moduleId);
  }

  /**
   * Installs a module from the catalog: its listing is asked for again here, never taken from the
   * host UI, and its zip must match the listed hash and be signed by the listed key (C1) before the
   * installer writes anything.
   */
  async installFromCatalog(moduleId: string): Promise<string> {
    if (!this.options.online()) throw new UserError("error.catalogOff");
    const entry = await this.options.catalog.module(moduleId);
    // Reports belong to one run: when the same module is installed twice at once, a run that is no longer the
    // newest says nothing, so its end cannot clear the progress of the one still going.
    const run = ++this.installRunCount;
    this.installRuns.set(moduleId, run);
    let reported = -1;
    const report = (percent: number | null) => {
      if (this.installRuns.get(moduleId) !== run || percent === reported) return;
      reported = percent ?? -1;
      if (percent === null) this.installRuns.delete(moduleId);
      this.options.installProgress?.(moduleId, percent);
    };
    let id: string;
    try {
      const zip = await this.options.catalog.download(entry.zip, (done, total) => report(total > 0 ? Math.min(100, Math.floor((done / total) * 100)) : 0));
      id = await this.finishInstall(await installZipData(zip, { ...(await this.installOptions()), expect: { id: entry.id, owner: entry.owner }, catalog: true }));
    } finally {
      report(null);
    }
    // Counted only here, when the user pressed Install: updates download the zip too but aren't installs.
    void this.options.catalog.installed(id);
    return id;
  }

  /**
   * The user said yes to an update that asks for more (exactly the version they were shown): it is
   * checked and installed by every installer rule again, what it asked for is granted, and its panels
   * reload with the new version. The install already started them; only a new grant starts them again,
   * so they connect with it. Folders it asks for that need it (isConfirmedFolder) are confirmed first: without that
   * nothing is installed or granted, and the answer is null.
   */
  applyUpdate(moduleId: string, version: string, goingBack = false): Promise<string | null> {
    const going = this.applying.get(moduleId);
    if (going) return going;
    const run = this.applyUpdateNow(moduleId, version, goingBack).finally(() => this.applying.delete(moduleId));
    this.applying.set(moduleId, run);
    return run;
  }

  /** `goingBack`: the yes is to the older version the user picked (Install this version), not to an update. */
  private async applyUpdateNow(moduleId: string, version: string, goingBack: boolean): Promise<string | null> {
    const module = this.options.modules().get(moduleId) ?? this.options.blocked().get(moduleId);
    const pending = this.updates.waitingAt(moduleId, version, goingBack);
    if (!module || !pending) throw new LibraryError("error.updateGone");
    const shown = pending.asks.folders;
    const confirmed = await this.confirm(module, shown);
    if (!confirmed) return null;
    // The dialog may have been open a while: still the same module and the update that was shown.
    if (!sameOwner(module, this.options.modules()) && !sameOwner(module, this.options.blocked())) throw new LibraryError("error.updateGone");
    if (this.updates.waitingAt(moduleId, version, goingBack) !== pending) throw new LibraryError("error.updateGone");
    const { installed, asks } = await this.updates.apply(moduleId, version, goingBack);
    // Only the copy just installed: when another owner's copy (a development folder) holds the id now, it gets nothing.
    const updated = sameOwner(installed, this.options.modules());
    if (updated) {
      if (confirmed.size > 0) await this.options.keepFolders(updated, confirmed);
      this.picked.delete(pickedKey(updated));
      this.guessed.delete(pickedKey(updated));
      await this.options.grants().grant(updated, { ...asks, folders: asks.folders.filter((key) => shown.includes(key)) });
      if (!asksNothing(asks)) this.options.panels.reload(moduleId);
      // An older version the user picked stays until they update; pressing Update lets the module update by itself again.
      if (pending.back === "chosen" && updated.manifest.version === pending.version) this.options.keepVersion?.(updated.owner, moduleId, true);
      else this.forgetKept(updated.owner, moduleId);
    }
    return installed.manifest.id;
  }

  /** Moves a module out of the user's modules folder (to the recycle bin) and forgets it. */
  async remove(moduleId: string): Promise<void> {
    const module = this.options.modules().get(moduleId);
    if (!module || !this.options.removable(moduleId)) throw new LibraryError("error.removeOnlyOwn");
    try {
      await this.options.trash(module.root);
    } catch {
      throw new LibraryError("error.removeFailed");
    }
    // It is gone from the folder. Each step below runs even when one before it failed, so its grants always go
    // (whatever is installed next under this id is asked again) and the module list is looked at again.
    const failed: unknown[] = [];
    const step = async (work: () => unknown) => {
      try {
        await work();
      } catch (error) {
        failed.push(error);
      }
    };
    await step(() => this.options.panels.close(moduleId));
    await step(() => this.options.removed?.(module.owner, moduleId));
    this.picked.delete(pickedKey(module));
    this.guessed.delete(pickedKey(module));
    await step(() => this.options.grants().revoke(module.owner, moduleId));
    await step(() => this.options.grantsChanged?.());
    this.updates.forget(moduleId);
    await step(() => this.forgetKept(module.owner, moduleId));
    // Its data stays under its owner, so the same publisher's module finds it again.
    await step(() => forgetOwner(this.options.userData, path.basename(module.root)));
    // A previous copy an update couldn't delete must not come back at the next start.
    await step(() => dropOldCopies(this.options.userData, moduleId));
    await step(() => this.options.reload());
    if (failed.length > 0) throw failed[0];
  }

  /**
   * The user allowed what the consent dialog showed. `module` is the owner it showed and the module id: only while the
   * copy installed now is that owner's, so a copy that took the id meanwhile (a development folder) gets nothing, and the
   * answer is as for a module that went. Only hosts the module asks for are granted (grants.ts), so a module updated
   * while the dialog was open gets nothing it did not show. Open panels of the module start again, so they connect with
   * the new grant. Folders that need it (isConfirmedFolder) are confirmed in the folder dialog first: without that
   * nothing at all is granted, and the answer is false.
   */
  async grant(module: ShownModule, network: string[], connectors: Connector[], folders: string[] = [], withGame = false, organize: string[] = []): Promise<boolean> {
    const asked = (this.shownCopy(module).manifest.permissions.folders ?? []).map(folderKey);
    const shown = folders.filter((key) => asked.includes(key));
    const confirmed = await this.confirm(this.shownCopy(module), shown);
    if (!confirmed) return false;
    // The copy there now: the dialog may have been open a while.
    const current = this.shownCopy(module);
    if (confirmed.size > 0) await this.options.keepFolders(current, confirmed);
    await this.options.grants().grant(current, { network, connectors, folders: shown, ...(organize.length > 0 ? { organize } : {}), ...(withGame ? { withGame: true } : {}) });
    this.picked.delete(pickedKey(current));
    this.guessed.delete(pickedKey(current));
    this.options.grantsChanged?.();
    this.options.panels.reload(module.id);
    return true;
  }

  /** Has the user confirm the folders among these grant keys that need it (confirmFolders); asks nothing when none does. */
  private async confirm(module: InstalledModule, keys: readonly string[]): Promise<ConfirmedFolders | null> {
    const entries = keys.map(parseFolderKey).filter((entry): entry is FolderAccess => entry !== null && isConfirmedFolder(entry));
    return entries.length > 0 ? this.options.confirmFolders(module, entries, this.picked.get(pickedKey(module)) ?? new Map()) : new Map();
  }

  /**
   * The consent dialog's folder step: where each of these grant keys stands (folder-access.ts folderChoice), `chosen`
   * for one the user chose in it already. Only keys the copy shown (or, with `update`, that pending version) asks for.
   */
  async folderChoices(module: ShownModule, keys: readonly string[], update?: string): Promise<{ key: string; choice: FolderChoice | "chosen"; place?: string }[]> {
    const { copy, asked } = this.askingCopy(module, update);
    const id = pickedKey(copy);
    const rows: { key: string; choice: FolderChoice | "chosen"; place?: string }[] = [];
    for (const key of keys) {
      const entry = asked.includes(key) ? parseFolderKey(key) : null;
      if (!entry) continue;
      const picked = this.picked.get(id)?.get(entry.path);
      if (isGameInstall(entry)) {
        // A game's install folder: the one chosen in this step, else the one Tavora finds, which the step shows and
        // Done takes (as if chosen). Only what the user saw here is ever granted (confirmFolders).
        if (picked) {
          rows.push({ key, choice: this.guessed.get(id)?.has(entry.path) ? "found" : "chosen", place: picked });
          continue;
        }
        const found = await this.options.guessInstall(copy, entry);
        if (!found) {
          rows.push({ key, choice: "missing" });
          continue;
        }
        this.picked.set(id, new Map(this.picked.get(id)).set(entry.path, found));
        this.guessed.set(id, new Set(this.guessed.get(id)).add(entry.path));
        rows.push({ key, choice: "found", place: found });
        continue;
      }
      rows.push({ key, choice: picked ? "chosen" : await this.options.folderChoice(copy, entry) });
    }
    return rows;
  }

  /** Opens the system's folder dialog for one folder the user confirms in the folder step; true once one was chosen. */
  async chooseGrantFolder(module: ShownModule, key: string, update?: string): Promise<boolean> {
    const { copy, asked } = this.askingCopy(module, update);
    const entry = asked.includes(key) ? parseFolderKey(key) : null;
    if (!entry || !isConfirmedFolder(entry)) throw new LibraryError("error.moduleMissing");
    const id = pickedKey(copy);
    const real = await this.options.chooseFolder(copy, entry, isGameInstall(entry) ? this.picked.get(id)?.get(entry.path) : undefined);
    if (!real) return false;
    // The dialog may have been open a while: only while the same owner's copy is still there.
    if (!sameOwner(copy, this.options.modules()) && !sameOwner(copy, this.options.blocked())) throw new LibraryError("error.moduleMissing");
    this.picked.set(id, new Map(this.picked.get(id)).set(entry.path, real));
    const guessed = new Set(this.guessed.get(id));
    guessed.delete(entry.path);
    this.guessed.set(id, guessed);
    return true;
  }

  /** The copy a folder step is for, and the grant keys it asks for: the shown owner's copy, or with `update` its pending version's. */
  private askingCopy(module: ShownModule, update?: string): { copy: InstalledModule; asked: readonly string[] } {
    if (update === undefined) {
      const copy = this.shownCopy(module);
      return { copy, asked: (copy.manifest.permissions.folders ?? []).map(folderKey) };
    }
    const shown = { owner: module.owner, manifest: { id: module.id } };
    const copy = sameOwner(shown, this.options.modules()) ?? sameOwner(shown, this.options.blocked());
    // The update at that version, or the older version the user picked (Install this version) waiting at it.
    const pending = this.updates.waitingAt(module.id, update);
    if (!copy || !pending) throw new LibraryError("error.updateGone");
    return { copy, asked: pending.asks.folders };
  }

  /**
   * Settings > Connections: whether the module's panel runs while its game runs. Only for a module that asks for it,
   * and only while the copy installed now is the owner Settings showed; the host starts or stops that panel at once
   * (grantsChanged).
   */
  async setWithGame(module: ShownModule, on: boolean): Promise<void> {
    await this.options.grants().setWithGame(this.shownCopy(module), on);
    this.options.grantsChanged?.();
  }

  /** The copy installed now under `module.id`, only while it is the shown owner's and not built in. */
  private shownCopy(module: ShownModule): InstalledModule {
    const found = sameOwner({ owner: module.owner, manifest: { id: module.id } }, this.options.modules());
    if (!found || found.builtIn) throw new LibraryError("error.moduleMissing");
    return found;
  }

  /**
   * Takes back everything granted to the owner Settings showed, after its panels are removed in every workspace. Its
   * data stays. Taking back is always safe, so it goes to that owner even while another owner's copy holds the id; that
   * copy's panels stay, as they run on its own grant.
   */
  async revoke(module: ShownModule): Promise<void> {
    if (sameOwner({ owner: module.owner, manifest: { id: module.id } }, this.options.modules())) this.options.panels.close(module.id);
    this.forgetGrantFolders(module);
    await this.options.grants().revoke(module.owner, module.id);
    this.options.grantsChanged?.();
  }

  /**
   * Forgets the folders chosen in the folder step for the owner shown (the consent dialog was cancelled or closed):
   * a later Allow asks for them again.
   */
  forgetGrantFolders(module: ShownModule): void {
    this.picked.delete(pickedKey({ owner: module.owner, manifest: { id: module.id } }));
    this.guessed.delete(pickedKey({ owner: module.owner, manifest: { id: module.id } }));
  }

  /** What every install goes by. A module stopped by a block still counts as installed, so a fixed zip is its update. */
  private async installOptions(updating?: string): Promise<InstallOptions> {
    const { userModules, safety } = await this.options.installRules();
    return {
      userData: this.options.userData,
      userModules,
      modules: new Map([...this.options.blocked(), ...this.options.modules()]),
      tavoraVersion: this.options.tavoraVersion,
      ...(safety ? { safety } : {}),
      // Only the catalogue updater, and only for a `tavora.*` id, takes the official path (installer.ts).
      ...(updating?.startsWith(OFFICIAL_PREFIX) && this.options.official ? { official: this.options.official } : {}),
    };
  }

  private async finishInstall(installed: Installed): Promise<string> {
    // The developer name comes with the install, so it is said at once (it waits for the service at most a few seconds).
    if (installed.owner !== LOCAL_OWNER && installed.owner !== OFFICIAL_OWNER) await this.options.introduce(installed.owner).catch(() => undefined);
    const restarted = await this.options.reload();
    // Started once: a second start right after could let both copies run and save (seen on CI, todo 423).
    if (installed.updated && !restarted.has(installed.manifest.id)) this.options.panels.reload(installed.manifest.id);
    return installed.manifest.id;
  }

  /** The modules installed from the catalog, as they are now, for the update check. */
  private catalogInstalled(): CatalogInstalled[] {
    const installed: CatalogInstalled[] = [];
    // Tavora's own shipped modules, while the pins are set: whatever copy runs now is what an update must beat.
    if (this.options.official?.on) {
      for (const [id, module] of this.options.modules()) {
        if (module.provenance !== "official" || module.builtIn || module.shippedVersion === undefined) continue;
        const { network, connectors = [], folders = [], organize = [] } = module.manifest.permissions;
        installed.push({ id, owner: module.owner, version: module.manifest.version, asks: { network: [...network], connectors: [...connectors], folders: folders.map(folderKey), ...(organize.length > 0 ? { organize: organize.map(organizeKey) } : {}), ...withGameAsk(module) }, ...gamesOf(module), official: true });
      }
    }
    for (const id of this.options.catalogIds()) {
      // A module stopped by a block counts too: an update that is not blocked brings it back (C14).
      const module = this.options.modules().get(id) ?? this.options.blocked().get(id);
      if (!module || module.owner === LOCAL_OWNER) continue;
      // A changed folder too: the catalog's version repairs it. Its own manifest isn't trusted, so it counts as the
      // oldest version, asking for nothing (whatever the repair asks for is asked).
      if (module.changed) {
        installed.push({ id, owner: module.owner, version: "0.0.0", asks: { network: [], connectors: [], folders: [] } });
        continue;
      }
      installed.push({ id, owner: module.owner, version: module.manifest.version, asks: asksOf(module), ...gamesOf(module) });
    }
    return installed;
  }
}
