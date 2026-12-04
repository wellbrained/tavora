import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildNotices, declaredLicence, findLicenceFile, holderOf, licenceFiles, noticesFor, packagesInPaths, readThirdParty, thirdPartyFolderOf } from "./notices.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "tavora-notices-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const MIT = "MIT License\n\nCopyright (c) 2020 Someone";

/** A package folder in root/node_modules with a package.json text (as given) and files. */
function install(name: string, manifest: string | null, files: Record<string, string | Buffer> = {}): string {
  const dir = path.join(root, "node_modules", name);
  mkdirSync(dir, { recursive: true });
  if (manifest !== null) writeFileSync(path.join(dir, "package.json"), manifest);
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), body);
  }
  return dir;
}

describe("packagesInPaths", () => {
  it("reads a package.json with a byte order mark", () => {
    const dir = install("bom", `﻿${JSON.stringify({ name: "bom", version: "1.0.0", license: "MIT" })}`);
    expect(packagesInPaths([path.join(dir, "index.js")]).map((p) => `${p.name}@${p.version}`)).toEqual(["bom@1.0.0"]);
  });

  it("reports a package.json it cannot read as a problem instead of throwing", () => {
    const dir = install("broken", "{ not json", { LICENSE: MIT });
    const packages = packagesInPaths([path.join(dir, "index.js")]);
    expect(packages).toHaveLength(1);
    const { problems } = buildNotices({ packages });
    expect(problems.map((p) => [p.package, p.kind])).toEqual([["broken", "unreadable"]]);
  });

  it("keeps packages without a name or version apart", () => {
    const a = install("a", "{}", { LICENSE: MIT });
    const b = install("b", "{}", { LICENSE: MIT });
    const packages = packagesInPaths([path.join(a, "i.js"), path.join(b, "i.js")]);
    expect(packages.map((p) => p.name).sort()).toEqual(["a", "b"]);
  });
});

describe("readThirdParty", () => {
  it("reads a third-party.json with a byte order mark", () => {
    writeFileSync(path.join(root, "third-party.json"), `﻿${JSON.stringify([{ name: "Font", license: "OFL-1.1", files: ["f.txt"] }])}`);
    writeFileSync(path.join(root, "f.txt"), "text");
    expect(readThirdParty(root).map((item) => item.name)).toEqual(["Font"]);
  });

  it("takes an entry without files as one without a licence text", () => {
    writeFileSync(path.join(root, "third-party.json"), JSON.stringify([{ name: "Font", license: "OFL-1.1" }]));
    const extra = readThirdParty(root);
    expect(extra[0]!.texts).toEqual([]);
    expect(buildNotices({ packages: [], extra }).problems.map((p) => p.kind)).toEqual(["no-text"]);
  });
});

describe("readThirdParty files", () => {
  it("doesn't follow a link out of its folder (security audit 2026-12-04)", () => {
    const outside = path.join(root, "outside");
    mkdirSync(outside);
    writeFileSync(path.join(outside, ".npmrc"), "//registry.npmjs.org/:_authToken=secret");
    const dir = path.join(root, "package");
    mkdirSync(dir);
    symlinkSync(outside, path.join(dir, "licences"), "junction");
    writeFileSync(path.join(dir, "third-party.json"), JSON.stringify([{ name: "Font", license: "OFL-1.1", files: ["licences/.npmrc"] }]));
    expect(() => readThirdParty(dir)).toThrow(/inside its folder/);
  });
});

describe("files a build brings along", () => {
  /** A kit like @tavora/official-ui: fonts in src/fonts, credited in its own third-party.json. */
  function kit(): string {
    const dir = path.join(root, "kit");
    mkdirSync(path.join(dir, "src", "fonts"), { recursive: true });
    mkdirSync(path.join(dir, "third-party"));
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "kit", version: "1.0.0", license: "MIT" }));
    writeFileSync(path.join(dir, "third-party.json"), JSON.stringify([{ name: "Inter", license: "OFL-1.1", group: "fonts", files: ["third-party/Inter-OFL.txt"] }]));
    writeFileSync(path.join(dir, "third-party", "Inter-OFL.txt"), "Copyright 2016 The Inter Project Authors");
    writeFileSync(path.join(dir, "src", "fonts", "inter.woff2"), "");
    return dir;
  }

  it("are credited by the third-party.json next to their package's package.json", () => {
    const dir = kit();
    expect(thirdPartyFolderOf(path.join(dir, "src", "fonts", "inter.woff2"))).toBe(dir);
    // Not past the package a file belongs to: a third-party.json further up credits other things.
    mkdirSync(path.join(root, "other", "src"), { recursive: true });
    writeFileSync(path.join(root, "other", "package.json"), "{}");
    writeFileSync(path.join(root, "third-party.json"), "[]");
    expect(thirdPartyFolderOf(path.join(root, "other", "src", "a.woff2"))).toBeNull();
  });

  it("read a third-party.json in node_modules only from Tavora's own packages", () => {
    const tavora = install("@tavora/official-ui", JSON.stringify({ name: "@tavora/official-ui", version: "0.1.1" }), { "third-party.json": "[]", "src/fonts/inter.woff2": "" });
    expect(thirdPartyFolderOf(path.join(tavora, "src", "fonts", "inter.woff2"))).toBe(tavora);
    const other = install("some-font", JSON.stringify({ name: "some-font", version: "1.0.0" }), { "third-party.json": "{}", "files/a.woff2": "" });
    expect(thirdPartyFolderOf(path.join(other, "files", "a.woff2"))).toBeNull();
  });

  it("put the kit's fonts in a module's notices, once, next to the module's own", () => {
    const dir = kit();
    const module = path.join(root, "module");
    mkdirSync(module);
    writeFileSync(path.join(module, "third-party.json"), JSON.stringify([{ name: "Nunito", license: "OFL-1.1", group: "fonts", files: ["n.txt"] }]));
    writeFileSync(path.join(module, "n.txt"), "Copyright 2014 The Nunito Project Authors");
    const font = path.join(dir, "src", "fonts", "inter.woff2");
    const { notices, text } = noticesFor(module, [], { name: "Module", version: "1.0.0" }, [font, font]);
    expect(notices.entries.map((entry) => entry.name).sort()).toEqual(["Inter", "Nunito"]);
    expect(notices.problems).toEqual([]);
    expect(text).toContain("The Inter Project Authors");
  });
});

