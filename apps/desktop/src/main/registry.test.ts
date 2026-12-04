import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildFolderName, describeModules, developmentProjects, discoverModules, projectEntry, panelsWait, type ModuleProblem, waitingModules } from "./registry";

async function makeModule(root: string, folder: string, id: string, name = id, permissions: Record<string, unknown> = { network: [] }): Promise<string> {
  const dir = path.join(root, folder);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, "tavora.module.json"),
    JSON.stringify({
      id,
      name,
      version: "1.0.0",
      apiVersion: "1",
      entry: "index.html",
      games: [],
      viewport: { minWidth: 100, minHeight: 100 },
      permissions,
    }),
  );
  await writeFile(path.join(dir, "index.html"), "<!doctype html>");
  return dir;
}

describe("discoverModules", () => {
  it("marks modules by where they were found, never by what they claim", async () => {
    const official = await mkdtemp(path.join(tmpdir(), "tavora-official-"));
    const local = await mkdtemp(path.join(tmpdir(), "tavora-local-"));
    await makeModule(official, "notes", "tavora.notes");
    await makeModule(local, "mine", "local.me.tracker");
    const modules = await discoverModules({ official: [official], local: [local] });
    expect(modules.get("tavora.notes")?.provenance).toBe("official");
    expect(modules.get("local.me.tracker")?.provenance).toBe("local");
    expect(modules.get("tavora.notes")?.owner).toBe("official");
    expect(modules.get("local.me.tracker")?.owner).toBe("local");
  });

  it("lets only Tavora's own modules ask for WebAssembly", async () => {
    const official = await mkdtemp(path.join(tmpdir(), "tavora-official-"));
    const local = await mkdtemp(path.join(tmpdir(), "tavora-local-"));
    await makeModule(official, "board", "tavora.board", "Board", { network: [], webAssembly: true });
    await makeModule(local, "greedy", "community.example.greedy", "Greedy", { network: [], webAssembly: true });
    await makeModule(local, "plain", "community.example.plain");
    const problems: ModuleProblem[] = [];
    const modules = await discoverModules({ official: [official], local: [local] }, problems);
    expect([...modules.keys()].sort()).toEqual(["community.example.plain", "tavora.board"]);
    expect(modules.get("tavora.board")?.manifest.permissions.webAssembly).toBe(true);
    expect(problems).toMatchObject([{ folder: "greedy", message: "permissions.webAssembly is only for Tavora's own modules", kind: "webassembly" }]);
  });

  it("refuses the tavora publisher outside the official folder", async () => {
    const local = await mkdtemp(path.join(tmpdir(), "tavora-local-"));
    await makeModule(local, "fake", "tavora.notes");
    await makeModule(local, "fine", "tavoramods.notes");
    const modules = await discoverModules({ local: [local] });
    expect([...modules.keys()]).toEqual(["tavoramods.notes"]);
  });

  it("keeps the official module when a local one has the same id", async () => {
    const official = await mkdtemp(path.join(tmpdir(), "tavora-official-"));
    const local = await mkdtemp(path.join(tmpdir(), "tavora-local-"));
    await makeModule(official, "a", "community.x.tool", "Official copy");
    await makeModule(local, "b", "community.x.tool", "Local copy");
    const modules = await discoverModules({ official: [official], local: [local] });
    expect(modules.get("community.x.tool")?.manifest.name).toBe("Official copy");
  });

  it("skips a folder without a manifest, such as the shared official UI package", async () => {
    const official = await mkdtemp(path.join(tmpdir(), "tavora-official-"));
    await mkdir(path.join(official, "shared"));
    await makeModule(official, "todos", "tavora.todos");
    const modules = await discoverModules({ official: [official] });
    expect([...modules.keys()]).toEqual(["tavora.todos"]);
  });

  it("reports why a local folder was not loaded, but not an official one or a plain folder", async () => {
    const official = await mkdtemp(path.join(tmpdir(), "tavora-official-"));
    const local = await mkdtemp(path.join(tmpdir(), "tavora-local-"));
    await makeModule(official, "good", "tavora.good");
    await mkdir(path.join(official, "notamodule"));
    await mkdir(path.join(local, "notamodule"));
    await mkdir(path.join(local, "broken"));
    await writeFile(path.join(local, "broken", "tavora.module.json"), "{ nope");
    await mkdir(path.join(local, "invalid"));
    await writeFile(path.join(local, "invalid", "tavora.module.json"), JSON.stringify({ id: "x" }));
    const unbuilt = await makeModule(local, "unbuilt", "local.me.unbuilt");
    await rm(path.join(unbuilt, "index.html"));
    await makeModule(local, "fake", "tavora.fake");
    const problems: ModuleProblem[] = [];
    await discoverModules({ official: [official], local: [local] }, problems);
    expect(problems.map((problem) => problem.folder).sort()).toEqual(["broken", "fake", "invalid", "unbuilt"]);
    expect(problems.find((problem) => problem.folder === "unbuilt")?.message).toContain("index.html");
    expect(problems.find((problem) => problem.folder === "unbuilt")).toMatchObject({ kind: "not-built", values: { file: "index.html" } });
    expect(problems.find((problem) => problem.folder === "fake")?.message).toContain("reserved");
    expect(problems.find((problem) => problem.folder === "fake")?.kind).toBe("reserved-id");
    expect(problems.find((problem) => problem.folder === "broken")?.kind).toBe("unreadable");
    expect(problems.find((problem) => problem.folder === "invalid")).toMatchObject({ kind: "invalid", values: { errors: expect.any(String) } });
  });

  it("reads a folder's modules at once, yet keeps the first by folder order and reports in that order", async () => {
    const local = await mkdtemp(path.join(tmpdir(), "tavora-local-"));
    const names = ["a", "b", "c", "d", "e", "f"];
    for (const name of names) await makeModule(local, name, `local.me.${name}`);
    await makeModule(local, "g-same", "local.me.a", "Later copy");
    await mkdir(path.join(local, "h-broken"));
    await writeFile(path.join(local, "h-broken", "tavora.module.json"), "{ nope");
    await makeModule(local, "i-same", "local.me.b", "Later copy");
    const problems: ModuleProblem[] = [];
    const modules = await discoverModules({ local: [local] }, problems);
    expect([...modules.keys()]).toEqual(names.map((name) => `local.me.${name}`));
    expect(modules.get("local.me.a")?.manifest.name).toBe("local.me.a");
    expect(problems.map((problem) => [problem.folder, problem.kind])).toEqual([
      ["g-same", "duplicate-id"],
      ["h-broken", "unreadable"],
      ["i-same", "duplicate-id"],
    ]);
    expect([...(await describeModules(local, modules)).keys()]).toEqual([...modules.keys()]);
  });
});

