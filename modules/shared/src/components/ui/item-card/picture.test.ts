// @vitest-environment jsdom
import type { TooltipContent } from "@tavora/sdk"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createApp, h, nextTick, type App } from "vue"
import { ItemCard } from "."

// A picture-sheet cell as the card's picture: cut out of its sheet as a picture of its own, then drawn like any picture.
const CUT = "data:image/png;base64,Q1VU"
const loads: string[] = []
const draws: unknown[][] = []
let app: App | undefined

beforeAll(() => {
  // A sheet of 64 × 32 pixels; one whose address says "broken" fails to load, one that says "foreign" can't be read back.
  class Sheet {
    naturalWidth = 64
    naturalHeight = 32
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    set src(url: string) {
      loads.push(url)
      if (url.includes("wide")) this.naturalWidth = 4097
      queueMicrotask(() => (url.includes("broken") ? this.onerror?.() : this.onload?.()))
    }
  }
  vi.stubGlobal("Image", Sheet)
  let size: number[] = []
  let sheet = ""
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement) {
    size = [this.width, this.height]
    return { drawImage: (image: { src?: string }, ...args: number[]) => { sheet = loads[loads.length - 1]!; draws.push([...size, ...args]) } }
  } as never
  HTMLCanvasElement.prototype.toDataURL = () => {
    if (sheet.includes("foreign")) throw new DOMException("tainted", "SecurityError")
    return CUT
  }
})
beforeEach(() => {
  loads.length = 0
  draws.length = 0
})
afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.replaceChildren()
})

function mount(content: TooltipContent) {
  const root = document.createElement("div")
  document.body.append(root)
  app = createApp({ render: () => h(ItemCard, { content }) })
  app.mount(root)
  return root.querySelector("[data-slot=item-card]") as HTMLElement
}
const settled = async () => {
  await new Promise((resolve) => setTimeout(resolve, 0))
  await nextTick()
}
const cellCard = (cell: Record<string, unknown>, extra: Partial<TooltipContent> = {}): TooltipContent => ({ title: "Fireball", layout: "card", badges: ["Spell"], artTags: [{ text: "Gem" }], image: { sheet: "gems.webp", ...cell } as never, ...extra })

describe("ItemCard with a picture-sheet cell", () => {
  it("cuts the cell out of the sheet at its own size and draws it as the card's picture", async () => {
    const el = mount(cellCard({ x: 16, y: 0, width: 16, height: 32 }))
    expect(el.querySelector(".tavora-item-card-art")).toBeNull()
    // While it is being cut the card counts as one with a picture: the tags don't show as badges for a moment.
    expect(Array.from(el.querySelectorAll(".tavora-item-card-name .tavora-item-card-badge")).map((b) => b.textContent)).toEqual(["Spell"])
    await settled()
    expect(draws).toEqual([[16, 32, 16, 0, 16, 32, 0, 0, 16, 32]])
    expect(el.querySelector(".tavora-item-card-art img")!.getAttribute("src")).toBe(CUT)
    // With a picture, the tags sit over it instead of following the badges.
    expect(Array.from(el.querySelectorAll(".tavora-item-card-name .tavora-item-card-badge")).map((b) => b.textContent)).toEqual(["Spell"])
  })

  it("draws a cell it cut before at once, without loading the sheet again", async () => {
    mount(cellCard({ x: 0, y: 0, width: 32, height: 32 }))
    await settled()
    app!.unmount()
    loads.length = 0
    draws.length = 0
    const el = mount(cellCard({ x: 0, y: 0, width: 32, height: 32 }))
    await nextTick()
    expect(el.querySelector(".tavora-item-card-art img")!.getAttribute("src")).toBe(CUT)
    expect(loads).toEqual([])
  })

  it("draws the cut cell as a unit's portrait and in the rich layout", async () => {
    const unit = mount(cellCard({ x: 32, y: 0, width: 8, height: 16 }, { layout: "unit" }))
    await settled()
    expect(unit.querySelector(".tavora-item-card-portrait img")!.getAttribute("src")).toBe(CUT)
    expect(unit.dataset.portrait).toBe("")
    app!.unmount()
    const rich = mount(cellCard({ x: 32, y: 0, width: 8, height: 16 }, { layout: undefined }))
    await settled()
    expect(rich.querySelector(".tavora-item-card-rich-art img")!.getAttribute("src")).toBe(CUT)
  })

  it("shows no picture, and the tags as badges, for a cell it can't cut, and never throws", async () => {
    const bad = [{ x: 60, y: 0, width: 16, height: 16 }, { x: 0, y: 20, width: 16, height: 16 }, { sheet: "broken.webp", x: 0, y: 0, width: 4, height: 4 }, { sheet: "foreign.webp", x: 0, y: 0, width: 4, height: 4 }, { sheet: "wide.webp", x: 0, y: 0, width: 4, height: 4 }, { x: -1, y: 0, width: 4, height: 4 }, { x: 0, y: 0, width: 0, height: 4 }, { x: 0.5, y: 0, width: 4, height: 4 }, { x: 0, y: 0, width: "4", height: 4 }, { sheet: "", x: 0, y: 0, width: 4, height: 4 }]
    for (const cell of bad) {
      const el = mount(cellCard(cell))
      await settled()
      expect(el.querySelector("img"), JSON.stringify(cell)).toBeNull()
      expect(Array.from(el.querySelectorAll(".tavora-item-card-badge")).map((b) => b.textContent)).toEqual(["Spell", "Gem"])
      app!.unmount()
      app = undefined
    }
    // Only the five cells with usable numbers loaded their sheet; the rest loaded nothing.
    expect(loads).toHaveLength(5)
  })

  it("follows a new picture, and drops a cut that finishes after the card moved on", async () => {
    const root = document.createElement("div")
    document.body.append(root)
    const { ref } = await import("vue")
    const content = ref<TooltipContent>(cellCard({ x: 48, y: 0, width: 16, height: 16 }))
    app = createApp({ render: () => h(ItemCard, { content: content.value }) })
    app.mount(root)
    content.value = { title: "Bow", layout: "card", image: "bow.png" }
    await settled()
    expect(root.querySelector(".tavora-item-card-art img")!.getAttribute("src")).toBe("bow.png")
  })

  it("doesn't keep a cut that was dropped while it ran, and still draws it for the card that waited", async () => {
    // 64 other cuts start while the first one runs, so it is dropped from the cells kept.
    const root = document.createElement("div")
    document.body.append(root)
    const cards = [cellCard({ x: 0, y: 1, width: 2, height: 2 }), ...Array.from({ length: 64 }, (_, i) => cellCard({ x: i % 60, y: 4, width: 1, height: 1 + Math.floor(i / 60) }))]
    app = createApp({ render: () => cards.map((content) => h(ItemCard, { content })) })
    app.mount(root)
    await settled()
    expect(root.querySelector(".tavora-item-card-art img")!.getAttribute("src")).toBe(CUT)
    app.unmount()
    loads.length = 0
    app = createApp({ render: () => h(ItemCard, { content: cards[0]! }) })
    app.mount(root)
    await settled()
    expect(loads).toHaveLength(1)
  })
})
