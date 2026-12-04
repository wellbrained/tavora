import { readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { LOCAL_OWNER, manifestFiles, needsNewerTavora, OFFICIAL_OWNER, validateManifest, type ChangelogEntry, type ModuleManifest } from "@tavora/module-schema";
import { resolveAsset } from "./assets";
import { readModuleChangelog } from "./module-changelog";
import { moduleIconUrl } from "./module-icon";
import type { ModuleProblemKind, ModuleProblemValues } from "../shared/module-problem";
import { compareModuleVersions } from "../shared/module-version";

/**
 * Who publishes a module, shown to users next to its name. Official
 * modules ship with Tavora; every other module found on disk is local.
 * Community modules arrive with the catalog (Milestone E).
 */
export type Provenance = "official" | "local";

export interface InstalledModule {
  manifest: ModuleManifest;
  /** Real path of the package root; nothing outside it is ever served. */
  root: string;
  provenance: Provenance;
  /**
   * Who owns the module's data and browser storage: `official`, `local`, or
   * a publisher key's fingerprint (isOwnerId). Data is keyed by owner and id,
   * so a module that only claims another's id never sees its data (S5).
   */
  owner: string;
  /** Part of the host (the Browser), not a package on disk. */
  builtIn?: true;
  /**
   * The version of the copy that ships with Tavora, set on every module shipped in the app, also while a newer copy
   * downloaded from the catalogue runs instead (official-updates.ts).
   */
  shippedVersion?: string;
  /** This is the copy downloaded from the catalogue, not the shipped one. */
  downloaded?: true;
  /** Loaded from this development folder, as the user added it in Settings > Development. */
  developmentFolder?: string;
  /** The module's project folder: the development folder itself, or a folder directly inside it. */
  developmentProject?: string;
  /**
   * An installed folder whose files are no longer what its recorded publisher signed (installer.ts applyOwners): it
   * does not load, its manifest (version, permissions) is not trusted, and a zip from that publisher repairs it.
   */
  changed?: true;
}

export const MANIFEST = "tavora.module.json";

/** Module ids starting with this publisher are reserved for official modules. */
export const OFFICIAL_PREFIX = "tavora.";

/** The id the Browser is listed under in the module library; reserved like every `tavora.` id. */
export const BROWSER_MODULE_ID = "tavora.browser";

/**
 * The example modules that ship with Tavora as starting points for module
 * authors. Settings > Development lists them under Examples, to open or copy,
 * and the module library lists them under Development instead of next to the
 * modules users use.
 */
const EXAMPLE_MODULES = new Set([
  "local.example.vanilla-module",
  "local.example.react-module",
  "local.example.vue-module",
  "local.example.panels-module",
]);

export function isExampleModule(id: string): boolean {
  return EXAMPLE_MODULES.has(id);
}

/** A folder that looks like a module but could not be loaded, and why, in words a user can read. */
export interface ModuleProblem {
  folder: string;
  /** The folder's full path, so Settings can show it and open it. */
  path: string;
  message: string;
  /** For a development folder: its full path, so Settings shows the problem next to it. */
  developmentFolder?: string;
  /** For a project in a development folder: the project's full path. */
  developmentProject?: string;
  /** Why it did not load, so Settings can say it in the user's language; `values` are the details that text names. */
  kind?: ModuleProblemKind;
  values?: ModuleProblemValues;
  /** The name and version its manifest gives, when it has them, so Settings can name the module; its id too, when it has one. */
  about?: { name: string; version: string | null; id?: string };
  /** One of Tavora's own modules: kept only so its panels wait, never shown in Settings. */
  official?: true;
}

/**
 * Modules whose folder is there and whose manifest names them, but that cannot load right now: not built, being
 * rebuilt, invalid, or needing a newer Tavora. Their panels wait for them instead of being forgotten; only a module
 * that is gone loses its panels.
 */
export function waitingModules(problems: readonly ModuleProblem[]): Map<string, string> {
  const waiting = new Map<string, string>();
  for (const problem of problems) if (problem.about?.id) waiting.set(problem.about.id, problem.about.name);
  return waiting;
}

/** Problems that hide which modules a folder holds: the folder is not there, or a manifest can't be read. */
const UNSURE: ReadonlySet<ModuleProblem["kind"]> = new Set(["missing", "unreadable"]);

/**
 * Which panels keep waiting for their module instead of being forgotten: those of a module that can't load right now
 * (waitingModules), and every one while a development folder can't be found or a manifest can't be read. Then
 * Tavora can't tell a module that is gone from one it just can't see (a drive not connected, a manifest half
 * written while Tavora starts), and forgetting would drop the panels from every workspace for good. The price: while a
 * listed development folder stays missing, panels of a module removed by hand stay as unavailable slots (Settings
 * shows the missing folder); uninstalling closes a module's panels itself.
 */
export function panelsWait(problems: readonly ModuleProblem[]): (moduleId: string) => boolean {
  const waiting = waitingModules(problems);
  const unsure = problems.some((problem) => !problem.about?.id && UNSURE.has(problem.kind));
  return (moduleId) => unsure || waiting.has(moduleId);
}

export interface ModuleSources {
  /** Modules that ship with Tavora. Searched first, so they win over a local copy. */
  official?: string[];
  /**
   * Folders a developer added (Settings > Development): a module project, or a folder with several
   * projects directly inside it (see developmentProjects). They come before the other local
   * folders, so a project wins over an installed copy of the same module.
   */
  development?: string[];
  local?: string[];
  /**
   * Copies of the shipped modules downloaded from the catalogue, one folder per id in `dir`. One runs instead of the
   * shipped copy only when `trusted` says so and it is newer; otherwise the shipped copy stays.
   */
  officialUpdates?: { dir: string; trusted(id: string, dir: string): Promise<boolean> };
  /** This Tavora's version; a module whose `minTavora` is newer is not loaded. */
  tavoraVersion?: string;
}

/**
 * Finds module packages in each directory: the directory itself if it has a
 * manifest, otherwise its direct children. Invalid packages are skipped with
 * a warning so one broken module never blocks startup. Provenance comes from
 * where a module was found, never from its manifest, so a local module
 * cannot pass itself off as official.
 */
export async function discoverModules(
  { official = [], development = [], local = [], officialUpdates, tavoraVersion }: ModuleSources,
  problems: ModuleProblem[] = [],
): Promise<Map<string, InstalledModule>> {
  const modules = new Map<string, InstalledModule>();
  const dirs = [
    ...official.map((dir) => ({ dir, provenance: "official" as const, development: false })),
    ...development.map((dir) => ({ dir, provenance: "local" as const, development: true })),
    ...local.map((dir) => ({ dir, provenance: "local" as const, development: false })),
  ];
  for (const { dir, provenance, development: fromProject } of dirs) {
    const project = fromProject ? await developmentProjects(dir) : undefined;
    if (project === "missing") problems.push({ folder: path.basename(dir), path: dir, message: "this folder can't be found", developmentFolder: dir, kind: "missing" });
    else if (project?.length === 0) {
      problems.push({ folder: path.basename(dir), path: dir, message: "there is no tavora.module.json in this folder or in the folders directly inside it", developmentFolder: dir, kind: "no-module" });
    }
    const found =
      project === undefined
        ? await candidates(dir, () => problems.push({ folder: path.basename(dir), path: dir, message: "this folder can't be read", kind: "missing", ...(provenance === "official" ? { official: true as const } : {}) }))
        : project === "missing"
          ? []
          : project;
    // Every candidate's files are read at once; what each found is reported and kept in folder order, as one by one.
    const loads = found.map((candidate) => {
      const reports: Parameters<LoadReport>[] = [];
      const loading = loadModule(candidate, provenance, tavoraVersion, (...args) => void reports.push(args)).then(
        (installed) => ({ installed }),
        (error: unknown) => ({ error }),
      );
      return { candidate, reports, loading };
    });
    for (const { candidate, reports, loading } of loads) {
      const report = (message: string, kind?: ModuleProblem["kind"], about?: ModuleProblem["about"], values?: ModuleProblemValues) =>
        problems.push({
          folder: path.basename(candidate),
          path: candidate,
          message,
          ...(fromProject ? { developmentFolder: dir, developmentProject: candidate } : {}),
          ...(kind ? { kind } : {}),
          ...(values ? { values } : {}),
          ...(about ? { about } : {}),
          ...(provenance === "official" ? { official: true as const } : {}),
        });
      const loaded = await loading;
      // Tavora's own modules show no problems in Settings, but one that can't load keeps its panels waiting.
      // A manifest that can't be read right now is kept too: without it every panel waits, instead of being dropped.
      for (const [message, kind, about, values] of reports) if (provenance === "local" || about?.id || kind === "unreadable") report(message, kind, about, values);
      if ("error" in loaded) throw loaded.error;
      const { installed } = loaded;
      if (!installed) continue;
      if (fromProject) {
        installed.developmentFolder = dir;
        installed.developmentProject = candidate;
      }
      const { id } = installed.manifest;
      const about = { name: installed.manifest.name, version: installed.manifest.version };
      if (provenance !== "official" && id.startsWith(OFFICIAL_PREFIX)) {
        console.warn(`[tavora] module id ${id} in ${candidate} is reserved for official Tavora modules; skipping it`);
        report("its id is reserved for Tavora's own modules", "reserved-id", about);
        continue;
      }
      if (provenance !== "official" && installed.manifest.permissions.webAssembly === true) {
        console.warn(`[tavora] module ${id} in ${candidate} asks to run WebAssembly, which only Tavora's own modules may; skipping it`);
        report("permissions.webAssembly is only for Tavora's own modules", "webassembly", about);
        continue;
      }
      if (modules.has(id)) {
        console.warn(`[tavora] duplicate module id ${id} in ${candidate}; keeping the first one`);
        if (provenance === "local") report("another module with the same id is already loaded", "duplicate-id", about);
        continue;
      }
      if (provenance === "official") installed.shippedVersion = installed.manifest.version;
      modules.set(id, installed);
    }
  }
  if (officialUpdates) await useDownloaded(modules, officialUpdates, tavoraVersion);
  return modules;
}

/**
 * Puts the newest trusted copy downloaded from the catalogue in place of a shipped module. Only a shipped id can be
 * updated, only to a newer version, and only when the copy passes `trusted`; the shipped copy stays the fallback.
 * The result is as official as the shipped copy (same owner, so the same data), with the same rights.
 */
async function useDownloaded(modules: Map<string, InstalledModule>, { dir, trusted }: NonNullable<ModuleSources["officialUpdates"]>, tavoraVersion: string | undefined): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const shipped = modules.get(entry.name);
    if (!entry.isDirectory() || shipped?.shippedVersion === undefined || shipped.downloaded) continue;
    const folder = path.join(dir, entry.name);
    if (!(await trusted(entry.name, folder))) continue;
    const copy = await loadModule(folder, "official", tavoraVersion, () => undefined);
    if (!copy || copy.manifest.id !== entry.name || compareModuleVersions(copy.manifest.version, shipped.shippedVersion) <= 0) continue;
    modules.set(entry.name, { ...copy, shippedVersion: shipped.shippedVersion, downloaded: true });
  }
}

