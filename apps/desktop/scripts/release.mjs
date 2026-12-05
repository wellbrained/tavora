// `pnpm release`: publishes the Windows app's current version (patch or minor) to updates.mytavora.app.
// Run on the maintainer's PC from a clean, up-to-date main.
//
//   pnpm release              checks, has GitHub build and test it, verifies the files, uploads, tags,
//                             pushes the tag and creates the GitHub release
//   pnpm release --dry-run    the same up to and including the download check, then stops before the upload
//   pnpm release --skip-e2e   the Release build leaves out the e2e suite (only for a retry after it passed)
//   pnpm release --skip-ci-check  doesn't wait for main's Checks run (the Release build runs the same tests)
//
// Before 1.0 the by-hand checks are listed with what already covers them, not asked (asksHandChecks).
//
// The split release (decided 2026-10-30/31): GitHub Actions builds and tests with no secrets
// (.github/workflows/release-build.yml); this PC checks the files against CI's SHA-256 and GitHub's build
// attestation, then uploads them with the restricted tavora-updates key (deploy/README.md). On the server tavora-receive puts the
// installer and its blockmap first and latest.yml last, so a manifest never points at a file that is not
// there yet, and refuses a version that is not newer than the live one.
//
// Signed updates (CoreHub #476): after those checks, this PC signs the version, the installer's name and its SHA-512
// with the update key (TAVORA_UPDATE_KEY, a file made by `pnpm tavora-update-key key`) into latest.yml. The app installs
// an update only with that signature by one of the keys pinned in src/main/update-keys.ts, so a release stops before
// anything is built while the app pins no real keys or the key here is not one of them. --dry-run needs no key.
// A second line (tavoraSignature2) also signs the channel, the platform and an issue time and expiry 30 days apart,
// so an app can tell a fresh feed from one held back; `pnpm release:refresh` signs it again when no release came out.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createInterface } from "node:readline/promises";
import { AFTER_RELEASE, CHECKLIST, asksHandChecks, checkCi, checkDownload, checkInstalled, checkRelease, clockProblem, failedJobsHint, findDispatchedRun, issuedAfterLiveProblem, lastReleased, readCiHashes, releaseFiles, releaseNotes, releaseRunTitle, releaseTitle } from "./release-guards.mjs";
import { hello, localTar, publish } from "../../../scripts/deploy-client.mjs";
import { installedVersion } from "./installed-version.mjs";
import { holdLock, stopOnSignals } from "./release-lock.mjs";
import { checkPinChange, describeSigned, feedProblem, fetchLiveFeed, freshStatement, loadUpdateSigningKey, readLatestYml, releasePins, signLatestYml, sourceAtTag } from "./update-feed.mjs";
import { PINNED_UPDATE_KEYS } from "../src/main/update-keys.ts";
import { rawUpdatePublicKey, readPinnedUpdateKeys } from "../src/main/update-signature.ts";

