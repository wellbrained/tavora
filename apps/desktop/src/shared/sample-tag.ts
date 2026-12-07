// Where each frame's "Sample" tag goes on the Overlay page's canvas, in screen pixels. A big frame carries it inside,
// at its bottom left. On a small one it would hide the card, so it hangs below the frame, or sits above it where there
// is no room below; with neither side free it stays inside. A tag the selected frames' toolbar would cover steps aside:
// to the other corner first.
import { overlaps } from "./layout-math";
import type { Rect } from "./overlay-anchor";

/** A frame lower than this on screen is too small to carry the tag inside. */
export const SMALL_FRAME_HEIGHT = 120;
/** The room a tag outside a frame takes: the badge and its gap to the frame; wide enough for "Beispiel". */
export const SAMPLE_TAG = { width: 70, height: 30 } as const;
/** A badge inside a frame: how far from its corner, and how high. */
const INSIDE = { gap: 4, height: 22 } as const;

export interface SampleTagPlace {
  side: "inside" | "below" | "above";
  /** Lined up with the frame's right edge: from the left one it would run off the canvas, or under the toolbar. */
  end: boolean;
  /** Inside, in the top left corner, with both bottom ones under the toolbar (or the lock's). */
  top?: true;
}

/**
 * The places for the frames showing a sample, by id. `frames` is every frame on the canvas: a tag outside never covers
 * one, or another tag. `toolbar` is where the frame toolbar is now: no tag stays under it while another place is free.
 */
export function sampleTagPlaces(frames: readonly { id: string; rect: Rect; sample: boolean; locked?: boolean }[], canvas: { width: number; height: number }, toolbar?: Rect | null): Map<string, SampleTagPlace> {
  const taken = frames.map((frame) => frame.rect);
  const places = new Map<string, SampleTagPlace>();
  const covered = (tag: Rect) => !!toolbar && overlaps(tag, toolbar);
  // The lowest first (it has the fewest places to go), and by position, so restacking frames moves no tag.
  for (const { id, rect, sample, locked } of [...frames].sort((a, b) => b.rect.y - a.rect.y || a.rect.x - b.rect.x)) {
    if (!sample) continue;
    const atEnd = rect.x + SAMPLE_TAG.width > canvas.width;
    const outside = (side: "below" | "above", end: boolean): Rect => ({ x: end ? rect.x + rect.width - SAMPLE_TAG.width : rect.x, y: side === "below" ? rect.y + rect.height : rect.y - SAMPLE_TAG.height, ...SAMPLE_TAG });
    const free = (tag: Rect) => tag.x >= 0 && tag.x + tag.width <= canvas.width && tag.y >= 0 && tag.y + tag.height <= canvas.height && !taken.some((other) => overlaps(tag, other));
    const inside = (end: boolean, top: boolean): Rect => ({
      x: end ? rect.x + rect.width - INSIDE.gap - SAMPLE_TAG.width : rect.x + INSIDE.gap,
      y: top ? rect.y + INSIDE.gap : rect.y + rect.height - INSIDE.gap - INSIDE.height,
      width: SAMPLE_TAG.width,
      height: INSIDE.height,
    });

    const small = rect.height < SMALL_FRAME_HEIGHT;
    const usual = small && free(outside("below", atEnd)) ? "below" : small && free(outside("above", atEnd)) ? "above" : "inside";
    let place: SampleTagPlace = { side: usual, end: usual !== "inside" && atEnd };

    if (covered(place.side === "inside" ? inside(false, false) : outside(place.side, place.end))) {
      if (place.side === "inside") {
        // The lock sits in the bottom right corner.
        if (!locked && inside(true, false).x >= rect.x && !covered(inside(true, false))) place = { side: "inside", end: true };
        else if (!covered(inside(false, true))) place = { side: "inside", end: false, top: true };
      } else {
        const other = place.side === "below" ? "above" : "below";
        const next = ([[place.side, !place.end], [other, place.end], [other, !place.end]] as const).find(([side, end]) => free(outside(side, end)) && !covered(outside(side, end)));
        if (next) place = { side: next[0], end: next[1] };
      }
    }

    if (place.side !== "inside") taken.push(outside(place.side, place.end));
    places.set(id, place);
  }
  return places;
}
