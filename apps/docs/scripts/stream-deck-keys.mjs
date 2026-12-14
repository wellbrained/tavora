// Builds the Stream Deck key pack: public/downloads/tavora-stream-deck-keys.zip and public/stream-deck-keys.png.
//
//   node apps/docs/scripts/stream-deck-keys.mjs [--browser <path to msedge.exe or chrome.exe>]
//
// The pictures are drawn from what the app uses: the lucide icons of apps/desktop, the Tavora theme colours
// (docs/design/style-guide.md), Inter from modules/shared and the flame from brand/logo. A browser (Edge or Chrome)
// draws the PNGs; playwright-core comes from packages/sdk. Run it again when the pack changes and commit the results.
// Nothing here runs in the docs build.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL, fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const root = (path) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));
const docs = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

// ── Look: the Keycap look in Tavora's own colours ────────────────────
const COLOUR = { rail: "#100e0d", border: "#35302b", foreground: "#f2ece0", muted: "#9a958c", gold: "#e0a243" };
const STROKE = 1.75;

/** `label` is [English, German]; `led` marks one of a pair: "on" is lit, "off" is dim. */
const KEYS = [
  { id: "tavora", glyph: "flame", label: null, name: "Tavora" },
  { id: "overlays", glyph: "layers", label: ["Overlays", "Overlays"], name: "Start or stop overlays" },
  { id: "in-game", glyph: "picture-in-picture-2", label: ["In game", "Im Spiel"], name: "Tavora over game" },
  { id: "overlay", glyph: "eye", label: ["Overlay", "Overlay"], name: "Show or hide one overlay" },
  { id: "overlays-on", glyph: "layers", label: ["On", "An"], led: "on", name: "Overlays on" },
  { id: "overlays-off", glyph: "layers", label: ["Off", "Aus"], led: "off", dim: true, name: "Overlays off" },
  { id: "overlay-show", glyph: "eye", label: ["Show", "Zeigen"], led: "on", name: "Overlay shown" },
  { id: "overlay-hide", glyph: "eye-off", label: ["Hide", "Verbergen"], led: "off", dim: true, name: "Overlay hidden" },
  { id: "count-up", glyph: "plus", label: ["Count up", "Hochzählen"], name: "Counter up" },
  { id: "count-down", glyph: "minus", label: ["Count down", "Runterzählen"], name: "Counter down" },
  { id: "count-reset", glyph: "rotate-ccw", badge: "hash", label: ["Reset", "Zurücksetzen"], name: "Counter reset" },
  { id: "clock", glyph: "timer", label: ["Start/pause", "Start/Pause"], name: "Clock start or pause" },
  { id: "clock-start", glyph: "play", label: ["Start", "Start"], name: "Clock start" },
  { id: "clock-pause", glyph: "pause", label: ["Pause", "Pause"], dim: true, name: "Clock pause" },
  { id: "clock-reset", glyph: "rotate-ccw", badge: "timer", label: ["Reset", "Zurücksetzen"], name: "Clock reset" },
  { id: "clock-lap", glyph: "flag", label: ["Lap", "Runde"], name: "Lap" },
];

/** The three label sets of the pack: folder, language index (-1 = no words). */
const SETS = [
  { folder: "english", lang: 0 },
  { folder: "deutsch", lang: 1 },
  { folder: "symbols", lang: -1 },
];

// ── Sources ──────────────────────────────────────────────────────────
// Lucide comes from the desktop app (docs has no icon package of its own).
const lucideEntry = createRequire(root("apps/desktop/package.json")).resolve("@lucide/vue");
const lucideIcons = `${lucideEntry.slice(0, lucideEntry.lastIndexOf("dist") + 4)}/esm/icons`;

async function iconNodes(name) {
  const { __iconData } = await import(pathToFileURL(`${lucideIcons}/${name}.mjs`).href);
  return __iconData.node;
}
const attributes = (attrs) => Object.entries(attrs).filter(([key]) => key !== "key").map(([key, value]) => `${key}="${value}"`).join(" ");
const drawn = (nodes) => nodes.map(([tag, attrs]) => `<${tag} ${attributes(attrs)}/>`).join("");

