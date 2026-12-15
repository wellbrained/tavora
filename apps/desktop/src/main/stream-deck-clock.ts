// Clock & Counter on Stream Deck keys (decided with Nik 2026-12-15, Q2): a key for one of its counters shows the
// number, a key for a clock its time, from what the module already tells its overlays (overlay.publish; the module's
// items.ts OverlayState). Only this built-in module, read as it sends it; a module's own key pictures come later,
// through the SDK. Tavora keeps what was sent in memory only (StreamDeck.published), for subjects a key may show.
import type { JsonValue } from "@tavora/sdk/protocol";
import { isRecord } from "../shared/is-record";

/** The built-in module whose items keys show live. */
export const CLOCK_COUNTER = "tavora.clock-counter";

/** What a key shows of a Clock & Counter item: a counter's number, or a clock's time (whole seconds). */
export type ClockFace =
  | { kind: "counter"; label: string; value: number; goal: number | null }
  | { kind: "clock"; label: string; seconds: number; running: boolean };

const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/** What a published state shows now (`now` for a running clock), or null when it isn't one of an item. */
export function clockFace(state: JsonValue | undefined, now: number): ClockFace | null {
  if (!isRecord(state)) return null;
  const label = typeof state.label === "string" ? state.label.slice(0, 80) : "";
  if (state.kind === "counter" && finite(state.value)) return { kind: "counter", label, value: state.value, goal: finite(state.goal) ? state.goal : null };
  if (state.kind !== "clock" || !isRecord(state.clock)) return null;
  const clock = state.clock;
  if (!finite(clock.counted) || (clock.since !== null && !finite(clock.since))) return null;
  const running = clock.since !== null;
  const elapsed = clock.counted + (running ? Math.max(0, now - (clock.since as number)) : 0);
  if (clock.kind === "stopwatch") return { kind: "clock", label, seconds: Math.floor(elapsed / 1000), running };
  if (clock.kind !== "countdown" || !finite(clock.duration) || clock.duration <= 0) return null;
  // A countdown that repeats starts again at its length; one that doesn't stays at 0.
  const left = clock.repeat === true ? clock.duration - (elapsed % clock.duration) : Math.max(0, clock.duration - elapsed);
  return { kind: "clock", label, seconds: Math.ceil(left / 1000), running: running && left > 0 };
}

/** A time as a key shows it: m:ss, and h:mm:ss from an hour. */
export function clockText(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}

/** A number short enough for a key: 9999 as it is, then 12.3k, 123k, 1.2M (a counter goes up to a billion). */
export function shortNumber(value: number): string {
  const sign = value < 0 ? "-" : "";
  const size = Math.abs(Math.trunc(value));
  if (size < 10_000) return `${sign}${size}`;
  const [unit, scale] = size < 1_000_000 ? ["k", 1_000] : size < 1_000_000_000 ? ["M", 1_000_000] : ["B", 1_000_000_000];
  const scaled = size / (scale as number);
  // One decimal below 100 (12.3k), none above (123k); never "100.0k".
  const text = scaled < 100 ? (Math.floor(scaled * 10) / 10).toFixed(1).replace(/\.0$/, "") : String(Math.floor(scaled));
  return `${sign}${text}${unit}`;
}

/** A counter as a key shows it: 17, or 17/50 with a goal; big numbers shortened. */
export const counterText = (value: number, goal: number | null): string => (goal === null ? shortNumber(value) : `${shortNumber(value)}/${shortNumber(goal)}`);
