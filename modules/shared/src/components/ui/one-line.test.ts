// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createApp, h, nextTick, ref, type App, type VNodeChild } from "vue"
import { withCutLabel } from "../../lib/cut-label"
import { ActionList } from "./action-list"
import { ActionRow } from "./action-row"
import { ActionTile } from "./action-tile"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./dropdown-menu"
import { Picker, type PickerOption } from "./picker"

// Names on buttons stay on one line; a cut one ends in "…" and the control's tooltip says it whole. jsdom has no layout,
// so a name counts as cut here when it is longer than ten letters.

const scroll = Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth")!
const client = Object.getOwnPropertyDescriptor(Element.prototype, "clientWidth")!
beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= () => {}
})
beforeEach(() => {
  Object.defineProperty(Element.prototype, "scrollWidth", { configurable: true, get(this: Element) { return this.textContent?.trim().length ?? 0 } })
  Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => 10 })
})
afterAll(() => {
  Object.defineProperty(Element.prototype, "scrollWidth", scroll)
  Object.defineProperty(Element.prototype, "clientWidth", client)
})

let app: App | undefined
afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.innerHTML = ""
})

const settle = async () => {
  for (let tick = 0; tick < 6; tick++) await nextTick()
}
async function mount(render: () => VNodeChild) {
  const root = document.createElement("div")
  document.body.append(root)
  app = createApp({ render })
  app.mount(root)
  await settle()
  return root
}

const LONG = "Satisfactory Planner"

describe("withCutLabel", () => {
  it("puts the cut name first and keeps the control's own hint under it", () => {
    expect(withCutLabel({ title: "Plans factories." }, LONG)).toEqual({ title: LONG, "data-tooltip-description": "Plans factories." })
    expect(withCutLabel({}, LONG)).toEqual({ title: LONG })
    expect(withCutLabel({ title: "Plans factories." }, "")).toEqual({ title: "Plans factories." })
  })
})

describe("ActionTile", () => {
  const tile = (root: HTMLElement) => root.querySelector<HTMLElement>("[data-slot=action-tile]")!

  it("keeps its name on one line, without `truncate`, which would cost Hardware's capitals", async () => {
    const root = await mount(() => h(ActionTile, { label: LONG }))
    const name = tile(root).querySelector("span.text-ellipsis")!
    expect(name.className).toContain("whitespace-nowrap")
    expect(tile(root).querySelector(".truncate")).toBeNull()
  })

  it("says a cut name in its tooltip, with the caller's hint under it", async () => {
    const root = await mount(() => h(ActionTile, { label: LONG, title: "Plans factories." }))
    expect(tile(root).getAttribute("title")).toBe(LONG)
    expect(tile(root).getAttribute("data-tooltip-description")).toBe("Plans factories.")
  })

  it("leaves the caller's hint as it is for a name that fits, and follows the name", async () => {
    const label = ref("Notes")
    const root = await mount(() => h(ActionTile, { label: label.value, title: "Your notes." }))
    expect(tile(root).getAttribute("title")).toBe("Your notes.")
    expect(tile(root).hasAttribute("data-tooltip-description")).toBe(false)
    label.value = LONG
    await settle()
    expect(tile(root).getAttribute("title")).toBe(LONG)
  })
})

describe("a menu row with an icon tile", () => {
  const menu = (label: string) => () => h(DropdownMenu, { open: true, modal: false }, () => [
    h(DropdownMenuTrigger, null, () => "Share"),
    h(DropdownMenuContent, null, () => h(DropdownMenuItem, { description: "A line under it that may wrap." }, () => label)),
  ])
  const row = () => document.querySelector<HTMLElement>("[role=menuitem]")!

  it("says a cut name in the row's tooltip, which the keyboard reaches", async () => {
    await mount(menu(LONG))
    expect(row().getAttribute("title")).toBe(LONG)
    expect(row().querySelector("[title]")).toBeNull()
  })

  it("has no tooltip for a name that fits", async () => {
    await mount(menu("Notes"))
    expect(row().hasAttribute("title")).toBe(false)
  })

  it("says it itself in a button of your own", async () => {
    const root = await mount(() => h("button", h(ActionRow, null, () => LONG)))
    expect(root.querySelector("[title]")?.getAttribute("title")).toBe(LONG)
  })
})

