import { beforeAll, describe, expect, it } from "vitest";
import { drawKey, lookOf, paintKey, wrapLabel } from "./stream-deck-picture";
import { loadGlyphs } from "./stream-deck-text";

beforeAll(async () => {
  await loadGlyphs();
});

const PNG = "data:image/png;base64,iVBORw0KGgo=";

describe("key pictures", () => {
  it("shows each face as approved, in Tavora's language", () => {
    expect(lookOf({ kind: "set-up" }, "de")).toEqual({ glyph: { flame: true }, dim: true, label: "Einrichten" });
    expect(lookOf({ kind: "open" }, "en")).toEqual({ glyph: { flame: true } });
    expect(lookOf({ kind: "overlays", on: true }, "en")).toMatchObject({ glyph: { icon: "layers" }, label: "Overlays", led: "on", dim: false });
    expect(lookOf({ kind: "layer", on: false }, "de")).toMatchObject({ label: "Im Spiel", led: "off", dim: true });
    // Can't act here now: dim, its dot empty.
    expect(lookOf({ kind: "overlay", label: "Map", on: null }, "en")).toMatchObject({ glyph: { icon: "eye-off" }, label: "Map", led: "off", dim: true });
    const module = { kind: "module", owner: "official", moduleId: "tavora.clock-counter", action: "Count up", label: "Deaths", icon: { line: "timer" } } as const;
    // Only the item's own name, under its module's icon.
    expect(lookOf(module, "en")).toEqual({ glyph: { icon: "timer" }, label: "Deaths" });
    // An overlay: the module's icon and the item's name, a hollow dot and dim while hidden, a filled one while shown.
    expect(lookOf({ kind: "overlay", label: "Timer", on: false, icon: { picture: "community.x" } }, "en")).toEqual({ glyph: { picture: "community.x" }, label: "Timer", led: "off", dim: true });
    expect(lookOf({ kind: "overlay", label: "Timer", on: true, icon: { line: "timer" } }, "en")).toEqual({ glyph: { icon: "timer" }, label: "Timer", led: "on", dim: false });
    expect(lookOf({ kind: "guide" }, "de")).toEqual({ glyph: { flame: true }, label: "Tavora-Taste" });
    expect(lookOf({ ...module, live: { kind: "counter", label: "Deaths", value: 17, goal: 50 } }, "en")).toEqual({ glyph: { text: "17/50" }, label: "Deaths", badge: "hash" });
    expect(lookOf({ ...module, live: { kind: "clock", label: "Run", seconds: 754, running: true } }, "en")).toEqual({ glyph: { text: "12:34" }, label: "Run", badge: "timer", led: "on", dim: false });
    expect(lookOf({ ...module, icon: { picture: "community.x" } }, "en")).toMatchObject({ glyph: { picture: "community.x" } });
    expect(lookOf({ ...module, icon: null }, "en")).toMatchObject({ glyph: { icon: "puzzle" } });
  });

  it("draws a whole SVG of 144 px with the words as outlines", () => {
    const svg = paintKey({ kind: "overlays", on: true }, "en");
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 144 144"/);
    expect(svg).toContain('<circle cx="120" cy="24" r="5" fill="#e0a243"/>');
    expect(svg).not.toContain("<text");
    expect(svg).toContain("<path d=");
  });

  it("embeds only a module's picture as a data address, and cuts long words short", () => {
    const look = { glyph: { picture: "m" }, label: "A name far too long to fit on one key at all" } as const;
    const svg = drawKey(look, () => PNG);
    expect(svg).toContain(`<image href="${PNG}"`);
    expect(drawKey(look, () => "https://example.com/x.png")).not.toContain("<image");
    expect(drawKey(look, () => null)).not.toContain("<image");
    // Cut short with an ellipsis, drawn as outlines too.
    expect(svg).not.toContain("<text");
  });

  it("keeps a short name on one line and splits a longer one over two, cutting the end short", () => {
    expect(wrapLabel("Timer")).toBe("Timer");
    expect(wrapLabel("Boss health bar")).toEqual(["Boss", "health bar"]);
    const [first, second] = wrapLabel("Passive tree respec planner") as readonly [string, string];
    expect(`${first} ${second}`).toBe("Passive tree respec planner");
    const svg = drawKey({ glyph: { icon: "timer" }, label: wrapLabel("Passive tree respec planner") });
    expect(svg).not.toContain("<text");
    expect(wrapLabel("Unbreakable")).toBe("Unbreakable");
  });

  it("draws a dimmed module picture grey", () => {
    expect(drawKey({ glyph: { picture: "m" }, label: "Timer", dim: true }, () => PNG)).toContain('filter="url(#grey)"');
    expect(drawKey({ glyph: { picture: "m" }, label: "Timer" }, () => PNG)).not.toContain('filter="url(#grey)"');
  });

  it("fits a long counter on the key", async () => {
    const { measure } = await import("./stream-deck-text");
    const svg = drawKey({ glyph: { text: "99.9k/999k" }, label: "Kills" });
    const size = Number(/scale\(([\d.]+) /.exec(svg)![1]) * 1000;
    expect(measure("99.9k/999k", size, 700)).toBeLessThanOrEqual(120);
  });

  it("draws two lines and big numbers", () => {
    expect(drawKey({ glyph: { flame: true }, dim: true, label: ["Turn on", "in Tavora"] })).toContain('filter="url(#grey)"');
    expect(drawKey({ glyph: { text: "1:02:34" }, label: "Run", led: "off", dim: true })).toContain('fill="#9a958c"');
  });
});
