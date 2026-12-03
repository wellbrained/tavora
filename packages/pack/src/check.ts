// `tavora-pack check [folder…]`: the module rules (rules/check-modules.mjs, the same check as `pnpm check:modules` in
// Tavora's repository) and each module's texts, English against German (catalogProblems from @tavora/sdk/testing).
// Strict, for CI: any new break or text problem fails. Packing only warns (rulesWarning).
//
// The texts are read from the module's own text files (texts.ts, locales.ts, i18n.ts and the like): each loads through
// the module's own Vite (configFile off), and every export pair `en` and `de`, or an export holding both (a TEXTS
// object), of flat string records is checked. Files that don't load that way (one that imports Vue components) or hold
// no such pair are skipped.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

interface Rules {
  main(argv: string[], options?: { cwd?: string; log?: (line: string) => void; command?: string }): number;
  findModules(root: string, folders?: string[]): string[];
  isCatalog(file: string, text?: string): boolean;
  checkModules(root: string, modules: string[]): { rule: string }[];
  compareBaseline(findings: { rule: string }[], baseline: unknown, modules: string[]): { fresh: unknown[] };
  AREAS: Record<string, unknown>;
  RULES_URL: string;
  BASELINE_FILE: string;
}

/** The rules check, next to this file's folder (src/ or dist/) in rules/. */
export const loadRules = (): Promise<Rules> => import(new URL("../rules/check-modules.mjs", import.meta.url).href) as Promise<Rules>;

type Texts = Readonly<Record<string, string>>;
export interface TextPair {
  /** Where the pair is in the file's exports: `en/de`, or the name of the export holding both. */
  name: string;
  en: Texts;
  de: Texts;
}

const isTexts = (value: unknown): value is Texts =>
  typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((text) => typeof text === "string");

/** The English and German text records in a text file's exports. */
export function textPairs(exports: Readonly<Record<string, unknown>>): TextPair[] {
  const pairs: TextPair[] = [];
  if (isTexts(exports.en) && isTexts(exports.de)) pairs.push({ name: "en/de", en: exports.en, de: exports.de });
  for (const [name, value] of Object.entries(exports)) {
    if (typeof value !== "object" || value === null) continue;
    const { en, de } = value as Record<string, unknown>;
    if (isTexts(en) && isTexts(de)) pairs.push({ name, en, de });
  }
  return pairs;
}

/** A module's source files that hold texts (the rules check's idea of a text catalog), tests and type files left out. */
function textFiles(moduleDir: string, rules: Rules): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(entry.name) && !/\.(test|spec)\.tsx?$|\.d\.ts$/.test(entry.name)) {
        if (rules.isCatalog(full.split(path.sep).join("/"), readFileSync(full, "utf8"))) out.push(full);
      }
    }
  };
  const src = path.join(moduleDir, "src");
  if (existsSync(src)) walk(src);
  return out.sort();
}

export interface TextReport {
  /** Problems per file, each line naming the key (catalogProblems' wording). */
  problems: { file: string; lines: string[] }[];
  /** How many text pairs were checked. */
  checked: number;
  /** Texts that were not checked: a module without Vite or the SDK installed, or a text file that didn't load. */
  skipped: string[];
}

