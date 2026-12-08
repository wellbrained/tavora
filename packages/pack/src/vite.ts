// The Vite settings every Tavora module shares: `import { moduleConfig } from "@tavora/pack/vite"`.
//
// Node-only build tooling (no Vue, no browser code), so a vanilla module can use it as it is. The framework
// plugin (Vue, React, Tailwind) stays in the module's own config and goes in through `plugins`. Nothing here imports
// Vite, so the module's own copy of it is the only one; the result goes into Vite's `defineConfig`.

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { copyFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/**
 * notices.ts, loaded when a build ends: next to this file as .ts when it runs from source (pnpm dev, a module's
 * typecheck through `paths`) and as .js from the built package. A static import would need one of the two names.
 */
const loadNotices = (): Promise<typeof import("./notices.js")> =>
  import(new URL(`./notices${path.extname(fileURLToPath(import.meta.url))}`, import.meta.url).href) as Promise<typeof import("./notices.js")>;

export interface ModuleConfigOptions {
  /** The module's folder, where `src/` is. Default: the folder Vite runs in. */
  root?: string;
  /** The pages in `src/`, without `.html`: the panel, and any overlay or second panel type. Default: `["index"]`. */
  pages?: string[];
  /**
   * Licence files copied into `dist/` as `<NAME>-LICENSE.txt`, for what the bundle contains. The value is a package
   * name (its licence file is found from the module's folder, then from the shared kit's) or a file in the module's
   * folder, written `./LICENSE`. A missing one stops the build. The kit's own fonts need no entry: they are credited in
   * THIRD_PARTY_NOTICES.txt by themselves.
   */
  notices?: Record<string, string>;
  /** The framework plugins: `vue()`, `react()`, `tailwindcss()`. */
  plugins?: unknown[];
  /** A folder of files copied as they are, such as `public` (in the module's folder). */
  publicDir?: string;
  /** Packages that must end up in the bundle once. Always includes `vue` and `@tavora/sdk`. */
  dedupe?: string[];
  alias?: Record<string, string>;
  define?: Record<string, string>;
  /** The size (kB) from which Vite warns about a chunk; a module loads from disk, so big is fine. Default: Vite's. */
  chunkSizeWarningLimit?: number;
}

/** What Vite resolves package exports with in a browser build (its `defaultClientConditions`), after `source`. */
const CLIENT_CONDITIONS = ["module", "browser", "development|production"];

/** The folder of an installed package, looking from each folder upwards; null when none has it. */
function findPackage(name: string, from: string[]): string | null {
  for (const start of from) {
    for (let dir = start; ; dir = path.dirname(dir)) {
      const candidate = path.join(dir, "node_modules", name);
      if (existsSync(path.join(candidate, "package.json"))) return realpathSync(candidate);
      if (path.dirname(dir) === dir) break;
    }
  }
  return null;
}

/**
 * Packages the kit's stylesheet named by their package path (its fonts, in fonts.css) up to 0.1.0, each with the licence
 * the kit keeps for that font since 0.1.1, which ships the fonts itself.
 */
const KIT_FONT_LICENCES: Readonly<Record<string, string>> = {
  "@fontsource-variable/inter": "third-party/Inter-OFL.txt",
  "@fontsource-variable/jetbrains-mono": "third-party/JetBrainsMono-OFL.txt",
};

/**
 * Where the packages the kit's stylesheet names are, for Vite's aliases: found from the module's folder, then from the
 * kit's, wherever the package manager put it (pnpm keeps a package's dependencies next to it, not in the module's
 * node_modules). None without the kit.
 */
export function kitStyleAliases(root: string): Record<string, string> {
  const kit = findPackage("@tavora/official-ui", [root]);
  if (!kit) return {};
  const aliases: Record<string, string> = {};
  for (const name of Object.keys(KIT_FONT_LICENCES)) {
    const folder = findPackage(name, [root, kit]);
    if (folder) aliases[name] = folder.replace(/\\/g, "/");
  }
  return aliases;
}

/** The licence file a notice points to. */
export async function noticeSource(root: string, source: string): Promise<string> {
  if (source.startsWith(".")) {
    const file = path.resolve(root, source);
    if (!existsSync(file)) throw new Error(`Licence file ${source} not found in ${root}`);
    return file;
  }
  const { findLicenceFile } = await loadNotices();
  // Packages the kit brings along are found from the kit's own folder, wherever the package manager put it.
  const kit = findPackage("@tavora/official-ui", [root]);
  const folder = findPackage(source, kit ? [root, kit] : [root]);
  const file = folder && findLicenceFile(folder);
  if (folder && file) return path.join(folder, file);
  // A notice that still names one of the kit's old font packages, which are no longer installed with it.
  const own = kit && Object.hasOwn(KIT_FONT_LICENCES, source) ? path.join(kit, KIT_FONT_LICENCES[source]!) : null;
  if (own && existsSync(own)) return own;
  throw new Error(`No licence file found for ${source} (looked from ${root})`);
}

/**
 * Whether this file is a build of pack that its own source has moved on from. In Tavora's repository a module's Vite
 * config loads the built pack (Node reads it without the `source` condition), so after a pull the old one keeps building
 * modules until pack is built again. The published package has no `src`.
 */
export function staleBuild(here: string): boolean {
  if (path.extname(here) !== ".js") return false;
  const dist = path.dirname(here);
  const src = path.join(dist, "..", "src");
  if (!existsSync(src)) return false;
  return readdirSync(src).some((name) => {
    if (!name.endsWith(".ts") || name.endsWith(".test.ts")) return false;
    const built = path.join(dist, `${name.slice(0, -3)}.js`);
    return !existsSync(built) || statSync(path.join(src, name)).mtimeMs > statSync(built).mtimeMs;
  });
}

/** Copies the licences next to the built pages. */
function noticesPlugin(root: string, notices: Record<string, string>) {
  // Set once a bundle was made: a dev server closing runs closeBundle too, with nothing built, and makes no dist/.
  let bundled = false;
  return {
    name: "tavora-notices",
    buildStart() {
      bundled = false;
    },
    generateBundle() {
      bundled = true;
    },
    async closeBundle() {
      if (!bundled) return;
      const dist = path.join(root, "dist");
      mkdirSync(dist, { recursive: true });
      for (const [name, source] of Object.entries(notices)) await copyFile(await noticeSource(root, source), path.join(dist, `${name}-LICENSE.txt`));
    },
  };
}

/**
 * Writes dist/THIRD_PARTY_NOTICES.txt from what the build bundled: every npm package in it with its licence texts,
 * and the fonts or data listed in the module's own `third-party.json` (see notices.ts). Every build does it, since
 * Vite empties dist/ first, so a published copy carries the same file as the one that ships in the app. A package
 * without a recognisable licence only warns here; Tavora's own build is the one that fails on it.
 */
function thirdPartyNoticesPlugin(root: string) {
  const ids = new Set<string>();
  /** Files a stylesheet brings along (the kit's fonts), credited by their package or by the third-party.json nearest them. */
  const files = new Set<string>();
  // Set once a bundle was made: a dev server closing runs closeBundle too, with nothing bundled.
  let bundled = false;
  return {
    name: "tavora-third-party-notices",
    buildStart() {
      ids.clear();
      files.clear();
      bundled = false;
    },
    generateBundle(_options: unknown, bundle: Record<string, { type: string; modules?: Record<string, unknown>; originalFileNames?: string[] }>) {
      bundled = true;
      for (const file of Object.values(bundle)) {
        if (file.type === "chunk") {
          for (const id of Object.keys(file.modules ?? {})) ids.add(id);
        } else {
          // Files a stylesheet brings along (the kit's fonts) come from their package too, and carry its licence.
          for (const name of file.originalFileNames ?? []) {
            const full = path.isAbsolute(name) ? name : path.join(root, "src", name);
            ids.add(full);
            files.add(full);
          }
        }
      }
    },
    async closeBundle() {
      if (!bundled) return;
      const { noticesFor } = await loadNotices();
      const read = (file: string): Record<string, unknown> | null => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>) : null);
      const info = read(path.join(root, "tavora.module.json")) ?? read(path.join(root, "package.json")) ?? {};
      const { notices, text } = noticesFor(root, ids, { name: String(info.name ?? "This module"), version: String(info.version ?? "") }, files);
      for (const problem of notices.problems) console.warn(`[tavora-pack] third-party notices: ${problem.package} ${problem.message}`);
      const dist = path.join(root, "dist");
      mkdirSync(dist, { recursive: true });
      writeFileSync(path.join(dist, "THIRD_PARTY_NOTICES.txt"), text);
    },
  };
}

