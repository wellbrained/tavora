import { describe, expect, it } from "vitest";
import { sampleTagPlaces } from "./sample-tag";

const canvas = { width: 1000, height: 600 };
const frame = (id: string, x: number, y: number, width = 160, height = 60, sample = true) => ({ id, rect: { x, y, width, height }, sample });
const sides = (...frames: ReturnType<typeof frame>[]) => Object.fromEntries([...sampleTagPlaces(frames, canvas)].map(([id, place]) => [id, place.side]));

describe("where a Sample tag goes", () => {
  it("stays inside a big frame", () => {
    expect(sides(frame("a", 20, 20, 300, 260))).toEqual({ a: "inside" });
  });

  it("hangs below a small frame", () => {
    expect(sides(frame("a", 20, 300))).toEqual({ a: "below" });
  });

  it("goes above at the bottom of the canvas, in either corner", () => {
    expect(sides(frame("a", 0, 540), frame("b", 840, 540))).toEqual({ a: "above", b: "above" });
  });

  it("goes above when a frame is right below", () => {
    expect(sides(frame("a", 20, 200), frame("other", 20, 275, 160, 60, false))).toEqual({ a: "above" });
  });

  it("stays inside with no room on either side", () => {
    expect(sides(frame("a", 20, 540), frame("other", 20, 470, 160, 60, false))).toEqual({ a: "inside" });
    expect(sides(frame("a", 0, 0, 1000, 100), frame("other", 0, 100, 1000, 500, false))).toEqual({ a: "inside" });
  });

  it("takes a frame beside it as no obstacle", () => {
    expect(sides(frame("a", 20, 200), frame("other", 200, 262, 160, 60, false))).toEqual({ a: "below" });
  });

  it("never puts two tags on each other", () => {
    // 40 px between them: the lower one's tag takes it, so the upper one's goes above.
    expect(sides(frame("upper", 20, 440), frame("lower", 20, 540))).toEqual({ lower: "above", upper: "above" });
  });

  it("lines up with the right edge of a frame narrower than the tag at the canvas's right edge", () => {
    const places = sampleTagPlaces([frame("a", 960, 100, 40, 40)], canvas);
    expect(places.get("a")).toEqual({ side: "below", end: true });
  });

  describe("with the toolbar over it", () => {
    const at = (toolbar: { x: number; y: number }, ...frames: (ReturnType<typeof frame> & { locked?: boolean })[]) => Object.fromEntries(sampleTagPlaces(frames, canvas, { ...toolbar, width: 160, height: 38 }));
    const big = frame("a", 20, 20, 300, 260);

    it("moves a tag inside a big frame to its other bottom corner", () => {
      expect(at({ x: 0, y: 250 }, big)).toEqual({ a: { side: "inside", end: true } });
    });

    it("goes to the top with both bottom corners covered, or the lock in the other one", () => {
      expect(at({ x: 0, y: 250 }, frame("a", 20, 20, 150, 260))).toEqual({ a: { side: "inside", end: false, top: true } });
      expect(at({ x: 0, y: 250 }, { ...big, locked: true })).toEqual({ a: { side: "inside", end: false, top: true } });
    });

    it("moves a hanging tag to the frame's other end, then to its other side", () => {
      expect(at({ x: 0, y: 370 }, frame("a", 20, 300, 300))).toEqual({ a: { side: "below", end: true } });
      expect(at({ x: 20, y: 370 }, frame("a", 20, 300))).toEqual({ a: { side: "above", end: false } });
    });

    it("leaves a tag the toolbar doesn't reach", () => {
      expect(at({ x: 600, y: 250 }, big)).toEqual({ a: { side: "inside", end: false } });
    });
  });

  it("gives frames without a sample no place", () => {
    expect(sides(frame("a", 20, 300, 160, 60, false))).toEqual({});
  });
});
