import { describe, expect, it } from "vitest";
import { monitorModel, monitorPlaces, previewAspect, previewScreen, ratioLabel, sharedOrigin, type Monitor } from "./layout-preview";

describe("previewScreen", () => {
  it("takes the whole screen, so a taskbar doesn't turn 16:9 into another shape", () => {
    const display = { bounds: { x: 0, y: 0, width: 2560, height: 1440 }, workArea: { x: 0, y: 0, width: 2560, height: 1392 } };
    const { width, height } = previewScreen(display);
    expect(ratioLabel(width, height)).toBe("16:9");
    expect(ratioLabel(display.workArea.width, display.workArea.height)).toBe("1.84:1");
  });
});

describe("ratioLabel", () => {
  it("names the usual shapes, a hair off included", () => {
    expect(ratioLabel(1920, 1080)).toBe("16:9");
    expect(ratioLabel(2560, 1600)).toBe("16:10");
    expect(ratioLabel(2560, 1080)).toBe("21:9");
    expect(ratioLabel(3440, 1440)).toBe("21:9");
    expect(ratioLabel(5120, 1440)).toBe("32:9");
    expect(ratioLabel(1080, 1920)).toBe("9:16");
  });
  it("gives a number for the rest", () => {
    expect(ratioLabel(2000, 1000)).toBe("2.00:1");
  });
});

const box = (id: number, x: number, y: number, width: number, height: number): Monitor => ({ id, x, y, width, height, primary: id === 1 });

describe("monitorPlaces", () => {
  it("has no place for one monitor", () => {
    expect(monitorPlaces([box(1, 0, 0, 2560, 1440)])).toEqual([null]);
  });
  it("says left and right for two in a row, whichever comes first in the list", () => {
    expect(monitorPlaces([box(1, 0, 0, 2560, 1440), box(2, 2560, 0, 2560, 1440)])).toEqual(["left", "right"]);
    expect(monitorPlaces([box(1, 0, 0, 2560, 1440), box(2, -2560, 0, 2560, 1440)])).toEqual(["right", "left"]);
  });
  it("still calls two in a row when their heights differ and one sits a little higher", () => {
    expect(monitorPlaces([box(1, 0, 0, 3440, 1440), box(2, 3440, 200, 1920, 1080)])).toEqual(["left", "right"]);
  });
  it("says top and bottom for two stacked", () => {
    expect(monitorPlaces([box(1, 0, 0, 1920, 1080), box(2, 0, 1080, 1920, 1080)])).toEqual(["top", "bottom"]);
    expect(monitorPlaces([box(1, 0, 0, 1920, 1080), box(2, 0, -1080, 1920, 1080)])).toEqual(["bottom", "top"]);
  });
  it("says middle for the one between three in a row", () => {
    expect(monitorPlaces([box(1, 0, 0, 1920, 1080), box(2, -1920, 0, 1920, 1080), box(3, 1920, 0, 1920, 1080)])).toEqual(["middle", "left", "right"]);
  });
  it("leaves the words out where they don't fit: three stacked, four, a corner", () => {
    expect(monitorPlaces([box(1, 0, 0, 1920, 1080), box(2, 0, 1080, 1920, 1080), box(3, 0, 2160, 1920, 1080)])).toEqual([null, null, null]);
    expect(monitorPlaces([0, 1, 2, 3].map((i) => box(i + 1, i * 1920, 0, 1920, 1080)))).toEqual([null, null, null, null]);
    expect(monitorPlaces([box(1, 0, 0, 1920, 1080), box(2, 1920, 1080, 1920, 1080)])).toEqual([null, null]);
  });
});

describe("monitorModel", () => {
  it("keeps a real model, tidied", () => {
    expect(monitorModel("XF272U")).toBe("XF272U");
    expect(monitorModel("  LG   ULTRAGEAR+ ")).toBe("LG ULTRAGEAR+");
  });
  it("drops an empty label and Windows' stand-ins", () => {
    for (const label of ["", "  ", undefined, "Generic PnP Monitor", "Generic Non-PnP Monitor", "default monitor", "Monitor"]) expect(monitorModel(label)).toBeUndefined();
  });
});

describe("sharedOrigin", () => {
  it("keeps a Retina main screen and a 1x monitor beside it apart, with the right places", () => {
    // Points: main 1512 wide at x=0 (scale 2 = 3024 px), the external at x=1512 (1x, 1920 px wide).
    const main = { ...box(1, 0, 0, 3024, 1964), ...sharedOrigin({ x: 0, y: 0 }, 2) };
    const side = { ...box(2, 0, 0, 1920, 1080), ...sharedOrigin({ x: 1512, y: 0 }, 2) };
    expect(side.x).toBe(3024);
    expect(side.x).toBeGreaterThanOrEqual(main.x + main.width);
    expect(monitorPlaces([main, side])).toEqual(["left", "right"]);
  });
});

describe("the owner's two monitors", () => {
  it("puts the main one (listed first) on the right and the other on the left", () => {
    // Main screen at the origin, the second monitor to its left.
    expect(monitorPlaces([box(1, 0, 0, 2560, 1440), box(2, -2560, 0, 2560, 1440)])).toEqual(["right", "left"]);
  });
});

describe("previewAspect", () => {
  const monitors = [box(2, 0, 0, 2560, 1440)];
  it("reads the fixed shapes and the monitors, and nothing else", () => {
    expect(previewAspect("21:9", monitors)).toBeCloseTo(21 / 9);
    expect(previewAspect("monitor:2", monitors)).toBeCloseTo(16 / 9);
    expect(previewAspect("monitor:3", monitors)).toBeNull();
    expect(previewAspect("default", monitors)).toBeNull();
    expect(previewAspect("nonsense", monitors)).toBeNull();
  });
});
