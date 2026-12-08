import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kitStyleAliases, moduleConfig, noticeSource, staleBuild } from "./vite.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "tavora-config-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const install = (name: string, files: Record<string, string>, base = root) => {
  const dir = path.join(base, "node_modules", name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name }));
  for (const [file, text] of Object.entries(files)) writeFileSync(path.join(dir, file), text);
};

describe("moduleConfig", () => {
  it("builds src/ to dist/ for Tavora's browser, from the module's folder", () => {
    const config = moduleConfig({ root });
    expect(config).toMatchObject({ root: path.join(root, "src"), base: "./" });
    expect(config.build).toMatchObject({ outDir: path.join(root, "dist"), emptyOutDir: true, target: "chrome130", modulePreload: { polyfill: false } });
    expect(config.resolve?.conditions).toContain("source");
    expect(config.resolve?.dedupe).toEqual(["vue", "@tavora/sdk"]);
    expect(config.build?.rollupOptions?.input).toEqual({ index: path.join(root, "src", "index.html") });
  });

  it("takes every page as an input and passes the options on", () => {
    const config = moduleConfig({ root, pages: ["index", "overlay"], publicDir: "public", dedupe: ["react", "vue"], chunkSizeWarningLimit: 1500, alias: { a: "b" }, define: { x: "1" } });
    expect(config.build?.rollupOptions?.input).toEqual({ index: path.join(root, "src", "index.html"), overlay: path.join(root, "src", "overlay.html") });
    expect(config.publicDir).toBe(path.join(root, "public"));
    expect(config.resolve).toMatchObject({ dedupe: ["vue", "@tavora/sdk", "react"], alias: { a: "b" } });
    expect(config.build?.chunkSizeWarningLimit).toBe(1500);
    expect(config.define).toEqual({ x: "1" });
  });
});

describe("third-party notices", () => {
  const thirdParty = (config: ReturnType<typeof moduleConfig>) =>
    config.plugins!.find((plugin) => (plugin as { name?: string }).name === "tavora-third-party-notices") as { generateBundle(o: unknown, bundle: object): void; closeBundle(): Promise<void> };

  it("writes dist/THIRD_PARTY_NOTICES.txt from the packages the build bundled and the module's own third-party.json", async () => {
    writeFileSync(path.join(root, "tavora.module.json"), JSON.stringify({ name: "Demo", version: "1.2.3" }));
    install("left-pad", { LICENSE: "Copyright (c) Someone\nMIT text" });
    writeFileSync(path.join(root, "node_modules", "left-pad", "package.json"), JSON.stringify({ name: "left-pad", version: "1.0.0", license: "MIT" }));
    mkdirSync(path.join(root, "third-party"));
    writeFileSync(path.join(root, "third-party", "Fancy-OFL.txt"), "Copyright 2020 The Fancy Authors\nOFL text");
    writeFileSync(path.join(root, "third-party.json"), JSON.stringify([{ name: "Fancy", license: "OFL-1.1", group: "fonts", files: ["third-party/Fancy-OFL.txt"] }]));
    const plugin = thirdParty(moduleConfig({ root }));
    plugin.generateBundle({}, { "index.js": { type: "chunk", modules: { [path.join(root, "node_modules", "left-pad", "index.js")]: {}, [path.join(root, "src", "main.ts")]: {} } }, "a.css": { type: "asset" } });
    await plugin.closeBundle();
    const text = readFileSync(path.join(root, "dist", "THIRD_PARTY_NOTICES.txt"), "utf8");
    expect(text).toContain("Demo 1.2.3 - third-party notices");
    expect(text).toContain("left-pad 1.0.0 - MIT");
    expect(text).toContain("Copyright (c) Someone");
    expect(text).toContain("Fancy - OFL-1.1");
    expect(text).toContain("Copyright 2020 The Fancy Authors");
  });

  it("credits the package a bundled file comes from, such as the kit's fonts", async () => {
    install("some-font", { LICENSE: "Copyright 2021 Font Folk\nOFL text" });
    writeFileSync(path.join(root, "node_modules", "some-font", "package.json"), JSON.stringify({ name: "some-font", version: "5.3.0", license: "OFL-1.1" }));
    const plugin = thirdParty(moduleConfig({ root }));
    plugin.generateBundle({}, { "assets/a.woff2": { type: "asset", originalFileNames: [path.join(root, "node_modules", "some-font", "files", "a.woff2")] }, "assets/b.png": { type: "asset", originalFileNames: ["logo.png"] } });
    await plugin.closeBundle();
    const text = readFileSync(path.join(root, "dist", "THIRD_PARTY_NOTICES.txt"), "utf8");
    expect(text).toContain("some-font 5.3.0 - OFL-1.1");
    expect(text).toContain("Copyright 2021 Font Folk");
  });

  it("credits the kit's fonts for a linked kit and a module with no notices entry", async () => {
    // The real kit, outside the module's folder, as a linked copy of Tavora's repository has it. Vite names a bundled
    // file relative to its root, the module's src/.
    const fonts = fileURLToPath(new URL("../../../modules/shared/src/fonts/", import.meta.url));
    const bundle = Object.fromEntries(readdirSync(fonts).map((name) => [`assets/${name}`, { type: "asset", originalFileNames: [path.relative(path.join(root, "src"), path.join(fonts, name)).replace(/\\/g, "/")] }]));
    const plugin = thirdParty(moduleConfig({ root }));
    plugin.generateBundle({}, bundle);
    await plugin.closeBundle();
    const text = readFileSync(path.join(root, "dist", "THIRD_PARTY_NOTICES.txt"), "utf8");
    expect(text).toContain("== Fonts (2) ==");
    expect(text).toContain("Inter - OFL-1.1");
    expect(text).toContain("JetBrains Mono - OFL-1.1");
    expect(text).toContain("The Inter Project Authors");
    expect(text).toContain("The JetBrains Mono Project Authors");
  });
});

