// Tavora's own tooltip window (shared/tooltip-document, what sdk.ui.tooltip.show draws) looks like the kit's cards in a
// panel: a plain card like the kit's Tooltip (tooltip.css), an item or unit card like the kit's ItemCard (item-card.css).
// Here, not beside the tooltip page's own test: reading the kit's stylesheets needs Node.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TOOLTIP_DOCUMENT } from "../shared/tooltip-document";

const kit = (path: string) => readFileSync(new URL(`../../../../modules/shared/src/components/${path}`, import.meta.url), "utf8");
const TOOLTIP_CSS = kit("tooltip/tooltip.css");
const ITEM_CARD_CSS = kit("ui/item-card/item-card.css");

/** A custom property's value in `rule` (the declarations between braces), without the hex fallbacks that only stand in for a page with no theme. */
function value(css: string, rule: RegExp, name: string): string | undefined {
    const body = rule.exec(css)?.[1] ?? "";
    return new RegExp(`(?:^|;)\\s*${name}:([^;]+)`).exec(body)?.[1]?.trim().replace(/,#[0-9a-f]{3,8}\)/gi, ")");
}
const TOOLTIP_RULE = /\.tavora-tooltip\{([^}]*)\}/;
const ITEM_CARD_RULE = /\.tavora-item-card\{([^}]*)\}/;
const PAGE_ROOT = /:root\{([^}]*)\}/;
const PAGE_CARD = /body\.card,body\.unit\{([^}]*)\}/;

describe("tooltip page: a plain card looks like the kit's tooltip", () => {
    it.each([
        ["--tavora-tooltip-surface", "--surface"],
        ["--tavora-tooltip-line", "--line"],
        ["--tavora-tooltip-muted", "--soft"],
        ["--tavora-tooltip-subtle", "--subtle"],
        ["--tavora-tooltip-accent", "--accent"],
    ])("mixes %s as the page's %s", (kitName, pageName) => {
        const mix = value(TOOLTIP_CSS, TOOLTIP_RULE, kitName);
        expect(mix).toMatch(/^color-mix\(/);
        expect(value(TOOLTIP_DOCUMENT, PAGE_ROOT, pageName)).toBe(mix);
    });

    it("takes the app's corner radius, as the kit's tooltip does", () => {
        expect(value(TOOLTIP_CSS, TOOLTIP_RULE, "--tavora-tooltip-radius")).toBe("var(--radius,8px)");
        expect(TOOLTIP_DOCUMENT).toContain("#card{background:var(--surface);border-color:var(--line);border-radius:var(--radius,8px)}");
    });
});

describe("tooltip page: an item or unit card looks like the kit's ItemCard", () => {
    it.each([
        ["--ic-surface", "--surface"],
        ["--ic-line", "--line"],
        ["--ic-muted", "--soft"],
        ["--ic-accent", "--accent"],
    ])("takes %s as the page's %s", (kitName, pageName) => {
        expect(value(TOOLTIP_DOCUMENT, PAGE_CARD, pageName)).toBe(value(ITEM_CARD_CSS, ITEM_CARD_RULE, kitName));
    });
});
