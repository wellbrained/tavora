// Makes the plugin's pictures from Tavora's own (approved by Nik from the previews, 2026-12-15):
// - src/pictures.generated.ts: what a key shows while Tavora can't draw it (closed, turn on, update), English and
//   German, drawn by Tavora's key painter (apps/desktop/src/main/stream-deck-picture.ts), so they match its live keys;
// - static/imgs: the action icons and the plugin's category icon (the flame in white, as Elgato asks), and the pictures
//   a key has before anything draws it;
// - with --png, static/imgs/plugin/icon.png and icon@2x.png (256 and 512 px, Elgato wants PNG there) and the ready-made
//   profiles' folder key (art/folder-clock.png), drawn by Edge or Chrome through playwright-core (from packages/sdk), as
//   the docs' key pack is;
// - then the ready-made profiles (make-profiles.mjs), which hold that folder key.
//
//   node packages/stream-deck-plugin/scripts/make-art.mjs [--png]
//
// Run it again when the look changes and commit the results; a test checks the generated file is current.
import { build } from "esbuild";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { writeProfiles } from "./make-profiles.mjs";

const here = (file) => fileURLToPath(new URL(`../${file}`, import.meta.url));
const repo = (file) => fileURLToPath(new URL(`../../../${file}`, import.meta.url));

/** Tavora's painter, bundled for Node (it is TypeScript with a JSON table). */
async function painter() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "tavora-deck-art-"));
  const entry = path.join(dir, "entry.ts");
  writeFileSync(
    entry,
    `export { drawKey } from ${JSON.stringify(repo("apps/desktop/src/main/stream-deck-picture.ts"))};\nexport { loadGlyphs } from ${JSON.stringify(repo("apps/desktop/src/main/stream-deck-text.ts"))};\n`,
  );
  const out = path.join(dir, "painter.mjs");
  await build({ entryPoints: [entry], outfile: out, bundle: true, platform: "node", format: "esm", logLevel: "warning", conditions: ["source"] });
  const module = await import(pathToFileURL(out).href);
  await module.loadGlyphs();
  return { ...module, done: () => rmSync(dir, { recursive: true, force: true }) };
}

/** What a key shows while Tavora can't draw it, by language. */
export const OFFLINE_LOOKS = {
  en: {
    closed: { glyph: { flame: true }, dim: true },
    "turn-on": { glyph: { flame: true }, dim: true, label: ["Turn on", "in Tavora"] },
    "update-tavora": { glyph: { icon: "refresh-cw" }, label: ["Update", "Tavora"] },
    "update-plugin": { glyph: { icon: "refresh-cw" }, label: ["Update", "plugin"] },
  },
  de: {
    closed: { glyph: { flame: true }, dim: true },
    "turn-on": { glyph: { flame: true }, dim: true, label: ["In Tavora", "einschalten"] },
    "update-tavora": { glyph: { icon: "refresh-cw" }, label: ["Tavora", "aktualisieren"] },
    "update-plugin": { glyph: { icon: "refresh-cw" }, label: ["Plugin", "aktualisieren"] },
  },
};

/** The Clock & Counter folder key of the ready-made profiles (the module's name, so the same in every language). */
export const FOLDER_LOOK = { glyph: { icon: "timer" }, badge: "folder", label: ["Clock &", "Counter"] };

/** The flame's outline in one colour: the two flames' outer shapes, for Elgato's white icons. */
function whiteFlame() {
  const flame = readFileSync(repo("brand/logo/tavora-flame.svg"), "utf8");
  const viewBox = /viewBox="([^"]+)"/.exec(flame)[1];
  const outlines = [...flame.matchAll(/<path id="flame-[12]-outline" d="([^"]+)"/g)].map((match) => match[1]);
  return { viewBox, outlines };
}

