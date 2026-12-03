#!/usr/bin/env node
// For publishing from CI. Developers publish from Tavora itself (Settings > Developer > Your modules), which packs,
// signs and uploads with one button; this command signs with a key file exported from Tavora.
// tavora-pack <module folder> --key <key file> [--out <file.zip>]
//   Packs a built module into a zip signed with your publisher key.
// tavora-pack link <code> --key <key file>
//   Links a key file to your Tavora account with a code from Tavora, so users see your developer
//   name. Keys Tavora keeps are linked by Tavora. Only the key's public half leaves this PC.
// tavora-pack publish <file.zip> --key <key file>
//   Publishes a zip packed with your key to Tavora's module catalog. TAVORA_PUBLISH_TOKEN holds a publish
//   token from Tavora. The key must be linked; its first module id prefix is yours from then on.
// tavora-pack key <file>
//   Makes a new Ed25519 publisher key in a file that must not exist yet, and prints its fingerprint.
//   For keys that sign outside Tavora (such as Tavora's own); keep the file safe and never commit it.
// tavora-pack withdraw <file.zip | sha256>
//   Takes back a version that is waiting for review (TAVORA_PUBLISH_TOKEN). No key needed.
// tavora-pack pull <file.zip | sha256> --key <key file> [--reason <text>]
//   Takes a listed version off the catalog for good, so players get the version before it (TAVORA_PUBLISH_TOKEN, and the
//   module's key signs the pull). The reason shows on the module's page. The fix ships as a higher version.
// tavora-pack check [folder…] [--update-baseline] [--all] [--summary] [--json]
//   Checks the module in this folder (or the ones named) against Tavora's module rules and its English texts against
//   its German ones. Fails on anything new, for CI; known breaks go in module-rules-baseline.json (check.ts).
// A module folder named like a command (`link`) is packed when it is the only argument; `./link` always is.
// Installed from npm as @tavora/pack; in Tavora's own repository: pnpm tavora-pack ...
import { BUILT_IN_FILE_RULES, fileRulesGaps } from "@tavora/module-schema";
import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { rulesWarning, runCheck } from "./check.ts";
import { commandOf } from "./command.ts";
import { createKeyFile, loadExistingKey } from "./keys.ts";
import { DEFAULT_API_URL, LinkError, linkKey } from "./link.ts";
import { packModule, PackError } from "./pack.ts";
import { CATALOG_RULES_URL, catalogWarning, PublishError, publishZip, pullVersion, withdrawVersion } from "./publish.ts";
import { fingerprint } from "./signature.ts";

const USAGE = [
  "usage: tavora-pack <module folder> --key <key file> [--out <file.zip>]",
  "       tavora-pack link <code> --key <key file>",
  "       tavora-pack key <new key file>",
  "       tavora-pack publish <file.zip> --key <key file>",
  "       tavora-pack withdraw <file.zip | sha256>",
  "       tavora-pack pull <file.zip | sha256> --key <key file> [--reason <text>]",
  "       tavora-pack check [folder…] [--update-baseline] [--all] [--summary] [--json]",
].join("\n");

/** The options only check takes, passed on to the rules check as they were written. */
const CHECK_FLAGS = ["update-baseline", "all", "summary", "json"] as const;

/** What the command says without --key: publishing lives in Tavora now. */
const NO_KEY = "Publish from Tavora: Settings > Developer > Your modules. For CI, export your key there and pass --key <file>.";

/** The key in the file --key names. */
async function keyFrom(file: string, fail: (message: string) => Error) {
  const { key } = await loadExistingKey(path.resolve(file)).catch((error: unknown) => {
    throw fail((error as Error).message);
  });
  return key;
}