describe("a build of pack older than its source", () => {
  const file = (folder: string, name: string, at: number) => {
    mkdirSync(path.join(root, folder), { recursive: true });
    writeFileSync(path.join(root, folder, name), "");
    utimesSync(path.join(root, folder, name), at, at);
    return path.join(root, folder, name);
  };

  it("is one whose source is newer or has a file it never built", () => {
    file("src", "vite.ts", 1000);
    file("src", "vite.test.ts", 9000);
    const built = file("dist", "vite.js", 2000);
    expect(staleBuild(built)).toBe(false);
    file("src", "notices.ts", 1000);
    expect(staleBuild(built)).toBe(true);
    file("dist", "notices.js", 2000);
    expect(staleBuild(built)).toBe(false);
    file("src", "vite.ts", 3000);
    expect(staleBuild(built)).toBe(true);
  });

  it("is never the source itself or the published package, which has no src", () => {
    expect(staleBuild(file("src", "vite.ts", 1000))).toBe(false);
    rmSync(path.join(root, "src"), { recursive: true });
    expect(staleBuild(file("dist", "vite.js", 1000))).toBe(false);
  });
});

describe("kit style aliases", () => {
  it("point the kit's font packages at the kit's own dependencies, wherever they are", () => {
    // The module has the kit but not its fonts: they are only found from the kit's own folder (as pnpm keeps them).
    install("@tavora/official-ui", {});
    install("@fontsource-variable/inter", {}, path.join(root, "node_modules", "@tavora", "official-ui"));
    const alias = kitStyleAliases(root);
    expect(alias["@fontsource-variable/inter"]).toBe(path.join(root, "node_modules", "@tavora", "official-ui", "node_modules", "@fontsource-variable", "inter").replace(/\\/g, "/"));
    expect(alias["@fontsource-variable/jetbrains-mono"]).toBeUndefined();
    expect(moduleConfig({ root, alias: { a: "b" } }).resolve.alias).toMatchObject({ a: "b", "@fontsource-variable/inter": alias["@fontsource-variable/inter"] });
  });

  it("are none without the kit", () => {
    expect(kitStyleAliases(root)).toEqual({});
    expect(moduleConfig({ root }).resolve).not.toHaveProperty("alias");
  });
});

