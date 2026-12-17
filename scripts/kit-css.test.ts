// @vitest-environment jsdom
// The kit's plain stylesheets (looks.css, tooltip.css, toolbar.css): the rules that keep text and tiles readable in them.
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { TOAST_GUTTER } from "../apps/desktop/src/shared/host-toasts"

const kit = join(import.meta.dirname, "..", "modules", "shared", "src")
const looks = readFileSync(join(kit, "looks.css"), "utf8")
const tooltip = readFileSync(join(kit, "components", "tooltip", "tooltip.css"), "utf8")
const toast = readFileSync(join(kit, "components", "ui", "toast", "toast.css"), "utf8")
const itemCard = readFileSync(join(kit, "components", "ui", "item-card", "item-card.css"), "utf8")
const themes = join(import.meta.dirname, "..", "themes")

/** The declarations of every rule whose selector mentions all of `parts`. */
function rulesFor(css: string, ...parts: string[]): string {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => parts.every((part) => selector!.includes(part))).map(([, , body]) => body).join("\n")
}

describe("glass toasts", () => {
  // A toast draws its pane and text from --tavora-toast-surface and --tavora-toast-text (toast.css). Glass draws it in the
  // popover's colour, so its text, buttons and icon glyphs must take the popover's text colour too, or the text can't be read.
  it("swap the toast's colours for the popover's", () => {
    const body = rulesFor(looks, '[data-look-surface="glass"]', '[data-slot="toast"]')
    expect(body).toMatch(/--tavora-toast-surface:\s*var\(--popover\)/)
    expect(body).toMatch(/--tavora-toast-text:\s*var\(--popover-foreground\)/)
  })
})

describe("pressed buttons", () => {
  // Hardware and Glass paint a Button with aria-pressed like a pressed toggle. A bare Button is a tile the caller draws,
  // so the paint would cover it.
  it("leave a bare Button to its caller", () => {
    const found = [...looks.matchAll(/\.tavora-button\[aria-pressed="true"\](?::not\(:where\(\[data-variant="bare"\]\)\))?/g)].map(([selector]) => selector)
    expect(found).toHaveLength(2)
    const button = (variant: string) => {
      const element = document.createElement("button")
      element.className = "tavora-button"
      element.setAttribute("aria-pressed", "true")
      element.dataset.variant = variant
      return element
    }
    for (const selector of found) {
      expect(button("ghost").matches(selector), selector).toBe(true)
      expect(button("bare").matches(selector), selector).toBe(false)
    }
  })
})

describe("tooltip key caps", () => {
  it("are 12 px at least, the smallest text size", () => {
    expect(Number(/\.tavora-tooltip kbd\{font:(\d+)px/.exec(tooltip)?.[1])).toBeGreaterThanOrEqual(12)
  })
})

describe("elevation and layers", () => {
  const elevation = readFileSync(join(kit, "elevation.css"), "utf8")
  const rootVars = (css: string) => Object.fromEntries([...(/:root\s*\{([^}]*)\}/.exec(css)?.[1] ?? "").matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value!.trim()]))

  // Classic must look exactly as before the tokens: Tailwind v4's shadow-sm, shadow-md and shadow-lg.
  it("keep Classic's shadows equal to Tailwind's sm, md and lg", () => {
    const vars = rootVars(elevation)
    expect(vars["--elevation-1"]).toBe("0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)")
    expect(vars["--elevation-2"]).toBe("0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)")
    expect(vars["--elevation-3"]).toBe("0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)")
  })

  // The rules checker (packages/pack/rules/check-modules.mjs) allows exactly these names.
  it("have the four layers in order", () => {
    const vars = rootVars(elevation)
    expect(["--layer-lift", "--layer-sticky", "--layer-overlay", "--layer-floating"].map((name) => Number(vars[name]))).toEqual([1, 10, 20, 50])
  })

  it("give Hardware and Glass their own steps", () => {
    for (const surface of ["raised", "glass"]) {
      const body = rulesFor(elevation, `[data-look-surface="${surface}"]`)
      for (const step of [1, 2, 3]) expect(body, `${surface} ${step}`).toMatch(new RegExp(`--elevation-${step}:`))
    }
  })

  // A popover or select is step 2 and menus and dialogs step 3, in the raised and glass looks too.
  it("draw popovers one step below menus in the raised and glass looks", () => {
    for (const surface of ["raised", "glass"]) {
      expect(rulesFor(looks, `[data-look-surface="${surface}"]`, '[data-slot="popover-content"], [data-slot="select-content"]')).toContain("var(--elevation-2)")
      expect(rulesFor(looks, `[data-look-surface="${surface}"]`, '[data-slot="dropdown-menu-content"]')).toContain("var(--elevation-3)")
    }
  })
})