async function main(): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      allowPositionals: true,
      // --api points link and publish at another copy of Tavora's service, for testing.
      options: {
        out: { type: "string" },
        key: { type: "string" },
        api: { type: "string" },
        reason: { type: "string" },
        help: { type: "boolean", short: "h" },
        "update-baseline": { type: "boolean" },
        all: { type: "boolean" },
        summary: { type: "boolean" },
        json: { type: "boolean" },
      },
    });
  } catch (error) {
    console.error(`${(error as Error).message}\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  const asked = commandOf(positionals, (name) => statSync(path.resolve(name), { throwIfNoEntry: false })?.isDirectory() === true);
  const checkFlags = CHECK_FLAGS.filter((flag) => values[flag]).map((flag) => `--${flag}`);
  if (asked === "check") {
    if (values.help || values.out || values.key || values.api || values.reason !== undefined) {
      console.error(USAGE);
      return values.help ? 0 : 2;
    }
    return runCheck([...positionals.slice(1), ...checkFlags]);
  }
  if (checkFlags.length) {
    console.error(USAGE);
    return 2;
  }
  const linking = asked === "link";
  const publishing = asked === "publish";
  const withdrawing = asked === "withdraw";
  const pulling = asked === "pull";
  const making = asked === "key";
  const command = asked !== null;
  if (values.help || positionals.length !== (command ? 2 : 1) || (command && values.out) || (!command && values.api) || (!pulling && values.reason !== undefined)) {
    console.error(USAGE);
    return values.help ? 0 : 2;
  }
  if (making) {
    if (values.key || values.api) {
      console.error(USAGE);
      return 2;
    }
    const file = path.resolve(positionals[1]!);
    const { key } = await createKeyFile(file).catch((error: unknown) => {
      throw new PackError((error as Error).message);
    });
    console.log(`Made a new publisher key in ${file}. Keep it safe and never commit it.`);
    console.log(`Fingerprint ${fingerprint(key)}`);
    return 0;
  }
  // The zip's SHA-256, from the hash itself or the zip file.
  const hashOf = async (target: string) =>
    /^[0-9a-f]{64}$/i.test(target)
      ? target.toLowerCase()
      : createHash("sha256")
          .update(
            await readFile(path.resolve(target)).catch(() => {
              throw new PublishError(`Cannot read ${path.resolve(target)}.`);
            }),
          )
          .digest("hex");
  if (withdrawing) {
    const sha256 = await hashOf(positionals[1]!);
    const withdrawn = await withdrawVersion({ token: process.env.TAVORA_PUBLISH_TOKEN?.trim() || undefined, sha256, apiUrl: values.api ?? DEFAULT_API_URL });
    console.log(`Withdrawn: ${withdrawn.id} ${withdrawn.version} is not waiting for review any more.`);
    return 0;
  }
  if (!values.key) {
    console.error(pulling ? "tavora-pack: Pulling needs the module's publisher key to sign it: --key <key file>." : `tavora-pack: ${NO_KEY}`);
    return 2;
  }

  if (linking) {
    const key = await keyFrom(values.key, (message) => new LinkError(message));
    const linked = await linkKey({ key, code: positionals[1]!, apiUrl: values.api ?? DEFAULT_API_URL });
    console.log(`Linked publisher key ${linked.fingerprint} to your Tavora account.`);
    console.log(linked.name ? `Users now see your modules as "by ${linked.name}".` : "Choose a developer name in Tavora so users see it.");
    return 0;
  }

  if (pulling) {
    const sha256 = await hashOf(positionals[1]!);
    const key = await keyFrom(values.key, (message) => new PublishError(message));
    const pulled = await pullVersion({ key, token: process.env.TAVORA_PUBLISH_TOKEN?.trim() || undefined, sha256, reason: values.reason, apiUrl: values.api ?? DEFAULT_API_URL });
    console.log(`Pulled: ${pulled.id} ${pulled.version} is no longer handed out. Players get ${pulled.current} from the catalog now.`);
    console.log("Players who installed it keep it until your next update. Publish the fix as a higher version.");
    return 0;
  }

  if (publishing) {
    const zipFile = path.resolve(positionals[1]!);
    const zip = await readFile(zipFile).catch(() => {
      throw new PublishError(`Cannot read ${zipFile}.`);
    });
    const key = await keyFrom(values.key, (message) => new PublishError(message));
    const token = process.env.TAVORA_PUBLISH_TOKEN?.trim() || undefined;
    const published = await publishZip({ key, zip, token, apiUrl: values.api ?? DEFAULT_API_URL });
    if (published.status === "waiting") {
      // Not an error: the upload is safe and complete, but not listed until a person at Tavora has looked at it.
      console.log(`Waiting for review: ${published.id} ${published.version} is uploaded, but users can't see it yet.`);
      console.log("A person at Tavora looks at it first. Why:");
      for (const reason of published.reasons) console.log(`  - ${reason.text}`);
      console.log("You'll get an email when it's decided. Nothing else to do.");
      console.log(`Zip sha256 ${published.sha256}. To take it back: tavora-pack withdraw ${published.sha256}`);
    } else {
      console.log(`Published ${published.id} ${published.version} to Tavora's module catalog.`);
      console.log(`Users find it under Browse in the module library. Zip sha256 ${published.sha256}`);
    }
    console.log(`What's not allowed in the catalog: ${CATALOG_RULES_URL}`);
    return 0;
  }

  const key = await keyFrom(values.key, (message) => new PackError(message));
  const dir = path.resolve(positionals[0]!);
  // Where the zip goes is needed first: an earlier copy of it in the module folder must not be packed into the new one.
  const { manifest, zip } = await packModule(dir, key, { keyFile: values.key, ...(values.out === undefined ? {} : { outFile: path.resolve(values.out) }) });
  const out = path.resolve(values.out ?? `${manifest.id}-${manifest.version}.zip`);
  await writeFile(out, zip);
  console.log(`Packed ${manifest.name} ${manifest.version} into ${out} (${zip.length} bytes)`);
  console.log(`Signed by publisher ${fingerprint(key)}`);
  // Only a warning: a zip made to install by hand may go past what the catalog takes.
  const warning = catalogWarning(zip);
  if (warning) console.warn(`Warning: the catalog won't take this zip: ${warning}\nIt installs by hand as it is; fix this before you publish it.`);
  // Which file types modules may save or have organized is Tavora's file rules, signed in the catalog: only a note here.
  const gaps = fileRulesGaps(manifest, BUILT_IN_FILE_RULES);
  if (gaps.length > 0) {
    console.warn(`Note: ${gaps.map((type) => `.${type}`).join(", ")} ${gaps.length === 1 ? "isn't" : "aren't"} on the file types Tavora saves and organizes yet.`);
    console.warn("The catalog and users' Tavora take this module only once Tavora's signed file rules allow them. From a development folder it can save them now; organizing a new type needs its rule first. Ask Tavora to add them.");
  }
  // Only a note too: the rules are how Tavora's own modules look and behave, the catalog doesn't enforce them.
  const rulesNote = await rulesWarning(dir);
  if (rulesNote) console.warn(rulesNote);
  return 0;
}

main().then(
  (code) => (process.exitCode = code),
  (error: unknown) => {
    console.error(error instanceof PackError || error instanceof LinkError || error instanceof PublishError ? `tavora-pack: ${error.message}` : error);
    process.exitCode = 1;
  },
);
