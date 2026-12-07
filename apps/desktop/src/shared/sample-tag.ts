// Where each frame's "Sample" tag goes on the Overlay page's canvas, in screen pixels. A big frame carries it inside,
// at its bottom left. On a small one it would hide the card, so it hangs below the frame, or sits above it where there
// is no room below; with neither side free it stays inside.
import type { Rect } from "./overlay-anchor";

/** A frame lower than this on screen is too small to carry the tag inside. */
export const SMALL_FRAME_HEIGHT = 120;
/** The room a tag outside a frame takes: the badge and its gap to the frame; wide enough for "Beispiel". */
export const SAMPLE_TAG = { width: 70, height: 30 } as const;

export interface SampleTagPlace {
  side: "inside" | "below" | "above";
  /** Outside, lined up with the frame's right edge: from the left one it would run off the canvas. */
  end: boolean;
}

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The places for the frames showing a sample, by id. `frames` is every frame on the canvas: a tag outside never covers one, or another tag. */
export function sampleTagPlaces(frames: readonly { id: string; rect: Rect; sample: boolean }[], canvas: { width: number; height: number }): Map<string, SampleTagPlace> {
  const taken = frames.map((frame) => frame.rect);
  const places = new Map<string, SampleTagPlace>();
  // The lowest first (it has the fewest places to go), and by position, so restacking frames moves no tag.
  for (const { id, rect, sample } of [...frames].sort((a, b) => b.rect.y - a.rect.y || a.rect.x - b.rect.x)) {
    if (!sample) continue;
    const end = rect.x + SAMPLE_TAG.width > canvas.width;
    const x = end ? rect.x + rect.width - SAMPLE_TAG.width : rect.x;
    const free = (y: number) => {
      const tag = { x, y, ...SAMPLE_TAG };
      return y >= 0 && y + tag.height <= canvas.height && !taken.some((other) => overlaps(tag, other));
    };
    const below = rect.y + rect.height;
    const above = rect.y - SAMPLE_TAG.height;
    const side = rect.height >= SMALL_FRAME_HEIGHT ? "inside" : free(below) ? "below" : free(above) ? "above" : "inside";
    if (side !== "inside") taken.push({ x, y: side === "below" ? below : above, ...SAMPLE_TAG });
    places.set(id, { side, end: side !== "inside" && end });
  }
  return places;
}
