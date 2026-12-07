// How small a frame may be dragged, so what it shows still works. Sizes are pixels of a 1080 px high game window
// (REFERENCE_HEIGHT): the units of the layout canvas and of the pages over the game.
//
// A card (an overlay's page) is at least MIN_CARD_WIDTH wide, a panel at least as big as its module says one of its kind
// works at (viewport minWidth and minHeight). A text its panel lists with `grows`, either way, sizes itself or is a box
// the user sizes: it has no minimum of its own. A frame that is smaller already stays as it is: the minimum stops a
// resize from making it smaller, and a new frame or Reset size from starting below it.
import type { Rect } from "./overlay-anchor";
import type { Size } from "./overlay-content";

export const MIN_CARD_WIDTH = 240;

/** A frame's minimum; `wide` is the one while it is wider than tall, for a panel with a second layout for that. */
export type Minimum = Size & { wide?: Size };

export const NO_MINIMUM: Minimum = { width: 0, height: 0 };
export const CARD_MINIMUM: Minimum = { width: MIN_CARD_WIDTH, height: 0 };

type Smallest = { minWidth: number; minHeight: number };

/** A panel's minimum, from its module's viewport. */
export function panelMinimum({ minWidth, minHeight, wide }: Smallest & { wide?: Smallest | undefined }): Minimum {
  return { width: minWidth, height: minHeight, ...(wide ? { wide: { width: wide.minWidth, height: wide.minHeight } } : {}) };
}

/** The same minimum in other units: `unit` of them to one of its pixels. */
export function scaledMinimum({ width, height, wide }: Minimum, unit: number): Minimum {
  const side = (size: Size) => ({ width: Math.round(size.width * unit), height: Math.round(size.height * unit) });
  return { ...side({ width, height }), ...(wide ? { wide: side(wide) } : {}) };
}

const wider = (size: Size) => size.width > size.height;

/** A size raised to the minimum for its shape: what a new frame, or Reset size, starts at. `unit` of the size's units to one of the minimum's. */
export function atLeast(size: Size, minimum: Minimum, unit = 1): Size {
  const least = minimum.wide && wider(size) ? minimum.wide : minimum;
  return { width: Math.max(size.width, least.width * unit), height: Math.max(size.height, least.height * unit) };
}

/**
 * A resize that would turn a frame to its other shape stops at the square while that shape's minimum isn't met. The
 * edges that weren't pulled stay where they are.
 */
export function holdShape(next: Rect, before: Size, minimum: Minimum, edges: { left?: boolean; top?: boolean }): Rect {
  const wide = wider(next);
  if (!minimum.wide || wide === wider(before)) return next;
  const least = wide ? minimum.wide : minimum;
  if (next.width >= least.width && next.height >= least.height) return next;
  let { width, height } = next;
  if (wide) {
    height = Math.max(height, Math.min(width, before.height));
    width = Math.min(width, height);
  } else {
    width = Math.max(width, Math.min(height + 1, before.width));
    height = Math.min(height, width - 1);
  }
  return { x: edges.left ? next.x + next.width - width : next.x, y: edges.top ? next.y + next.height - height : next.y, width, height };
}

/**
 * The smallest one resize may make a frame: the minimum for the shape it has now, but never more than it has, and never
 * under `smallest` (what every frame needs to be grabbed). All in the same units.
 */
export function resizeFloor(minimum: Minimum, current: Size, smallest: number): Size {
  const least = minimum.wide && wider(current) ? minimum.wide : minimum;
  const side = (min: number, now: number) => Math.max(smallest, Math.min(min, now));
  return { width: side(least.width, current.width), height: side(least.height, current.height) };
}
