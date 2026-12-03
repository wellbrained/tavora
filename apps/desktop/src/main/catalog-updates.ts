// Keeps modules installed from the catalog up to date (catalog threat model, C3, C4, C11). The whole
// index is downloaded and compared on the PC, so the service never learns what a user has. An
// update goes through every installer rule before anything else: the zip must be the listed one,
// from the module's owner and newer than what is installed. Only when the user turned on
// "Update modules automatically" does one that asks for nothing new install at once (its panels
// reload); every other update waits, fully checked, until the user says yes, and the installed
// version keeps running until then. One that asks for new network hosts or connectors always waits.
// Two updates go back instead of forward, each only for exactly one zip (installer.ts `back`): the version the catalog
// serves again after the installed one was taken back by its developer (`taken-back`, an update like any other), and an
// older version the user picked on the module's page (`chosen`, Install this version). A module whose user keeps its
// version (`kept`) never updates by itself.
import { connectorsAtAdd, folderKey, needsNewerTavora, organizeKey, withGamePanelType, type Connector, type ModuleManifest } from "@tavora/module-schema";
import type { ModuleNote } from "../shared/host-api";
import type { CatalogClient, CatalogEntry, CatalogVersion } from "./catalog-client";
import type { Permissions } from "./grants";
import { compareModuleVersions } from "../shared/module-version";

import type { CheckedZip, Installed } from "./installer";

/** How often the catalog is asked for updates while Tavora runs. */
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

/** A module the catalog keeps up to date: what is installed now. */
export interface CatalogInstalled {
  id: string;
  /** Whose data it uses: the first key of its publisher's account (installer.ts). */
  owner: string;
  version: string;
  /** What the installed version asks for. */
  asks: Permissions;
  /** The games the installed version is made for (its `games`); an update that runs with a game not in it asks again. */
  games?: readonly string[];
  /** One of Tavora's own modules that ships with the app: its listing counts when a trusted Tavora key signed it (no owner to match). */
  official?: true;
}

/** An update that asks for more than the installed version, checked and waiting for the user. */
export interface PendingUpdate {
  id: string;
  /** The key the listing names, which must have signed the zip. */
  signer: string;
  /** Whose data the module uses, as installed. */
  owner: string;
  /** The installed version it replaces. */
  from: string;
  version: string;
  /** What it asks for that the installed version did not. */
  asks: Permissions;
  /** The patch notes of the versions it brings, newest first. */
  notes: ModuleNote[];
  sha256: string;
  zip: Buffer;
  /**
   * Not newer than the installed version: `taken-back`, the version the catalog serves again after its developer took the
   * installed one back; `chosen`, an older version the user picked (Install this version). Each installs only through the
   * installer's going-back path, for exactly `sha256`.
   */
  back?: "taken-back" | "chosen";
  /** Why the installed version was taken back, as its developer said (plain text), for a `taken-back` update. */
  reason?: string;
}

/** What one check did. */
export interface CheckOutcome {
  updated: Installed[];
  waiting: PendingUpdate[];
  /** The catalog could not be asked, so nothing is known about updates. */
  unreachable?: true;
  /** How many updates were found but could not be downloaded. */
  failed?: number;
}

/**
 * The listings that are updates: same module and owner, a newer version, one this Tavora can run.
 * A listing's key counts as the owner when it is the installed module's first key or, by a signed
 * succession (`firstKey`, safety-lists.ts), a later key of the same account.
 */
export function findUpdates(
  index: readonly CatalogEntry[],
  installed: readonly CatalogInstalled[],
  tavoraVersion: string,
  firstKey: (key: string) => string = (key) => key,
  officialSigner: (key: string, sha256: string) => boolean = () => false,
): CatalogEntry[] {
  return newerListings(index, installed, firstKey, officialSigner).filter((entry) => !needsNewerListing(entry, tavoraVersion));
}

/**
 * The listings that would be updates but need a newer Tavora than this one. Nothing installs them (`findUpdates`
 * leaves them out); they are only told to the user, who has to update Tavora first.
 */