describe("third-party notices when nothing was bundled", () => {
  const plugin = () =>
    moduleConfig({ root }).plugins!.find((p) => (p as { name?: string }).name === "tavora-third-party-notices") as { buildStart?(): void; generateBundle(o: unknown, bundle: object): void; closeBundle(): Promise<void> };

  it("leaves dist/THIRD_PARTY_NOTICES.txt alone when a dev server closes", async () => {
    mkdirSync(path.join(root, "dist"));
    writeFileSync(path.join(root, "dist", "THIRD_PARTY_NOTICES.txt"), "the real one");
    await plugin().closeBundle();
    expect(readFileSync(path.join(root, "dist", "THIRD_PARTY_NOTICES.txt"), "utf8")).toBe("the real one");
  });

  it("starts every build in watch mode with an empty list of what was bundled", async () => {
    install("left-pad", { LICENSE: "Copyright (c) Someone\nMIT text" });
    writeFileSync(path.join(root, "node_modules", "left-pad", "package.json"), JSON.stringify({ name: "left-pad", version: "1.0.0", license: "MIT" }));
    const p = plugin();
    p.generateBundle({}, { "a.js": { type: "chunk", modules: { [path.join(root, "node_modules", "left-pad", "index.js")]: {} } } });
    await p.closeBundle();
    p.buildStart?.();
    p.generateBundle({}, { "a.js": { type: "chunk", modules: {} } });
    await p.closeBundle();
    expect(readFileSync(path.join(root, "dist", "THIRD_PARTY_NOTICES.txt"), "utf8")).not.toContain("left-pad");
  });
});

describe("notices", () => {
  it("copies the licences after the build, from the module's folder and from the kit's", async () => {
    writeFileSync(path.join(root, "LICENSE"), "mine");
    install("vue", { LICENSE: "vue licence" });
    install("@tavora/official-ui", {});
    // The kit's own dependencies sit next to it, not in the module's node_modules.
    const kit = path.join(root, "node_modules", "@tavora", "official-ui");
    install("reka-ui", { "LICENSE.md": "reka licence" }, kit);
    const plugin = moduleConfig({ root, notices: { MODULE: "./LICENSE", VUE: "vue", "REKA-UI": "reka-ui" } }).plugins!.at(-1) as { generateBundle(): void; closeBundle(): Promise<void> };
    plugin.generateBundle();
    await plugin.closeBundle();
    expect(readFileSync(path.join(root, "dist", "MODULE-LICENSE.txt"), "utf8")).toBe("mine");
    expect(readFileSync(path.join(root, "dist", "VUE-LICENSE.txt"), "utf8")).toBe("vue licence");
    expect(readFileSync(path.join(root, "dist", "REKA-UI-LICENSE.txt"), "utf8")).toBe("reka licence");
  });

  it("makes no dist folder and looks for no licence when a dev server closes (bug hunt 2026-11-25, D L7)", async () => {
    const plugin = moduleConfig({ root, notices: { MODULE: "./LICENSE" } }).plugins!.at(-1) as { closeBundle(): Promise<void> };
    // There is no ./LICENSE: a build would stop here.
    await plugin.closeBundle();
    expect(existsSync(path.join(root, "dist"))).toBe(false);
  });

  it("takes the kit's own licence for a font package that is no longer installed, and the package's while it is", async () => {
    install("@tavora/official-ui", {});
    const kit = path.join(root, "node_modules", "@tavora", "official-ui");
    // The real kit's licence files, so a renamed one fails here.
    cpSync(fileURLToPath(new URL("../../../modules/shared/third-party", import.meta.url)), path.join(kit, "third-party"), { recursive: true });
    expect(readFileSync(await noticeSource(root, "@fontsource-variable/inter"), "utf8")).toContain("The Inter Project Authors");
    expect(readFileSync(await noticeSource(root, "@fontsource-variable/jetbrains-mono"), "utf8")).toContain("The JetBrains Mono Project Authors");
    await expect(noticeSource(root, "@fontsource-variable/space-grotesk")).rejects.toThrow("No licence file found");
    install("@fontsource-variable/inter", { LICENSE: "the package's" });
    expect(readFileSync(await noticeSource(root, "@fontsource-variable/inter"), "utf8")).toBe("the package's");
  });

  it("stops when a licence cannot be found", async () => {
    install("empty", {});
    await expect(noticeSource(root, "missing")).rejects.toThrow(/No licence file found for missing/);
    await expect(noticeSource(root, "empty")).rejects.toThrow(/No licence file found for empty/);
    await expect(noticeSource(root, "./LICENSE")).rejects.toThrow(/not found/);
  });

  it("finds MIT-LICENSE style names and never takes a folder or a picture", async () => {
    install("dashed", { "MIT-LICENSE.txt": "mit" });
    install("tricky", { "license.png": "x" });
    mkdirSync(path.join(root, "node_modules", "tricky", "LICENSE"));
    expect(await noticeSource(root, "dashed")).toBe(path.join(root, "node_modules", "dashed", "MIT-LICENSE.txt"));
    await expect(noticeSource(root, "tricky")).rejects.toThrow(/No licence file found/);
  });
});
