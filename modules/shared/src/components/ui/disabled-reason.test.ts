// @vitest-environment jsdom
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { createApp, defineComponent, h, ref, type App, type Component } from "vue"
import { installTitleTooltips } from "../../title-tooltips"
import { Button } from "./button"
import { Checkbox } from "./checkbox"
import { ContextMenu, ContextMenuCheckboxItem, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "./context-menu"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuShortcut, DropdownMenuTrigger } from "./dropdown-menu"
import { Input } from "./input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./select"
import { Switch, SwitchField } from "./switch"
import { Toggle, ToggleGroup } from "./toggle"

// A switched-off control that is given a `disabledReason` stays hoverable and focusable, shows the reason in the kit
// tooltip (which is also its aria-describedby) and takes no click, press or key that would use it.

const REASON = "Ask your admin first."
const wait = (ms = 260) => new Promise((resolve) => setTimeout(resolve, ms))

beforeAll(() => {
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.hasPointerCapture ??= () => false
})

let app: App | undefined
let dispose: (() => void) | undefined
afterEach(() => {
  app?.unmount()
  dispose?.()
  app = dispose = undefined
  document.body.innerHTML = ""
})

let current: HTMLElement
function mount(component: Component) {
  dispose = installTitleTooltips(document)
  const root = document.createElement("div")
  document.body.append(root)
  app = createApp(component)
  app.mount(root)
  current = root
  return root
}

const tooltip = () => document.querySelector("[role=tooltip]")
function hover(element: Element) {
  element.dispatchEvent(new Event("pointerover", { bubbles: true }))
}
/** Tab onto it: the hint follows a focus the keyboard moved. */
function tabTo(element: HTMLElement) {
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }))
  element.focus()
}

/** What every switched-off control with a reason does, whatever it is. */
async function behavesLikeSoftDisabled(find: (root: HTMLElement) => HTMLElement) {
  const control = find(current)
  expect(control.hasAttribute("disabled")).toBe(false)
  expect(control.getAttribute("aria-disabled")).toBe("true")

  hover(control)
  await wait()
  expect(tooltip()?.textContent).toContain(REASON)
  expect(control.getAttribute("aria-describedby")).toBe(tooltip()?.id)

  control.dispatchEvent(new Event("pointerout", { bubbles: true, relatedTarget: null } as EventInit))
  await wait(20)
  expect(tooltip()).toBeNull()

  tabTo(control)
  expect(document.activeElement).toBe(control)
  await wait()
  expect(tooltip()?.textContent).toContain(REASON)
  expect(control.getAttribute("aria-describedby")).toBe(tooltip()?.id)
}