export function findNeedsNewer(
  index: readonly CatalogEntry[],
  installed: readonly CatalogInstalled[],
  tavoraVersion: string,
  firstKey: (key: string) => string = (key) => key,
  officialSigner: (key: string, sha256: string) => boolean = () => false,
): CatalogEntry[] {
  return newerListings(index, installed, firstKey, officialSigner).filter((entry) => needsNewerListing(entry, tavoraVersion));
}

/** The same rule as loading the module: a pre-release Tavora counts as its release. */
function needsNewerListing(entry: CatalogEntry, tavoraVersion: string): boolean {
  return entry.minTavora !== null && needsNewerTavora({ minTavora: entry.minTavora }, tavoraVersion);
}

/** The listings of an installed module's own account with a newer version, whatever Tavora they need. */
function newerListings(index: readonly CatalogEntry[], installed: readonly CatalogInstalled[], firstKey: (key: string) => string, officialSigner: (key: string, sha256: string) => boolean): CatalogEntry[] {
  const listed = new Map(index.map((entry) => [entry.id, entry]));
  const updates: CatalogEntry[] = [];
  for (const module of installed) {
    const entry = listed.get(module.id);
    if (!entry) continue;
    if (module.official ? !officialSigner(entry.owner, entry.zip.sha256) : firstKey(entry.owner) !== module.owner) continue;
    if (compareModuleVersions(entry.version, module.version) <= 0) continue;
    updates.push(entry);
  }
  return updates;
}

/** A newer version of an installed module that needs a newer Tavora than this one: shown, never installed. */
export interface NeedsNewerUpdate {
  version: string;
  /** The oldest Tavora it runs on (its `minTavora`). */
  needs: string;
}

/**
 * The listings lower than the installed version, from the same owner and runnable here: the catalog serves an older
 * version again, which happens when the installed one was taken back (`takenBack` tells). Never Tavora's own modules.
 */
export function findLower(index: readonly CatalogEntry[], installed: readonly CatalogInstalled[], tavoraVersion: string, firstKey: (key: string) => string = (key) => key): CatalogEntry[] {
  const listed = new Map(index.map((entry) => [entry.id, entry]));
  return installed.flatMap((module) => {
    const entry = listed.get(module.id);
    if (!entry || module.official || firstKey(entry.owner) !== module.owner) return [];
    if (compareModuleVersions(entry.version, module.version) >= 0) return [];
    if (entry.minTavora && needsNewerTavora({ minTavora: entry.minTavora }, tavoraVersion)) return [];
    return [entry];
  });
}

/**
 * Whether the installed version was taken back by its developer and `served` (the version the catalog lists now) was
 * not: then `served` is the installed one's update. Null when not; else the developer's reason, or "" without one. A
 * service from before 2026-12 marks no version, so nothing is ever taken back there.
 */
export function takenBack(versions: readonly CatalogVersion[], installed: string, served: string): string | null {
  const mine = versions.find((item) => item.version === installed);
  const next = versions.find((item) => item.version === served);
  if (!mine?.pulled || !next || next.pulled) return null;
  return mine.reason ?? "";
}

/**
 * What `after` asks for that `before` did not; connectors it asks for on request wait until the module needs them.
 * `afterWithGame`: the new version runs a panel while its game runs, asked when the installed one didn't, or when the
 * new one is made for a game the installed one wasn't (`games`, before and after).
 */
export function newAsks(
  before: Permissions,
  after: Pick<ModuleManifest, "permissions">["permissions"],
  afterWithGame = false,
  games: { before?: readonly string[]; after?: readonly string[] } = {},
): Permissions {
  const gamesBefore = new Set(games.before ?? []);
  const newGame = (games.after ?? []).some((game) => !gamesBefore.has(game));
  const hosts = new Set(before.network);
  const connectors = new Set(before.connectors);
  const folders = new Set(before.folders);
  const organize = (after.organize ?? []).map(organizeKey).filter((key) => !before.organize?.includes(key));
  return {
    network: after.network.filter((host) => !hosts.has(host)),
    connectors: connectorsAtAdd(after).filter((name: Connector) => !connectors.has(name)),
    folders: (after.folders ?? []).map(folderKey).filter((key) => !folders.has(key)),
    ...(organize.length > 0 ? { organize } : {}),
    ...(afterWithGame && (!before.withGame || newGame) ? { withGame: true } : {}),
  };
}

