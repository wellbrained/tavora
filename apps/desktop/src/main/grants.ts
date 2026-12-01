// Module grants (the decision log, module grants row of 2026-10-16): the user's stored yes to
// what a module asks for in `permissions`. Kept in grants.json in the data folder, outside every
// module's own folder, for the module's owner (publisher) and id, with the version that was granted.
// A grant only covers what the module's current manifest still asks for, and every gated call
// checks it again, so revoking takes effect at once.
import path from "node:path";
import { connectorsAtAdd, folderKey, isConnector, isModuleId, isNetworkEntry, isOwnerId, organizeKey, parseFolderKey, parseOrganizeKey, withGamePanelType, type Connector, type ModuleManifest, allowedOrganizeTypes, type FileRules } from "@tavora/module-schema";
import { SAVED_FILES, SavedFile } from "./saved-file";

export const GRANTS_FILE = "grants.json";

/** What a module may do, as far as grants decide it. */
export interface Permissions {
  /** Hosts for network.fetch. */
  network: string[];
  /** Connectors whose sign-in the module may use (ai-usage). */
  connectors: Connector[];
  /** Folders on this PC to read, each as its folderKey (path and both extension lists). */
  folders: string[];
  /**
   * Files Tavora organizes for the module, each as its organizeKey (path and types); left out when there are none.
   * Never a folderKey: a yes to read a folder is none to organize it.
   */
  organize?: string[];
  /**
   * Running a panel hidden while the module's game runs (a panel type's `withGame`). In what is asked, missing or
   * allowed it is true or left out; in a stored grant, false means the user switched it off in Settings, which counts
   * as answered, so it isn't asked again until a version newly asks for it (catalog-updates.ts newAsks).
   */
  withGame?: boolean;
}

export interface Grant extends Permissions {
  /** The module version the user last answered for. */
  version: string;
  /** When the user last granted something to it. */
  grantedAt: string;
  /**
   * With `withGame` true: the games (the manifest's `games`) the yes was for. A version made for a game not in it is
   * asked again, as when it first brought `withGame`.
   */
  withGameFor?: string[];
  /**
   * What of `organize` the user took back: an answer too, so the module goes on reading and isn't asked again. The
   * user allows it again in Settings.
   */
  organizeOff?: string[];
  /**
   * When each key of `organize` last became one the module may use (ISO time): granted, allowed again, or its folder
   * readable again. Automatic counts only when it was turned on after that (organize-host.ts), so it never comes back by
   * itself after the grant was gone: a module removed and added again, a folder taken back, or a grants file an older
   * Tavora wrote.
   */
  organizeAt?: Record<string, string>;
}

/** The module a grant is for: who publishes it and what it asks for. */
export interface GrantSubject {
  owner: string;
  /** `games`: the games it is made for; left out, none (only test subjects and modules that don't run with a game). */
  manifest: Pick<ModuleManifest, "id" | "version" | "permissions" | "panels"> & { games?: readonly string[] };
}

type GrantFile = { version: number; owners: Record<string, Record<string, Grant>> };

const EMPTY: Permissions = { network: [], connectors: [], folders: [] };

/** What a manifest asks for, with the optional connectors filled in. */
function asked(manifest: GrantSubject["manifest"]): Permissions {
  return {
    network: manifest.permissions.network,
    connectors: manifest.permissions.connectors ?? [],
    folders: (manifest.permissions.folders ?? []).map(folderKey),
    ...organizePart((manifest.permissions.organize ?? []).map(organizeKey)),
    ...(asksWithGame(manifest) ? { withGame: true } : {}),
  };
}

/** `organize` of Permissions, left out when there is nothing in it. */
const organizePart = (keys: string[]): { organize?: string[] } => (keys.length > 0 ? { organize: keys } : {});

/** Whether the module asks to run a panel while its game runs (one of its panel types has `withGame`). */
export function asksWithGame(manifest: Pick<ModuleManifest, "panels">): boolean {
  return withGamePanelType(manifest) !== null;
}