describe("disabledReason", () => {
  it("Button", async () => {
    const clicked = vi.fn()
    mount(defineComponent({ render: () => h(Button, { disabled: true, disabledReason: REASON, onClick: clicked }, () => "Pin") }))
    await behavesLikeSoftDisabled((root) => root.querySelector("button")!)
    const button = document.querySelector("button")!
    button.click()
    expect(clicked).not.toHaveBeenCalled()
  })

  it("Toggle", async () => {
    const pressed = ref(false)
    mount(defineComponent({ render: () => h(Toggle, { label: "Pin", disabled: true, disabledReason: REASON, modelValue: pressed.value, "onUpdate:modelValue": (on: boolean) => (pressed.value = on) }, () => "Pin") }))
    await behavesLikeSoftDisabled((root) => root.querySelector("button")!)
    const button = document.querySelector("button")!
    button.click()
    for (const key of ["Enter", " "]) button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
    expect(pressed.value).toBe(false)
    expect(button.getAttribute("aria-pressed")).toBe("false")
  })

  it("Toggle without a reason is a plain disabled toggle", async () => {
    mount(defineComponent({ render: () => h(Toggle, { label: "Pin", disabled: true }, () => "Pin") }))
    await wait(20)
    expect(document.querySelector("button")!.disabled).toBe(true)
  })

  it("ToggleGroup option", async () => {
    const formats = ref<string[]>([])
    mount(
      defineComponent({
        render: () =>
          h(ToggleGroup, {
            label: "Style",
            modelValue: formats.value,
            "onUpdate:modelValue": (next: string[]) => (formats.value = next),
            options: [
              { value: "bold", label: "Bold", text: "B", testid: "bold" },
              { value: "italic", label: "Italic", text: "I", testid: "italic", disabled: true, disabledReason: REASON },
            ],
          }),
      }),
    )
    await behavesLikeSoftDisabled((root) => root.querySelector("[data-testid=italic]")!)
    ;(document.querySelector("[data-testid=italic]") as HTMLElement).click()
    expect(formats.value).toEqual([])
    ;(document.querySelector("[data-testid=bold]") as HTMLElement).click()
    await wait(20)
    expect(formats.value).toEqual(["bold"])
  })

  it("Button with only a title stays focusable and announced as off, shows its title in the tooltip and does nothing", async () => {
    const clicked = vi.fn()
    mount(defineComponent({ render: () => h(Button, { disabled: true, title: REASON, onClick: clicked }, () => "Pin") }))
    await wait(20)
    const button = document.querySelector("button")!
    // Announced as off, not natively disabled: it can be reached with Tab, so the reason can be read and heard.
    expect(button.hasAttribute("disabled")).toBe(false)
    expect(button.getAttribute("aria-disabled")).toBe("true")
    expect(button.tabIndex).toBe(0)
    tabTo(button)
    expect(document.activeElement).toBe(button)
    hover(button)
    await wait()
    expect(tooltip()?.textContent).toContain(REASON)
    button.click()
    for (const key of ["Enter", " "]) button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
    expect(clicked).not.toHaveBeenCalled()
  })

  it("Button without a reason, a title or hinted is still a plain disabled button", async () => {
    const root = mount(defineComponent({ render: () => h(Button, { disabled: true }, () => "Pin") }))
    await wait(20)
    expect(root.querySelector("button")!.hasAttribute("disabled")).toBe(true)
    expect(root.querySelector("button")!.hasAttribute("aria-disabled")).toBe(false)
  })

  it("Switch can't be switched", async () => {
    const on = ref(false)
    mount(defineComponent({ render: () => h(Switch, { modelValue: on.value, "onUpdate:modelValue": (v: boolean) => (on.value = v), disabled: true, disabledReason: REASON }) }))
    await behavesLikeSoftDisabled((root) => root.querySelector("[data-slot=switch]")!)
    const control = document.querySelector<HTMLElement>("[data-slot=switch]")!
    control.click()
    control.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
    control.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true, cancelable: true }))
    await wait(20)
    expect(on.value).toBe(false)
  })

  it("Switch without a reason is a plain disabled switch", async () => {
    const root = mount(defineComponent({ render: () => h(Switch, { disabled: true }) }))
    await wait(20)
    expect(root.querySelector("[data-slot=switch]")!.hasAttribute("disabled")).toBe(true)
  })

  it("SwitchField says it on the switch and on its label, and keeps the label as the switch's name", async () => {
    const on = ref(true)
    mount(defineComponent({ render: () => h(SwitchField, { modelValue: on.value, "onUpdate:modelValue": (v: boolean) => (on.value = v), label: "Share my status", disabled: true, disabledReason: REASON }) }))
    await behavesLikeSoftDisabled((root) => root.querySelector("[data-slot=switch]")!)
    const control = document.querySelector<HTMLButtonElement>("[data-slot=switch]")!
    expect(control.hasAttribute("aria-label")).toBe(false)
    expect(control.labels?.[0]?.textContent).toBe("Share my status")

    document.dispatchEvent(new Event("pointerdown", { bubbles: true }))
    hover(document.querySelector("[data-slot=label]")!)
    await wait()
    expect(tooltip()?.textContent).toContain(REASON)

    document.querySelector<HTMLElement>("[data-slot=label]")!.click()
    await wait(20)
    expect(on.value).toBe(true)
  })

  it("Checkbox can't be ticked", async () => {
    const checked = ref(false)
    mount(defineComponent({ render: () => h(Checkbox, { modelValue: checked.value, "onUpdate:modelValue": (v: boolean | "indeterminate") => (checked.value = v === true), disabled: true, disabledReason: REASON }) }))
    await behavesLikeSoftDisabled((root) => root.querySelector("[data-slot=checkbox]")!)
    const box = document.querySelector<HTMLElement>("[data-slot=checkbox]")!
    box.click()
    box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))
    await wait(20)
    expect(checked.value).toBe(false)
  })

  it("Input is read-only, can be focused, keeps its own name and can't be typed in or submit its form", async () => {
    const text = ref("anna")
    const submitted = vi.fn()
    mount(defineComponent({
      render: () => h("form", { onSubmit: (e: Event) => { e.preventDefault(); submitted() } }, [
        h(Input, { modelValue: text.value, "onUpdate:modelValue": (v: string | number) => (text.value = String(v)), disabled: true, disabledReason: REASON, "aria-label": "Name" }),
      ]),
    }))
    await behavesLikeSoftDisabled((root) => root.querySelector("input")!)
    const input = document.querySelector("input")!
    expect(input.readOnly).toBe(true)
    expect(input.getAttribute("aria-label")).toBe("Name")
    input.value = "bob"
    input.dispatchEvent(new Event("input", { bubbles: true }))
    // A read-only field gets no typing from the browser; the model only changes when the browser says so.
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })
    input.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
    expect(submitted).not.toHaveBeenCalled()
  })

  it("Input without a reason is a plain disabled input", async () => {
    const root = mount(defineComponent({ render: () => h(Input, { disabled: true }) }))
    await wait(20)
    expect(root.querySelector("input")!.disabled).toBe(true)
  })

  it("Select trigger can't be opened by a click, a key or typing, whether the reason sits on the Select or the trigger", async () => {
    for (const onRoot of [true, false]) {
      const picked = ref("a")
      const root = mount(defineComponent({
        render: () => h(Select, { modelValue: picked.value, "onUpdate:modelValue": (v: unknown) => (picked.value = String(v)), ...(onRoot ? { disabled: true, disabledReason: REASON } : {}) }, () => [
          h(SelectTrigger, onRoot ? {} : { disabled: true, disabledReason: REASON }, () => h(SelectValue)),
          h(SelectContent, null, () => [h(SelectItem, { value: "a" }, () => "Alpha"), h(SelectItem, { value: "b" }, () => "Beta")]),
        ]),
      }))
      await behavesLikeSoftDisabled((r) => r.querySelector("[data-slot=select-trigger]")!)
      const trigger = root.querySelector<HTMLElement>("[data-slot=select-trigger]")!
      trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }))
      trigger.click()
      for (const key of ["Enter", " ", "ArrowDown", "b"]) trigger.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))
      await wait(20)
      expect(trigger.getAttribute("aria-expanded")).toBe("false")
      expect(document.querySelector("[role=listbox]")).toBeNull()
      expect(picked.value).toBe("a")
      app?.unmount()
      dispose?.()
      document.body.innerHTML = ""
    }
  })

  it("Select without a reason is a plain disabled trigger", async () => {
    const root = mount(defineComponent({
      render: () => h(Select, { disabled: true }, () => [h(SelectTrigger, null, () => h(SelectValue)), h(SelectContent, null, () => h(SelectItem, { value: "a" }, () => "Alpha"))]),
    }))
    await wait(20)
    expect(root.querySelector("[data-slot=select-trigger]")!.hasAttribute("disabled")).toBe(true)
  })
})

