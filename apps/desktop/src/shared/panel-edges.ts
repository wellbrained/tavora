// Where a panel's native view sits on whole pixels. The host UI reports each panel's place with fractions under display
// scaling; the view's edges are rounded inwards, so it never covers the panel's 1px border next to it. Shared, so the
// main process places the view and the host UI places the panel's still picture on the same pixels (the content would
// jump a pixel as the picture comes and goes); it must not import Electron or Node.

/** A left or top edge, rounded inwards. A hair of slack, so 99.9999 from the layout still counts as 100. */
export const inwardStart = (n: number): number => Math.ceil(n - 0.01);

/** A right or bottom edge, rounded inwards, with the same slack. */
export const inwardEnd = (n: number): number => Math.floor(n + 0.01);

/**
 * Where a view's whole-pixel edge lands on the screen, in CSS pixels: the screen pixel Chromium rounds it to. At 150 % an
 * edge at 87 is 130.5 screen pixels in; the view lands on 131, while a picture drawn at 87 lands on 130.
 */
export const onScreen = (n: number, pixelRatio: number): number => Math.round(n * pixelRatio) / pixelRatio;
