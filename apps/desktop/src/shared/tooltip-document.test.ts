import { describe, expect, it } from "vitest";
import { TOOLTIP_DOCUMENT } from "./tooltip-document";

// The growth column itself: main/item-card-layout.test.ts, beside the kit card's.
// The card is 280 px wide and a stat's value may be 300 characters: the stats must wrap, not run out of the card.
describe("tooltip page: the card's effect box", () => {
    it("has the theme's line around it on a plain card and the skin's 2 px edge only when the skin gives one", () => {
        expect(TOOLTIP_DOCUMENT).toContain("body.card:not(.skinned):not(.poe) .effect{border:1px solid var(--line)}");
        expect(TOOLTIP_DOCUMENT).toContain("body.skin-colors.box-edge .effect{border:2px solid var(--skin-box-border)}");
        // No other rule gives the effect box an edge: the rich layout's box stays as it was.
        const edged = (TOOLTIP_DOCUMENT.match(/[^{}`]*\.effect\{[^}]*border:[^}]*\}/g) ?? []).map(rule => rule.trim().split("{")[0]);
        expect(edged).toEqual(["body.card:not(.skinned):not(.poe) .effect", "body.skin-colors.box-edge .effect"]);
    });
});

describe("tooltip page: the card's stats", () => {
    it("lets values, what they grow by and the heading wrap, and keeps room for the label", () => {
        const rules = TOOLTIP_DOCUMENT.match(/[^{}]*(?:\.stats|\.per-heading|\.per\b)[^{}]*\{[^}]*\}/g) ?? [];
        expect(rules.length).toBeGreaterThan(0);
        for (const rule of rules)
            expect(rule).not.toContain("nowrap");
        expect(TOOLTIP_DOCUMENT).toContain("body.card .stats>*{min-width:0;overflow-wrap:anywhere}");
    });
});

describe("tooltip page: a stat's icon", () => {
    it("is a mask in the label's colour, the label's height, centred on its first line, with hard pixels on a pixel skin", () => {
        expect(TOOLTIP_DOCUMENT).toContain("body.card .stat-icon.drawn{background-color:currentColor;-webkit-mask:var(--stat-icon) center/contain no-repeat;mask:var(--stat-icon) center/contain no-repeat}");
        expect(TOOLTIP_DOCUMENT).toContain("body.card .stat-icon{flex:0 0 14px;width:14px;height:14px;margin-top:calc((1lh - 14px) / 2)}");
        expect(TOOLTIP_DOCUMENT).toContain("body.card .stats.has-icons .stats-label{display:flex;align-items:flex-start;gap:6px}");
        expect(TOOLTIP_DOCUMENT).toContain("body.card.pixel .stat-icon{image-rendering:pixelated}");
        // Only a drawn icon paints: an empty one keeps the room and shows nothing.
        expect(TOOLTIP_DOCUMENT.match(/[^{}]*\.stat-icon[^{}]*\{[^}]*background[^}]*\}/g)!.map(rule => rule.split("{")[0])).toEqual(["body.card .stat-icon.drawn"]);
        // The page loads pictures only as data: URLs.
        expect(TOOLTIP_DOCUMENT).toContain("img-src data:;");
    });
});

describe("tooltip page: a unit", () => {
    it("lets only the stats and icons widen the card: the effect, type line and rows wrap to it", () => {
        expect(TOOLTIP_DOCUMENT).toContain("body.unit .u-effect,body.unit .u-body>.subtitle,body.unit .u-body>section{width:0;min-width:100%;");
        expect(TOOLTIP_DOCUMENT).toContain("body.unit .footer{width:0;min-width:calc(100% - 24px);");
    });

    it("keeps room under the body for the pips and their extra label, so the window measures them", () => {
        expect(TOOLTIP_DOCUMENT).toContain("body.unit .u-card.has-pips{padding-bottom:12px}body.unit .u-card.has-extra{padding-bottom:24px}");
    });

    it("has the unit's sizes, the skin's font for the whole unit and no named or raw colours of its own", () => {
        expect(TOOLTIP_DOCUMENT).toContain("--tavora-unit-title-size:19px;--tavora-unit-text-size:16px;--tavora-unit-small-size:12px");
        expect(TOOLTIP_DOCUMENT).toContain('body.unit.skin-font .u-card{font-family:"tavora-skin"');
        const unit = TOOLTIP_DOCUMENT.split("\n").filter(line => line.startsWith("body.unit")).join("");
        expect(unit).not.toMatch(/#[0-9a-f]{3,6}\b(?!\))/i);
    });
});

describe("tooltip page: the PoE look and the rich layout's blocks", () => {
    it("is dark in every theme: its surface and text are fixed, not the theme's", () => {
        const poe = (TOOLTIP_DOCUMENT.match(/body\.poe[^{}]*\{[^}]*\}/g) ?? []).join("");
        expect(poe).toContain("body.poe #card{background:#14110d;");
        expect(poe).toContain("--accent:#aaaaff;color:#dfd9ce;");
        expect(poe).toContain("--tavora-tooltip-text:#dfd9ce;");
        expect(poe).not.toMatch(/var\(--(?:bg|foreground|background)\b/);
        expect(poe).toContain("body.poe .card-art{background:color-mix(in srgb,#eee7d9 5%,transparent)}");
        // What the neutral rules still read from the theme, and a stat's growth columns, are the game's own.
        expect(poe).toContain("body.poe{--surface:#14110d;--line:#3a3229;--soft:#aaa398;--subtle:#aaa398;--accent:#aaaaff;");
        expect(poe).toContain("body.poe .stats .per,body.poe .stats .more:not(.faint){color:#aaaaff}");
    });

    it("puts the parts after a rich card's rows 9px apart, with a list under its heading staying close", () => {
        expect(TOOLTIP_DOCUMENT).toContain("#card .details>:is(.tavora-tooltip-text,.tavora-tooltip-tags,.tavora-tooltip-list,.tavora-tooltip-icons,.tavora-tooltip-heading){margin-top:9px}");
        expect(TOOLTIP_DOCUMENT).toContain("#card .details>.tavora-tooltip-heading+:is(.tavora-tooltip-list,.tavora-tooltip-tags,.tavora-tooltip-icons){margin-top:0}#card .details>.tavora-tooltip-heading+.tavora-tooltip-text{margin-top:6px}");
    });
});
