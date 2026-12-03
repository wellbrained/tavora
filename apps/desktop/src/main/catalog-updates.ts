// Keeps modules installed from the catalog up to date (catalog threat model, C3, C4, C11). The whole
// index is downloaded and compared on the PC, so the service never learns what a user has. An
// update goes through every installer rule before anything else: the zip must be the listed one,
// from the module's owner and newer than what is installed. Only when the user turned on
// "Update modules automatically" does one that asks for nothing new install at once (its panels
// reload); every other update waits, fully checked, until the user says yes, and the installed
// version keeps running until then. One that asks for new network hosts or connectors always waits.
// Two updates go back instead of forward, each only for exactly one zip (installer.ts `back`): the version the catalog
// serves again after the installed one was taken back by its developer (`taken-back`, shown as an update), and an older
// version the user picked on the module's page (`chosen`, Install this version). Neither ever installs by itself: the
// module page that says a version was taken back isn't signed, so going back always waits for the user's press. A module
// whose user keeps its version (`kept`) never updates by itself either.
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
  /**
   * Whether the index is wanted even with nothing installed from the catalog: new modules for the user's games are found
   * in it (new-modules.ts). The whole index is read as for updates, so the service learns nothing new.
   */
  wantsIndex?(): boolean;
  /** Each index a check read, also with nothing installed while `wantsIndex`: new modules are looked for in it. */
  readIndex?(index: CatalogEntry[]): void;
  log?(line: string): void;
}

export class CatalogUpdater {
  private readonly pendingUpdates = new Map<string, PendingUpdate>();
  /** Newer versions found at the last check that need a newer Tavora; replaced by every check that reached the catalog. */
  private needsNewerUpdates = new Map<string, NeedsNewerUpdate>();
  /**
   * An older version the user picked (Install this version) that asks for more and waits for their yes in the consent
   * dialog: its own slot, so it never hides a waiting update and a check never replaces it.
   */
  private readonly chosen = new Map<string, PendingUpdate & { back: "chosen" }>();
  /**
   * What the module's page said about a lower version the catalog serves, by module, installed version and served zip: the
   * developer's reason ("" without one) when the installed version was taken back, else null. Asked once for each, so a
   * taken-back module that waits isn't named to the service at every check.
   */
  private readonly takenBackSeen = new Map<string, string | null>();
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

  /** The older version the user picked that waits for their yes, if any. */
  goingBack(id: string): (PendingUpdate & { back: "chosen" }) | undefined {
    return this.chosen.get(id);
  }

  /**
   * What waits at `version` for a module: with `goingBack` the older version the user picked, with false a waiting update,
   * and without it whichever is at that version (a waiting update first).
   */
  waitingAt(id: string, version: string, goingBack?: boolean): PendingUpdate | undefined {
    const update = goingBack === true ? undefined : this.pendingUpdates.get(id);
    if (update?.version === version) return update;
    const back = goingBack === false ? undefined : this.chosen.get(id);
    return back?.version === version ? back : undefined;
  }

  /** Whether an install of this module is going now (an update by a check or the user's yes). */
  busy(id: string): boolean {
    return this.installing.has(id);
  }

  /** Forgets a waiting update and an older version waiting, such as when its module was removed or replaced by hand. */
  forget(id: string): void {
    this.pendingUpdates.delete(id);
    this.chosen.delete(id);
    this.needsNewerUpdates.delete(id);
  }

  /** The user cancelled the consent dialog for an older version they picked: it no longer waits. */
  forgetGoingBack(id: string): void {
    this.chosen.delete(id);
  }

  /** Looks for updates once; a check asked for while one runs gets that one's outcome. Never throws. */
  check(): Promise<CheckOutcome> {
    this.running ??= this.run().finally(() => (this.running = null));
    return this.running;
  }

  /**
   * The user said yes to a waiting update (exactly `version`, the one they were shown), or with `goingBack` to the older
   * version they picked: it is installed by every installer rule again, against what is installed now.
   */
  apply(id: string, version: string, goingBack = false): Promise<{ installed: Installed; asks: Permissions }> {
    // A second press, or a check installing the same update: the install going is the answer.
    const going = this.installing.get(id);
    if (going) return going;
    const pending = this.waitingAt(id, version, goingBack);
    if (!pending) return Promise.reject(new Error(`no update of ${id} to ${version} is waiting`));
    return this.installOnce(id, pending.asks, () => this.installPending(pending));
  }

