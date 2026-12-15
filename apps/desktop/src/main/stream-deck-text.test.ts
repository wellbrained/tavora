import { beforeAll, describe, expect, it } from "vitest";
import { drawable, fitSize, loadGlyphs, measure, textSvg } from "./stream-deck-text";

beforeAll(async () => {
  await loadGlyphs();
});

describe("words on key pictures", () => {
  it("has the letters of English and German words, and of numbers and times at the heavier weight", () => {
    expect(drawable("Overlays · Zählen: Größe", 600)).toBe(true);
    expect(drawable("Łódź Ærø", 600)).toBe(true);
    expect(drawable("1:02:34 17/50 12.3k/1.2M", 700)).toBe(true);
    expect(drawable("Deaths", 700)).toBe(false);
    expect(drawable("日本", 600)).toBe(false);
  });

  it("measures as Inter does, with kerning", () => {
    // Inter SemiBold "Overlays" at 21 px is about 88 px wide.
    expect(measure("Overlays", 21, 600)).toBeGreaterThan(80);
    expect(measure("Overlays", 21, 600)).toBeLessThan(95);
    // "AV" is kerned tighter than its two letters apart.
    expect(measure("AV", 100, 600)).toBeLessThan(measure("A", 100, 600) + measure("V", 100, 600));
  });

  it("finds the largest size that fits", () => {
    expect(fitSize("In game", 600, 112, 21, 14)).toBe(21);
    const size = fitSize("Previous song", 600, 112, 21, 14);
    expect(size).toBeLessThan(21);
    expect(measure("Previous song", size, 600)).toBeLessThanOrEqual(112);
    expect(fitSize("A very long name that never fits a key", 600, 112, 21, 14)).toBe(14);
  });

  it("draws outlines centred on x, and text where it has no letters", () => {
    const svg = textSvg("Map", { x: 72, y: 120, size: 20, weight: 600, fill: "#f2ece0" });
    expect(svg).toMatch(/^<g fill="#f2ece0" transform="translate\([\d.]+ 120\) scale\(0\.02 -0\.02\)"><path d="M/);
    expect(svg).toContain('<path transform="translate(');
    const start = Number(/translate\(([\d.]+) /.exec(svg)![1]);
    expect(start + measure("Map", 20, 600) / 2).toBeCloseTo(72, 1);
    expect(textSvg("日本 <b>", { x: 72, y: 120, size: 20, weight: 600, fill: "#fff" })).toBe(
      `<text x="72" y="120" text-anchor="middle" font-family="'Segoe UI', sans-serif" font-weight="600" font-size="20" fill="#fff">日本 &lt;b&gt;</text>`,
    );
  });

  it("draws a half-pixel size as big as it measures", () => {
    const svg = textSvg("Previous song", { x: 72, y: 120, size: 14.5, weight: 600, fill: "#fff" });
    expect(svg).toContain("scale(0.0145 -0.0145)");
  });

  it("draws times with Inter's raised colon, and leaves out control characters", () => {
    expect(drawable("12:34", 700)).toBe(true);
    expect(textSvg("a\u0007b日", { x: 0, y: 0, size: 10, weight: 600, fill: "#fff" })).toContain(">ab日</text>");
  });

  it("leaves out the space's empty outline", () => {
    expect(textSvg("a b", { x: 0, y: 0, size: 10, weight: 600, fill: "#fff" }).match(/<path/g)).toHaveLength(2);
  });
});