/** The version of the Tavora installed for this user, or null. */
function readInstalledVersion() {
  return installedVersion(path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Tavora"));
}

const desktop = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const repo = path.dirname(path.dirname(desktop));
const releaseDir = path.join(desktop, "release");
const dryRun = process.argv.includes("--dry-run");
const skipE2e = process.argv.includes("--skip-e2e");
if (process.argv.includes("--allow-patch")) console.log("--allow-patch is no longer needed: patch versions are released like any other.");
const skipCi = process.argv.includes("--skip-ci-check");

// The upload key is checked before anything is built: TAVORA_DEPLOY_HOST and TAVORA_UPDATES_SSH_KEY.
if (!dryRun) {
  try {
    hello("updates");
  } catch (error) {
    console.error(`${error.message}\nNothing was built or published.`);
    process.exit(1);
  }
}
// So is the update key: the app pins two real keys, and TAVORA_UPDATE_KEY is one of them. A dry run only says what's missing.
const signing = loadUpdateSigningKey(process.env.TAVORA_UPDATE_KEY?.trim(), PINNED_UPDATE_KEYS);
if (signing.problem && !dryRun) {
  console.error(`Not releasing: ${signing.problem}\nNothing was built or published.`);
  process.exit(1);
}
// Without real pins the Release build refuses to build (update-key.mjs check), so a dry run would only wait for that.
if (!readPinnedUpdateKeys(PINNED_UPDATE_KEYS).ok) {
  console.error(`Dry run stopped: ${signing.problem}\nThe Release build refuses to build an app that pins no real update keys (deploy/README.md, "The update key").`);
  process.exit(1);
}
if (signing.problem) console.warn(`Dry run without signing: ${signing.problem}`);
else if (signing.which === "backup") console.warn("Signing with the BACKUP update key. Make a new backup key afterwards (deploy/README.md, \"The update key\").");
// Ctrl+C, a closed window or a kill anywhere: stop this run's Release build on GitHub (once there is one), then exit,
// which removes the lock.
let activeRun = null;
stopOnSignals(() => {
  if (activeRun) cancelRun(activeRun);
});

// While a real release runs, nothing may merge into main (CLAUDE.md > Versioning): RELEASE-RUNNING says so, and goes
// when this script ends, however it ends.
if (!dryRun) {
  const lockVersion = JSON.parse(readFileSync(path.join(desktop, "package.json"), "utf8")).version;
  // The releases folder sits next to the main checkout, which is the first path git lists, also from a worktree.
  const lock = holdLock(repo, lockVersion, spawnSync("git", ["worktree", "list", "--porcelain"], { cwd: repo, encoding: "utf8" }).stdout);
  if (lock.problem) {
    console.error(`${lock.problem}\nNothing was built or published.`);
    process.exit(1);
  }
  if (lock.replaced) console.log(`Took over the release lock of a run that is gone (${lock.replaced}).`);
  console.log(`Release lock: ${lock.file}`);
}

const feed = "https://updates.mytavora.app";
const REPO = "wellbrained/tavora";
function fail(message) {
  console.error(message);
  process.exit(1);
}
/** Stops a Release build this run no longer needs (best effort). */
function cancelRun(id) {
  if (!id) return;
  spawnSync("gh", ["run", "cancel", id, "--repo", REPO], { stdio: "ignore" });
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: repo, stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit", encoding: "utf8", shell: false, maxBuffer: 512 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (options.capture && result.stderr) console.error(result.stderr);
    throw new Error(`${command} ${args.join(" ")} failed (exit ${result.status}).`);
  }
  return options.capture ? result.stdout.trim() : "";
}
const git = (...args) => run("git", args, { capture: true });
const step = (text) => console.log(`\n== ${text}`);

const version = JSON.parse(readFileSync(path.join(desktop, "package.json"), "utf8")).version;
const notes = readFileSync(path.join(desktop, "src", "shared", "patch-notes.ts"), "utf8");
const noteVersions = [...notes.matchAll(/^\s*version: "(\d+\.\d+\.\d+)"/gm)].map((m) => m[1]);
const { PATCH_NOTES: patchNotes } = await import(pathToFileURL(path.join(desktop, "src", "shared", "patch-notes.ts")).href);

step(`Checking that ${version} can be released`);
git("fetch", "origin", "--tags", "--prune", "--quiet");
const problems = checkRelease(version, {
  branch: git("branch", "--show-current"),
  dirty: git("status", "--porcelain") !== "",
  ahead: Number(git("rev-list", "--count", "origin/main..HEAD")),
  behind: Number(git("rev-list", "--count", "HEAD..origin/main")),
  tags: git("tag", "--list", "v*").split(/\r?\n/).filter(Boolean),
  noteVersions,
  notes: patchNotes.find((entry) => entry.version === version)?.notes ?? [],
});
if (problems.length) {
  console.error(`\nNot releasing ${version}:`);
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}
console.log("Version, branch, tags and patch notes are in order.");

// Installed apps check this release against the keys their own build pins: those of the last release, not this checkout.
{
  const previousVersion = lastReleased(git("tag", "--list", "v*").split(/\r?\n/).filter(Boolean));
  let previous = null;
  if (previousVersion) {
    // A release from before signed updates has no update-keys.ts; one that has it must read as two keys.
    try {
      previous = releasePins(previousVersion, (file) => sourceAtTag(repo, previousVersion, file)).pins;
    } catch (error) {
      fail(`${error.message} Nothing was built or published.`);
    }
  }
  const signingPublic = signing.problem ? null : rawUpdatePublicKey(signing.key);
  const pins = checkPinChange(previous, PINNED_UPDATE_KEYS, signingPublic);
  if (pins.problems.length) {
    console.error(`\nNot releasing ${version}:`);
    for (const problem of pins.problems) console.error(`  - ${problem}`);
    process.exit(1);
  }
  if (pins.first) console.log(`No earlier release pins update keys${previousVersion ? ` (${previousVersion} is from before signed updates)` : ""}: this is the first that checks them.`);
  else if (pins.changed) {
    console.warn(`\nThe pinned update keys change in this release:\n  before  release ${previous.release}, backup ${previous.backup}\n  now     release ${PINNED_UPDATE_KEYS.release}, backup ${PINNED_UPDATE_KEYS.backup}`);
    if (!dryRun) {
      const ask = createInterface({ input: process.stdin, output: process.stdout });
      const answer = (await ask.question("Every app that installs this release will trust only the new pair. Did you make and keep the new key yourself? Type yes: ")).trim().toLowerCase();
      ask.close();
      if (answer !== "yes") fail("Not releasing: the key change was not confirmed. Nothing was built or published.");
    }
  } else console.log(`The update keys are the ones ${previousVersion} pins, and this release is signed with one of them.`);
}