describe("minTavora", () => {
  it("does not load a module that needs a newer Tavora, and says why", async () => {
    const local = await mkdtemp(path.join(tmpdir(), "tavora-local-"));
    const later = await makeModule(local, "later", "example.later");
    const manifest = JSON.parse(await readFile(path.join(later, "tavora.module.json"), "utf8"));
    await writeFile(path.join(later, "tavora.module.json"), JSON.stringify({ ...manifest, minTavora: "0.18.0" }));
    await makeModule(local, "now", "example.now");
    const problems: ModuleProblem[] = [];
    const modules = await discoverModules({ local: [local], tavoraVersion: "0.17.9" }, problems);
    expect([...modules.keys()]).toEqual(["example.now"]);
    expect(problems).toMatchObject([{ folder: "later", message: "it needs Tavora 0.18.0 or newer (this is 0.17.9)", kind: "needs-newer", values: { needs: "0.18.0", current: "0.17.9" } }]);
    expect([...(await discoverModules({ local: [local], tavoraVersion: "0.18.0" })).keys()].sort()).toEqual(["example.later", "example.now"]);
  });
});

describe("panel types", () => {
  it("needs every panel type's page and icon, and gives each type its icon", async () => {
    const local = await mkdtemp(path.join(tmpdir(), "tavora-local-"));
    const png = Buffer.from("89504e470d0a1a0a0000000d494844520000001000000010", "hex");
    const write = async (folder: string, panels: unknown[]) => {
      const dir = await makeModule(local, folder, `example.${folder}`);
      const manifest = JSON.parse(await readFile(path.join(dir, "tavora.module.json"), "utf8"));
      await writeFile(path.join(dir, "tavora.module.json"), JSON.stringify({ ...manifest, panels }));
      return dir;
    };
    const typed = await write("typed", [{ id: "a", name: "A" }, { id: "b", name: "B", entry: "b.html", icon: "b.png" }]);
    await writeFile(path.join(typed, "b.html"), "<!doctype html>");
    await writeFile(path.join(typed, "b.png"), png);
    await write("pageless", [{ id: "b", name: "B", entry: "b.html" }]);
    const problems: ModuleProblem[] = [];
    const modules = await discoverModules({ local: [local] }, problems);
    expect([...modules.keys()]).toEqual(["example.typed"]);
    expect(problems).toMatchObject([{ folder: "pageless", message: "the entry file b.html is missing (is it built?)", kind: "not-built", values: { file: "b.html" } }]);
    const info = await describeModules(local, modules);
    expect(info.get("example.typed")!.panelIcons).toEqual({ a: null, b: `data:image/png;base64,${png.toString("base64")}` });
  });
});

