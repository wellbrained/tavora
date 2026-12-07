import { describe, expect, it } from "vitest";
import { snapResize } from "./layout-math";
import { CARD_MINIMUM, NO_MINIMUM, panelMinimum, resizeFloor, scaledMinimum } from "./overlay-minimum";

describe("the smallest size of a frame", () => {
  it("is a panel's own minimum, and the wide one while the frame is wider than tall", () => {
    expect(panelMinimum({ minWidth: 300, minHeight: 320 })).toEqual({ width: 300, height: 320 });
    const both = panelMinimum({ minWidth: 300, minHeight: 480, wide: { minWidth: 560, minHeight: 280 } });
    expect(resizeFloor(both, { width: 400, height: 700 }, 48)).toEqual({ width: 300, height: 480 });
    expect(resizeFloor(both, { width: 900, height: 500 }, 48)).toEqual({ width: 560, height: 280 });
    expect(scaledMinimum(both, 2)).toEqual({ width: 600, height: 960, wide: { width: 1120, height: 560 } });
  });

  it("stops a card at 240 wide and leaves its height free", () => {
    expect(resizeFloor(CARD_MINIMUM, { width: 520, height: 420 }, 48)).toEqual({ width: 240, height: 48 });
  });

  it("keeps a frame that is smaller already at its size", () => {
    expect(resizeFloor(CARD_MINIMUM, { width: 160, height: 90 }, 48)).toEqual({ width: 160, height: 48 });
    expect(resizeFloor({ width: 300, height: 320 }, { width: 200, height: 400 }, 48)).toEqual({ width: 200, height: 320 });
  });

  it("has only the grab size where there is no minimum", () => {
    expect(resizeFloor(NO_MINIMUM, { width: 90, height: 60 }, 48)).toEqual({ width: 48, height: 48 });
  });

  it("holds a resize at it, from either side", () => {
    const canvas = { width: 1920, height: 1080 };
    const free = { cell: 0, threshold: 0, free: true };
    const floor = resizeFloor(CARD_MINIMUM, { width: 500, height: 300 }, 48);
    expect(snapResize({ x: 100, y: 100, width: 80, height: 300 }, { right: true }, canvas, [], free, floor).rect).toMatchObject({ x: 100, width: 240 });
    expect(snapResize({ x: 520, y: 100, width: 80, height: 300 }, { left: true }, canvas, [], free, floor).rect).toMatchObject({ x: 360, width: 240 });
    // A smaller frame can grow.
    expect(snapResize({ x: 100, y: 100, width: 210, height: 90 }, { right: true }, canvas, [], free, resizeFloor(CARD_MINIMUM, { width: 160, height: 90 }, 48)).rect.width).toBe(210);
  });
});
