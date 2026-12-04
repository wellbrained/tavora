// Where a panel's native view sits on whole pixels. The host UI reports each panel's place with fractions under display
// scaling; the view's edges are rounded inwards, so it never covers the panel's 1px border next to it. Shared, so the
// main process places the view and the host UI places the panel's still picture on the same pixels (the content would
// jump a pixel as the picture comes and goes); it must not import Electron or Node.

/** A left or top edge, rounded inwards. A hair of slack, so 99.9999 from the layout still counts as 100. */
export const inwardStart = (n: number): number => Math.ceil(n - 0.01);

/** A right or bottom edge, rounded inwards, with the same slack. */
export const inwardEnd = (n: number): number => Math.floor(n + 0.01);
