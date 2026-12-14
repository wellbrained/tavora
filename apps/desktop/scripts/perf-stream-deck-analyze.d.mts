// Types of perf-stream-deck-analyze.mjs, for its test.
export declare const PHASES: readonly ["none", "idle", "live"];

export interface FrameStats {
  frames: number;
  fps: number;
  meanMs: number;
  medianMs: number;
  p99Ms: number;
  low1Fps: number;
  over33: number;
}

export interface PhaseResult extends FrameStats {
  phase: string;
  round: number;
  seconds: number;
  /** Percent of one CPU core. */
  tavoraCore: number;
  deckCore: number;
  pluginCore: number;
}

export interface PhasesTogether {
  phase: string;
  fps: number;
  p99Ms: number;
  low1Fps: number;
  over33: number;
  tavoraCore: number;
  deckCore: number;
  pluginCore: number;
  fpsSpread: number;
}

export declare function frameStats(times: number[], seconds: number): FrameStats;

export declare function analyze(run: { phasesText: string; cpuText: string; framesCsv: string | null }): {
  results: PhaseResult[];
  together: PhasesTogether[];
  frames: number;
};
