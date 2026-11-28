// "Preview as" on the Overlay page: the shapes the canvas can be shown in. It is a preview only; saved positions are
// anchored to edges (overlay-anchor.ts), so a shape here never changes them, it shows how they play out on that shape.

/** The shape the setup really has: the game's window, or the main screen. */
export const PREVIEW_DEFAULT = "default";
/** A connected monitor's choice is this and its id. */
export const PREVIEW_MONITOR = "monitor:";

/** The fixed shapes of the picker. */
export const PREVIEW_RATIOS = [
  { id: "16:9", aspect: 16 / 9 },
  { id: "16:10", aspect: 16 / 10 },
  { id: "21:9", aspect: 21 / 9 },
  { id: "32:9", aspect: 32 / 9 },
] as const;

/** A connected monitor, in its own pixels: its size, where it sits on the desktop, whether it is the main screen, and its model if known. */
export interface Monitor {
  id: number;
  width: number;
  height: number;
  /** The top-left corner on the desktop, in the same pixels. */
  x: number;
  y: number;
  primary: boolean;
  /** The model name, such as "XF272U"; left out when it isn't known for sure. */
  model?: string;
}

/**
 * A display's top-left corner in pixels where the system gives positions in points shared by every display (macOS, Linux):
 * all of them scale by one factor, the main display's, so a Retina main and a 1x monitor beside it don't overlap.
 */
export function sharedOrigin(bounds: { x: number; y: number }, scale: number): { x: number; y: number } {
  return { x: Math.round(bounds.x * scale), y: Math.round(bounds.y * scale) };
}

/** Windows' stand-ins for a monitor it knows no model of. */
const GENERIC = /^(generic\s+(non-?)?pnp\s+monitor|generic\s+monitor|default\s+monitor|standard\s+monitor|pnp-?monitor|monitor)$/i;

/** The model a display's label names ("XF272U"), or undefined when it is empty or one of Windows' stand-ins. */
export function monitorModel(label: string | undefined): string | undefined {
  const clean = (label ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
  return clean && !GENERIC.test(clean) ? clean : undefined;
}

/** Where a monitor sits among the others, in words the picker can use. */
export type MonitorPlace = "left" | "right" | "top" | "bottom" | "middle";

/** How much of the smaller monitor two must share (up or down, or sideways) to count as a row or a stack. */
const SHARED = 0.5;

function shares(aStart: number, aSize: number, bStart: number, bSize: number): boolean {
  const overlap = Math.min(aStart + aSize, bStart + bSize) - Math.max(aStart, bStart);
  return overlap >= SHARED * Math.min(aSize, bSize);
}

/**
 * Where each monitor sits, in the order given: left and right for two in a row (left, middle, right for three), top and
 * bottom for two stacked. One monitor and any other arrangement have no place (null): the words wouldn't fit.
 */
export function monitorPlaces(monitors: readonly Monitor[]): (MonitorPlace | null)[] {
  const none: (MonitorPlace | null)[] = monitors.map(() => null);
  if (monitors.length < 2 || monitors.length > 3) return none;
  const pairs = monitors.flatMap((a, index) => monitors.slice(index + 1).map((b) => [a, b] as const));
  const row = pairs.every(([a, b]) => shares(a.y, a.height, b.y, b.height));
  const stack = monitors.length === 2 && pairs.every(([a, b]) => shares(a.x, a.width, b.x, b.width));
  if (!row && !stack) return none;
  if (row) {
    const order = monitors.map((_, index) => index).sort((a, b) => monitors[a]!.x - monitors[b]!.x);
    const words: MonitorPlace[] = monitors.length === 2 ? ["left", "right"] : ["left", "middle", "right"];
    const places = [...none];
    order.forEach((index, rank) => (places[index] = words[rank]!));
    return places;
  }
  const [first, second] = monitors as [Monitor, Monitor];
  return first.y <= second.y ? ["top", "bottom"] : ["bottom", "top"];
}

const NAMED: readonly [number, number][] = [
  [1, 1],
  [5, 4],
  [4, 3],
  [3, 2],
  [16, 10],
  [16, 9],
  [21, 9],
  [32, 9],
  [9, 16],
];

/**
 * The area of a screen the canvas takes its shape from: the whole screen, as games and Everywhere's items use it. The work
 * area leaves out the taskbar, which showed a 16:9 screen as "1.84:1".
 */
export function previewScreen<T>(display: { bounds: T; workArea: T }): T {
  return display.bounds;
}

/** A shape's name: "16:9" for the usual ones (a hair off counts, like 3440x1440 for 21:9), else "2.40:1". */
export function ratioLabel(width: number, height: number): string {
  const aspect = width / height;
  if (!Number.isFinite(aspect) || aspect <= 0) return "16:9";
  const near = NAMED.find(([w, h]) => Math.abs(aspect / (w / h) - 1) < 0.03);
  return near ? `${near[0]}:${near[1]}` : `${aspect.toFixed(2)}:1`;
}

/** The monitor a choice names, or undefined. */
export function monitorOf(choice: string, monitors: readonly Monitor[]): Monitor | undefined {
  if (!choice.startsWith(PREVIEW_MONITOR)) return undefined;
  const id = Number(choice.slice(PREVIEW_MONITOR.length));
  return monitors.find((monitor) => monitor.id === id);
}

/** The width over height a choice shows the canvas in; null for the default or a choice that is gone (a monitor unplugged). */
export function previewAspect(choice: string, monitors: readonly Monitor[]): number | null {
  const ratio = PREVIEW_RATIOS.find((item) => item.id === choice);
  if (ratio) return ratio.aspect;
  const monitor = monitorOf(choice, monitors);
  return monitor && monitor.width > 0 && monitor.height > 0 ? monitor.width / monitor.height : null;
}
