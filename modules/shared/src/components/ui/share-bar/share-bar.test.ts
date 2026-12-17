// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { createApp, h, nextTick, type App } from "vue"
import { ShareBar } from "."
import { setUiLanguage } from "../text"

let app: App | undefined
afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.innerHTML = ""
  setUiLanguage("en")
})

const FACTIONS = [
  { label: "Ezomyte", value: 46, color: "#4f86c6" },
  { label: "Maraketh", value: 35, color: "rgb(212, 175, 55)" },
  { label: "Karui", value: 18, color: "tomato" },
]

async function mount(props: Record<string, unknown>) {
  app?.unmount()
  document.body.innerHTML = ""
  const root = document.createElement("div")
  document.body.append(root)
  app = createApp({ render: () => h(ShareBar, { "aria-label": "Castles held", parts: FACTIONS, ...props }) })
  app.mount(root)
  await nextTick()
  return {
    bar: root.querySelector<HTMLElement>("[data-slot=share-bar]")!,
    parts: [...root.querySelectorAll<HTMLElement>("[data-slot=share-bar-part]")],
  }
}

describe("ShareBar", () => {
  it("is one named picture that says every part's name and amount", async () => {
    const { bar } = await mount({})
    expect(bar.getAttribute("role")).toBe("img")
    expect(bar.getAttribute("aria-label")).toBe("Castles held: Ezomyte 46, Maraketh 35, Karui 18")
  })

  it("says the parts without a name for the bar, and numbers in the user's language", async () => {
    setUiLanguage("de")
    const { bar } = await mount({ "aria-label": undefined, parts: [{ label: "A", value: 12345.5, color: "red" }] })
    expect(bar.getAttribute("aria-label")).toBe("A 12.345,5")
  })

  it("draws a part per share in its own colour", async () => {
    const { parts } = await mount({})
    expect(parts).toHaveLength(3)
    expect(parts.map(part => part.style.backgroundColor)).toEqual(["rgb(79, 134, 198)", "rgb(212, 175, 55)", "tomato"])
    const grows = parts.map(part => parseFloat(part.style.flex))
    expect(grows[0]).toBeCloseTo((46 / 99) * 100)
    expect(grows.reduce((a, b) => a + b, 0)).toBeCloseTo(100)
  })

  it("doesn't draw parts with nothing in them, but still says them", async () => {
    const { bar, parts } = await mount({ parts: [{ label: "A", value: 5, color: "red" }, { label: "B", value: 0, color: "blue" }] })
    expect(parts).toHaveLength(1)
    expect(bar.getAttribute("aria-label")).toBe("Castles held: A 5, B 0")
  })

  it("counts negative, NaN and infinite amounts as nothing", async () => {
    const { bar, parts } = await mount({
      parts: [
        { label: "A", value: 4, color: "red" },
        { label: "B", value: -3, color: "blue" },
        { label: "C", value: Number.NaN, color: "green" },
        { label: "D", value: Number.POSITIVE_INFINITY, color: "pink" },
      ],
    })
    expect(parts).toHaveLength(1)
    expect(bar.getAttribute("aria-label")).toBe("Castles held: A 4, B 0, C 0, D 0")
  })

  it("is an empty track with no parts, or only empty ones", async () => {
    expect((await mount({ parts: [] })).parts).toHaveLength(0)
    const none = await mount({ parts: [{ label: "A", value: 0, color: "red" }] })
    expect(none.parts).toHaveLength(0)
    expect(none.bar.classList.contains("bg-secondary")).toBe(true)
    expect((await mount({ parts: [], "aria-label": undefined })).bar.hasAttribute("aria-label")).toBe(false)
  })

  it("fills the bar with a single part", async () => {
    const { parts } = await mount({ parts: [{ label: "A", value: 7, color: "red" }] })
    expect(parts).toHaveLength(1)
    expect(parseFloat(parts[0]!.style.flex)).toBe(100)
  })

  it("fills the bar the same way with tiny or huge numbers, and keeps small parts visible", async () => {
    const tiny = await mount({ parts: [{ label: "A", value: 0.2, color: "red" }, { label: "B", value: 0.3, color: "blue" }] })
    expect(tiny.parts.map(part => parseFloat(part.style.flex))).toEqual([40, 60])
    const huge = await mount({ parts: [{ label: "A", value: 1e15, color: "red" }, { label: "B", value: 1, color: "blue" }] })
    expect(huge.parts).toHaveLength(2)
    expect(huge.parts[1]!.classList.contains("min-w-[3px]")).toBe(true)
  })

  it("takes a size, as tall as Meter", async () => {
    expect((await mount({})).bar.classList.contains("h-1.5")).toBe(true)
    expect((await mount({ size: "sm" })).bar.classList.contains("h-1")).toBe(true)
    expect((await mount({ size: "lg" })).bar.classList.contains("h-2")).toBe(true)
  })
})
