// A folder's modules are read at once, but what is kept and reported still follows the folder's order, as one by one.
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeModules, discoverModules, type ModuleProblem } from "./registry";

vi.mock("node:fs/promises", async (original) => {
  const real = await original<typeof import("node:fs/promises")>();
  return { ...real, readdir: vi.fn(real.readdir), readFile: vi.fn(real.readFile) };
});

/** Folders whose manifest takes a while to read, so they finish after the folders behind them. */
let slow = new Set<string>();
beforeEach(() => {
  slow = new Set();
  const realReaddir = vi.mocked(readdir).getMockImplementation()! as unknown as (dir: string, options?: unknown) => Promise<{ name: string }[]>;
  // The folder order on disk differs between file systems: here it is by name, so the test means the same everywhere.
  vi.mocked(readdir).mockImplementation((async (dir: string, options?: unknown) => {
    const entries = await realReaddir(dir, options);
    return [...entries].sort((a, b) => a.name.localeCompare(b.name));
  }) as unknown as typeof readdir);
  const realReadFile = vi.mocked(readFile).getMockImplementation()! as unknown as (file: string, options?: unknown) => Promise<string>;
  vi.mocked(readFile).mockImplementation((async (file: string, options?: unknown) => {
    if (slow.has(path.basename(path.dirname(String(file))))) await new Promise((resolve) => setTimeout(resolve, 60));
    return realReadFile(file, options);
  }) as unknown as typeof readFile);
});

async function makeModule(root: string, folder: string, id: string, name = id): Promise<void> {
  const dir = path.join(root, folder);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "index.html"), "<!doctype html>");
  const manifest = { id, name, version: "1.0.0", apiVersion: "1", entry: "index.html", games: [], viewport: { minWidth: 100, minHeight: 100 }, permissions: { network: [] } };
  await writeFile(path.join(dir, "tavora.module.json"), JSON.stringify(manifest));
}

describe("discoverModules reads a folder's modules at once", () => {
  it("keeps the first by folder order and reports in that order, though the first finish last", async () => {
    const local = await mkdtemp(path.join(tmpdir(), "tavora-order-"));
    await makeModule(local, "a", "local.me.a", "First a");
    await makeModule(local, "b", "local.me.b", "First b");
    await makeModule(local, "c", "local.me.c");
    await makeModule(local, "d-same", "local.me.a", "Later a");
    await mkdir(path.join(local, "e-broken"));
    await writeFile(path.join(local, "e-broken", "tavora.module.json"), "{ nope");
    await makeModule(local, "f-same", "local.me.b", "Later b");
    // The first two (and a problem in the middle) come in after everything behind them.
    slow = new Set(["a", "b", "e-broken"]);
    const problems: ModuleProblem[] = [];
    const modules = await discoverModules({ local: [local] }, problems);
    expect([...modules.keys()]).toEqual(["local.me.a", "local.me.b", "local.me.c"]);
    expect(modules.get("local.me.a")?.manifest.name).toBe("First a");
    expect(modules.get("local.me.b")?.manifest.name).toBe("First b");
    expect(problems.map((problem) => [problem.folder, problem.kind])).toEqual([
      ["d-same", "duplicate-id"],
      ["e-broken", "unreadable"],
      ["f-same", "duplicate-id"],
    ]);
    expect([...(await describeModules(local, modules)).keys()]).toEqual([...modules.keys()]);
  });
});
