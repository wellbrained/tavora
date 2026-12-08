// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { createApp, h, nextTick, type App } from "vue"
import { Picker, type PickerOption } from "."

let app: App | undefined
// jsdom has no layout: the list scrolls its highlighted row into view.
beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => {}
})
afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.innerHTML = ""
})

const OPTIONS: PickerOption[] = [
  { value: "tower", label: "Tower wall", group: "Stone" },
  { value: "gold", label: "Gold town", group: "Greed" },
  { value: "free", label: "Free build" },
  { value: "towers", label: "Double towers", group: "Stone", keywords: "endless" },
]

async function mount(props: Record<string, unknown>, slots: Record<string, (props: never) => unknown> = {}) {
  const root = document.createElement("div")
  document.body.append(root)
  app = createApp({ render: () => h(Picker, { modelValue: "tower", label: "Build", options: OPTIONS, open: true, testid: "pick", ...props }, slots) })
  app.mount(root)
  for (let tick = 0; tick < 4; tick++) await nextTick()
  return root
}

const rows = () => [...document.querySelectorAll<HTMLElement>("[data-testid^=pick-option-]")].map((row) => row.dataset.testid!.slice("pick-option-".length))
const headings = () => [...document.querySelectorAll<HTMLElement>("[data-slot=picker-group]")].map((label) => label.textContent?.trim())

