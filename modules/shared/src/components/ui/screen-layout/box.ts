/** One screen of the drawing: where it sits and how big it is, in any one unit (pixels are fine). */
export interface LayoutScreen {
  x: number
  y: number
  width: number
  height: number
}

/** The picture's size in drawing units. The longest side is this long; screens keep their proportions and spacing. */
const SIDE = 100
/** Space left between screens that touch, and around the drawing, in drawing units. */
const GAP = 4

/**
 * The drawing of some screens: the box that holds them all, and each screen inside it, shrunk a little so screens that
 * touch still read as two. Empty or empty-sized input gives a single 16:9 screen.
 */
export function layoutBox(screens: readonly LayoutScreen[]): { width: number, height: number, rects: LayoutScreen[] } {
  // A screen without a size is kept (as a hair-thin one) so an `active` index still points at its own drawing.
  const sized = screens.some((item) => item.width > 0 && item.height > 0)
  const list = sized ? screens.map((item) => (item.width > 0 && item.height > 0 ? item : { ...item, width: 1, height: 1 })) : [{ x: 0, y: 0, width: 16, height: 9 }]
  const left = Math.min(...list.map((item) => item.x))
  const top = Math.min(...list.map((item) => item.y))
  const right = Math.max(...list.map((item) => item.x + item.width))
  const bottom = Math.max(...list.map((item) => item.y + item.height))
  const scale = SIDE / Math.max(right - left, bottom - top)
  const rects = list.map((item) => ({
    x: (item.x - left) * scale + GAP / 2,
    y: (item.y - top) * scale + GAP / 2,
    width: Math.max(1, item.width * scale - GAP),
    height: Math.max(1, item.height * scale - GAP),
  }))
  return { width: (right - left) * scale, height: (bottom - top) * scale, rects }
}
