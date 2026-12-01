// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { createApp, defineComponent, h, nextTick, shallowRef, type App } from "vue"
import { setUiLanguage } from "../text"
import { DiffView, type DiffRow } from "."

let app: App | undefined
afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.innerHTML = ""
  setUiLanguage("en")
})

const ROWS: DiffRow[] = [
  { gap: 12 },
  { kind: "-", old: 4, new: null, text: "ServerPassword=hunter2", secrets: [[15, 22]] },
  { kind: "+", old: null, new: 4, text: "ServerPassword=swordfish", secrets: [[15, 24]] },
]

async function mount(rows: DiffRow[], more?: number) {
  const host = document.createElement("div")
  document.body.append(host)
  const current = shallowRef(rows)
  app = createApp(defineComponent({ render: () => h(DiffView, { rows: current.value, label: "Config.ini", ...(more !== undefined ? { more } : {}) }) }))
  app.mount(host)
  await nextTick()
  const view = host.querySelector("[data-slot=diff-view]") as HTMLElement
  const shows = () => [...host.querySelectorAll<HTMLButtonElement>("[data-slot=diff-show]")]
  return { host, view, shows, current }
}

describe("DiffView", () => {
  it("never puts a hidden secret in the page, its label or its screen-reader text, and says it is hidden", async () => {
    const { host, view } = await mount(ROWS)
    expect(host.textContent).not.toContain("hunter2")
    expect(host.textContent).not.toContain("swordfish")
    expect(view.getAttribute("aria-label")).toBe("Config.ini")
    for (const hidden of host.querySelectorAll("[data-slot=diff-hidden]")) {
      expect(hidden.querySelector("[aria-hidden=true]")?.textContent).toBe("••••••••")
      expect(hidden.querySelector(".sr-only")?.textContent).toBe("hidden")
    }
    expect(host.querySelector("[data-slot=diff-gap]")?.textContent).toContain("12 lines the same")
  })

  it("shows a line's secret on Show, hides it again on Hide, and hides all of them for new rows", async () => {
    const { host, shows, current } = await mount(ROWS)
    shows()[0]!.click()
    await nextTick()
    expect(host.querySelector("[data-slot=diff-secret]")?.textContent).toBe("hunter2")
    expect(host.textContent).not.toContain("swordfish")
    expect(shows()[0]!.textContent).toContain("Hide")
    shows()[0]!.click()
    await nextTick()
    expect(host.textContent).not.toContain("hunter2")
    shows()[0]!.click()
    await nextTick()
    current.value = [...ROWS]
    await nextTick()
    expect(host.textContent).not.toContain("hunter2")
  })

  it("hides every secret however the caller orders or overlaps them, and nothing outside the text", async () => {
    const text = "user=a;token=secret-value;pass=other"
    const { host } = await mount([{ kind: " ", old: 1, new: 1, text, secrets: [[31, 36], [13, 20], [18, 25], [40, 50]] }])
    expect(host.textContent).not.toContain("secret-value")
    expect(host.textContent).not.toContain("other")
    expect(host.textContent).toContain("user=a;token=")
    expect(host.querySelectorAll("[data-slot=diff-hidden]")).toHaveLength(2)
  })

  it("counts changed lines past the rows, in the language shown", async () => {
    setUiLanguage("de")
    const { host } = await mount([{ gap: 1 }], 3)
    expect(host.querySelector("[data-slot=diff-more]")?.textContent).toBe("3 weitere geänderte Zeilen")
    expect(host.querySelector("[data-slot=diff-gap]")?.textContent).toContain("1 Zeile gleich")
  })
})
