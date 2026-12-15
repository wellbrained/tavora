// Makes src/main/stream-deck-glyphs.json: Inter's letters as outlines, for the words on Stream Deck key pictures.
//
//   node apps/desktop/scripts/stream-deck-glyphs.mjs
//
// Elgato's app draws a key's SVG with the fonts of the PC, which usually has no Inter. So Tavora writes words as
// outlines (stream-deck-text.ts), from this table: every letter of Inter's Latin and Latin Extended files (the ones the
// app ships, modules/shared/src/fonts) at the two weights keys use, with its advance, and the kerning between the
// letters of plain text. Made once with HarfBuzz (from subset-font, a tool of this repo); the app only adds up advances.
// Run it again when Inter changes and commit the result.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = (file) => fileURLToPath(new URL(`../../../${file}`, import.meta.url));
const fromSubsetFont = createRequire(createRequire(root("package.json")).resolve("subset-font"));
const hb = await import(pathToFileURL(fromSubsetFont.resolve("harfbuzzjs")).href);
const { decompress } = fromSubsetFont("wawoff2");

/** Words at 600; numbers and times (a counter's 17/50 or 12.3k, a clock's 1:02:34) at 700, so only what those use. */
const WEIGHTS = { 600: null, 700: new Set("0123456789:/.,-+−% kMB") };
/** The table's units per em: fewer digits per point than Inter's 2048, still finer than a 144 px key needs. */
const UNITS = 1000;
/** The letters whose pairs get kerning: what labels are mostly made of. */
const KERNED = [...new Set("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyzÄÖÜäöüß0123456789.,:;-/'’ ()&+")];

/** Every number in a path in the table's units, whole. */
const scaled = (path, upem) => path.replace(/-?\d+(\.\d+)?(e-?\d+)?/g, (number) => String(Math.round((Number(number) * UNITS) / upem)));

async function fontOf(file, weight) {
  const ttf = await decompress(readFileSync(root(file)));
  const face = new hb.Face(new hb.Blob(ttf));
  const font = new hb.Font(face);
  font.setVariations([new hb.Variation("wght", weight)]);
  return { face, font };
}

/** The advance of a text as HarfBuzz shapes it (kerning included), in font units. */
function shapedWidth(font, text) {
  const buffer = new hb.Buffer();
  buffer.addText(text);
  buffer.guessSegmentProperties();
  hb.shape(font, buffer);
  return buffer.getGlyphPositions().reduce((sum, position) => sum + position.xAdvance, 0);
}

const table = { upem: UNITS, weights: {} };
for (const [weight, only] of Object.entries(WEIGHTS)) {
  const glyphs = {};
  const fonts = [];
  // Latin first: a letter both files have keeps Latin's.
  for (const file of ["modules/shared/src/fonts/inter-latin-wght-normal.woff2", "modules/shared/src/fonts/inter-latin-ext-wght-normal.woff2"]) {
    const { face, font } = await fontOf(file, Number(weight));
    const upem = face.upem;
    fonts.push({ font, upem });
    for (const code of face.collectUnicodes()) {
      const char = String.fromCodePoint(code);
      if (char in glyphs || code < 0x20 || (only && !only.has(char))) continue;
      const glyph = font.glyph(code);
      if (glyph === undefined) continue;
      glyphs[char] = [Math.round((font.glyphHAdvance(glyph) * UNITS) / upem), scaled(font.glyphToPath(glyph), upem)];
    }
  }
  const latin = fonts[0];
  const kern = {};
  for (const a of KERNED) {
    for (const b of KERNED) {
      if (!(a in glyphs) || !(b in glyphs)) continue;
      const gap = Math.round((shapedWidth(latin.font, a + b) * UNITS) / latin.upem - glyphs[a][0] - glyphs[b][0]);
      // A unit or two is rounding, not kerning.
      if (Math.abs(gap) > 2) kern[a + b] = gap;
    }
  }
  if (only) {
    // Numbers and times: Inter raises a colon between digits (its contextual alternates), as a browser draws "12:34".
    // That colon is the one kept, moved as the shaping moves it, with the kerning around it from the same shaping.
    const buffer = new hb.Buffer();
    buffer.addText("0:0");
    buffer.guessSegmentProperties();
    hb.shape(latin.font, buffer);
    const [, colon] = buffer.getGlyphInfos();
    const [first, between] = buffer.getGlyphPositions();
    const lift = (between.yOffset * UNITS) / latin.upem;
    const path = scaled(latin.font.glyphToPath(colon.codepoint), latin.upem).replace(/(-?\d+),(-?\d+)/g, (_m, x, y) => `${Number(x) + Math.round((between.xOffset * UNITS) / latin.upem)},${Math.round(Number(y) + lift)}`);
    glyphs[":"] = [Math.round((between.xAdvance * UNITS) / latin.upem), path];
    const digitGap = Math.round(((first.xAdvance - latin.font.glyphHAdvance(latin.font.glyph(48))) * UNITS) / latin.upem);
    for (const digit of "0123456789") {
      delete kern[`${digit}:`];
      delete kern[`:${digit}`];
      if (digitGap !== 0) kern[`${digit}:`] = digitGap;
    }
  }
  table.weights[weight] = { glyphs, kern };
}

const out = fileURLToPath(new URL("../src/main/stream-deck-glyphs.json", import.meta.url));
writeFileSync(out, `${JSON.stringify(table)}\n`);
const counts = Object.keys(WEIGHTS).map((weight) => `${weight}: ${Object.keys(table.weights[weight].glyphs).length} letters, ${Object.keys(table.weights[weight].kern).length} pairs`);
console.log(`upem ${table.upem}; ${counts.join("; ")}; ${Math.round(readFileSync(out).length / 1024)} KB`);
