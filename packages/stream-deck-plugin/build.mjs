// Builds the plugin folder Elgato's app loads: dist/app.mytavora.tavora.sdPlugin with the bundled code (bin/plugin.js),
// the manifest (its Version from package.json, as Elgato's four parts), the texts, the property inspector and pictures.
//
//   node build.mjs [--dev] [--out <folder>]
//     --dev: a development build, which looks for a development Tavora's data folder
//     --out: where the .sdPlugin folder goes (tests build into a folder of their own)
//
// `streamdeck link dist/app.mytavora.tavora.sdPlugin` loads it into Elgato's app while developing.
import { build } from "esbuild";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const development = process.argv.includes("--dev");
const { version } = JSON.parse(readFileSync(here("package.json"), "utf8"));
const outAt = process.argv.indexOf("--out");
const out = outAt > 0 ? `${process.argv[outAt + 1]}/app.mytavora.tavora.sdPlugin` : here("dist/app.mytavora.tavora.sdPlugin");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(here("static"), out, { recursive: true });
if (existsSync(here("imgs"))) cpSync(here("imgs"), `${out}/imgs`, { recursive: true });

const manifest = JSON.parse(readFileSync(here("static/manifest.json"), "utf8"));
manifest.Version = `${version}.0`;
writeFileSync(`${out}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);

await build({
  entryPoints: [here("src/plugin.ts")],
  outfile: `${out}/bin/plugin.js`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: development ? "linked" : false,
  minify: !development,
  legalComments: "eof",
  // ws (in Elgato's SDK) asks for Node's own modules with require(), which an ES module doesn't have.
  banner: { js: 'import { createRequire as __tavoraRequire } from "node:module"; const require = __tavoraRequire(import.meta.url);' },
  define: { PLUGIN_VERSION: JSON.stringify(manifest.Version), DEVELOPMENT: String(development) },
  logLevel: "warning",
});
// Elgato's app starts bin/plugin.js as a module.
writeFileSync(`${out}/bin/package.json`, `${JSON.stringify({ type: "module" })}\n`);
console.log(`Built ${manifest.Version}${development ? " (development)" : ""} into ${out}`);