describe("development folders", () => {
  it("load one module straight from each project folder, ahead of an installed copy, with local data", async () => {
    const projects = await mkdtemp(path.join(tmpdir(), "tavora-projects-"));
    const own = await mkdtemp(path.join(tmpdir(), "tavora-own-"));
    const project = await makeModule(projects, "my-tracker", "example.tracker", "Tracker (dev)");
    await makeModule(own, "tracker", "example.tracker", "Tracker (installed)");
    const problems: ModuleProblem[] = [];
    const modules = await discoverModules({ development: [project], local: [own] }, problems);
    expect(modules.get("example.tracker")).toMatchObject({ developmentFolder: project, developmentProject: project, provenance: "local", owner: "local", manifest: { name: "Tracker (dev)" } });
    // The installed copy waits, and says why.
    expect(problems).toMatchObject([{ folder: "tracker", message: "another module with the same id is already loaded", kind: "duplicate-id" }]);
    const info = await describeModules(own, modules);
    expect(info.get("example.tracker")).toMatchObject({ origin: { kind: "dev", folder: project }, removable: false });
  });

  it("load every project directly inside a folder of projects, but never deeper", async () => {
    const workspace = await mkdtemp(path.join(tmpdir(), "tavora-workspace-"));
    const tracker = await makeModule(workspace, "tracker", "example.tracker");
    const planner = await makeModule(workspace, "planner", "example.planner");
    await makeModule(path.join(workspace, "notes", "packages"), "deep", "example.deep");
    await makeModule(path.join(workspace, "node_modules"), "dependency", "example.dependency");
    await makeModule(path.join(workspace, ".cache"), "hidden", "example.hidden");
    await makeModule(path.join(workspace, "node_modules"), "", "example.in-node-modules");
    await mkdir(path.join(workspace, ".hidden-project"), { recursive: true });
    await writeFile(path.join(workspace, ".hidden-project", "tavora.module.json"), "{}");
    expect(await developmentProjects(workspace)).toEqual([planner, tracker]);

    const problems: ModuleProblem[] = [];
    const modules = await discoverModules({ development: [workspace] }, problems);
    expect([...modules.keys()].sort()).toEqual(["example.planner", "example.tracker"]);
    expect(modules.get("example.tracker")).toMatchObject({ developmentFolder: workspace, developmentProject: tracker });
    expect(problems).toEqual([]);
  });

  it("say what is wrong with a folder or a project in it, and which kind of fix it needs", async () => {
    const projects = await mkdtemp(path.join(tmpdir(), "tavora-projects-"));
    const empty = path.join(projects, "workspace");
    await makeModule(path.join(empty, "src"), "deep", "example.deep");
    const unbuilt = await makeModule(projects, "unbuilt", "example.unbuilt");
    await rm(path.join(unbuilt, "index.html"));
    const reserved = await makeModule(projects, "fake", "tavora.notes");
    const problems: ModuleProblem[] = [];
    const modules = await discoverModules({ development: [empty, unbuilt, reserved, path.join(projects, "gone")] }, problems);
    expect(modules.size).toBe(0);
    expect(problems).toEqual([
      { folder: "workspace", path: empty, message: "there is no tavora.module.json in this folder or in the folders directly inside it", developmentFolder: empty, kind: "no-module" },
      {
        folder: "unbuilt",
        path: unbuilt,
        message: "the entry file index.html is missing (is it built?)",
        developmentFolder: unbuilt,
        developmentProject: unbuilt,
        kind: "not-built",
        values: { file: "index.html" },
        about: { name: "example.unbuilt", version: "1.0.0", id: "example.unbuilt" },
      },
      { folder: "fake", path: reserved, message: "its id is reserved for Tavora's own modules", developmentFolder: reserved, developmentProject: reserved, kind: "reserved-id", about: { name: "tavora.notes", version: "1.0.0" } },
      { folder: "gone", path: path.join(projects, "gone"), message: "this folder can't be found", developmentFolder: path.join(projects, "gone"), kind: "missing" },
    ]);
  });

  it("name the modules that are there but cannot load right now, so their panels wait for them", async () => {
    const projects = await mkdtemp(path.join(tmpdir(), "tavora-projects-"));
    const unbuilt = await makeModule(projects, "unbuilt", "example.unbuilt");
    await rm(path.join(unbuilt, "index.html"));
    const elsewhere = await makeModule(await mkdtemp(path.join(tmpdir(), "tavora-own-")), "own", "example.own");
    await rm(path.join(elsewhere, "index.html"));
    const officialRoot = await mkdtemp(path.join(tmpdir(), "tavora-official-"));
    const newer = await makeModule(officialRoot, "todos", "tavora.todos", "To-Dos");
    const manifest = JSON.parse(await readFile(path.join(newer, "tavora.module.json"), "utf8"));
    await writeFile(path.join(newer, "tavora.module.json"), JSON.stringify({ ...manifest, minTavora: "9.0.0" }));
    const problems: ModuleProblem[] = [];
    await discoverModules({ official: [officialRoot], development: [unbuilt, path.join(projects, "gone")], local: [path.dirname(elsewhere)], tavoraVersion: "1.0.0" }, problems);
    // An unbuilt module and an official one needing a newer Tavora wait; a folder that is gone does not.
    expect(waitingModules(problems)).toEqual(
      new Map([
        ["tavora.todos", "To-Dos"],
        ["example.unbuilt", "example.unbuilt"],
        ["example.own", "example.own"],
      ]),
    );
  });

  it("keep every panel waiting while a development folder or a manifest can't be read, since its module may be any of them", async () => {
    const projects = await mkdtemp(path.join(tmpdir(), "tavora-projects-"));
    const fine = await makeModule(projects, "fine", "example.fine");
    const clean: ModuleProblem[] = [];
    await discoverModules({ development: [fine] }, clean);
    // Nothing is unsure: a module that is not there is gone, and its panels go.
    expect(panelsWait(clean)("local.gone")).toBe(false);
    expect(panelsWait(clean)("example.fine")).toBe(false);

    // The folder is not there right now (a drive not connected, a checkout being switched).
    const missing: ModuleProblem[] = [];
    await discoverModules({ development: [path.join(projects, "gone")] }, missing);
    expect(panelsWait(missing)("local.gone")).toBe(true);

    // A manifest half written while Tavora starts, so it can't say which module it is.
    const half = await makeModule(projects, "half", "local.half");
    await writeFile(path.join(half, "tavora.module.json"), '{ "id": "local.ha');
    const unreadable: ModuleProblem[] = [];
    await discoverModules({ development: [half] }, unreadable);
    expect(panelsWait(unreadable)("local.half")).toBe(true);

    // A built-in module whose manifest can't be read keeps its panels waiting too (a directory where the file should be).
    const shipped = await mkdtemp(path.join(tmpdir(), "tavora-shipped-"));
    const busy = await makeModule(shipped, "notes", "tavora.notes");
    await rm(path.join(busy, "tavora.module.json"));
    await mkdir(path.join(busy, "tavora.module.json"));
    const official: ModuleProblem[] = [];
    await discoverModules({ official: [shipped] }, official);
    expect(panelsWait(official)("tavora.notes")).toBe(true);

    // A module that names itself but can't load still waits, as before.
    const unbuilt = await makeModule(projects, "unbuilt", "example.unbuilt");
    await rm(path.join(unbuilt, "index.html"));
    const named: ModuleProblem[] = [];
    await discoverModules({ development: [unbuilt] }, named);
    expect(panelsWait(named)("example.unbuilt")).toBe(true);
    expect(panelsWait(named)("local.gone")).toBe(false);
  });

  it("find the folder a project builds into, even before its manifest is valid", async () => {
    expect(buildFolderName("dist/index.html")).toBe("dist");
    expect(buildFolderName("./build/web/index.html")).toBe("build");
    expect(buildFolderName("index.html")).toBeUndefined();
    expect(buildFolderName("../outside/index.html")).toBeUndefined();
    const projects = await mkdtemp(path.join(tmpdir(), "tavora-projects-"));
    const draft = path.join(projects, "draft");
    await mkdir(draft);
    await writeFile(path.join(draft, "tavora.module.json"), JSON.stringify({ entry: "dist/index.html" }));
    expect(await projectEntry(draft)).toBe("dist/index.html");
    expect(await projectEntry(path.join(projects, "gone"))).toBeUndefined();
  });
});

