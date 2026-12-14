import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { canStart, startTavora } from "./launch";

/** Windows paths on every system: which files are "there" is the test's. */
const EXE = "C:\\Program Files\\Tavora\\Tavora.exe";
const there = (...files: string[]) => async (file: string) => files.includes(file);

describe("starting Tavora from a key", () => {
  it("starts only an .exe at a Windows drive path that is there", async () => {
    const exists = there(EXE, "C:\\T\\Tavora.cmd", "\\\\server\\share\\Tavora.exe");
    expect(await canStart(null, exists)).toBe(false);
    expect(await canStart("Tavora.exe", exists)).toBe(false);
    expect(await canStart("C:\\T\\Tavora.cmd", exists)).toBe(false);
    expect(await canStart("C:\\T\\Missing.exe", exists)).toBe(false);
    expect(await canStart("\\\\server\\share\\Tavora.exe", exists)).toBe(false);
    expect(await canStart("\\\\?\\C:\\Tavora.exe", exists)).toBe(false);
    expect(await canStart(EXE, exists)).toBe(true);
    expect(await canStart("c:/Program Files/Tavora/TAVORA.EXE", there("c:/Program Files/Tavora/TAVORA.EXE"))).toBe(true);
  });

  it("starts it on its own, in its own folder, with nothing passed to it", async () => {
    const calls: unknown[][] = [];
    const run = ((...args: unknown[]) => {
      calls.push(args);
      return { on: () => {}, unref: () => {} };
    }) as never;
    expect(await startTavora(EXE, run, there(EXE))).toBe(true);
    expect(calls).toEqual([[EXE, [], { cwd: "C:\\Program Files\\Tavora", detached: true, stdio: "ignore", windowsHide: false }]]);
    expect(await startTavora("C:\\T\\Missing.exe", run, there(EXE))).toBe(false);
    expect(calls).toHaveLength(1);
  });

  it.runIf(process.platform === "win32")("looks on the disk by default", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "tavora-deck-launch-"));
    try {
      const exe = path.join(dir, "Tavora.exe");
      await writeFile(exe, "");
      expect(await canStart(exe)).toBe(true);
      expect(await canStart(path.join(dir, "Missing.exe"))).toBe(false);
      expect(await canStart(`${dir}\\`)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5 });
    }
  });
});