describe("menu items with a reason", () => {
  /** The rows of an open menu: one on, one off with a reason, one off without, one on. */
  function dropdown(selected: (name: string) => void) {
    return defineComponent({
      render: () => h(DropdownMenu, { open: true, modal: false }, () => [
        h(DropdownMenuTrigger, null, () => "Menu"),
        h(DropdownMenuContent, null, () => [
          h(DropdownMenuItem, { onSelect: () => selected("first") }, () => "First"),
          h(DropdownMenuItem, { disabled: true, disabledReason: REASON, onSelect: () => selected("pin") }, () => "Pin"),
          h(DropdownMenuItem, { disabled: true, onSelect: () => selected("plain") }, () => "Plain"),
          h(DropdownMenuItem, { onSelect: () => selected("last") }, () => "Last"),
        ]),
      ]),
    })
  }
  /** A row's label: its text without the reason it shows. */
  const label = (el: Element) => [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE || (node instanceof Element && !node.matches("[data-slot=menu-reason]"))).map((node) => node.textContent).join("").trim()
  const row = (name: string, role = "menuitem") => [...document.querySelectorAll<HTMLElement>(`[role=${role}]`)].find((el) => label(el) === name)!
  const shown = (el: Element) => el.querySelector("[data-slot=menu-reason]")
  const press = (element: Element, key: string) => element.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }))

  /** A row with a reason shows it where the hint sits, hidden from screen readers, who get it as the description. */
  function showsReason(el: Element) {
    expect(shown(el)?.textContent).toBe(REASON)
    expect(shown(el)?.getAttribute("aria-hidden")).toBe("true")
    expect(el.getAttribute("aria-description")).toBe(REASON)
    expect(el.hasAttribute("data-tavora-reason")).toBe(false)
  }

  it("a dropdown row is reached with the arrow keys, shows the reason in the row and can't be chosen", async () => {
    const selected = vi.fn()
    mount(dropdown(selected))
    await wait(20)
    const pin = row("Pin")
    expect(pin.hasAttribute("data-disabled")).toBe(false)
    expect(pin.getAttribute("aria-disabled")).toBe("true")
    // A disabled row with no reason is still skipped.
    expect(row("Plain").getAttribute("data-disabled")).toBe("")
    expect(shown(row("Plain"))).toBeNull()
    showsReason(pin)

    row("First").focus()
    press(row("First"), "ArrowDown")
    await wait()
    expect(document.activeElement).toBe(pin)
    // The reason is in the row already: no tooltip repeats it.
    expect(tooltip()).toBeNull()

    press(pin, "Enter")
    press(pin, " ")
    pin.click()
    await wait(20)
    expect(selected).not.toHaveBeenCalled()
    expect(document.querySelector("[role=menu]")).not.toBeNull()

    press(pin, "ArrowDown")
    expect(document.activeElement).toBe(row("Last"))
    press(row("Last"), "Enter")
    expect(selected).toHaveBeenCalledWith("last")
  })

  it("a dropdown row opens no tooltip on hover", async () => {
    mount(dropdown(() => {}))
    await wait(20)
    hover(row("Pin"))
    await wait()
    expect(tooltip()).toBeNull()
    showsReason(row("Pin"))
  })

  it("the reason takes the place of the row's hint", async () => {
    mount(defineComponent({
      render: () => h(DropdownMenu, { open: true, modal: false }, () => [
        h(DropdownMenuTrigger, null, () => "Menu"),
        h(DropdownMenuContent, null, () => [
          h(DropdownMenuItem, { disabled: true, disabledReason: REASON }, () => ["Pin", h(DropdownMenuShortcut, null, () => "Ctrl+P")]),
          h(DropdownMenuItem, null, () => ["Copy", h(DropdownMenuShortcut, null, () => "Ctrl+C")]),
        ]),
      ]),
    }))
    await wait(20)
    const [pin, copy] = document.querySelectorAll<HTMLElement>("[role=menuitem]")
    expect(pin!.hasAttribute("data-reason")).toBe(true)
    expect(pin!.className).toContain("[&[data-reason]_[data-slot$=menu-shortcut]]:hidden")
    expect(shown(pin!)?.textContent).toBe(REASON)
    expect(copy!.hasAttribute("data-reason")).toBe(false)
    expect(shown(copy!)).toBeNull()
  })

  it("a radio choice with a reason is reached, says why and can't be picked", async () => {
    const picked = vi.fn()
    const value = ref("coal")
    mount(defineComponent({
      render: () => h(DropdownMenu, { open: true, modal: false }, () => [
        h(DropdownMenuTrigger, null, () => "Menu"),
        h(DropdownMenuContent, null, () => [
          h(DropdownMenuRadioGroup, { modelValue: value.value, "onUpdate:modelValue": (next: unknown) => { value.value = String(next); picked(next) } }, () => [
            h(DropdownMenuRadioItem, { value: "coal" }, () => "Coal"),
            h(DropdownMenuRadioItem, { value: "fuel", disabled: true, disabledReason: REASON }, () => "Fuel"),
            h(DropdownMenuRadioItem, { value: "plain", disabled: true }, () => "Plain"),
            h(DropdownMenuRadioItem, { value: "gas" }, () => "Gas"),
          ]),
        ]),
      ]),
    }))
    await wait(20)
    const choice = (name: string) => row(name, "menuitemradio")
    const fuel = choice("Fuel")
    expect(fuel.hasAttribute("data-disabled")).toBe(false)
    expect(fuel.getAttribute("aria-disabled")).toBe("true")
    showsReason(fuel)
    expect(choice("Plain").getAttribute("data-disabled")).toBe("")

    choice("Coal").focus()
    press(choice("Coal"), "ArrowDown")
    await wait()
    expect(document.activeElement).toBe(fuel)
    expect(tooltip()).toBeNull()

    press(fuel, "Enter")
    press(fuel, " ")
    fuel.click()
    await wait(20)
    expect(picked).not.toHaveBeenCalled()
    expect(value.value).toBe("coal")

    press(fuel, "ArrowDown")
    expect(document.activeElement).toBe(choice("Gas"))
    press(choice("Gas"), "Enter")
    expect(picked).toHaveBeenCalledWith("gas")
  })

  it("a checkbox row with a reason is reached, says why and can't be ticked, in both menus", async () => {
    const ticked = vi.fn()
    const rows = (Item: typeof DropdownMenuCheckboxItem | typeof ContextMenuCheckboxItem) => [
      h(Item, { modelValue: true }, () => "Read"),
      h(Item, { modelValue: false, disabled: true, disabledReason: REASON, "onUpdate:modelValue": ticked }, () => "Sync"),
      h(Item, { modelValue: false, disabled: true }, () => "Plain"),
      h(Item, { modelValue: false, "onUpdate:modelValue": ticked }, () => "Last"),
    ]
    mount(defineComponent({
      render: () => h("div", null, [
        h(DropdownMenu, { open: true, modal: false }, () => [h(DropdownMenuTrigger, null, () => "Menu"), h(DropdownMenuContent, null, () => rows(DropdownMenuCheckboxItem))]),
        h(ContextMenu, { modal: false }, () => [h(ContextMenuTrigger, null, () => "Area"), h(ContextMenuContent, null, () => rows(ContextMenuCheckboxItem))]),
      ]),
    }))
    document.querySelector("[data-slot=context-menu-trigger]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }))
    await wait(20)
    const all = (name: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitemcheckbox]")].filter((el) => label(el) === name)
    expect(all("Sync")).toHaveLength(2)
    for (const sync of all("Sync")) {
      expect(sync.hasAttribute("data-disabled")).toBe(false)
      expect(sync.getAttribute("aria-disabled")).toBe("true")
      showsReason(sync)
      press(sync, "Enter")
      press(sync, " ")
      sync.click()
    }
    for (const plain of all("Plain")) {
      expect(plain.getAttribute("data-disabled")).toBe("")
      expect(shown(plain)).toBeNull()
    }
    await wait(20)
    expect(ticked).not.toHaveBeenCalled()

    const [read, sync, , last] = document.querySelectorAll<HTMLElement>("[data-slot=dropdown-menu-checkbox-item]")
    read!.focus()
    press(read!, "ArrowDown")
    await wait()
    expect(document.activeElement).toBe(sync)
    expect(tooltip()).toBeNull()
    press(sync!, "ArrowDown")
    expect(document.activeElement).toBe(last)
    press(last!, "Enter")
    expect(ticked).toHaveBeenCalledWith(true)
  })

  it("a destructive row is only red while it can be chosen, in both menus", async () => {
    const off = ref(true)
    const rows = (Item: typeof DropdownMenuItem | typeof ContextMenuItem) => [
      h(Item, { variant: "destructive", disabled: off.value, disabledReason: REASON }, () => "Clear"),
      h(Item, { variant: "destructive", disabled: off.value }, () => "Wipe"),
      h(Item, { variant: "destructive" }, () => "Delete"),
    ]
    mount(defineComponent({
      render: () => h("div", null, [
        h(DropdownMenu, { open: true, modal: false }, () => [h(DropdownMenuTrigger, null, () => "Menu"), h(DropdownMenuContent, null, () => rows(DropdownMenuItem))]),
        h(ContextMenu, { modal: false }, () => [h(ContextMenuTrigger, null, () => "Area"), h(ContextMenuContent, null, () => rows(ContextMenuItem))]),
      ]),
    }))
    document.querySelector("[data-slot=context-menu-trigger]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }))
    await wait(20)
    const looks = () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].map((el) => `${label(el)} ${el.dataset.variant}`)
    const both = (...expected: string[]) => [...expected, ...expected]
    expect(looks()).toEqual(both("Clear default", "Wipe default", "Delete destructive"))
    off.value = false
    await wait(20)
    expect(looks()).toEqual(both("Clear destructive", "Wipe destructive", "Delete destructive"))
  })

  it("a context menu row works the same", async () => {
    const selected = vi.fn()
    mount(defineComponent({
      render: () => h(ContextMenu, { modal: false }, () => [
        h(ContextMenuTrigger, null, () => "Area"),
        h(ContextMenuContent, null, () => [
          h(ContextMenuItem, { onSelect: () => selected("first") }, () => "First"),
          h(ContextMenuItem, { disabled: true, disabledReason: REASON, onSelect: () => selected("pin") }, () => "Pin"),
        ]),
      ]),
    }))
    document.querySelector("[data-slot=context-menu-trigger]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }))
    await wait(20)
    const pin = row("Pin")
    expect(pin.hasAttribute("data-disabled")).toBe(false)
    expect(pin.getAttribute("aria-disabled")).toBe("true")
    row("First").focus()
    press(row("First"), "ArrowDown")
    await wait()
    expect(document.activeElement).toBe(pin)
    showsReason(pin)
    expect(tooltip()).toBeNull()
    press(pin, "Enter")
    pin.click()
    expect(selected).not.toHaveBeenCalled()
  })
})
