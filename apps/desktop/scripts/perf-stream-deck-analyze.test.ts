import { describe, expect, it } from "vitest";
import { analyze, frameStats } from "./perf-stream-deck-analyze.mjs";

const FREQ = 10_000_000;

/** A made-up run: each phase 50 s; frames every `ms` (a 50 ms hitch in live), CPU seconds as given. */
function run(withFrames: boolean) {
  const marks = [`freq ${FREQ}`, "game Enshrouded.exe", "start 0"];
  const cpu = ["processes tavora streamdeck plugin"];
  const frames = ["Application,ProcessID,TimeInQPC,MsBetweenPresents"];
  let at = FREQ;
  for (const round of [1, 2, 3]) {
    for (const phase of ["none", "idle", "live"]) {
      marks.push(`${phase}${round} ${at}`);
      for (let t = 0; t < 50_000; t += 20) frames.push(`enshrouded.exe,1,${at + t * 10_000},${phase === "live" && t === 1000 ? 50 : 20}`);
      frames.push(`other.exe,2,${at},5`);
      at += 50 * FREQ;
      marks.push(`end${round}${phase} ${at}`);
      cpu.push(`${phase}${round} ${phase === "none" ? 0.05 : 0.5} 1 ${phase === "live" ? 0.25 : 0}`);
    }
  }
  return { phasesText: marks.join("\n"), cpuText: cpu.join("\n"), framesCsv: withFrames ? frames.join("\n") : null };
}

describe("the Stream Deck measuring run", () => {
  it("gives frame times and CPU per phase and round, and the phases together", () => {
    const { results, together, frames } = analyze(run(true));
    expect(frames).toBe(9 * 2500);
    expect(results).toHaveLength(9);
    const none = results.find((result) => result.phase === "none" && result.round === 1)!;
    expect(none.fps).toBeCloseTo(50, 5);
    expect(none.medianMs).toBe(20);
    expect(none.over33).toBe(0);
    expect(none.tavoraCore).toBeCloseTo(0.1, 5);
    const live = results.find((result) => result.phase === "live" && result.round === 2)!;
    expect(live.over33).toBe(1);
    expect(live.pluginCore).toBeCloseTo(0.5, 5);
    expect(together.map((phase) => phase.phase)).toEqual(["none (all)", "idle (all)", "live (all)"]);
    expect(together[2]!.over33).toBe(3);
    expect(together[0]!.fpsSpread).toBeCloseTo(0, 5);
  });

  it("reads a run without the game as CPU only", () => {
    const { results, frames } = analyze(run(false));
    expect(frames).toBe(0);
    expect(results[1]).toMatchObject({ phase: "idle", frames: 0, over33: 0 });
    expect(results[1]!.tavoraCore).toBeCloseTo(1, 5);
  });

  it("works out the 1 % low from the slowest frames", () => {
    const times = [...Array(99).fill(10), 100];
    expect(frameStats(times, 1).low1Fps).toBeCloseTo(10, 5);
    expect(frameStats([], 1)).toMatchObject({ frames: 0, over33: 0 });
  });
});