describe("describeModules", () => {
  it("lets Settings remove only direct children of the user's own modules folder", async () => {
    const official = await mkdtemp(path.join(tmpdir(), "tavora-official-"));
    const dev = await mkdtemp(path.join(tmpdir(), "tavora-dev-"));
    const own = await mkdtemp(path.join(tmpdir(), "tavora-own-"));
    await makeModule(official, "notes", "tavora.notes");
    await makeModule(dev, "tool", "local.dev.tool");
    await makeModule(own, "mine", "local.me.mine");
    await makeModule(own, "nested/deeper", "local.me.deeper");
    const modules = await discoverModules({ official: [official], local: [dev, own] });
    const info = await describeModules(own, modules);
    expect(info.get("tavora.notes")).toEqual({ origin: { kind: "official", folder: "notes" }, removable: false, icon: null, panelIcons: {}, changelog: [] });
    expect(info.get("local.dev.tool")).toEqual({ origin: { kind: "dev", folder: "tool" }, removable: false, icon: null, panelIcons: {}, changelog: [] });
    expect(info.get("local.me.mine")).toEqual({ origin: { kind: "own", folder: "mine" }, removable: true, icon: null, panelIcons: {}, changelog: [] });
    // Found two levels down: not a direct child, so Settings leaves it alone.
    expect(info.has("local.me.deeper")).toBe(false);
  });

  it("passes on a module's own icon as a data address", async () => {
    const own = await mkdtemp(path.join(tmpdir(), "tavora-own-"));
    const dir = await makeModule(own, "pictured", "local.me.pictured");
    const manifest = JSON.parse(await readFile(path.join(dir, "tavora.module.json"), "utf8"));
    await writeFile(path.join(dir, "tavora.module.json"), JSON.stringify({ ...manifest, icon: "icon.png" }));
    await writeFile(path.join(dir, "icon.png"), Buffer.from("89504e470d0a1a0a0000000d494844520000001000000010", "hex"));
    const modules = await discoverModules({ local: [own] });
    const info = await describeModules(own, modules);
    expect(info.get("local.me.pictured")?.icon).toMatch(/^data:image\/png;base64,/);
  });

  it("does not offer the folder itself when the module sits straight in it", async () => {
    const own = await mkdtemp(path.join(tmpdir(), "tavora-own-"));
    await makeModule(path.dirname(own), path.basename(own), "local.me.straight");
    const modules = await discoverModules({ local: [own] });
    const info = await describeModules(own, modules);
    expect(info.get("local.me.straight")?.removable).toBe(false);
  });
});