export function asksNothing(asks: Permissions): boolean {
  return asks.network.length === 0 && asks.connectors.length === 0 && asks.folders.length === 0 && !asks.organize?.length && !asks.withGame;
}

/**
 * The notes of the versions newer than the installed one, up to the update, newest first; a version its developer took
 * back is left out, as it never comes. Without a version list (an older service, or none could be read) the listing's
 * own notes stand for the update.
 */
export function notesSince(versions: readonly CatalogVersion[], from: string, to: string, fallback: readonly string[]): ModuleNote[] {
  const between = versions
    .filter((item) => !item.pulled && compareModuleVersions(item.version, from) > 0 && compareModuleVersions(item.version, to) <= 0 && item.notes.length > 0)
    .sort((a, b) => compareModuleVersions(b.version, a.version))
    .map((item) => ({ version: item.version, ...(item.publishedAt ? { date: item.publishedAt.slice(0, 10) } : {}), notes: [...item.notes] }));
  if (between.length > 0 || versions.length > 0) return between;
  return fallback.length > 0 ? [{ version: to, notes: [...fallback] }] : [];
}

export interface CatalogUpdaterOptions {
  /** Whether updates that ask for nothing new install by themselves (a setting, off unless the user turned it on). */
  autoInstall?(): boolean;
  client: Pick<CatalogClient, "details" | "download"> & { index(options?: { official?: boolean }): Promise<CatalogEntry[] | null> };
  /** The modules installed from the catalog, as they are now. */
  installed(): CatalogInstalled[];
  tavoraVersion: string;
  /** The first key of a key's account by its successions (safety-lists.ts); without it, every key is its own. */
  firstKey?(key: string): string;
  /** Whether a key may sign Tavora's own modules (official-updates.ts); without it none do. */
  officialSigner?(key: string, sha256: string): boolean;
  /** Tavora's own modules are updated too: the index is asked for with them. */
  official?(): boolean;
  /**
   * Every installer check, nothing written (installer.ts `checkZipData`), against what is installed now. `back`: the hash
   * of the one zip that may go back to an older version (installer.ts InstallOptions `back`).
   */
  check(zip: Buffer, expect: { id: string; owner: string }, back?: string): Promise<CheckedZip>;
  /** Installs a zip by every installer rule, as a catalog module, and reloads its panels. `back` as for `check`. */
  install(zip: Buffer, expect: { id: string; owner: string }, back?: string): Promise<Installed>;
  /** Whether the user keeps this module at its version (Keep this version): its updates wait, also with autoInstall on. */
  kept?(id: string): boolean;
  log?(line: string): void;
}

export class CatalogUpdater {
  private readonly pendingUpdates = new Map<string, PendingUpdate>();
  /** Newer versions found at the last check that need a newer Tavora; replaced by every check that reached the catalog. */
  private needsNewerUpdates = new Map<string, NeedsNewerUpdate>();
  private running: Promise<CheckOutcome> | null = null;
  /** The install going for each module, by the user's yes or by a check: one at a time, so it is never installed twice. */
  private readonly installing = new Map<string, Promise<{ installed: Installed; asks: Permissions }>>();

  constructor(private readonly options: CatalogUpdaterOptions) {}

  /** The update waiting for the user's yes for a module, if any. */
  pending(id: string): PendingUpdate | undefined {
    return this.pendingUpdates.get(id);
  }

  /** The newer version of a module that needs a newer Tavora (as of the last check), if any. Nothing installs it. */
  needsNewer(id: string): NeedsNewerUpdate | undefined {
    return this.needsNewerUpdates.get(id);
  }