/** A folder directly inside a development folder that may be a module project: not hidden, not node_modules. */
export function mayHoldProject(name: string): boolean {
  return !name.startsWith(".") && name !== "node_modules";
}

/**
 * The module projects in a development folder: the folder itself when it has a manifest, else
 * every folder directly inside it that has one, so a developer can add the folder they keep all
 * their modules in. Never deeper, so node_modules and build output are not searched.
 * "missing" when the folder is gone or can't be read right now: Tavora can't tell which modules it holds, so their
 * panels wait (panelsWait). A folder inside it that is busy for a moment counts as a project: reading its manifest then
 * reports it, and panels wait until it is free. One Tavora may not read at all (a system folder on a drive) never held
 * a module it could load, so it isn't one, or every panel would wait for good.
 */
export async function developmentProjects(dir: string): Promise<string[] | "missing"> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return "missing";
  }
  if (entries.some((entry) => entry.isFile() && entry.name === MANIFEST)) return [dir];
  const projects: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !mayHoldProject(entry.name)) continue;
    const child = path.join(dir, entry.name);
    try {
      if ((await readdir(child, { withFileTypes: true })).some((item) => item.isFile() && item.name === MANIFEST)) projects.push(child);
    } catch (error) {
      if (isBusy(error)) projects.push(child);
    }
  }
  return projects.sort((a, b) => a.localeCompare(b));
}

