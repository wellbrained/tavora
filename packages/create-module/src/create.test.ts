import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { validateManifest } from "@tavora/module-schema";
import { MIN_TAVORA, SDK_VERSION } from "@tavora/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { commandsFor, createModule, CreateError, defaultsFor, idProblem, PACKAGE_MANAGERS, slugOf, TEMPLATES, type PackageManager } from "./create.ts";
import { CATALOG } from "../../../apps/desktop/src/main/catalog.ts";
import { GAMES } from "./games.ts";
import { VERSIONS } from "./versions.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "tavora-create-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const json = async (file: string) => JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
/** A file's text with \n line ends, whatever the checkout uses. */
const lines = async (file: string) => (await readFile(file, "utf8")).replace(/\r\n/g, "\n");

describe("createModule", () => {
  it.each(TEMPLATES)("makes a %s project with a valid manifest and every placeholder filled", async (template) => {
    const dir = path.join(root, "My Cool Module");
    const files = await createModule({ dir, id: "example.cool-module", name: "Cool \"Module\" <1>", template, packageManager: "pnpm" });
    expect(files).toEqual(expect.arrayContaining([".gitignore", "README.md", "DEVELOP.md", "package.json", "tavora.module.json", "tsconfig.json", "vite.config.ts", "src/index.html", "src/style.css"]));

    const manifest = validateManifest(await json(path.join(dir, "tavora.module.json")));
    expect(manifest.ok).toBe(true);
    expect(manifest.ok && manifest.manifest).toMatchObject({ id: "example.cool-module", name: "Cool \"Module\" <1>", minTavora: MIN_TAVORA, version: "0.1.0" });

    const pkg = await json(path.join(dir, "package.json"));
    expect(pkg.name).toBe("my-cool-module");
    expect((pkg.dependencies as Record<string, string>)["@tavora/sdk"]).toBe(`^${SDK_VERSION}`);
    expect(pkg.scripts).toMatchObject({ dev: "vite build --watch", build: "vite build" });
    expect(pkg.scripts).not.toHaveProperty("zip");

    expect(await readFile(path.join(dir, "src/index.html"), "utf8")).toContain("<title>Cool &quot;Module&quot; &lt;1&gt;</title>");
    const develop = await readFile(path.join(dir, "DEVELOP.md"), "utf8");
    expect(develop).toContain("pnpm dev");
    expect(develop).toContain("pnpm exec tavora-pack . --key");
    // README.md is the catalog description, in the page template's order, and the manifest names it.
    const readme = await readFile(path.join(dir, "README.md"), "utf8");
    expect(readme).toContain("# Cool \"Module\" <1>");
    const headings = [...readme.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    expect(headings).toEqual(["Features", "How to use", "Settings", "Requirements", "Known issues"]);
    expect(manifest.ok && manifest.manifest.readme).toBe("README.md");
    for (const file of files) {
      const text = await readFile(path.join(dir, file), "utf8");
      // Vue templates use {{ name }} with spaces; ours never have them.
      expect(text, file).not.toMatch(/\{\{\w+\}\}/);
    }
  });

  it.each(TEMPLATES)("starts the %s project on the module bootstrap and the shared build settings", async (template) => {
    await createModule({ dir: root, id: "example.notes", name: "Notes", template });
    const entry = template === "vanilla" ? "src/main.ts" : template === "react" ? "src/main.tsx" : "src/App.vue";
    const code = await readFile(path.join(root, entry), "utf8");
    // Vue starts on the kit's connectModule, which runs the bootstrap and adds the kit's theme and texts.
    expect(code).toContain(template === "vue" ? 'from "@tavora/official-ui"' : 'from "@tavora/sdk/bootstrap"');
    expect(code).not.toMatch(/applyTheme|connect\(\)/);
    const config = await readFile(path.join(root, "vite.config.ts"), "utf8");
    expect(config).toContain('from "@tavora/pack/vite"');
    expect(config).not.toContain("chrome130");
    expect(JSON.parse(await readFile(path.join(root, "tsconfig.json"), "utf8"))).toMatchObject({ extends: "@tavora/pack/tsconfig.module.json" });
  });

  it("writes npm commands into DEVELOP.md unless another manager ran it", async () => {
    await createModule({ dir: root, id: "example.notes", name: "Notes", template: "vanilla" });
    const readme = await lines(path.join(root, "DEVELOP.md"));
    expect(readme).toContain("```sh\nnpm install\nnpm run dev\n```");
    expect(readme).toContain("npx tavora-pack . --key");
  });

  const expected: Record<PackageManager, { develop: string; build: string; pack: string; check: string }> = {
    npm: { develop: "npm install\nnpm run dev", build: "npm run build", pack: "npx tavora-pack . --key", check: "Run npm install first" },
    pnpm: { develop: "pnpm install\npnpm dev", build: "pnpm build", pack: "pnpm exec tavora-pack . --key", check: "Run pnpm install first" },
    yarn: { develop: "yarn\nyarn dev", build: "yarn build", pack: "yarn tavora-pack . --key", check: "Run yarn first" },
    bun: { develop: "bun install\nbun run dev", build: "bun run build", pack: "bunx tavora-pack . --key", check: "Run bun install first" },
  };
  it.each(PACKAGE_MANAGERS)("writes %s commands into DEVELOP.md and the install check", async (manager) => {
    await createModule({ dir: root, id: "example.notes", name: "Notes", template: "vanilla", packageManager: manager });
    const develop = await lines(path.join(root, "DEVELOP.md"));
    expect(develop).toContain(`\`\`\`sh\n${expected[manager].develop}\n\`\`\``);
    expect(develop).toContain(expected[manager].build);
    expect(develop).toContain(expected[manager].pack);
    expect(develop).toContain(`TAVORA_PUBLISH_TOKEN=<token> ${expected[manager].pack.replace(" . --key", " publish <zip> --key")}`);
    expect(await readFile(path.join(root, "scripts/check-install.cjs"), "utf8")).toContain(expected[manager].check);
    expect(commandsFor(manager).install).toBe(expected[manager].develop.split("\n")[0]);
  });

  it.each(TEMPLATES)("makes a %s project that passes Tavora's module rules (pnpm check:modules)", async (template) => {
    await createModule({ dir: root, id: "example.notes", name: "Notes", template });
    const check = path.resolve(import.meta.dirname, "../../pack/rules/check-modules.mjs");
    const result = spawnSync(process.execPath, [check, root], { encoding: "utf8" });
    expect(`${result.stdout}${result.stderr}`, "breaks of the module rules").not.toMatch(/new breaks? of the module rules/);
    expect(result.status).toBe(0);
  });

  it.each(TEMPLATES)("tells the %s project's user in their language when it can't reach Tavora, without the error's own words", async (template) => {
    await createModule({ dir: root, id: "example.notes", name: "Notes", template });
    const entry = template === "vanilla" ? "src/main.ts" : template === "react" ? "src/main.tsx" : "src/App.vue";
    const code = await readFile(path.join(root, entry), "utf8");
    expect(code).not.toMatch(/Not connected to Tavora: \$\{/);
    expect(code).toContain('"notConnected"');
  });

  it("keeps Vue's own template braces", async () => {
    await createModule({ dir: root, id: "example.notes", name: "Notes", template: "vue" });
    expect(await readFile(path.join(root, "src/App.vue"), "utf8")).toContain("{{ status }}");
  });

  it("refuses a folder that has files, a bad id, a tavora. id and an empty name", async () => {
    await writeFile(path.join(root, "keep.txt"), "mine");
    await expect(createModule({ dir: root, id: "example.notes", name: "Notes", template: "vanilla" })).rejects.toThrow(/not empty/);
    expect(await readFile(path.join(root, "keep.txt"), "utf8")).toBe("mine");
    const fresh = path.join(root, "fresh");
    await expect(createModule({ dir: fresh, id: "Notes", name: "Notes", template: "vanilla" })).rejects.toThrow(CreateError);
    await expect(createModule({ dir: fresh, id: "tavora.notes", name: "Notes", template: "vanilla" })).rejects.toThrow(/Tavora's own/);
    await expect(createModule({ dir: fresh, id: "example.notes", name: "  ", template: "vanilla" })).rejects.toThrow(/name/);
    await expect(createModule({ dir: fresh, id: "example.notes", name: "Notes", template: "svelte" as "vue" })).rejects.toThrow(/template/);
  });
});

describe("games", () => {
  it("a module made for one game lists only that game", async () => {
    const dir = path.join(root, "build-planner");
    await createModule({ dir, id: "example.build-planner", name: "Build Planner", template: "vanilla", game: "poe2" });
    const manifest = validateManifest(await json(path.join(dir, "tavora.module.json")));
    expect(manifest.ok && manifest.manifest.games).toEqual(["poe2"]);
    const any = path.join(root, "any");
    await createModule({ dir: any, id: "example.any", name: "Any", template: "vanilla" });
    expect((await json(path.join(any, "tavora.module.json"))).games).toEqual([]);
    await expect(createModule({ dir: path.join(root, "bad"), id: "example.bad", name: "Bad", template: "vanilla", game: "Path of Exile" })).rejects.toThrow(/game id/);
  });

  it("are Tavora's built-in games, and the manifest reference lists every id", async () => {
    expect(GAMES).toEqual(CATALOG.map(({ id, name }) => ({ id, name })));
    const reference = await readFile(path.resolve(import.meta.dirname, "../../../apps/docs/reference/manifest.md"), "utf8");
    for (const game of GAMES) expect(reference, game.id).toContain(`| \`${game.id}\` |`);
  });
});

describe("defaults", () => {
  it("come from the folder name and are valid", () => {
    expect(defaultsFor("projects/Raid Timer")).toEqual({ id: "my.raid-timer", name: "Raid Timer" });
    expect(slugOf("2048 helper")).toBe("module-2048-helper");
    for (const folder of ["x", "Ünïcode!!", "2048", "a".repeat(100)]) expect(idProblem(defaultsFor(folder).id), folder).toBeNull();
  });
});

describe("versions", () => {
  it("are the SDK's, pack's, the kit's and the SDK's MIN_TAVORA in this repository", async () => {
    const pack = await json(path.resolve(import.meta.dirname, "../../pack/package.json"));
    const kit = await json(path.resolve(import.meta.dirname, "../../../modules/shared/package.json"));
    expect(VERSIONS).toEqual({ sdk: SDK_VERSION, pack: pack.version, kit: kit.version, minTavora: MIN_TAVORA });
  });
});

describe("the starter templates' texts", () => {
  it("fill {placeholders}, leave an unknown one as it is, and match in English and German", async () => {
    const { text, TEXTS } = await import("../templates/shared/src/texts.ts");
    const { catalogProblems } = await import("@tavora/sdk/testing");
    expect(text("en", "status", { workspace: "Main", count: 3 })).toBe("You're in Main. Clicked 3 times here.");
    expect(text("de", "status", { workspace: "Main" })).toBe("Du bist in Main. {count}-mal hier geklickt.");
    expect(catalogProblems(TEXTS.en, TEXTS.de)).toEqual([]);
  });

  it.each(TEMPLATES)("are the ones the %s project shows", async (template) => {
    const files = await createModule({ dir: root, id: "example.notes", name: "Notes", template });
    expect(files).toEqual(expect.arrayContaining(["src/texts.ts", "src/texts.test.ts"]));
    const pkg = await json(path.join(root, "package.json"));
    expect(pkg.scripts).toMatchObject({ test: "vitest run" });
    expect(pkg.devDependencies).toHaveProperty("vitest");
  });
});