describe("Picker", () => {
  it("lists the options without a group first, then each group under its heading in the order it first comes", async () => {
    await mount({})
    expect(rows()).toEqual(["free", "tower", "towers", "gold"])
    expect(headings()).toEqual(["Stone", "Greed"])
  })

  it("narrows by label and keywords, and drops a group with nothing left", async () => {
    await mount({ search: "Search builds" })
    const field = document.querySelector<HTMLInputElement>("[data-testid=pick-search]")!
    field.value = "endless"
    field.dispatchEvent(new Event("input"))
    for (let tick = 0; tick < 4; tick++) await nextTick()
    expect(rows()).toEqual(["towers"])
    expect(headings()).toEqual(["Stone"])
  })

  it("draws the search as a field of its own, and its clear button empties it", async () => {
    await mount({ search: "Search builds" })
    const field = document.querySelector<HTMLInputElement>("[data-testid=pick-search]")!
    expect(field.dataset.slot).toBe("input")
    expect(field.className).toContain("border")
    expect(document.querySelector("[data-testid=pick-search-clear]")).toBeNull()
    field.value = "gold"
    field.dispatchEvent(new Event("input"))
    for (let tick = 0; tick < 4; tick++) await nextTick()
    expect(rows()).toEqual(["gold"])
    document.querySelector<HTMLButtonElement>("[data-testid=pick-search-clear]")!.click()
    for (let tick = 0; tick < 4; tick++) await nextTick()
    expect(field.value).toBe("")
    expect(rows()).toHaveLength(4)
  })

  it("fills the button, the rows, the headings and the room above the list from its slots", async () => {
    const root = await mount(
      {},
      {
        current: ({ option }: { option?: PickerOption }) => h("b", { "data-testid": "current" }, `Now: ${option?.label}`),
        option: ({ option }: { option: PickerOption }) => h("span", `${option.label}!`),
        group: ({ group }: { group: string }) => h("i", `King of ${group}`),
        filters: () => h("button", { "data-testid": "only-endless" }, "endless"),
      },
    )
    expect(root.querySelector("[data-testid=current]")?.textContent).toBe("Now: Tower wall")
    expect(document.querySelector("[data-testid=pick-option-gold]")?.textContent).toContain("Gold town!")
    expect(headings()).toEqual(["King of Stone", "King of Greed"])
    expect(document.querySelector("[data-testid=pick-filters] [data-testid=only-endless]")).not.toBeNull()
  })

  it("shows an option's description under its label in the list only, and leaves options without one as they were", async () => {
    await mount({ modelValue: "fast", options: [{ value: "fast", label: "Fast", description: "Quick to load." }, { value: "best", label: "Best" }] })
    const fast = document.querySelector<HTMLElement>("[data-testid=pick-option-fast]")!
    const best = document.querySelector<HTMLElement>("[data-testid=pick-option-best]")!
    expect(fast.textContent).toContain("Quick to load.")
    expect(fast.className).toContain("py-1.5")
    expect(best.className).not.toContain("py-1.5")
    expect(best.textContent?.trim()).toBe("Best")
    expect(document.querySelector("[aria-haspopup=listbox]")!.textContent).not.toContain("Quick to load.")
  })

  it("puts options without groups right in the list, with no group around them", async () => {
    await mount({ options: OPTIONS.map(({ group: _group, ...option }) => option) })
    expect(rows()).toEqual(["tower", "gold", "free", "towers"])
    expect(document.querySelector("[role=listbox] [role=group]")).toBeNull()
  })

  it("moves through the rows by key in the order shown, across the groups, and Enter picks", async () => {
    const picked: string[] = []
    await mount({ search: "Search builds", "onUpdate:modelValue": (value: string) => picked.push(value) })
    const field = document.querySelector<HTMLInputElement>("[data-testid=pick-search]")!
    const press = async (key: string) => {
      field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }))
      for (let tick = 0; tick < 4; tick++) await nextTick()
    }
    const highlighted = () => document.querySelector<HTMLElement>("[data-highlighted]")?.dataset.testid
    await press("Home")
    expect(highlighted()).toBe("pick-option-free")
    await press("ArrowDown")
    await press("ArrowDown")
    expect(highlighted()).toBe("pick-option-towers")
    await press("ArrowDown")
    expect(highlighted()).toBe("pick-option-gold")
    await press("Enter")
    expect(picked).toEqual(["gold"])
  })

  it("gives the current slot no option while the value isn't in the list", async () => {
    const root = await mount({ modelValue: "gone" }, { current: ({ option }: { option?: PickerOption }) => h("b", { "data-testid": "current" }, option ? option.label : "none") })
    expect(root.querySelector("[data-testid=current]")?.textContent).toBe("none")
  })

  it("says a label the button cuts short in its title, and nothing for one that fits", async () => {
    const scroll = Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth")!
    Object.defineProperty(Element.prototype, "scrollWidth", { configurable: true, get(this: Element) { return this.textContent?.length ?? 0 } })
    Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => 10 })
    try {
      const long = await mount({ open: false, modelValue: "towers" })
      expect(long.querySelector("button")?.getAttribute("title")).toBe("Double towers")
      app!.unmount()
      const off = await mount({ open: false, modelValue: "towers", disabled: true })
      expect(off.querySelector("button")?.getAttribute("title")).toBeNull()
      expect(off.querySelector("button")?.hasAttribute("disabled")).toBe(true)
      app!.unmount()
      const short = await mount({ open: false, modelValue: "tower", options: [{ value: "tower", label: "Wall" }] })
      expect(short.querySelector("button")?.getAttribute("title")).toBeNull()
    } finally {
      Object.defineProperty(Element.prototype, "scrollWidth", scroll)
      Object.defineProperty(Element.prototype, "clientWidth", { configurable: true, get: () => 0 })
    }
  })

  it("stays reachable while off with a reason, and does not open", async () => {
    const root = await mount({ open: undefined, disabled: true, disabledReason: "Sign in first." })
    const button = root.querySelector("button")!
    expect(button.hasAttribute("disabled")).toBe(false)
    expect(button.getAttribute("aria-disabled")).toBe("true")
    button.click()
    for (let tick = 0; tick < 4; tick++) await nextTick()
    expect(document.querySelector("[data-testid=pick-menu]")).toBeNull()
  })

  it("lets the list grow to 32rem, never past the room there is, and cuts no choice off", async () => {
    await mount({})
    const menu = () => document.querySelector<HTMLElement>("[data-testid=pick-menu]")!
    expect(menu().className).toContain("max-w-[min(32rem,var(--reka-popover-content-available-width))]")
    for (const row of menu().querySelectorAll("[role=option]")) {
      expect(row.className).toContain("min-h-[var(--style-control-height,32px)]")
      expect(row.querySelector(".truncate")).toBeNull()
    }
  })

  describe("actions", () => {
    const ACTIONS = [{ id: "add", label: "Add a friend's chat" }, { id: "manage", label: "Manage friends" }]
    const actionIds = () => [...document.querySelectorAll<HTMLElement>("[data-testid^=pick-action-]")].map((row) => row.dataset.testid!.slice("pick-action-".length))
    const press = async (target: Element, key: string) => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
      for (let tick = 0; tick < 4; tick++) await nextTick()
    }

    it("lists the actions below the options, after a divider, with the row look", async () => {
      await mount({ actions: ACTIONS })
      expect(actionIds()).toEqual(["add", "manage"])
      expect(document.querySelector("[data-testid=pick-actions]")!.className).toContain("border-t")
      expect(document.querySelector("[data-testid=pick-action-add]")!.className).toContain("h-[var(--style-control-height,32px)]")
    })

    it("stays when searching and when nothing matches", async () => {
      await mount({ actions: ACTIONS, search: "Search builds", empty: "No build found" })
      const field = document.querySelector<HTMLInputElement>("[data-testid=pick-search]")!
      field.value = "zzz"
      field.dispatchEvent(new Event("input"))
      for (let tick = 0; tick < 4; tick++) await nextTick()
      expect(rows()).toEqual([])
      expect(document.querySelector("[data-testid=pick-none]")).not.toBeNull()
      expect(actionIds()).toEqual(["add", "manage"])
    })

    it("runs an action on Enter after the arrow keys went on from the last option, closes the list and keeps the value", async () => {
      const seen: string[] = []
      const changes: unknown[] = []
      let opened: boolean | undefined
      await mount({ actions: ACTIONS, onAction: (id: string) => seen.push(id), "onUpdate:modelValue": (value: unknown) => changes.push(value), "onUpdate:open": (value: boolean) => (opened = value) })
      const content = document.querySelector("[role=listbox]")!
      // The last option is "gold" (free, tower, towers, gold); highlight it, then one arrow down reaches the first action.
      const gold = document.querySelector<HTMLElement>("[data-testid=pick-option-gold]")!
      gold.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }))
      for (let tick = 0; tick < 4; tick++) await nextTick()
      await press(content, "ArrowDown")
      expect(document.querySelector("[data-testid=pick-action-add]")!.hasAttribute("data-highlighted")).toBe(true)
      await press(content, "Enter")
      expect(seen).toEqual(["add"])
      expect(changes).toEqual([])
      expect(opened).toBe(false)
    })

    it("runs an action on a click too", async () => {
      const seen: string[] = []
      await mount({ actions: ACTIONS, onAction: (id: string) => seen.push(id) })
      document.querySelector<HTMLElement>("[data-testid=pick-action-manage]")!.click()
      for (let tick = 0; tick < 4; tick++) await nextTick()
      expect(seen).toEqual(["manage"])
    })

    it("has no divider without actions", async () => {
      await mount({})
      expect(document.querySelector("[data-testid=pick-actions]")).toBeNull()
    })
  })
})

// Right in a settings row the button takes up to 20rem (lib/choice-in-row.ts). Layout needs a browser.
describe("Picker's closed button", () => {
  const button = (root: HTMLElement) => root.querySelector<HTMLElement>("button[aria-haspopup=listbox]")!

  it("is marked for a settings row, and keeps its own cap until one raises it", async () => {
    const root = await mount({ open: false })
    expect(button(root).hasAttribute("data-choice")).toBe(true)
    expect(button(root).className).toContain("max-w-[var(--choice-max,14rem)]")
  })

  it("keeps its label on one line", async () => {
    const root = await mount({ open: false })
    expect(button(root).className).toContain("whitespace-nowrap")
    expect(button(root).className).not.toContain("whitespace-normal")
    for (const label of button(root).querySelectorAll("span.col-start-1")) expect(label.className).toContain("truncate")
  })

  it("lets a caller's own max width win over that cap", async () => {
    const root = await mount({ open: false, class: "max-w-none" })
    expect(button(root).className).toContain("max-w-none")
    expect(button(root).className).not.toContain("max-w-[var(--choice-max,14rem)]")
  })
})
