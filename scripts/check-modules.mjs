// `node scripts/check-modules.mjs`: the module-rules check lives in @tavora/pack now (packages/pack/rules, run as
// `tavora-pack check` or `pnpm check:modules`). Kept here for checkouts of tavora-modules that load this path.
import { fileURLToPath } from "node:url";
import { main } from "../packages/pack/rules/check-modules.mjs";

export * from "../packages/pack/rules/check-modules.mjs";

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