/**
 * The Vite config of a module: pages in `src/`, built to `dist/` as one self-contained folder (relative paths,
 * nothing loaded from the internet), for Tavora's browser, with the SDK read from its source where the repository
 * has it. Use it as `export default defineConfig(moduleConfig({ pages: ["index", "overlay"], plugins: [vue()] }))`.
 */
export function moduleConfig(options: ModuleConfigOptions = {}) {
  const here = fileURLToPath(import.meta.url);
  if (staleBuild(here)) console.warn(`[tavora-pack] This build of @tavora/pack is older than its source, so what it writes (such as the third-party notices) can be wrong. Run "pnpm build" in ${path.dirname(path.dirname(here))}.`);
  const root = path.resolve(options.root ?? process.cwd());
  const input = Object.fromEntries((options.pages ?? ["index"]).map((page) => [page, path.join(root, "src", `${page}.html`)]));
  // `any`: Vite's own plugin types are the module's, not pack's.
  const plugins: any[] = [...(options.plugins ?? []), thirdPartyNoticesPlugin(root), ...(options.notices ? [noticesPlugin(root, options.notices)] : [])];
  const alias = { ...kitStyleAliases(root), ...options.alias };
  return {
    root: path.join(root, "src"),
    base: "./",
    ...(options.publicDir !== undefined ? { publicDir: path.resolve(root, options.publicDir) } : {}),
    plugins,
    resolve: {
      conditions: ["source", ...CLIENT_CONDITIONS],
      dedupe: [...new Set(["vue", "@tavora/sdk", ...(options.dedupe ?? [])])],
      ...(Object.keys(alias).length ? { alias } : {}),
    },
    ...(options.define ? { define: options.define } : {}),
    build: {
      outDir: path.join(root, "dist"),
      emptyOutDir: true,
      target: "chrome130",
      modulePreload: { polyfill: false },
      ...(options.chunkSizeWarningLimit ? { chunkSizeWarningLimit: options.chunkSizeWarningLimit } : {}),
      rollupOptions: { input },
    },
  };
}