describe("ActionList", () => {
  it("says a cut name in its row's tooltip only", async () => {
    const root = await mount(() => h(ActionList, { entries: [{ id: "a", label: LONG, description: "What it does." }, { id: "b", label: "Notes" }] }))
    const [long, short] = [...root.querySelectorAll("button")]
    expect(long!.getAttribute("title")).toBe(LONG)
    expect(short!.hasAttribute("title")).toBe(false)
  })
})

describe("Picker's placeholder", () => {
  const OPTIONS: PickerOption[] = [{ value: "a", label: "Mana" }, { value: "b", label: "Life" }]
  const button = (root: HTMLElement) => root.querySelector<HTMLElement>("button[aria-haspopup=listbox]")!
  const shown = (root: HTMLElement) => [...button(root).querySelectorAll<HTMLElement>("span.col-start-1")].filter((span) => !span.className.includes("invisible"))

  it("says it, muted, while nothing is picked, and then the picked one at the same width", async () => {
    const value = ref("")
    const root = await mount(() => h(Picker, { modelValue: value.value, options: OPTIONS, label: "Reward", placeholder: "Not yet" }))
    expect(shown(root).map((span) => span.textContent)).toEqual(["Not yet"])
    expect(shown(root)[0]!.className).toContain("text-muted-foreground")
    value.value = "b"
    await settle()
    expect(shown(root).map((span) => span.textContent)).toEqual(["Life"])
    expect(shown(root)[0]!.className).not.toContain("text-muted-foreground")
    expect([...button(root).querySelectorAll("span.invisible")].map((span) => span.textContent)).toEqual(["Mana", "Life", "Not yet"])
  })

  it("says a cut placeholder in the tooltip", async () => {
    const root = await mount(() => h(Picker, { modelValue: "", options: OPTIONS, label: "Reward", placeholder: "Not picked yet" }))
    expect(button(root).getAttribute("title")).toBe("Not picked yet")
  })

  it("shows the first option without one, as before", async () => {
    const root = await mount(() => h(Picker, { modelValue: "", options: OPTIONS, label: "Reward" }))
    expect(shown(root).map((span) => span.textContent)).toEqual(["Mana"])
  })

  it("works beside the `value` slot", async () => {
    const root = await mount(() => h(Picker, { modelValue: "", options: OPTIONS, label: "Reward", placeholder: "Not yet" }, { value: ({ option }: { option: PickerOption }) => h("b", option.label) }))
    expect(shown(root).map((span) => span.textContent)).toEqual(["Not yet"])
  })

  it("says a cut one in the tooltip there too, and only while it shows", async () => {
    const value = ref("")
    const root = await mount(() => h(Picker, { modelValue: value.value, options: OPTIONS, label: "Reward", placeholder: "Not picked yet" }, { value: ({ option }: { option: PickerOption }) => h("b", option.label) }))
    expect(button(root).getAttribute("title")).toBe("Not picked yet")
    value.value = "a"
    await settle()
    expect(button(root).hasAttribute("title")).toBe(false)
  })
})

describe("after the font or style changes", () => {
  it("measures again, though the line keeps its size", async () => {
    const root = await mount(() => h(ActionTile, { label: "Notes" }))
    const tile = root.querySelector<HTMLElement>("[data-slot=action-tile]")!
    expect(tile.hasAttribute("title")).toBe(false)
    Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => 3 })
    document.documentElement.style.setProperty("--tavora-font-sans", "monospace")
    await new Promise((resolve) => setTimeout(resolve))
    await settle()
    expect(tile.getAttribute("title")).toBe("Notes")
    document.documentElement.removeAttribute("style")
  })
})
