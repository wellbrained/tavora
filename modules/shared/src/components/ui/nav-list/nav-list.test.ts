// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest"
import { createApp, h, nextTick, type App } from "vue"
import { NavList } from "."

let app: App | undefined
afterEach(() => {
  app?.unmount()
  app = undefined
  document.body.innerHTML = ""
})

describe("NavList badge", () => {
  it("is grey, filled with the accent, or filled red", async () => {
    const root = document.createElement("div")
    document.body.append(root)
    const items = [
      { id: "plain", label: "Plain", badge: 1, badgeTestid: "plain" },
      { id: "accent", label: "Accent", badge: 2, badgeAccent: true, badgeTestid: "accent" },
      { id: "red", label: "Red", badge: 4, badgeTone: "destructive" as const, badgeTestid: "red" },
    ]
    app = createApp({ render: () => h(NavList, { label: "Nav", modelValue: "x", groups: [{ items }] }) })
    app.mount(root)
    await nextTick()
    const badge = (id: string) => root.querySelector<HTMLElement>(`[data-testid=${id}]`)!.className
    expect(badge("plain")).toContain("text-muted-foreground")
    expect(badge("accent")).toContain("bg-primary-fill")
    expect(badge("red")).toContain("bg-destructive")
    expect(badge("red")).not.toContain("bg-primary-fill")
    // A filled one is a 20px tag (a single digit is square); a plain count is just text.
    for (const id of ["accent", "red"]) expect(badge(id)).toContain("h-5 min-w-5")
    expect(badge("plain")).not.toContain("h-5")
  })
})
