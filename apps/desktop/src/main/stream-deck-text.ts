// Words for Stream Deck key pictures as outlines in Inter, so they look the same on every PC: Elgato's app draws a
// key's SVG with the PC's own fonts, and most have no Inter. The letters come from stream-deck-glyphs.json (made by
// scripts/stream-deck-glyphs.mjs), loaded the first time a key needs one. A text with a letter the table doesn't have
// (another script, an emoji) is written as text instead, in the PC's interface font. The outlines are Inter's (SIL Open
// Font License, as the font files in modules/shared/src/fonts they are made from).
export type TextWeight = 600 | 700;

interface GlyphTable {
  upem: number;
  weights: Record<string, { glyphs: Record<string, [advance: number, path: string]>; kern: Record<string, number> }>;
}

let table: GlyphTable | null = null;

/** Loads the letters; once, the first time a key is drawn. */
export async function loadGlyphs(): Promise<void> {
  table ??= ((await import("./stream-deck-glyphs.json")) as unknown as { default: GlyphTable }).default;
}

/** Tests and callers that loaded them already. */
export function glyphsLoaded(): boolean {
  return table !== null;
}

const chars = (text: string) => [...text];

/** Whether every letter of the text can be drawn as an outline. */
export function drawable(text: string, weight: TextWeight): boolean {
  const glyphs = table?.weights[weight]?.glyphs;
  return glyphs !== undefined && chars(text).every((char) => char in glyphs);
}

/** How wide the text is at `size` px, kerning included; for a text that isn't drawable, an estimate. */
export function measure(text: string, size: number, weight: TextWeight): number {
  const font = table?.weights[weight];
  if (!table || !font || !drawable(text, weight)) return chars(text).length * size * 0.58;
  const letters = chars(text);
  let width = 0;
  letters.forEach((char, index) => {
    width += font.glyphs[char]![0];
    const next = letters[index + 1];
    if (next !== undefined) width += font.kern[char + next] ?? 0;
  });
  return (width * size) / table.upem;
}

/** The largest size from `max` down to `min` (in half pixels) at which the text fits `width`. */
export function fitSize(text: string, weight: TextWeight, width: number, max: number, min: number): number {
  for (let size = max; size > min; size -= 0.5) if (measure(text, size, weight) <= width) return size;
  return min;
}

/** Text for SVG: escaped, and without the control characters XML can't hold. */
// oxlint-disable-next-line no-control-regex -- the control characters are what it removes
const escape = (text: string) => text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * The text as SVG, centred on `x` with its baseline at `y`: outlines where it can be, else a <text>. `fill` is a colour
 * the caller chose (never user input).
 */
export function textSvg(text: string, options: { x: number; y: number; size: number; weight: TextWeight; fill: string }): string {
  const { x, y, size, weight, fill } = options;
  const font = table?.weights[weight];
  if (!table || !font || !drawable(text, weight)) {
    return `<text x="${x}" y="${y}" text-anchor="middle" font-family="'Segoe UI', sans-serif" font-weight="${weight}" font-size="${size}" fill="${fill}">${escape(text)}</text>`;
  }
  const scale = size / table.upem;
  const start = x - measure(text, size, weight) / 2;
  const letters = chars(text);
  let pen = 0;
  const paths: string[] = [];
  letters.forEach((char, index) => {
    const [advance, path] = font.glyphs[char]!;
    if (path) paths.push(pen === 0 ? `<path d="${path}"/>` : `<path transform="translate(${pen})" d="${path}"/>`);
    pen += advance;
    const next = letters[index + 1];
    if (next !== undefined) pen += font.kern[char + next] ?? 0;
  });
  // The scale keeps six places: at 14.5 px three would draw 3 % bigger than measured.
  const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;
  return `<g fill="${fill}" transform="translate(${round(start, 3)} ${round(y, 3)}) scale(${round(scale, 6)} ${round(-scale, 6)})">${paths.join("")}</g>`;
}