/**
 * The folder a module's build goes into: the first folder of its manifest's entry, such as `dist`
 * for `dist/index.html`. Undefined when the entry sits in the project folder itself or outside it.
 */
export function buildFolderName(entry: string): string | undefined {
  const [first, ...rest] = path.normalize(entry).split(path.sep);
  return first && rest.length > 0 && first !== ".." ? first : undefined;
}

/** The entry a development folder's manifest names, even when the manifest does not validate yet. */
export async function projectEntry(dir: string): Promise<string | undefined> {
  try {
    const raw: unknown = JSON.parse(await readFile(path.join(dir, MANIFEST), "utf8"));
    const entry = typeof raw === "object" && raw !== null ? (raw as { entry?: unknown }).entry : undefined;
    return typeof entry === "string" ? entry : undefined;
  } catch {
    return undefined;
  }
}

/** Something holds the folder for a moment; it will read again by itself. */
function isBusy(error: unknown): boolean {
  return ["EBUSY", "EAGAIN", "EIO", "EMFILE", "ENFILE", "ETIMEDOUT"].includes((error as NodeJS.ErrnoException).code ?? "");
}

/** The file or folder is not there (rather than there and unreadable for now). */
function isGone(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** The module folders in `dir`. One that is there but can't be read right now is reported, so panels aren't forgotten. */
async function candidates(dir: string, unreadable: () => void): Promise<string[]> {
  try {
    const entries = await readdir(dir, { withFileTypes: true });
    if (entries.some((entry) => entry.isFile() && entry.name === MANIFEST)) return [dir];
    return entries.filter((entry) => entry.isDirectory()).map((entry) => path.join(dir, entry.name));
  } catch (error) {
    if (!isGone(error)) unreadable();
    return [];
  }
}

const HELD_CODES = new Set(["EBUSY", "EPERM", "EACCES"]);

/** Reads a manifest, trying again while a virus scan or an indexer briefly holds it. */
async function readManifest(file: string, waits: readonly number[] = [20, 50, 100, 200, 400]): Promise<string> {
  for (const wait of waits) {
    try {
      return await readFile(file, "utf8");
    } catch (error) {
      if (!HELD_CODES.has((error as NodeJS.ErrnoException).code ?? "")) throw error;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return readFile(file, "utf8");
}

/** How loadModule tells what keeps a module from loading. */
type LoadReport = (message: string, kind?: ModuleProblem["kind"], about?: ModuleProblem["about"], values?: ModuleProblemValues) => void;

async function loadModule(dir: string, provenance: Provenance, tavoraVersion: string | undefined, report: LoadReport): Promise<InstalledModule | undefined> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readManifest(path.join(dir, MANIFEST)));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.warn(`[tavora] unreadable manifest in ${dir}`);
      report("its tavora.module.json cannot be read", "unreadable");
    }
    return undefined;
  }
  const about = aboutOf(raw);
  const problem = (message: string, kind: ModuleProblemKind, values?: ModuleProblemValues) => report(message, kind, about, values);
  const result = validateManifest(raw);
  if (!result.ok) {
    console.warn(`[tavora] invalid module in ${dir}: ${result.errors.join("; ")}`);
    // WebAssembly from someone else's module keeps its own words on the Modules page, as before the manifest check refused it.
    const webAssembly = result.errors.find((error) => error.startsWith("permissions.webAssembly is only"));
    if (webAssembly) problem(webAssembly, "webassembly");
    else {
      const errors = result.errors.slice(0, 2).join("; ");
      problem(errors, "invalid", { errors });
    }
    return undefined;
  }
  if (tavoraVersion !== undefined && needsNewerTavora(result.manifest, tavoraVersion)) {
    console.warn(`[tavora] module ${result.manifest.id} needs Tavora ${result.manifest.minTavora}; this is ${tavoraVersion}`);
    problem(`it needs Tavora ${result.manifest.minTavora} or newer (this is ${tavoraVersion})`, "needs-newer", { needs: String(result.manifest.minTavora), current: tavoraVersion });
    return undefined;
  }
  const root = await realpath(dir);
  const { entries, icons } = manifestFiles(result.manifest);
  for (const entry of entries) {
    if (await resolveAsset(root, `/${entry}`)) continue;
    console.warn(`[tavora] module ${result.manifest.id} has no entry file ${entry}; is it built?`);
    problem(`the entry file ${entry} is missing (is it built?)`, "not-built", { file: entry });
    return undefined;
  }
  for (const icon of icons) {
    if (await resolveAsset(root, `/${icon}`)) continue;
    console.warn(`[tavora] module ${result.manifest.id} has no icon file ${icon}`);
    problem(`the icon file ${icon} is missing`, "icon-missing", { file: icon });
    return undefined;
  }
  return { manifest: result.manifest, root, provenance, owner: provenance === "official" ? OFFICIAL_OWNER : LOCAL_OWNER };
}

