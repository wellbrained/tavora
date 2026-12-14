// Reads a run of perf-stream-deck.ps1 and prints, per phase (none, idle, live) and round, the game's frame times
// and what Tavora, Elgato's Stream Deck app and Tavora's plugin used of one CPU core, then the three phases together.
//
//   node apps/desktop/scripts/perf-stream-deck-analyze.mjs <run folder>
//
// The budget (decided 2026-12-14, as System Monitor's): about 0 for Tavora with no Tavora keys showing, a little more
// while keys change (pictures only on change, at most one per key a second), and no frame-time change in the game:
// `live` and `idle` within the spread of `none` across the rounds.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const PHASES = ["none", "idle", "live"];

const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : NaN);
const percentile = (values, p) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor((p / 100) * values.length))];
const number = (value) => (value === undefined || value === "NA" ? NaN : Number(value));

/** Frame time figures of one phase: frames, FPS, mean, median, 99th percentile, 1 % low FPS, frames over 33 ms. */
export function frameStats(times, seconds) {
  if (!times.length) return { frames: 0, fps: NaN, meanMs: NaN, medianMs: NaN, p99Ms: NaN, low1Fps: NaN, over33: 0 };
  const slowest = [...times].sort((a, b) => b - a).slice(0, Math.max(1, Math.round(times.length / 100)));
  return {
    frames: times.length,
    fps: times.length / seconds,
    meanMs: mean(times),
    medianMs: percentile(times, 50),
    p99Ms: percentile(times, 99),
    low1Fps: 1000 / mean(slowest),
    over33: times.filter((time) => time > 33.3).length,
  };
}

/** One run, read from its folder's files (frames.csv is missing for a -NoGame run). */
export function analyze({ phasesText, cpuText, framesCsv }) {
  const marks = Object.fromEntries(phasesText.trim().split(/\r?\n/).map((line) => line.split(" ")));
  // The game the run measured (an older run without the line: Enshrouded).
  const game = (marks.game ?? "enshrouded.exe").toLowerCase();
  const frequency = Number(marks.freq);
  const cpu = Object.fromEntries(
    cpuText
      .trim()
      .split(/\r?\n/)
      .slice(1)
      .map((line) => line.split(" "))
      .map(([phase, ...seconds]) => [phase, seconds.map(Number)]),
  );
  let rows = [];
  let column = {};
  if (framesCsv) {
    const lines = framesCsv.replace(/^﻿/, "").trim().split(/\r?\n/);
    const head = lines[0].split(",");
    column = Object.fromEntries(["Application", "TimeInQPC", "MsBetweenPresents"].map((name) => [name, head.indexOf(name)]));
    rows = lines
      .slice(1)
      .map((line) => line.split(","))
      .filter((row) => row[column.Application]?.toLowerCase() === game);
  }
  const results = [];
  for (const round of [1, 2, 3]) {
    for (const phase of PHASES) {
      const from = Number(marks[`${phase}${round}`]);
      const to = Number(marks[`end${round}${phase}`]);
      if (!from || !to) continue;
      const seconds = (to - from) / frequency;
      const times = rows.filter((row) => Number(row[column.TimeInQPC]) >= from && Number(row[column.TimeInQPC]) < to).map((row) => number(row[column.MsBetweenPresents]));
      // CPU seconds over the phase's seconds: the share of one core, in percent.
      const [tavora, deck, plugin] = (cpu[`${phase}${round}`] ?? []).map((used) => (used / seconds) * 100);
      results.push({ phase, round, seconds, ...frameStats(times, seconds), tavoraCore: tavora ?? NaN, deckCore: deck ?? NaN, pluginCore: plugin ?? NaN });
    }
  }
  const together = PHASES.map((phase) => {
    const of = results.filter((result) => result.phase === phase);
    return {
      phase: `${phase} (all)`,
      fps: mean(of.map((result) => result.fps)),
      p99Ms: mean(of.map((result) => result.p99Ms)),
      low1Fps: mean(of.map((result) => result.low1Fps)),
      over33: of.reduce((sum, result) => sum + result.over33, 0),
      tavoraCore: mean(of.map((result) => result.tavoraCore)),
      deckCore: mean(of.map((result) => result.deckCore)),
      pluginCore: mean(of.map((result) => result.pluginCore)),
      fpsSpread: of.length ? Math.max(...of.map((result) => result.fps)) - Math.min(...of.map((result) => result.fps)) : NaN,
    };
  });
  return { results, together, frames: rows.length };
}

function print({ results, together, frames }) {
  const fixed = (value, places = 2) => (typeof value === "number" ? (Number.isNaN(value) ? "-" : value.toFixed(places)) : String(value));
  const columns = ["phase", "fps", "medianMs", "p99Ms", "low1Fps", "over33", "tavoraCore", "deckCore", "pluginCore"];
  console.log(["phase", "FPS", "median ms", "p99 ms", "1% low", ">33 ms", "Tavora %core", "Stream Deck %core", "plugin %core"].join("\t"));
  for (const result of results) console.log(columns.map((name) => (name === "phase" ? `${result.phase}${result.round}` : name === "over33" ? String(result.over33) : fixed(result[name]))).join("\t"));
  console.log("");
  for (const result of together) console.log([result.phase, fixed(result.fps), "", fixed(result.p99Ms), fixed(result.low1Fps), result.over33, fixed(result.tavoraCore), fixed(result.deckCore), fixed(result.pluginCore), `FPS spread ${fixed(result.fpsSpread)}`].join("\t"));
  if (frames === 0) console.log("\nNo frames (a -NoGame run, or PresentMon didn't capture the game): CPU only.");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("node perf-stream-deck-analyze.mjs <run folder>");
    process.exit(1);
  }
  const frames = join(dir, "frames.csv");
  print(
    analyze({
      phasesText: readFileSync(join(dir, "phases.txt"), "utf8"),
      cpuText: readFileSync(join(dir, "cpu.txt"), "utf8"),
      framesCsv: existsSync(frames) ? readFileSync(frames, "utf8") : null,
    }),
  );
}