  /**
   * An older version the user picked (Install this version), checked already: it installs now when it asks for nothing
   * new; otherwise it waits as `chosen` for the user's yes (apply with goingBack), like an update that asks for more.
   * Never while another install of the module goes: that one would be the answer, and it may be another version.
   */
  goBack(pending: PendingUpdate & { back: "chosen" }): Promise<{ installed: Installed; asks: Permissions }> | null {
    if (this.installing.has(pending.id)) return Promise.reject(new Error(`${pending.id} is being installed`));
    if (!asksNothing(pending.asks)) {
      this.chosen.set(pending.id, pending);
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

  /**
   * The versions the catalog serves again because the installed one was taken back, with the developer's reason, and the
   * modules whose page couldn't be read now (`unsure`: what waits for them stays).
   */
  private async takenBackUpdates(index: readonly CatalogEntry[], installed: readonly CatalogInstalled[]): Promise<{ found: { entry: CatalogEntry; reason: string }[]; unsure: Set<string> }> {
    const found: { entry: CatalogEntry; reason: string }[] = [];
    const unsure = new Set<string>();
    for (const entry of findLower(index, installed, this.options.tavoraVersion, this.options.firstKey?.bind(this.options))) {
      const module = installed.find((item) => item.id === entry.id)!;
      const key = `${entry.id}|${module.version}|${entry.zip.sha256}`;
      let reason = this.takenBackSeen.get(key);
      if (reason === undefined) {
        // Only here is the module's page asked for: the index alone can't say why the catalog went back.
        const versions = await this.options.client.details(entry.id).then(
          (details) => details.versions,
          () => null,
        );
        if (!versions) {
          unsure.add(entry.id);
          continue;
        }
        reason = takenBack(versions, module.version, entry.version);
        if (this.takenBackSeen.size >= 1000) this.takenBackSeen.clear();
        this.takenBackSeen.set(key, reason);
      }
      if (reason !== null) found.push({ entry, reason });
    }
    return { found, unsure };
  }

  /** Installs one module's update unless one is going already, and forgets what waited for it once it is in. */
  private installOnce(id: string, asks: Permissions, install: () => Promise<Installed>): Promise<{ installed: Installed; asks: Permissions }> {
    const going = this.installing.get(id);
    if (going) return going;
    const run = install()
      .then((installed) => {
        this.pendingUpdates.delete(id);
        this.chosen.delete(id);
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
    const gone = (id: string, pending: PendingUpdate) => {
      const module = installed.find((item) => item.id === id);
      return !module || module.owner !== pending.owner || (pending.back ? pending.from !== module.version : compareModuleVersions(pending.version, module.version) <= 0);
    };
    for (const [id, pending] of this.pendingUpdates) if (gone(id, pending)) this.pendingUpdates.delete(id);
    for (const [id, pending] of this.chosen) if (gone(id, pending)) this.chosen.delete(id);
    if (installed.length === 0) {
      this.needsNewerUpdates = new Map();
      // Nothing to update: the index is read only for new modules, and a catalog out of reach changes nothing here.
      if (!this.options.wantsIndex?.()) return outcome;
      const index = await this.options.client.index(this.options.official?.() ? { official: true } : undefined);
      if (index) this.options.readIndex?.(index);
      return outcome;
    }
    const index = await this.options.client.index(this.options.official?.() ? { official: true } : undefined);
    if (!index) return { ...outcome, unreachable: true };
    this.options.readIndex?.(index);
    // Only told, never installed or counted as waiting: there is nothing to do until Tavora itself is newer.
    const firstKey = this.options.firstKey?.bind(this.options);
    const officialSigner = this.options.officialSigner?.bind(this.options);
    this.needsNewerUpdates = new Map(
      findNeedsNewer(index, installed, this.options.tavoraVersion, firstKey, officialSigner).map((entry) => [entry.id, { version: entry.version, needs: entry.minTavora! }]),
    );
    const lower = await this.takenBackUpdates(index, installed);
    // A version served again that the catalog no longer serves, or whose page no longer says the installed one was taken
    // back, no longer waits. One whose page couldn't be read now stays until a check can tell.
    for (const [id, pending] of this.pendingUpdates) {
      if (pending.back === "taken-back" && !lower.unsure.has(id) && !lower.found.some(({ entry }) => entry.id === id && entry.zip.sha256 === pending.sha256)) this.pendingUpdates.delete(id);
    }
    const found: { entry: CatalogEntry; reason?: string }[] = [
      ...findUpdates(index, installed, this.options.tavoraVersion, firstKey, officialSigner).map((entry) => ({ entry })),
      ...lower.found,
    ];
    for (const { entry, reason } of found) {
      // The user is installing this one right now.
      if (this.installing.has(entry.id)) continue;
      const module = installed.find((item) => item.id === entry.id)!;
      // Going back to the version the catalog serves again: only exactly its zip, and never by itself. The module's page
      // that says the installed version was taken back isn't signed, so going back always waits for the user's press.
      const back = reason !== undefined ? entry.zip.sha256 : undefined;
      const waiting = this.pendingUpdates.get(entry.id);
      if (waiting?.sha256 === entry.zip.sha256) {
        // Found while the setting was off, and nothing new is asked: turned on since, it installs now.
        if (!waiting.back && asksNothing(waiting.asks) && this.installsItself(entry.id)) {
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
        // Going back, the zip must be exactly the version the catalog lists, never another older one.
        if (back && checked.manifest.version !== entry.version) throw new Error(`the zip is ${checked.manifest.version}, not the listed ${entry.version}`);
        const asks = newAsks(module.asks, checked.manifest.permissions, withGamePanelType(checked.manifest) !== null, { ...(module.games ? { before: module.games } : {}), after: checked.manifest.games });
        if (!back && asksNothing(asks) && this.installsItself(entry.id)) {
          outcome.updated.push((await this.installOnce(entry.id, asks, () => this.options.install(zip, expect))).installed);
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