  /** Forgets a waiting update, such as when its module was removed or replaced by hand. */
  forget(id: string): void {
    this.pendingUpdates.delete(id);
    this.needsNewerUpdates.delete(id);
  }

  /** Looks for updates once; a check asked for while one runs gets that one's outcome. Never throws. */
  check(): Promise<CheckOutcome> {
    this.running ??= this.run().finally(() => (this.running = null));
    return this.running;
  }

  /**
   * The user said yes to a waiting update (exactly `version`, the one they were shown): it is
   * installed by every installer rule again, against what is installed now.
   */
  apply(id: string, version: string): Promise<{ installed: Installed; asks: Permissions }> {
    // A second press, or a check installing the same update: the install going is the answer.
    const going = this.installing.get(id);
    if (going) return going;
    const pending = this.pendingUpdates.get(id);
    if (!pending || pending.version !== version) return Promise.reject(new Error(`no update of ${id} to ${version} is waiting`));
    return this.installOnce(id, pending.asks, () => this.installPending(pending));
  }

  /**
   * An older version the user picked (Install this version), checked already: it installs now when it asks for nothing
   * new; otherwise it waits as `chosen` for the user's yes (apply), like an update that asks for more.
   */
  goBack(pending: PendingUpdate & { back: "chosen" }): Promise<{ installed: Installed; asks: Permissions }> | null {
    if (!asksNothing(pending.asks)) {
      this.pendingUpdates.set(pending.id, pending);
      return null;
    }
    return this.installOnce(pending.id, pending.asks, () => this.installPending(pending));
  }

  /** Installs a waiting update's zip: one that goes back only as exactly that zip. */
  private installPending(pending: PendingUpdate): Promise<Installed> {
    return this.options.install(pending.zip, { id: pending.id, owner: pending.signer }, pending.back ? pending.sha256 : undefined);
  }

  /** Whether a module's update that asks for nothing new installs by itself: the setting is on and the user doesn't keep its version. */
  private installsItself(id: string): boolean {
    return this.options.autoInstall?.() === true && this.options.kept?.(id) !== true;
  }

  /** The versions the catalog serves again because the installed one was taken back, with the developer's reason. */
  private async takenBackUpdates(index: readonly CatalogEntry[], installed: readonly CatalogInstalled[]): Promise<{ entry: CatalogEntry; reason: string }[]> {
    const found: { entry: CatalogEntry; reason: string }[] = [];
    for (const entry of findLower(index, installed, this.options.tavoraVersion, this.options.firstKey?.bind(this.options))) {
      const module = installed.find((item) => item.id === entry.id)!;
      // Only here is the module's page asked for: the index alone can't say why the catalog went back.
      const versions = await this.options.client.details(entry.id).then(
        (details) => details.versions,
        () => null,
      );
      const reason = versions ? takenBack(versions, module.version, entry.version) : null;
      if (reason !== null) found.push({ entry, reason });
    }
    return found;
  }

  /** Installs one module's update unless one is going already, and forgets its waiting update once it is in. */
  private installOnce(id: string, asks: Permissions, install: () => Promise<Installed>): Promise<{ installed: Installed; asks: Permissions }> {
    const going = this.installing.get(id);
    if (going) return going;
    const run = install()
      .then((installed) => {
        this.pendingUpdates.delete(id);
        return { installed, asks };
      })
      .finally(() => this.installing.delete(id));
    this.installing.set(id, run);
    return run;
  }