/** The text of src/pictures.generated.ts and the SVG files of static/imgs, by path. */
export async function makeArt() {
  const { drawKey, done } = await painter();
  try {
    const offline = Object.fromEntries(Object.entries(OFFLINE_LOOKS).map(([language, looks]) => [language, Object.fromEntries(Object.entries(looks).map(([face, look]) => [face, drawKey(look)]))]));
    const generated = `// Made by scripts/make-art.mjs with Tavora's key painter. Don't edit by hand.
import type { OfflineFace } from "./controller";

export const OFFLINE: Record<"en" | "de", Record<OfflineFace, string>> = ${JSON.stringify(offline)};
`;
    const { viewBox, outlines } = whiteFlame();
    const icon = (extra = "") =>
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="40" height="40">${extra}${outlines.map((d) => `<path d="${d}" fill="#FFFFFF" fill-rule="evenodd"/>`).join("")}</svg>\n`;
    const [x, y, size] = viewBox.split(" ").map(Number);
    // The Tavora key: the flame inside a key's outline, so it reads as "a key" next to Open Tavora's bare flame.
    const keyOutline = `<rect x="${x + 8}" y="${y + 8}" width="${size - 16}" height="${size - 16}" rx="${size / 6}" fill="none" stroke="#FFFFFF" stroke-width="${size / 18}"/>`;
    const keyIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="40" height="40">${keyOutline}<g transform="translate(${x + size * 0.2} ${y + size * 0.2}) scale(0.6) translate(${-x} ${-y})">${outlines.map((d) => `<path d="${d}" fill="#FFFFFF" fill-rule="evenodd"/>`).join("")}</g></svg>\n`;
    const files = {
      "src/pictures.generated.ts": generated,
      "static/imgs/actions/key.svg": keyIcon,
      "static/imgs/actions/open.svg": icon(),
      "static/imgs/plugin/category.svg": icon().replace('width="40" height="40"', 'width="28" height="28"'),
      // Before anything draws them: the dim flame, which says nothing until Tavora or the plugin does.
      "static/imgs/actions/key-state.svg": `${drawKey({ glyph: { flame: true }, dim: true })}\n`,
      "static/imgs/actions/open-state.svg": `${drawKey({ glyph: { flame: true } })}\n`,
    };
    return { files, drawKey };
  } finally {
    done();
  }
}

/** The plugin's icon: the flame on Tavora's dark key face, square with round corners, 256 px and twice that. */
async function writeIcons(drawKey) {
  const { chromium } = createRequire(repo("packages/sdk/package.json"))("playwright-core");
  const browser = await chromium.launch({ channel: "msedge" }).catch(() => chromium.launch({ channel: "chrome" }));
  try {
    const svg = drawKey({ glyph: { flame: true } }).replace('width="144" height="144"', 'width="256" height="256"');
    // The ready-made profiles' folder key (Stream Deck's own folder action, so a picture of its own, 144 px).
    for (const [file, picture, size, scale] of [
      ["static/imgs/plugin/icon.png", svg, 256, 1],
      ["static/imgs/plugin/icon@2x.png", svg, 256, 2],
      ["art/folder-clock.png", drawKey(FOLDER_LOOK), 144, 1],
    ]) {
      const page = await browser.newPage({ deviceScaleFactor: scale, viewport: { width: size, height: size } });
      await page.setContent(`<!doctype html><body style="margin:0;background:transparent">${picture}</body>`);
      mkdirSync(path.dirname(here(file)), { recursive: true });
      writeFileSync(here(file), await page.locator("body > svg").screenshot({ omitBackground: true }));
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { files, drawKey } = await makeArt();
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(here(file)), { recursive: true });
    writeFileSync(here(file), text);
  }
  if (process.argv.includes("--png")) await writeIcons(drawKey);
  // The ready-made profiles hold the folder key's picture: made again after it.
  const profiles = writeProfiles();
  console.log(`Wrote ${Object.keys(files).length} files${process.argv.includes("--png") ? ", the plugin icons" : ""} and ${profiles} profiles.`);
}