// The commit that gets built, uploaded and tagged. If main moves meanwhile (another
// session pulls into this checkout), the tag must still name what was built.
const built = git("rev-parse", "HEAD");

if (skipCi) console.log("GitHub Checks not consulted on request.");
else {
  step("GitHub Checks for this commit");
  let runs;
  try {
    runs = JSON.parse(run("gh", ["run", "list", "--workflow", "Checks", "--branch", "main", "--limit", "20", "--json", "status,conclusion,headSha,createdAt"], { capture: true }));
  } catch (error) {
    console.error(`Could not ask GitHub (${error.message}). Fix gh, or use --skip-ci-check.`);
    process.exit(1);
  }
  const ci = checkCi(runs, built);
  if (ci.length) {
    for (const problem of ci) console.error(`  - ${problem}`);
    process.exit(1);
  }
  console.log("Checks passed on this commit.");
}

const { feed: feedFiles, all: allFiles } = releaseFiles(version);
const installer = feedFiles[0];

// CI builds and tests with no secrets (.github/workflows/release-build.yml); this PC only checks and uploads.
step("Release build on GitHub: tests, installer, install-and-start check");
// A new nonce in the run's name: the run with exactly this name is the one started here, with these inputs.
const title = releaseRunTitle(version, !skipE2e, randomBytes(8).toString("hex"));
const nonce = /\(([0-9a-f]+)\)$/.exec(title)[1];
run("gh", ["workflow", "run", "release-build.yml", "--repo", REPO, "--ref", "main", "-f", `version=${version}`, "-f", `e2e=${!skipE2e}`, "-f", `nonce=${nonce}`]);
let ciRun;
for (let attempt = 0; attempt < 30 && !ciRun; attempt++) {
  const runs = JSON.parse(run("gh", ["run", "list", "--repo", REPO, "--workflow", "release-build.yml", "--branch", "main", "--event", "workflow_dispatch", "--limit", "20", "--json", "databaseId,headSha,displayTitle,status,event"], { capture: true }));
  const found = findDispatchedRun(runs, title, built);
  if (found.problem) {
    cancelRun(String(found.run?.databaseId ?? ""));
    fail(found.problem);
  }
  if (found.run) ciRun = found.run;
  else await new Promise((resolve) => setTimeout(resolve, 4000));
}
if (!ciRun) fail(`GitHub did not list the Release build "${title}" within two minutes. Nothing was published; check the Actions tab.`);
const runId = String(ciRun.databaseId);
// From here on, stopping early (a failed check, Ctrl+C) also stops the run on GitHub.
activeRun = runId;
console.log(`https://github.com/${REPO}/actions/runs/${runId} (about 25 minutes: the signed-update check takes longest)`);
try {
  run("gh", ["run", "watch", runId, "--repo", REPO, "--exit-status", "--interval", "30"]);
} catch {
  // Also reached by Ctrl+C (it stops gh run watch too): stop the run as well; a finished run stays as it is.
  cancelRun(runId);
  let failed = "";
  try {
    failed = failedJobsHint(JSON.parse(run("gh", ["run", "view", runId, "--repo", REPO, "--json", "jobs"], { capture: true })).jobs);
  } catch {
    // Only a hint; the run's page says the same.
  }
  fail(`The Release build failed or was stopped; see the run above.${failed ? `\n${failed}\n` : " "}Nothing was published or tagged.`);
}
activeRun = null;