/** Whether a stored yes to running with the game covers every game the manifest is made for now. */
function withGameCovers(manifest: GrantSubject["manifest"], grant: Grant | undefined): boolean {
  if (grant?.withGame !== true) return false;
  const covered = new Set(grant.withGameFor ?? []);
  return (manifest.games ?? []).every((game) => covered.has(game));
}

function sanitizeGrant(value: unknown): Grant | null {
  if (typeof value !== "object" || value === null) return null;
  const { version, grantedAt, network, connectors = [], folders = [], organize, organizeOff, organizeAt, withGame, withGameFor } = value as Record<string, unknown>;
  if (typeof version !== "string" || typeof grantedAt !== "string" || !Array.isArray(network) || !Array.isArray(connectors) || !Array.isArray(folders)) return null;
  return {
    version,
    grantedAt,
    network: [...new Set(network.filter(isNetworkEntry))],
    connectors: [...new Set(connectors.filter(isConnector))],
    folders: [...new Set(folders.filter((key): key is string => parseFolderKey(key) !== null))],
    ...organizePart(organizeKeys(organize)),
    ...organizeOffPart(organizeKeys(organizeOff)),
    // A key granted before its time was kept counts from the grant's time, fixed now, so a later grant of something
    // else (which moves grantedAt) doesn't turn its automatic off.
    ...organizeAtPart({ ...Object.fromEntries(organizeKeys(organize).map((key) => [key, grantedAt])), ...organizeTimes(organizeAt) }),
    // Anything but true or false is as if never answered.
    ...(typeof withGame === "boolean" ? { withGame } : {}),
    ...(withGame === true && Array.isArray(withGameFor) ? { withGameFor: [...new Set(withGameFor.filter((game): game is string => typeof game === "string"))] } : {}),
  };
}

/** The organizeKeys in a saved list, each once; none when it is no list. */
function organizeKeys(list: unknown): string[] {
  return Array.isArray(list) ? [...new Set(list.filter((key): key is string => parseOrganizeKey(key) !== null))] : [];
}
const organizeOffPart = (keys: string[]): { organizeOff?: string[] } => (keys.length > 0 ? { organizeOff: keys } : {});
const organizeAtPart = (times: Record<string, string>): { organizeAt?: Record<string, string> } => (Object.keys(times).length > 0 ? { organizeAt: times } : {});

/** The saved times of organizeAt: only organizeKeys with a time that can be read. */
function organizeTimes(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => parseOrganizeKey(entry[0]) !== null && typeof entry[1] === "string" && !Number.isNaN(Date.parse(entry[1]))));
}

/** Reads grants.json, keeping only well-formed entries; anything else is as if never granted. */
export function sanitizeGrants(raw: unknown): Map<string, Map<string, Grant>> {
  const owners = new Map<string, Map<string, Grant>>();
  const source = (raw as Partial<GrantFile> | null)?.owners;
  if (typeof source !== "object" || source === null) return owners;
  for (const [owner, modules] of Object.entries(source)) {
    if (!isOwnerId(owner) || typeof modules !== "object" || modules === null) continue;
    for (const [id, value] of Object.entries(modules)) {
      const grant = sanitizeGrant(value);
      if (!isModuleId(id) || !grant) continue;
      if (!owners.has(owner)) owners.set(owner, new Map());
      owners.get(owner)!.set(id, grant);
    }
  }
  return owners;
}

/**
 * What the manifest asks for that the grant does not cover yet, as the consent dialog asks it when the module is added:
 * connectors it asks for on request (permissions.onRequest) wait until the module first needs them.
 */