/** Checks the texts of the modules in `moduleDirs` (absolute folders); file names are told relative to `cwd`. */
export async function checkTexts(moduleDirs: string[], rules: Rules, cwd = process.cwd()): Promise<TextReport> {
  const report: TextReport = { problems: [], checked: 0, skipped: [] };
  for (const dir of moduleDirs) {
    const files = textFiles(dir, rules);
    if (!files.length) continue;
    const require = createRequire(path.join(dir, "package.json"));
    let viteEntry: string;
    let sdkTesting: string;
    try {
      viteEntry = require.resolve("vite");
      sdkTesting = require.resolve("@tavora/sdk/testing");
    } catch {
      report.skipped.push(`${path.basename(dir)}: install its packages first (it needs vite and @tavora/sdk) to check its texts.`);
      continue;
    }
    const { catalogProblems } = (await import(pathToFileURL(sdkTesting).href)) as { catalogProblems: (en: Texts, de: Texts) => string[] };
    const vite = (await import(pathToFileURL(viteEntry).href)) as {
      createServer(config: Record<string, unknown>): Promise<{ ssrLoadModule(id: string): Promise<Record<string, unknown>>; close(): Promise<void> }>;
    };
    const server = await vite.createServer({
      root: dir,
      configFile: false,
      logLevel: "silent",
      appType: "custom",
      server: { middlewareMode: true, hmr: false, ws: false },
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    const failed: string[] = [];
    let found = 0;
    try {
      for (const file of files) {
        let exports: Record<string, unknown>;
        try {
          exports = await server.ssrLoadModule(file);
        } catch (error) {
          failed.push(`${path.relative(cwd, file)} (${(error as Error).message.split("\n")[0]})`);
          continue;
        }
        for (const pair of textPairs(exports)) {
          found++;
          const lines = catalogProblems(pair.en, pair.de);
          if (lines.length) report.problems.push({ file: `${path.relative(cwd, file)}${pair.name === "en/de" ? "" : ` (${pair.name})`}`, lines });
        }
      }
    } finally {
      await server.close();
    }
    report.checked += found;
    // Said every time, so a text file that stops loading doesn't go unchecked without a word. Not a failure: a file that
    // builds a translator from Vue components (an i18n.ts next to the texts) can't load here, and its texts are elsewhere.
    for (const file of failed) report.skipped.push(file);
  }
  return report;
}

/** `tavora-pack check`: the rules, then the texts of every module checked. Returns the exit code. */
export async function runCheck(argv: string[], cwd = process.cwd(), log: (line: string) => void = console.log): Promise<number> {
  const rules = await loadRules();
  const code = rules.main(argv, { cwd, log, command: "tavora-pack check" });
  if (code === 2 || argv.includes("--update-baseline") || argv.includes("--json")) return code;
  const folders = argv.filter((arg) => !arg.startsWith("--"));
  const modules = rules
    .findModules(cwd, folders)
    .filter((module) => !Object.hasOwn(rules.AREAS, module))
    .map((module) => path.resolve(cwd, module));
  const texts = await checkTexts(modules, rules, cwd);
  for (const { file, lines } of texts.problems) for (const line of lines) log(`${file}  texts  ${line}`);
  for (const line of texts.skipped) log(`Texts not checked: ${line}`);
  if (texts.problems.length) log(`\nEnglish and German texts differ in ${texts.problems.length} place${texts.problems.length === 1 ? "" : "s"}: the same keys, {placeholders} and .one/.other in both.`);
  else if (texts.checked) log(`Texts: English and German match (${texts.checked} text list${texts.checked === 1 ? "" : "s"}).`);
  return code || (texts.problems.length ? 1 : 0);
}

/**
 * The line packing prints when the module's source breaks the rules: only a warning, a zip installs by hand as it is.
 * Null when it keeps to them, has no source, or the check can't run.
 */
export async function rulesWarning(moduleDir: string): Promise<string | null> {
  try {
    if (!existsSync(path.join(moduleDir, "src"))) return null;
    const rules = await loadRules();
    const baselineFile = path.join(moduleDir, rules.BASELINE_FILE);
    const baseline = existsSync(baselineFile) ? (JSON.parse(readFileSync(baselineFile, "utf8")) as unknown) : null;
    const count = rules.compareBaseline(rules.checkModules(moduleDir, ["."]), baseline, ["."]).fresh.length;
    return count ? `Note: ${count} new break${count === 1 ? "" : "s"} of Tavora's module rules in the source. See them with tavora-pack check (${rules.RULES_URL}).` : null;
  } catch {
    return null;
  }
}