  private async run(): Promise<CheckOutcome> {
    const outcome: CheckOutcome = { updated: [], waiting: [] };
    const installed = this.options.installed();
    // A waiting update whose module went, or that is no longer newer than what is installed, is dropped; one that goes
    // back, once the version it was found for is no longer the one installed.
    for (const [id, pending] of this.pendingUpdates) {
      const module = installed.find((item) => item.id === id);
      if (!module || module.owner !== pending.owner || (pending.back ? pending.from !== module.version : compareModuleVersions(pending.version, module.version) <= 0)) this.pendingUpdates.delete(id);
    }
    if (installed.length === 0) {
      this.needsNewerUpdates = new Map();
      return outcome;
    }
    const index = await this.options.client.index(this.options.official?.() ? { official: true } : undefined);
    if (!index) return { ...outcome, unreachable: true };
    // Only told, never installed or counted as waiting: there is nothing to do until Tavora itself is newer.
    const firstKey = this.options.firstKey?.bind(this.options);
    const officialSigner = this.options.officialSigner?.bind(this.options);
    this.needsNewerUpdates = new Map(
      findNeedsNewer(index, installed, this.options.tavoraVersion, firstKey, officialSigner).map((entry) => [entry.id, { version: entry.version, needs: entry.minTavora! }]),
    );
    const found: { entry: CatalogEntry; reason?: string }[] = [
      ...findUpdates(index, installed, this.options.tavoraVersion, firstKey, officialSigner).map((entry) => ({ entry })),
      ...(await this.takenBackUpdates(index, installed)),
    ];
    for (const { entry, reason } of found) {
      // The user is installing this one right now.
      if (this.installing.has(entry.id)) continue;
      const module = installed.find((item) => item.id === entry.id)!;
      /** Going back to the version the catalog serves again: only exactly its zip. */
      const back = reason !== undefined ? entry.zip.sha256 : undefined;
      const waiting = this.pendingUpdates.get(entry.id);
      if (waiting?.sha256 === entry.zip.sha256) {
        // Found while the setting was off, and nothing new is asked: turned on since, it installs now.
        if (asksNothing(waiting.asks) && this.installsItself(entry.id)) {
          try {
            outcome.updated.push((await this.installOnce(entry.id, waiting.asks, () => this.installPending(waiting))).installed);
            continue;
          } catch (error) {
            this.options.log?.(`catalog update of ${entry.id} to ${entry.version} not installed: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        outcome.waiting.push(waiting);
        continue;
      }
      let zip: Buffer;
      try {
        zip = await this.options.client.download(entry.zip);
      } catch (error) {
        // Not refused, just not here: the user hears that it could not be fetched.
        this.options.log?.(`catalog update of ${entry.id} to ${entry.version} not downloaded: ${error instanceof Error ? error.message : String(error)}`);
        outcome.failed = (outcome.failed ?? 0) + 1;
        continue;
      }
      try {
        // The zip must be signed by the listed key; the installer then checks it is this module's owner.
        const expect = { id: entry.id, owner: entry.owner };
        const checked = await this.options.check(zip, expect, back);
        const asks = newAsks(module.asks, checked.manifest.permissions, withGamePanelType(checked.manifest) !== null, { ...(module.games ? { before: module.games } : {}), after: checked.manifest.games });
        if (asksNothing(asks) && this.installsItself(entry.id)) {
          outcome.updated.push((await this.installOnce(entry.id, asks, () => this.options.install(zip, expect, back))).installed);
          continue;
        }
        // A version served again brings nothing new to read: the developer's reason says what it fixes.
        const versions: CatalogVersion[] = back
          ? []
          : await this.options.client.details(entry.id).then(
              (details) => details.versions,
              () => [],
            );
        const pending: PendingUpdate = {
          id: entry.id,
          signer: entry.owner,
          owner: module.owner,
          from: module.version,
          version: checked.manifest.version,
          asks,
          notes: back ? [] : notesSince(versions, module.version, checked.manifest.version, entry.notes),
          sha256: entry.zip.sha256,
          zip,
          ...(back ? { back: "taken-back" as const, ...(reason ? { reason } : {}) } : {}),
        };
        // Installed another way while this check ran (a zip by hand, the user's yes): what it compared with is gone.
        const now = this.options.installed().find((item) => item.id === entry.id);
        if (!now || now.version !== module.version || now.owner !== module.owner || this.installing.has(entry.id)) continue;
        this.pendingUpdates.set(entry.id, pending);
        outcome.waiting.push(pending);
      } catch (error) {
        // A refused or failed update changes nothing; the installed version keeps running.
        this.options.log?.(`catalog update of ${entry.id} to ${entry.version} not installed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return outcome;
  }
}