step("Downloading and checking what CI built");
rmSync(releaseDir, { recursive: true, force: true });
mkdirSync(releaseDir, { recursive: true });
run("gh", ["run", "download", runId, "--repo", REPO, "-n", `tavora-release-${version}`, "-D", releaseDir]);
const downloaded = new Map();
for (const name of allFiles) {
  const file = path.join(releaseDir, name);
  if (!existsSync(file)) continue;
  const bytes = readFileSync(file);
  downloaded.set(name, { sha256: createHash("sha256").update(bytes).digest("hex"), sha512: createHash("sha512").update(bytes).digest("base64") });
}
// The log can take a moment to be ready after the run ends.
let ciLog = "";
for (let attempt = 0; attempt < 5 && !ciLog; attempt++) {
  try {
    ciLog = run("gh", ["run", "view", runId, "--repo", REPO, "--log"], { capture: true });
  } catch {
    await new Promise((resolve) => setTimeout(resolve, 6000));
  }
}
const ciHashes = readCiHashes(ciLog);
const latestYml = existsSync(path.join(releaseDir, "latest.yml")) ? readFileSync(path.join(releaseDir, "latest.yml"), "utf8") : "";
const downloadProblems = checkDownload(version, downloaded, ciHashes, latestYml);
if (downloadProblems.length) fail(`Not releasing ${version}:\n  - ${downloadProblems.join("\n  - ")}\nNothing was published or tagged.`);
// GitHub's signed statement that exactly these bytes came from this workflow, on main, at the commit checked above.
for (const name of allFiles) {
  try {
    run("gh", ["attestation", "verify", path.join(releaseDir, name), "--repo", REPO, "--signer-workflow", `${REPO}/.github/workflows/release-build.yml`, "--source-ref", "refs/heads/main", "--source-digest", built, "--deny-self-hosted-runners"], { capture: true });
  } catch {
    fail(`${name} has no valid attestation from the Release build of ${built.slice(0, 7)}. Nothing was published or tagged.`);
  }
}
console.log(`The files match what the Release build made from ${built.slice(0, 7)} (SHA-256 and attestation), and latest.yml points at the installer.`);

// Only now, on files that passed every check above: Tavora's signature into latest.yml (src/main/update-signature.ts).
step("Signing the update");
const signed = { version, file: installer, sha512: downloaded.get(installer).sha512 };
// The update server takes only electron-builder's exact feed for this installer: find out now, not at the upload.
const feedLayout = feedProblem(latestYml, signed, { signed: false });
if (feedLayout) fail(`The update server would refuse this latest.yml: ${feedLayout}. Nothing was signed, published or tagged.`);
// The second signature also dates the feed (update-signature.ts, tavoraSignature2): this PC's clock must agree with the
// server's, and the statement must be later than the live one, or the server refuses the upload.
const statement = freshStatement(new Date());
// A dry run goes on when the clock can't be checked, but then signs no dated statement with the real key: the local
// latest.yml gets the first signature only.
let clockChecked = false;
{
  let live = null;
  try {
    live = await fetchLiveFeed(feed);
  } catch (error) {
    if (!dryRun) fail(`Can't read the live feed to check this PC's clock (${error.message}). Nothing was signed, published or tagged.`);
    console.warn(`Dry run: can't read the live feed (${error.message}); the clock check is left out.`);
  }
  if (live) {
    const problem = clockProblem(live.date) ?? issuedAfterLiveProblem(live.text ? readLatestYml(live.text).signature2 : null, statement);
    if (problem && !dryRun) fail(`Not releasing ${version}: ${problem} Nothing was signed, published or tagged.`);
    if (problem) console.warn(`Dry run: a real release would stop here: ${problem}`);
    clockChecked = !problem;
  }
}
const signedStatement = clockChecked ? statement : null;
if (!signedStatement && !signing.problem) console.warn("Dry run: the clock check didn't pass, so the local latest.yml gets no second signature.");
console.log(describeSigned(signed, statement).map((line) => `  ${line}`).join("\n"));
if (signing.problem) {
  console.log(`\nDry run: this is what a release signs. A real release would stop before building: ${signing.problem}`);
  console.log("Nothing was signed, published or tagged.");
  // Only the key on this PC is missing (real pins were checked at the start).
  process.exit(0);
}
try {
  const latestPath = path.join(releaseDir, "latest.yml");
  const { text, key } = signLatestYml({ latestYml, ...signed, privateKey: signing.key, pinned: PINNED_UPDATE_KEYS, statement: signedStatement });
  writeFileSync(latestPath, text);
  console.log(
    signedStatement
      ? `Signed with the ${key} key; latest.yml carries both signatures (fresh until ${signedStatement.expiresAt}), and they check out against the app's pinned keys.`
      : `Signed with the ${key} key; latest.yml carries the first signature only (dry run), and it checks out against the app's pinned keys.`,
  );
} catch (error) {
  fail(`Signing failed (${error.message}). Nothing was published or tagged.`);
}

