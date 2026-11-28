// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

// The kit's tooltip.css: a divider in a tooltip runs edge to edge; an upright one (ZoomPane's zoom bar in a hover card) keeps its own size.
// jsdom doesn't apply all of tooltip.css, so this checks which elements its divider rules pick.

const css = readFileSync(join(import.meta.dirname, "../../shared/src/components/tooltip/tooltip.css"), "utf8");

/** The selector list of the first rule in tooltip.css that holds `text` (in its selector or its body). */
function selectorOf(text: string): string {
  const rule = css.split("}").find((part: string) => part.includes(text));
  if (!rule) throw new Error(`No rule with ${text} in tooltip.css`);
  return rule.slice(0, rule.indexOf("{")).replace(/\/\*[\s\S]*?\*\//g, "").trim();
}

afterEach(() => {
  document.body.innerHTML = "";
});

function card(): HTMLElement {
  const tooltip = document.createElement("div");
  tooltip.className = "tavora-tooltip";
  tooltip.innerHTML = `
    <hr id="rule">
    <div data-slot="separator" data-orientation="horizontal" id="across"></div>
    <dl class="tavora-tooltip-rows" id="after-across"></dl>
    <div data-slot="separator" data-orientation="vertical" id="upright"></div>
    <dl class="tavora-tooltip-rows" id="after-upright"></dl>`;
  document.body.append(tooltip);
  return tooltip;
}

describe("a separator in a tooltip", () => {
  const divider = selectorOf("height:1px");
  const rowsAfter = selectorOf("hr+.tavora-tooltip-rows");

  it("runs across the card when it lies flat, as a plain hr does", () => {
    const tooltip = card();
    expect(tooltip.querySelector("#across")!.matches(divider)).toBe(true);
    expect(tooltip.querySelector("#rule")!.matches(divider)).toBe(true);
  });

  it("keeps its own size when it stands upright", () => {
    expect(card().querySelector("#upright")!.matches(divider)).toBe(false);
  });

  it("takes the top margin off rows only after one that lies flat", () => {
    const tooltip = card();
    expect(tooltip.querySelector("#after-across")!.matches(rowsAfter)).toBe(true);
    expect(tooltip.querySelector("#after-upright")!.matches(rowsAfter)).toBe(false);
  });
});
