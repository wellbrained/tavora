import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { canStart, startTavora } from "./launch";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "tavora-deck-launch-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe("starting Tavora from a key", () => {
  it("starts only an existing .exe at an absolute path, with nothing passed to it", async () => {
    const exe = path.join(dir, "Tavora.exe");
    await writeFile(exe, "");
    expect(await canStart(null)).toBe(false);
    expect(await canStart("Tavora.exe")).toBe(false);
    expect(await canStart(path.join(dir, "Tavora.cmd"))).toBe(false);
    expect(await canStart(path.join(dir, "Missing.exe"))).toBe(false);
    expect(await canStart(dir + "\\")).toBe(false);
    expect(await canStart("\\\\server\\share\\Tavora.exe")).toBe(false);
    const calls: unknown[][] = [];
    const run = ((...args: unknown[]) => {
      calls.push(args);
      return { on: () => {}, unref: () => {} };
    }) as never;
    expect(await startTavora(exe, run)).toBe(true);
    expect(calls).toEqual([[exe, [], { cwd: path.win32.dirname(exe), detached: true, stdio: "ignore", windowsHide: false }]]);
    expect(await startTavora(path.join(dir, "Missing.exe"), run)).toBe(false);
    expect(calls).toHaveLength(1);
  });
});
