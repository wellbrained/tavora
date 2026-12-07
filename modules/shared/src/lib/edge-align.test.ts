// @vitest-environment jsdom
// Which edge of its button a list takes. jsdom lays nothing out, so the button's place and the list's width are given.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createApp, h, nextTick, ref, type App } from "vue"
import { useEdgeAlign, type PopupAlign } from "./edge-align"

let app: App | undefined
let resize: () => void
let width = 0
beforeEach(() => {
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback }
    observe() {}
    unobserve() {}
    disconnect() {}
  })
  vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(() => width)
})
afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.innerHTML = ""
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** A list of `listWidth` on a button from `left` to `right` in a window 600 wide; `grow` gives it another width. */
async function open(options: { left: number; right: number; listWidth: number; align?: PopupAlign; side?: () => string; padding?: number }) {
  width = options.listWidth
  let edge!: ReturnType<typeof useEdgeAlign>
  app = createApp({
    setup() {
      edge = useEdgeAlign({
        anchor: () => ({ getBoundingClientRect: () => ({ left: options.left, right: options.right }) }),
        align: () => options.align,
        side: () => options.side?.(),
        padding: () => options.padding ?? 8,
      })
      return () => h("div", { "data-reka-popper-content-wrapper": "" }, [h("div", [h("span", { ref: edge.marker })])])
    },
  })
  app.mount(document.body.appendChild(document.createElement("div")))
  // The list is looked for a tick after it is drawn, and watched from the tick after that.
  await new Promise((resolve) => setTimeout(resolve))
  const grow = async (to: number) => {
    width = to
    resize()
    await nextTick()
  }
  await grow(options.listWidth)
  return { align: () => edge.align.value, grow }
}

describe("useEdgeAlign", () => {
  it("keeps the asked edge while the list fits there", async () => {
    expect((await open({ left: 344, right: 568, listWidth: 248 })).align()).toBe("start")
  })

  it("takes the right edge when the list would run past the window", async () => {
    expect((await open({ left: 344, right: 568, listWidth: 249 })).align()).toBe("end")
  })

  it("takes the left edge when a right-aligned list would run past the window's left", async () => {
    expect((await open({ left: 32, right: 92, listWidth: 200, align: "end" })).align()).toBe("start")
  })

  it("leaves the asked edge when neither side has the room", async () => {
    expect((await open({ left: 200, right: 400, listWidth: 500 })).align()).toBe("start")
  })

  it("leaves a centred list and one beside its button alone", async () => {
    expect((await open({ left: 500, right: 568, listWidth: 300, align: "center" })).align()).toBe("center")
    app!.unmount()
    expect((await open({ left: 500, right: 568, listWidth: 300, side: () => "right" })).align()).toBe("start")
  })

  it("lets go of the flip for a list moved beside its button, and takes it again", async () => {
    const side = ref("bottom")
    const list = await open({ left: 344, right: 568, listWidth: 249, side: () => side.value })
    expect(list.align()).toBe("end")
    side.value = "right"
    await nextTick()
    expect(list.align()).toBe("start")
    side.value = "bottom"
    await nextTick()
    expect(list.align()).toBe("end")
  })

  it("looks again when the window gets narrower", async () => {
    const list = await open({ left: 344, right: 568, listWidth: 200 })
    expect(list.align()).toBe("start")
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(500)
    window.dispatchEvent(new Event("resize"))
    await nextTick()
    expect(list.align()).toBe("end")
  })

  it("flips as an open list grows, and doesn't jump back as a search narrows it", async () => {
    const list = await open({ left: 344, right: 568, listWidth: 200 })
    expect(list.align()).toBe("start")
    await list.grow(300)
    expect(list.align()).toBe("end")
    await list.grow(200)
    expect(list.align()).toBe("end")
  })
})