/** The name and version a manifest gives, even one that doesn't validate yet. */
function aboutOf(raw: unknown): ModuleProblem["about"] {
  if (typeof raw !== "object" || raw === null) return undefined;
  const { name, version, id } = raw as { name?: unknown; version?: unknown; id?: unknown };
  const named = typeof id === "string" && id.length > 0 && id.length <= 200 ? id : undefined;
  // Without a name, its id names it, so its panels still wait for it.
  const shown = typeof name === "string" && name.trim() ? name.trim() : named;
  if (!shown) return undefined;
  return { name: shown.slice(0, 80), version: typeof version === "string" ? version.slice(0, 40) : null, ...(named ? { id: named } : {}) };
}

export interface ModuleInfo {
  /** Where the module was found, without a full path; the host UI words it. */
  origin: { kind: "official" | "example" | "own" | "dev"; folder: string };
  /** Only a direct child of the user's own modules folder can be removed from Settings. */
  removable: boolean;
  /** The manifest icon as a data address, or null (see module-icon.ts). */
  icon: string | null;
  /** Each panel type's icon (its own, else the module's) as a data address, or null. */
  panelIcons: Record<string, string | null>;
  /** The module's patch notes from its changelog file, as written (see module-notes.ts); empty without one. */
  changelog: ChangelogEntry[];
}