describe("readThirdParty shapes (bug hunt 2026-11-25, D L5)", () => {
  const write = (value: unknown) => writeFileSync(path.join(root, "third-party.json"), typeof value === "string" ? value : JSON.stringify(value));
  it.each([
    ["not a list", { name: "Font" }, /must be a list/],
    ["an entry that is not an object", ["Font"], /entry 1 has no name/],
    ["an entry without a name", [{ license: "MIT" }], /entry 1 has no name/],
    ["an entry without a licence", [{ name: "Font" }], /Font has no license/],
    ["files that are not a list of names", [{ name: "Font", license: "MIT", files: "f.txt" }], /files of Font/],
    ["a version that is not text", [{ name: "Font", license: "MIT", version: 2 }], /version of Font/],
    ["broken JSON", "[{", /cannot be read/],
    ["a file outside its folder", [{ name: "Font", license: "MIT", files: ["../secret.txt"] }], /inside its folder/],
    ["a file named by its full path", [{ name: "Font", license: "MIT", files: [path.resolve("/secret.txt")] }], /inside its folder/],
  ])("says what is wrong with %s", (_what, value, message) => {
    write(value);
    expect(() => readThirdParty(root)).toThrow(message);
  });
});

describe("licence files", () => {
  it("lists them in the same order whatever the case of their names (bug hunt 2026-11-25, D L4)", () => {
    const dir = install("z", "{}", { "MIT-LICENSE": "m", "apache-license": "a", COPYING: "c", license: "l" });
    expect(licenceFiles(dir)).toEqual(["apache-license", "COPYING", "license", "MIT-LICENSE"]);
    expect(findLicenceFile(dir)).toBe("apache-license");
  });

  it("finds MIT-LICENSE, COPYRIGHT and the files of a REUSE LICENSES folder", () => {
    const dir = install("x", "{}", { "MIT-LICENSE": "m", "LICENSE-MIT.txt": "m", COPYRIGHT: "c", "LICENSES/MIT.txt": "m", "README.md": "r", "docs/README.md": "r" });
    expect(licenceFiles(dir)).toEqual(["COPYRIGHT", "LICENSE-MIT.txt", "LICENSES/MIT.txt", "MIT-LICENSE"]);
  });

  it("skips pictures, fonts and anything with a NUL byte", () => {
    const dir = install("y", "{}", { "license.png": "x", "LICENSE.woff2": "x", LICENSE: "text" });
    expect(licenceFiles(dir)).toEqual(["LICENSE"]);
    writeFileSync(path.join(dir, "COPYING"), Buffer.from([0x89, 0x50, 0, 0x47]));
    const { texts } = buildNotices({ packages: [{ name: "y", version: "1.0.0", dir, pkg: { license: "MIT" } }] });
    expect(texts).toEqual(["text"]);
  });
});

describe("holderOf", () => {
  it("never reads a string contributors or maintainers as a list", () => {
    expect(holderOf({ contributors: "John Smith" })).toBeNull();
    expect(holderOf({ maintainers: ["Ann <a@b.c>"] })).toBe("Ann");
  });

  it("strips an email or url only at the end of the name", () => {
    expect(holderOf({ author: "Ann <a@b.c> (https://a.b)" })).toBe("Ann");
    expect(holderOf({ author: "Acme (Europe) Ltd" })).toBe("Acme (Europe) Ltd");
  });
});

describe("declaredLicence", () => {
  it("reads the old array form of license as an OR", () => {
    expect(declaredLicence({ license: ["MIT", "Apache-2.0"] })).toBe("MIT OR Apache-2.0");
    expect(declaredLicence({ license: [{ type: "MIT" }] })).toBe("MIT");
    expect(declaredLicence({ license: [] })).toBeNull();
  });
});
