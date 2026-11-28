import { describe, expect, it } from "vitest"
import { layoutBox } from "./box"

describe("layoutBox", () => {
  it("fits two screens side by side in a box with the longest side 100 and keeps their order", () => {
    const { width, height, rects } = layoutBox([
      { x: 0, y: 0, width: 2560, height: 1440 },
      { x: 2560, y: 0, width: 2560, height: 1440 },
    ])
    expect(width).toBeCloseTo(100)
    expect(height).toBeCloseTo(28.125)
    expect(rects[0]!.x).toBeLessThan(rects[1]!.x)
    // They touch on the desktop, and the drawing keeps a gap between them.
    expect(rects[1]!.x - (rects[0]!.x + rects[0]!.width)).toBeGreaterThan(0)
  })

  it("draws a monitor on the left of the origin to the left", () => {
    const { rects } = layoutBox([
      { x: 0, y: 0, width: 1920, height: 1080 },
      { x: -2560, y: 0, width: 2560, height: 1440 },
    ])
    expect(rects[1]!.x).toBeLessThan(rects[0]!.x)
    expect(rects[1]!.x).toBeGreaterThanOrEqual(0)
  })

  it("draws a stack from top to bottom", () => {
    const { rects } = layoutBox([
      { x: 0, y: 0, width: 1920, height: 1080 },
      { x: 0, y: 1080, width: 1920, height: 1080 },
    ])
    expect(rects[1]!.y).toBeGreaterThan(rects[0]!.y)
  })

  it("draws one shape by its proportions, and a stand-in 16:9 for nothing usable", () => {
    const flat = layoutBox([{ x: 0, y: 0, width: 32, height: 9 }])
    const wide = layoutBox([{ x: 0, y: 0, width: 16, height: 9 }])
    expect(flat.width).toBeCloseTo(wide.width)
    expect(flat.height).toBeLessThan(wide.height)
    const stand = layoutBox([{ x: 0, y: 0, width: 0, height: 0 }])
    expect(stand.width / stand.height).toBeCloseTo(16 / 9)
  })
})