export function missingPermissions(manifest: GrantSubject["manifest"], grant: Grant | undefined): Permissions {
  const ask = { network: manifest.permissions.network, connectors: connectorsAtAdd(manifest.permissions), folders: asked(manifest).folders };
  const hosts = new Set(grant?.network ?? []);
  const connectors = new Set(grant?.connectors ?? []);
  const folders = new Set(grant?.folders ?? []);
  // Taken back in Settings is an answer too.
  const organize = new Set([...(grant?.organize ?? []), ...(grant?.organizeOff ?? [])]);
  return {
    network: ask.network.filter((host) => !hosts.has(host)),
    connectors: ask.connectors.filter((name) => !connectors.has(name)),
    folders: ask.folders.filter((key) => !folders.has(key)),
    ...organizePart((asked(manifest).organize ?? []).filter((key) => !organize.has(key))),
    // Switched off in Settings is an answer too; a yes for other games than the module is made for now is not.
    ...(asksWithGame(manifest) && (grant?.withGame === undefined || (grant.withGame === true && !withGameCovers(manifest, grant))) ? { withGame: true } : {}),
  };
}

/** What a grant allows now: only what the current manifest still asks for. */
export function effectivePermissions(manifest: GrantSubject["manifest"], grant: Grant | undefined): Permissions {
  if (!grant) return EMPTY;
  const ask = asked(manifest);
  const hosts = new Set(grant.network);
  const connectors = new Set(grant.connectors);
  const folders = new Set(grant.folders);
  // Only in a folder it may read now, with the lists it has now; one taken back is never allowed.
  const off = new Set(grant.organizeOff ?? []);
  const readable = new Set((manifest.permissions.folders ?? []).filter((entry) => folders.has(folderKey(entry))).map((entry) => entry.path));
  const organize = new Set((grant.organize ?? []).filter((key) => !off.has(key) && readable.has(parseOrganizeKey(key)?.path ?? "")));
  return {
    network: ask.network.filter((host) => hosts.has(host)),
    connectors: ask.connectors.filter((name) => connectors.has(name)),
    folders: ask.folders.filter((key) => folders.has(key)),
    ...organizePart((ask.organize ?? []).filter((key) => organize.has(key))),
    ...(ask.withGame && withGameCovers(manifest, grant) ? { withGame: true } : {}),
  };
}

export class GrantStore {
  private constructor(
    private readonly file: SavedFile,
    private readonly owners: Map<string, Map<string, Grant>>,
    private readonly now: () => Date,
  ) {}

  static async load(userData: string, now: () => Date = () => new Date()): Promise<GrantStore> {
    const file = new SavedFile(path.join(userData, GRANTS_FILE), SAVED_FILES[GRANTS_FILE]);
    return new GrantStore(file, sanitizeGrants(await file.read()), now);
  }

  /** The stored grant of a module, whatever its current manifest asks for. */
  get(owner: string, moduleId: string): Readonly<Grant> | undefined {
    return this.owners.get(owner)?.get(moduleId);
  }

  /** What the module may do right now. Asked on every gated call. */
  allowed(subject: GrantSubject): Permissions {
    return effectivePermissions(subject.manifest, this.get(subject.owner, subject.manifest.id));
  }

  /** When the module could last start to use an organize key it may use now (ms since 1970), or null when it may not. */
  organizeSince(subject: GrantSubject, key: string): number | null {
    const grant = this.get(subject.owner, subject.manifest.id);
    if (!effectivePermissions(subject.manifest, grant).organize?.includes(key)) return null;
    // Granted by a Tavora that didn't keep the time yet: from when the module was last granted something.
    return Date.parse(grant?.organizeAt?.[key] ?? grant!.grantedAt);
  }

  /** What the module asks for and the user has not granted. */
  missing(subject: GrantSubject): Permissions {
    return missingPermissions(subject.manifest, this.get(subject.owner, subject.manifest.id));
  }