describe("pill tabs that wrap", () => {
  // A share of the list's height made every tab as tall as the whole list, so a second row ran over what follows.
  it("stretch each tab to its row, never to a share of the list", () => {
    // The nested rule for the tabs in the "Pill tabs outside Classic" section.
    const body = looks.split("Pill tabs outside Classic")[1]!.split('& [data-slot="tabs-trigger"] {')[1]!.split("&[data-state")[0]
    expect(body).toMatch(/align-self:\s*stretch/)
    expect(body).toMatch(/min-height:\s*calc\(var\(--style-control-height, 32px\) - 6px\)/)
    expect(body).not.toMatch(/(^|[;\s])height:\s*calc\(100%/)
  })

  it("leave a TabStrip's tabs to the strip's own height, and a keycap tab to its text", () => {
    expect(rulesFor(looks, '[data-slot="tab-strip"] [data-slot="tabs-trigger"]')).toMatch(/min-height:\s*0/)
    expect(rulesFor(looks, '[data-slot="tabs-list"].flex-wrap [data-slot="tabs-trigger"]')).toMatch(/min-height:\s*0/)
  })
})

/** A tooltip token as `[first colour, its share in %, second colour]`, from `color-mix(in srgb,var(--a) p%,var(--b))`. */
function tooltipMix(name: string): [string, number, string] {
  const match = new RegExp(`--tavora-tooltip-${name}:color-mix\\(in srgb,var\\(--([a-z-]+)[^)]*\\) (\\d+)%,var\\(--([a-z-]+)`).exec(tooltip)
  if (!match) throw new Error(`--tavora-tooltip-${name} is not a mix of two theme colours`)
  return [match[1]!, Number(match[2]), match[3]!]
}
const rgb = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
const mixed = (a: number[], share: number, b: number[]) => a.map((value, i) => (value * share + b[i]! * (100 - share)) / 100)
const luminance = (colour: number[]) => {
  const [r, g, b] = colour.map((value) => (value / 255 <= 0.03928 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}
const contrast = (a: number[], b: number[]) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light! + 0.05) / (dark! + 0.05)
}

describe("tooltip text", () => {
  // The card is a step brighter than the panels; the softer, accent and status text are mixed toward the text colour so
  // they keep the 4.5:1 that small text needs on it, in every theme Tavora ships, light and dark.
  it("keeps 4.5:1 on the card in every theme", () => {
    const surface = tooltipMix("surface")
    const parts = ["muted", "subtle", "accent", "success", "warning", "destructive"].map((name) => [name, tooltipMix(name)] as const)
    const low: string[] = []
    for (const folder of readdirSync(themes)) {
      const theme = JSON.parse(readFileSync(join(themes, folder, "tavora.theme.json"), "utf8")) as { variations: { id: string; colors: Record<string, string> }[] }
      for (const variation of theme.variations) {
        const colour = (token: string) => rgb(variation.colors[token]!)
        const card = mixed(colour(surface[0]), surface[1], colour(surface[2]))
        const texts = [["text", colour("popover-foreground")] as const, ...parts.map(([name, [a, share, b]]) => [name, mixed(colour(a), share, colour(b))] as const)]
        for (const [name, text] of texts) {
          const ratio = contrast(text, card)
          if (ratio < 4.5) low.push(`${folder} ${variation.id} ${name} ${ratio.toFixed(2)}`)
        }
      }
    }
    expect(low).toEqual([])
  })
})

describe("tooltip and toast corners", () => {
  // Both follow the app's corner radius (Settings > Appearance), so a square app gets square tooltips and toasts.
  it("follow the corner radius", () => {
    expect(tooltip).toContain("--tavora-tooltip-radius:var(--radius,8px)")
    expect(tooltip).toMatch(/\.tavora-tooltip\.compact\{[^}]*border-radius:var\(--tavora-tooltip-compact-radius\)/)
    expect(rulesFor(toast, ".tavora-toast")).toMatch(/border-radius:\s*calc\(var\(--radius\) \* 2\.5\)/)
  })
})

describe("toast shadow", () => {
  // The host's toast page is only the toasts' box plus TOAST_GUTTER: a shadow that reaches further ends in a hard edge.
  it("stays inside the toast page's gutter", () => {
    const body = toast.split(/\n\.tavora-toast \{/)[1]!.split("}")[0]!
    const shadow = /box-shadow:([^;]+);/.exec(body)![1]!
    const outer = [...shadow.matchAll(/(?:^|,)\s*0 (\d+)px (\d+)px/g)].map(([, y, blur]) => ({ down: Number(y) + Number(blur), side: Number(blur) }))
    expect(outer.length).toBeGreaterThan(0)
    for (const { down, side } of outer) {
      expect(down).toBeLessThanOrEqual(TOAST_GUTTER)
      expect(side).toBeLessThanOrEqual(TOAST_GUTTER)
    }
  })
})

describe("bar toolbars", () => {
  // toolbar.css: in a bar, 8px beside a boxed control (4px gap + 4px end margin on the earlier neighbour), 4px between
  // ghost tools. Only end margins, so a wrapped row starts flush and `ml-auto` keeps pushing. jsdom has no layout: this
  // checks which tools the rule picks, on the attributes the kit's controls carry (toolbar.test.ts checks those); the
  // spacing itself was measured in Chromium.
  const css = readFileSync(join(kit, "components", "ui", "toolbar", "toolbar.css"), "utf8")
  const selector = css.match(/@layer components \{\s*([^{]+)\{\s*margin-inline-end: 4px;/)![1]!.trim()
  const TOOLS = `
    <button class="tavora-button" data-variant="default" data-testid="new"></button>
    <button class="tavora-button" data-variant="secondary" data-testid="import"></button>
    <div data-slot="segmented-control" data-testid="race"></div>
    <span data-testid="count"></span>
    <button class="tavora-button ml-auto" data-variant="ghost" data-testid="more"></button>
    <button class="tavora-button" data-variant="ghost" data-testid="settings"></button>
    <span data-testid="wrapper"><div data-slot="search-input"></div></span>
    <button data-slot="select-trigger" data-testid="select"></button>
    <button class="tavora-button" data-variant="outline" data-testid="outline"></button>
    <span data-testid="field"><input data-slot="input"></span>
    <div data-slot="number-field" data-testid="number"></div>
    <button class="tavora-button" data-variant="link" data-testid="last"></button>`
  function picked(variant: string, orientation = "horizontal", stacked = false, gap = "") {
    document.body.innerHTML = `<div data-slot="toolbar" data-variant="${variant}" aria-orientation="${orientation}" ${gap}><div ${stacked ? 'data-slot="toolbar-row"' : 'class="contents"'}>${TOOLS}</div>${stacked ? `<div>${TOOLS}</div>` : ""}</div>`
    return [...document.querySelectorAll("[data-testid]")].filter((element) => element.matches(selector)).map((element) => element.getAttribute("data-testid"))
  }
  const BOXED_AND_NEIGHBOURS = ["new", "import", "race", "settings", "wrapper", "select", "outline", "field", "number"]

  it("put 8px beside boxed controls, as an end margin of the earlier one", () => {
    // More gets nothing (ghost next to ghost), the count gets nothing (the race before it has the margin), the link is
    // last. Settings sits before a field in a wrapper, and the wrapper counts as boxed.
    expect(picked("bar")).toEqual(BOXED_AND_NEIGHBOURS)
  })

  it("only in the tools row, not in the rows below", () => {
    expect(picked("bar", "horizontal", true)).toEqual(BOXED_AND_NEIGHBOURS)
  })

  it("leave other toolbars and a column bar alone", () => {
    expect(picked("plain")).toEqual([])
    expect(picked("floating")).toEqual([])
    expect(picked("bar", "vertical")).toEqual([])
  })

  it("add nothing to a gap of the bar's own", () => {
    expect(picked("bar", "horizontal", false, 'data-gap="own"')).toEqual([])
  })

  it("set no start margin, so wrapped rows start flush and auto margins stay", () => {
    // The one declaration in the file (comments left out).
    const declarations = css.replace(/\/\*[\s\S]*?\*\//g, "").match(/[a-z-]+(?=\s*:[^:;{}]*;)/g)
    expect(declarations).toEqual(["margin-inline-end"])
  })
})

describe("item card", () => {
  const poe = itemCard.split("\n").filter((line) => line.includes("[data-look=poe]")).join("")

  // The game's cards are dark and their colours are made for that: a light theme must not turn the surface cream or the
  // text dark. The shared tooltip's page does the same (apps/desktop/src/shared/tooltip-document.test.ts).
  it("keeps the PoE look dark in every theme: a fixed surface and text, not the theme's", () => {
    expect(poe).toContain("--ic-surface:#14110d;--ic-text:#dfd9ce;")
    expect(poe).not.toMatch(/var\(--(?:foreground|background)\)/)
  })

  // The pinned card's X is beside the card, not in it: on a dark card in a light theme it must not take the theme's light
  // backing and dark icon, so the PoE look hands it its own colours and the X reads them (tooltip.css).
  it("hands the pinned card's X the PoE look's colours, and the X follows them instead of the theme", () => {
    expect(itemCard).toContain(".tavora-tooltip[data-bare]:has(>.tavora-item-card[data-look=poe]){--tavora-close-surface:#14110d;--tavora-close-text:#dfd9ce;--tavora-close-muted:#aaa398}")
    expect(tooltip).toContain("background:color-mix(in srgb,var(--tavora-close-surface,var(--popover)) 75%,transparent);color:var(--tavora-close-muted,var(--tavora-tooltip-muted))")
    expect(tooltip).toContain(".tavora-tooltip[data-bare] .tavora-tooltip-close:hover{background:color-mix(in srgb,var(--tavora-close-text,var(--tavora-tooltip-text)) 12%,transparent);color:var(--tavora-close-text,var(--tavora-tooltip-text))}")
  })

  it("puts the parts after the rich layout's rows 9px apart, with a list under its heading close", () => {
    expect(itemCard).toContain(".tavora-item-card[data-layout=rich] .tavora-item-card-rich-details>:is(.tavora-tooltip-text,.tavora-tooltip-tags,.tavora-tooltip-list,.tavora-tooltip-icons,.tavora-tooltip-heading){margin-top:9px}")
    expect(itemCard).toContain(".tavora-item-card[data-layout=rich] .tavora-item-card-rich-details>.tavora-tooltip-heading+:is(.tavora-tooltip-list,.tavora-tooltip-tags,.tavora-tooltip-icons){margin-top:0}")
    expect(itemCard).toContain(".tavora-item-card[data-layout=rich] .tavora-item-card-rich-details>.tavora-tooltip-heading+.tavora-tooltip-text{margin-top:6px}")
  })
})

// While a panel loads (skeleton.css), a share bar or meter becomes one muted block like a button or badge; the colours of its
// parts and the meter's fill must not show through the pulse.
describe("skeleton share bars and meters", () => {
  const skeleton = readFileSync(join(kit, "components", "ui", "skeleton", "skeleton.css"), "utf8")
  const slots = '[data-slot="share-bar"], [data-slot="meter"]'

  it("turns both into one muted block that keeps its own pill shape, with everything inside hidden", () => {
    const block = rulesFor(skeleton, '[data-skeleton="on"] :is(' + slots + ")")
    const own = [...skeleton.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector]) => selector!.trim().endsWith('[data-skeleton="on"] :is(' + slots + ")")).map(([, , body]) => body).join("\n")
    expect(own).toContain("background: var(--skeleton-bar)")
    expect(own).toContain("box-shadow: none")
    expect(own).not.toContain("border-radius")
    expect(block).toContain("visibility: hidden")
  })

  it("fades them in when the content arrives, also with reduced motion", () => {
    const fades = [...skeleton.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, selector, body]) => selector!.includes('[data-skeleton="leaving"] :is(') && body!.includes("animation: tavora-"))
    expect(fades).toHaveLength(2)
    for (const [, selector] of fades) expect(selector).toContain(slots)
  })

  it("draws no text bar over them: the parts are empty and the text-line rule skips empty elements", () => {
    expect(skeleton).toContain(":where(:not(:has(*)):not(:empty))")
    const markup = document.createElement("div")
    markup.innerHTML = '<div data-slot="share-bar"><div data-slot="share-bar-part"></div></div><div data-slot="meter"><div data-slot="meter-indicator"></div></div>'
    expect(markup.querySelectorAll(":not(:empty)")).toHaveLength(2)
    expect([...markup.querySelectorAll(":not(:empty)")].every((element) => element.querySelector("*") !== null)).toBe(true)
  })
})