if (dryRun) {
  console.log("\nDry run: signed the local copy of latest.yml, stopping before the upload. Nothing was published or tagged.");
  process.exit(0);
}

step("Checks by hand");
console.log(`Installer: ${path.join(releaseDir, installer)}`);
if (!asksHandChecks(version)) {
  console.log("Not asked before 1.0, these ran automatically:");
  for (const { check, coveredBy } of CHECKLIST) console.log(`  ${check} (${coveredBy})`);
} else {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  console.log(`\nFirst install this build: run the installer above and let it start Tavora ${version}.`);
  console.log("Then try each check in that Tavora and answer it here.\n");
  for (const [index, item] of CHECKLIST.entries()) {
    const answer = (await ask.question(`  ${item.check} [y/N] `)).trim().toLowerCase();
    if (answer !== "y") {
      ask.close();
      console.error("Not releasing: that check did not pass. Nothing was published or tagged.");
      process.exit(1);
    }
    // The checks count only on the new build: 0.17.3 was checked on an older install.
    // Not installed yet: wait for it instead of stopping, so the build doesn't have to be made again.
    let problem = index === 0 ? checkInstalled(readInstalledVersion(), version) : undefined;
    while (problem) {
      const retry = (await ask.question(`  ${problem} Install it now, then press Enter to check again (or type n to stop). `)).trim().toLowerCase();
      if (retry === "n") {
        ask.close();
        console.error(`Not releasing: ${problem} Nothing was published or tagged.`);
        process.exit(1);
      }
      problem = checkInstalled(readInstalledVersion(), version);
    }
  }
  ask.close();
}

step(`Publishing ${version} to ${feed}`);
// One tar with the three files (deploy-client.mjs localTar: Windows' own tar there).
const bundle = path.join(tmpdir(), `tavora-updates-${version}.tar`);
const tar = localTar();
try {
  run(tar.command, [...tar.flags, "-cf", bundle, "-C", releaseDir, ...feedFiles], { env: tar.env });
  publish("updates", version, bundle);
} finally {
  rmSync(bundle, { force: true });
}

// The update is live from here on; what fails now is finished by hand, and the script says how.
step("Tagging");
try {
  git("tag", "-a", `v${version}`, built, "-m", `Tavora ${version}`);
  git("push", "origin", `v${version}`);
} catch (error) {
  fail(
    `${version} is published, but tagging failed (${error.message}). Finish by hand:\n` +
      `  git tag -a v${version} ${built} -m "Tavora ${version}"   (skip if the tag exists)\n` +
      `  git push origin v${version}\n` +
      `  gh release create v${version} --repo ${REPO} --verify-tag --title "${releaseTitle(version)}" --notes "See Settings > Patch notes in Tavora ${version}." ${allFiles.map((name) => `"${path.join(releaseDir, name)}"`).join(" ")}`,
  );
}

// The GitHub release gets the same verified files (and the zip), with the version's patch notes.
step("GitHub release");
try {
  const { PATCH_NOTES } = await import(pathToFileURL(path.join(desktop, "src", "shared", "patch-notes.ts")).href);
  const note = PATCH_NOTES.find((entry) => entry.version === version);
  const notesFile = path.join(tmpdir(), `tavora-release-notes-${version}.md`);
  writeFileSync(notesFile, releaseNotes(note));
  run("gh", ["release", "create", `v${version}`, "--repo", REPO, "--verify-tag", "--title", releaseTitle(version), "--notes-file", notesFile, ...allFiles.map((name) => path.join(releaseDir, name))]);
  rmSync(notesFile, { force: true });
} catch (error) {
  console.error(`The update is published and tagged, but the GitHub release failed (${error.message}). Create it by hand from ${releaseDir}.`);
}

console.log(`\n${AFTER_RELEASE}`);
console.log(`\nReleased ${version}. Installed apps find it within 5 minutes (right away after a restart) and show it in the rail; new installs: ${feed}/${installer}`);