  /**
   * Records the user's yes to some of what the module asks for (all of it when `what` is left out).
   * Only what the manifest asks for can be granted; what was granted before stays.
   */
  grant(subject: GrantSubject, what: Permissions = asked(subject.manifest)): Promise<void> {
    return this.change(() => {
      const { owner, manifest } = subject;
      const ask = asked(manifest);
      const previous = this.get(owner, manifest.id);
      const network = [...new Set([...(previous?.network ?? []), ...what.network.filter((host) => ask.network.includes(host))])];
      const connectors = [...new Set([...(previous?.connectors ?? []), ...what.connectors.filter((name) => ask.connectors.includes(name))])];
      const folders = [...new Set([...(previous?.folders ?? []), ...what.folders.filter((key) => ask.folders.includes(key))])];
      // A yes puts away what was taken back of the same.
      const newOrganize = (what.organize ?? []).filter((key) => ask.organize?.includes(key));
      const organize = [...new Set([...(previous?.organize ?? []), ...newOrganize])];
      const organizeOff = (previous?.organizeOff ?? []).filter((key) => !newOrganize.includes(key));
      // Granted when asked and shown, for the games it is made for now; else what the user answered before stays (a
      // switch turned off too).
      const answer: Pick<Grant, "withGame" | "withGameFor"> =
        what.withGame === true && ask.withGame === true
          ? { withGame: true, withGameFor: [...(manifest.games ?? [])] }
          : { ...(previous?.withGame !== undefined ? { withGame: previous.withGame } : {}), ...(previous?.withGameFor ? { withGameFor: previous.withGameFor } : {}) };
      const grantedAt = this.now().toISOString();
      const next: Grant = { version: manifest.version, grantedAt, network, connectors, folders, ...organizePart(organize), ...organizeOffPart(organizeOff), ...answer };
      // A key the module may use now and couldn't before starts anew: automatic is off for it (organizeAt).
      const before = new Set(effectivePermissions(manifest, previous).organize ?? []);
      const times = { ...(previous?.organizeAt ?? {}) };
      for (const key of effectivePermissions(manifest, next).organize ?? []) if (!before.has(key)) times[key] = grantedAt;
      if (!this.owners.has(owner)) this.owners.set(owner, new Map());
      this.owners.get(owner)!.set(manifest.id, { ...next, ...organizeAtPart(times) });
      return () => this.restore(owner, manifest.id, previous);
    });
  }

  /**
   * Settings > Connections, "Runs while its game runs": the switch for a module that asks for it. Off is kept as an
   * answer, so the module isn't asked again; on is the user's yes. Nothing else of the grant changes.
   */
  setWithGame(subject: GrantSubject, on: boolean): Promise<void> {
    const { owner, manifest } = subject;
    if (!asksWithGame(manifest)) return Promise.resolve();
    return this.change(() => {
      const previous = this.get(owner, manifest.id);
      const now = this.now().toISOString();
      const { withGameFor: _games, ...base } = previous ?? { version: manifest.version, grantedAt: now, network: [], connectors: [], folders: [] };
      if (!this.owners.has(owner)) this.owners.set(owner, new Map());
      this.owners.get(owner)!.set(manifest.id, { ...base, ...(on ? { grantedAt: now, withGame: true, withGameFor: [...(manifest.games ?? [])] } : { withGame: false }) });
      return () => this.restore(owner, manifest.id, previous);
    });
  }

  /**
   * A version that no longer asks to run with its game forgets the answer, yes or off: a later version that brings it
   * back asks again, however it was installed (the catalog's updates ask as well, catalog-updates.ts newAsks).
   * Resolves true when there was an answer to forget.
   */
  async forgetWithGame(subject: GrantSubject): Promise<boolean> {
    const { owner, manifest } = subject;
    let forgot = false;
    await this.change(() => {
      const previous = this.get(owner, manifest.id);
      if (asksWithGame(manifest) || previous?.withGame === undefined) return null;
      const { withGame: _answer, withGameFor: _games, ...rest } = previous;
      this.owners.get(owner)!.set(manifest.id, rest);
      forgot = true;
      return () => this.restore(owner, manifest.id, previous);
    });
    return forgot;
  }

