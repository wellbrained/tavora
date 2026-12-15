// Makes src/main/stream-deck-art.ts: the drawings on Stream Deck key pictures, taken from where the app has them: the
// flame from brand/logo and the Lucide icons of @lucide/vue (the app's own icon set).
//
//   node apps/desktop/scripts/stream-deck-art.mjs
//
// The main process can't import SVG files or Lucide's icon files, so they are written out as data once. A test
// (stream-deck-art.test.ts) makes the file again and fails when it differs, so it never drifts from its sources.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = (file) => fileURLToPath(new URL(`../../../${file}`, import.meta.url));

/** The Lucide icons keys use: Tavora's own actions, and the line icons of the built-in modules (renderer ModuleIcon.vue). */
export const ICON_NAMES = [
  "layers",
  "picture-in-picture-2",
  "eye",
  "eye-off",
  "timer",
  "hash",
  "refresh-cw",
  "folder",
  "puzzle",
  "gauge",
  "globe",
  "calculator",
  "notebook-pen",
  "file-text",
  "activity",
  "list-todo",
  "pen-tool",
];

/** The text of stream-deck-art.ts. */
export async function makeArt() {
  const lucideEntry = createRequire(root("apps/desktop/package.json")).resolve("@lucide/vue");
  const icons = `${lucideEntry.slice(0, lucideEntry.lastIndexOf("dist") + 4)}/esm/icons`;
  const nodes = {};
  for (const name of ICON_NAMES) {
    const { __iconData } = await import(pathToFileURL(`${icons}/${name}.mjs`).href);
    // The drawing only: Lucide's `key` attributes are for Vue.
    nodes[name] = __iconData.node.map(([tag, attributes]) => [tag, Object.fromEntries(Object.entries(attributes).filter(([key]) => key !== "key"))]);
  }
  const flame = readFileSync(root("brand/logo/tavora-flame.svg"), "utf8");
  const viewBox = /viewBox="([^"]+)"/.exec(flame)[1];
  const body = flame.slice(flame.indexOf(">") + 1, flame.lastIndexOf("</svg>")).replace(/<title>.*?<\/title>/s, "").trim();
  return `// Made by scripts/stream-deck-art.mjs from brand/logo/tavora-flame.svg and @lucide/vue (ISC). Don't edit by hand.
export const FLAME = { viewBox: ${JSON.stringify(viewBox)}, body: ${JSON.stringify(body)} };

export type IconNode = [tag: string, attributes: Record<string, string>][];

export const ICONS: Record<string, IconNode> = ${JSON.stringify(nodes)};
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = fileURLToPath(new URL("../src/main/stream-deck-art.ts", import.meta.url));
  writeFileSync(out, await makeArt());
  console.log(`Wrote ${out}`);
}