const flame = readFileSync(root("brand/logo/tavora-flame.svg"), "utf8");
const flameBody = flame.slice(flame.indexOf(">") + 1, flame.lastIndexOf("</svg>")).replace(/<title>.*?<\/title>/, "");
const flameViewBox = /viewBox="([^"]+)"/.exec(flame)[1];
const inter = readFileSync(root("modules/shared/src/fonts/inter-latin-wght-normal.woff2")).toString("base64");

// ── One key as SVG (144 × 144) ───────────────────────────────────────
async function keySvg(key, lang, fontSizes) {
  const prefix = `k-${key.id}`;
  const label = lang >= 0 ? key.label?.[lang] : null;
  const colour = key.dim ? COLOUR.muted : COLOUR.gold;
  const isFlame = key.glyph === "flame";
  const size = isFlame ? (label ? 70 : 92) : label ? 62 : 80;
  const x = 72 - size / 2;
  const y = label ? 22 + (64 - size) / 2 : 72 - size / 2;
  const glyph = isFlame
    ? `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="${flameViewBox}">${flameBody
        .replace(/id="([^"]+)"/g, `id="${prefix}-$1"`)
        .replace(/url\(#([^)]+)\)/g, `url(#${prefix}-$1)`)}</svg>`
    : `<g transform="translate(${x} ${y}) scale(${size / 24})" fill="none" stroke="${colour}" stroke-width="${STROKE}" stroke-linecap="round" stroke-linejoin="round">${drawn(await iconNodes(key.glyph))}</g>`;
  const badge = key.badge
    ? `<g transform="translate(16 15) scale(${22 / 24})" fill="none" stroke="${COLOUR.muted}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${drawn(await iconNodes(key.badge))}</g>`
    : "";
  const led = key.led === "on"
    ? `<circle cx="120" cy="24" r="8" fill="${COLOUR.gold}" opacity=".28"/><circle cx="120" cy="24" r="5" fill="${COLOUR.gold}"/>`
    : key.led === "off"
      ? `<circle cx="120" cy="24" r="5" fill="none" stroke="${COLOUR.muted}" stroke-width="2"/>`
      : "";
  const text = label
    ? `<text x="72" y="120" text-anchor="middle" font-family="Inter, 'Segoe UI', Arial, sans-serif" font-weight="600" font-size="${fontSizes.get(label)}" fill="${key.dim ? COLOUR.muted : COLOUR.foreground}">${label}</text>`
    : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 144 144" width="144" height="144" role="img" aria-label="${key.name}"><title>${key.name}</title>
<defs><linearGradient id="${prefix}-face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b2622"/><stop offset="1" stop-color="#1c1815"/></linearGradient></defs>
<rect width="144" height="144" fill="${COLOUR.rail}"/>
<rect x="6" y="8" width="132" height="132" rx="4" fill="#000" opacity=".5"/>
<rect x="6" y="6" width="132" height="132" rx="4" fill="url(#${prefix}-face)" stroke="${COLOUR.border}"/>
<rect x="7" y="7" width="130" height="1" fill="#fff" opacity=".1"/>
<rect x="7" y="136" width="130" height="1" fill="#000" opacity=".35"/>
${glyph}${badge}${led}${text}
</svg>
`;
}

// ── Browser: measures the words, draws the PNGs ──────────────────────
function browserOptions() {
  const flag = process.argv.indexOf("--browser");
  if (flag > 0) return { executablePath: process.argv[flag + 1] };
  return { channel: "msedge" };
}

const { chromium } = createRequire(root("packages/sdk/package.json"))("playwright-core");
const browser = await chromium.launch(browserOptions()).catch(() => chromium.launch({ channel: "chrome" }));
const page = await browser.newPage();
const shell = (body) => `<!doctype html><style>@font-face{font-family:Inter;src:url(data:font/woff2;base64,${inter}) format("woff2");font-weight:100 900}body{margin:0;background:${COLOUR.rail}}svg{display:block}</style>${body}`;

// Words get the largest size up to 21 that fits 112 of the 144 units.
const words = [...new Set(KEYS.flatMap((key) => key.label ?? []))];
await page.setContent(shell(""));
await page.evaluate(() => document.fonts.load("600 21px Inter"));
const fontSizes = new Map(
  await page.evaluate((list) => {
    const probe = document.createElement("canvas").getContext("2d");
    return list.map((word) => {
      let size = 21;
      for (; size > 15; size -= 0.5) {
        probe.font = `600 ${size}px Inter`;
        if (probe.measureText(word).width <= 112) break;
      }
      return [word, size];
    });
  }, words),
);

const files = []; // { path, data }
async function png(svg, size) {
  await page.setContent(shell(svg.replace('width="144" height="144"', `width="${size}" height="${size}"`)));
  await page.evaluate(() => document.fonts.ready);
  return page.locator("svg[aria-label]").screenshot({ omitBackground: false });
}

for (const set of SETS) {
  for (const key of KEYS) {
    const svg = await keySvg(key, set.lang, fontSizes);
    files.push({ path: `${set.folder}/svg/${key.id}.svg`, data: Buffer.from(svg) });
    files.push({ path: `${set.folder}/144/${key.id}.png`, data: await png(svg, 144) });
    files.push({ path: `${set.folder}/72/${key.id}.png`, data: await png(svg, 72) });
  }
}

// One picture of the English set for the guide: 8 keys a row, as on a Stream Deck page.
const overview = (await Promise.all(KEYS.map((key) => keySvg(key, 0, fontSizes)))).map((svg) => `<div>${svg}</div>`).join("");
await page.setViewportSize({ width: 8 * 144 + 7 * 12, height: 2 * 144 + 12 });
await page.setContent(shell(`<div style="display:grid;grid-template-columns:repeat(8,144px);gap:12px;width:max-content">${overview}</div>`));
await page.evaluate(() => document.fonts.ready);
const overviewPng = await page.locator("div").first().screenshot();
await browser.close();

// ── Zip (deterministic: fixed times, sorted names) ───────────────────
const readme = `Tavora keys for Stream Deck
===========================

Pictures for Stream Deck keys that send Tavora's hotkeys. Guide: https://docs.mytavora.app/guide/stream-deck

english/   words in English
deutsch/   Wörter auf Deutsch
symbols/   no words, to write your own title in Stream Deck

In each: 144/ (PNG, 144 x 144), 72/ (PNG, 72 x 72) and svg/ (to edit; the words use the Inter font).
Use 144 unless you have a reason not to; Stream Deck scales it down.

Single keys: overlays, in-game, overlay, count-up, count-down, count-reset, clock, clock-reset, clock-lap, tavora.
Pairs for a two-state key: overlays-on / overlays-off, overlay-show / overlay-hide, clock-start / clock-pause.
A pair's two pictures send the same key and Stream Deck flips the picture itself, so it can drift from what Tavora shows.

Der Tavora-Name und das Logo fallen nicht unter die MIT-Lizenz. / The Tavora name and logo are not covered by the MIT licence.
Inter is under the SIL Open Font License. Icons are from Lucide (ISC licence).
`;
files.unshift({ path: "README.txt", data: Buffer.from(readme) });
files.sort((a, b) => (a.path < b.path ? -1 : 1));

function zip(entries, folder) {
  const parts = [];
  const central = [];
  let offset = 0;
  const DOS_TIME = 0;
  const DOS_DATE = (2026 - 1980) << 9 | 1 << 5 | 1; // 2026-01-01
  for (const { path, data } of entries) {
    const name = Buffer.from(`${folder}/${path}`);
    const packed = path.endsWith(".png") ? data : deflateRawSync(data, { level: 9 });
    const method = packed === data ? 0 : 8;
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt16LE(DOS_TIME, 12);
    entry.writeUInt16LE(DOS_DATE, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}

mkdirSync(docs("public/downloads"), { recursive: true });
writeFileSync(docs("public/downloads/tavora-stream-deck-keys.zip"), zip(files, "tavora-stream-deck-keys"));
writeFileSync(docs("public/stream-deck-keys.png"), overviewPng);
console.log(`${files.length} files in the zip, overview ${overviewPng.length} bytes`);