  /** Takes back some of a module's grant, or all of it when `what` is left out. Takes effect at the next call. */
  revoke(owner: string, moduleId: string, what?: Permissions): Promise<void> {
    return this.change(() => {
    const previous = this.get(owner, moduleId);
    if (!previous) return null;
    const takenHosts = new Set(what?.network ?? previous.network);
    const takenConnectors = new Set(what?.connectors ?? previous.connectors);
    const takenFolders = new Set(what?.folders ?? previous.folders);
    const network = previous.network.filter((host) => !takenHosts.has(host));
    const connectors = previous.connectors.filter((name) => !takenConnectors.has(name));
    const folders = previous.folders.filter((key) => !takenFolders.has(key));
    // Taken back on its own, organizing stays answered (off), so the module goes on and isn't asked again.
    const takenOrganize = what?.organize ?? [];
    const organize = (previous.organize ?? []).filter((key) => !takenOrganize.includes(key));
    const organizeOff = [...new Set([...(previous.organizeOff ?? []), ...(previous.organize ?? []).filter((key) => takenOrganize.includes(key))])];
    // Taken back on its own, running with the game stays answered (off), so it isn't asked again.
    const off = what?.withGame === true && previous.withGame !== undefined;
    const withGame = off ? false : previous.withGame;
    if (what && (network.length + connectors.length + folders.length + organize.length + organizeOff.length > 0 || withGame !== undefined)) {
      const { withGameFor, organize: _organize, organizeOff: _off, ...kept } = previous;
      this.owners.get(owner)!.set(moduleId, { ...kept, network, connectors, folders, ...organizePart(organize), ...organizeOffPart(organizeOff), ...(withGame !== undefined ? { withGame } : {}), ...(!off && withGameFor ? { withGameFor } : {}) });
    }
    else this.owners.get(owner)!.delete(moduleId);
    if (this.owners.get(owner)!.size === 0) this.owners.delete(owner);
    // A revoke that can't be saved stays taken back in memory: that is the safe side.
    return () => undefined;
    });
  }

  /** Changes wait for each other, so each reads the state the last one left and a rollback undoes just its own. */
  private chain: Promise<unknown> = Promise.resolve();

  /**
   * Runs `apply` once earlier changes are saved. It changes memory and returns how to undo that (or null when nothing
   * changed); the change is saved, and undone when the save fails.
   */
  private change(apply: () => (() => void) | null): Promise<void> {
    const run = this.chain.then(async () => {
      const undo = apply();
      if (!undo) return;
      try {
        await this.save();
      } catch (error) {
        undo();
        throw error;
      }
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** Puts a module's stored grant back as it was (none: removed). */
  private restore(owner: string, moduleId: string, previous: Grant | undefined): void {
    if (previous) {
      if (!this.owners.has(owner)) this.owners.set(owner, new Map());
      this.owners.get(owner)!.set(moduleId, previous);
    } else {
      this.owners.get(owner)?.delete(moduleId);
      if (this.owners.get(owner)?.size === 0) this.owners.delete(owner);
    }
  }

  private save(): Promise<void> {
    const owners: GrantFile["owners"] = {};
    for (const [owner, modules] of this.owners) owners[owner] = Object.fromEntries(modules);
    return this.file.write({ owners });
  }
}

/**
 * What a module still asks the user for, without organizing the file rules in force allow none of: asking for it would
 * do nothing, and the Allow dialog leaves it out. It is asked once the rules allow a type of it again. The same for
 * the view (host.ts) and for whether its panels wait (module-panels.ts needsAnswer), so a panel never waits on a
 * question with nothing in it.
 */
export function missingUnderRules(missing: Permissions, rules: FileRules): Permissions {
  if (!missing.organize?.length) return missing;
  const organize = missing.organize.filter((key) => {
    const entry = parseOrganizeKey(key);
    return entry !== null && allowedOrganizeTypes(entry, rules).length > 0;
  });
  const { organize: _, ...rest } = missing;
  return organize.length > 0 ? { ...rest, organize } : rest;
}