/** Where each module was found, and whether Settings may remove it. */
export async function describeModules(userModules: string, modules: Map<string, InstalledModule>): Promise<Map<string, ModuleInfo>> {
  const userRoot = await realpath(userModules).catch(() => path.resolve(userModules));
  // Each module's icons and patch notes are read at once; the map keeps the modules' order.
  const described = await Promise.all([...modules].map(async ([id, module]): Promise<[string, ModuleInfo]> => {
    const own = module.provenance === "local" && path.dirname(module.root) === userRoot;
    const kind = module.provenance === "official" ? "official" : isExampleModule(id) ? "example" : own ? "own" : "dev";
    // A development folder is shown by its full path, so the developer can tell projects apart.
    const origin = { kind, folder: module.developmentFolder ?? path.basename(module.root) } as const;
    const icon = await moduleIconUrl(module.root, module.manifest.icon);
    const panelIcons: Record<string, string | null> = {};
    for (const type of module.manifest.panels ?? []) panelIcons[type.id] = type.icon === undefined ? icon : await moduleIconUrl(module.root, type.icon);
    const changelog = await readModuleChangelog(module.root, module.manifest.changelog, id);
    return [id, { origin, removable: own, icon, panelIcons, changelog }];
  }));
  return new Map(described);
}

/**
 * The Browser is built into the host, not a module package
 * (the Browser security notes), but it is listed, docked and saved in layouts
 * like an official module. It has no files, so `root` is empty and nothing
 * is ever served for it.
 */
export function browserModule(version: string): InstalledModule {
  return {
    manifest: {
      id: BROWSER_MODULE_ID,
      name: "Browser",
      description: "Wikis, maps, guides and videos next to your game. Ads blocked, no downloads.",
      translations: {
        de: { name: "Browser", description: "Wikis, Karten, Guides und Videos direkt neben deinem Spiel. Ohne Werbung, ohne Downloads." },
      },
      version,
      apiVersion: "1",
      entry: "",
      games: [],
      // The minimum height includes the toolbar the host draws above the page.
      viewport: { minWidth: 360, minHeight: 280, preferredWidth: 900, preferredHeight: 700 },
      permissions: { network: [] },
    },
    root: "",
    provenance: "official",
    owner: OFFICIAL_OWNER,
    builtIn: true,
  };
}
