// How small a frame may be dragged, so what it shows still works. Sizes are pixels of a 1080 px high game window
// (REFERENCE_HEIGHT): the units of the layout canvas and of the pages over the game.
//
// A card (an overlay's page) is at least MIN_CARD_WIDTH wide, a panel at least as big as its module says one of its kind
// works at (viewport minWidth and minHeight). A text its panel lists with `grows`, either way, sizes itself or is a box
// the user sizes: it has no minimum of its own. A frame that is smaller already stays as it is; the minimum only stops
// a resize from making it smaller.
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

/**
 * The smallest one resize may make a frame: the minimum for the shape it has now, but never more than it has, and never
 * under `smallest` (what every frame needs to be grabbed). All in the same units.
 */
export function resizeFloor(minimum: Minimum, current: Size, smallest: number): Size {
  const least = minimum.wide && current.width > current.height ? minimum.wide : minimum;
  const side = (min: number, now: number) => Math.max(smallest, Math.min(min, now));
  return { width: side(least.width, current.width), height: side(least.height, current.height) };
}
