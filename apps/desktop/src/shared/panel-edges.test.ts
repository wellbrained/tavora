import { describe, expect, it } from "vitest";
import { inwardEnd, inwardStart, onScreen } from "./panel-edges";

describe("panel edges", () => {
  it("rounds a slot's edges inwards, with a hair of slack for layout noise", () => {
    expect(inwardStart(86.6667)).toBe(87);
    expect(inwardStart(99.9999)).toBe(100);
    expect(inwardEnd(500.3333)).toBe(500);
    expect(inwardEnd(99.9999)).toBe(100);
  });

  it("puts a whole-pixel edge on the screen pixel Chromium draws it on", () => {
    // 150 %: 87 is 130.5 screen pixels in, and the view lands on 131.
    expect(onScreen(87, 1.5) * 1.5).toBeCloseTo(131);
    expect(onScreen(88, 1.5)).toBe(88);
    expect(onScreen(87, 1.25) * 1.25).toBeCloseTo(109);
    expect(onScreen(87, 1)).toBe(87);
  });
});
