// Publishes a packed module to Tavora's module catalog. The zip must be signed with this key (the
// pack command does that), and the key must be linked to your Tavora account (Tavora links the keys it
// keeps; a key file is linked with `tavora-pack link`). Besides the zip, a signature over its SHA-256 is
// sent, and the account's sign-in (Tavora's Publish button) or a publish token (CI): the key alone
// publishes nothing (decided 2026-10-20). The secret key never leaves this PC.
import { createHash, sign, type KeyObject } from "node:crypto";
import { apiReason, catalogUploadProblem, describeUploadProblem, type ApiReason } from "@tavora/module-schema";
import { DEFAULT_API_URL } from "./link.ts";
import { verifyFiles } from "./signature.ts";
import { asSigner, type Signer } from "./signer.ts";
import { MANIFEST_FILE } from "./pack.ts";
import { readZip, ZipError, type ZipFile } from "./zip.ts";

/** What is signed: this line, then the zip's SHA-256 in hex. Nothing else Tavora signs starts like it. */
export const PUBLISH_STATEMENT = "tavora-catalog-publish-1";

export class PublishError extends Error {}

/** The upload and the catalog's checks together: its virus scan alone may take 3 minutes. */
export const PUBLISH_TIMEOUT_MS = 300_000;

/** How the catalog times an upload: a minute to get going, then what has arrived buys time at about 1 Mbit/s. */
export const PUBLISH_READ_GRACE_MS = 60_000;
export const PUBLISH_MIN_BYTES_PER_SECOND = 125_000;
/** The catalog's checks after the upload has arrived: the 3 minute scan and a little more. */
const PUBLISH_CHECKS_MS = 200_000;

/** The longest a zip of this size may take to reach the catalog. */
export function publishReadMs(bytes: number): number {
  return PUBLISH_READ_GRACE_MS + Math.ceil((bytes / PUBLISH_MIN_BYTES_PER_SECOND) * 1000);
}

/** How long a client waits for the answer to an upload of this size, so a slow line isn't cut off before the catalog is done. */
export function publishTimeoutMs(bytes: number): number {
  return Math.max(PUBLISH_TIMEOUT_MS, publishReadMs(bytes) + PUBLISH_CHECKS_MS);
}

/** Where to read what is not allowed in the catalog; linked from what `tavora-pack publish` prints. */
export const CATALOG_RULES_URL = "https://docs.mytavora.app/guide/catalog-rules";

/**
 * What the catalog did with the upload: it `published` it (listed at once), or it is `waiting` for a person at Tavora to look
 * at it first (review before listing, decided 2026-10-26). A waiting version is not listed, and `reasons` say why.
 */
export interface Published {
  id: string;
  version: string;
  sha256: string;
  status: "published" | "waiting";
  reasons: { check: string; text: string }[];
}

/** The signature (base64) the service checks: this key over the publish statement for these bytes. */
export function publishSignature(key: KeyObject, zip: Buffer): string {
  const sha256 = createHash("sha256").update(zip).digest("hex");
  return sign(null, Buffer.from(`${PUBLISH_STATEMENT}\n${sha256}`, "utf8"), key).toString("base64");
}

/** The API's reasons, and "token-not-working", which tavora-pack words for a refused publish token. */
const MESSAGES: Partial<Record<ApiReason | "token-not-working", string>> = {
  "sign-in-needed": "Publishing needs your Tavora account. Publish from Tavora (Settings > Developer > Your modules), or from CI with a publish token in TAVORA_PUBLISH_TOKEN (Settings > Developer > Publishing > Publisher keys and CI).",
  "token-not-working": "This publish token doesn't work any more: it was removed, ran out, or your account's email changed. Make a new one in Tavora (Settings > Developer > Publishing > Publisher keys and CI).",
  "wrong-account": "This publisher key is linked to another Tavora account than the one publishing.",
  "token-new-prefix": "A publish token publishes only under id prefixes your account has. Publish this module's first version from Tavora.",
  "key-not-linked": "Your publisher key is not linked to a Tavora account yet. Get a link code in Tavora (Settings > Developer > Publishing > Publisher keys and CI) and run tavora-pack link <code> --key <file>",
  "prefix-taken": "Another developer publishes under this id prefix. Give your module an id with a prefix of your own, such as <your name>.<module>.",
  "prefix-reserved": "This id prefix is reserved. Give your module an id with a prefix of your own, such as <your name>.<module>.",
  "too-many-prefixes": "Your account already publishes under 3 id prefixes. Use one of them for this module.",
  "daily-limit": "Your account has published as many versions as it can today. Try again tomorrow.",
  "account-full": "Your modules take as much room in the catalog as an account may have.",
  "catalog-full": "The catalog has no room right now. Tavora has been told; try again later.",
  "too-many": "Too many uploads right now, or another of yours is still running. Wait a while and try again.",
  "too-big": "The zip is too big for the catalog.",
  banned: `This account can't publish to the catalog any more. Check your email for why. What's not allowed: ${CATALOG_RULES_URL}`,
  declined: "Tavora declined this exact zip. Fix the problem and publish a new version.",
  "too-many-waiting": "As many of your versions are waiting for review as an account may have. Wait for them, or withdraw one with tavora-pack withdraw.",
  unavailable: "Publishing is not available right now.",
};

/** Publishes the zip. Resolves with the id, version and hash the catalog now lists. */
export async function publishZip(options: {
  key: KeyObject | Signer;
  zip: Buffer;
  /** A publish token, or the account's sign-in when Tavora uploads. */
  token?: string | undefined;
  /** The language of the email the account gets about it ("en" or "de"). */
  language?: string;
  apiUrl?: string;
  fetch?: typeof fetch;
}): Promise<Published> {
  // Checked here first, so a zip signed with another key fails with a clear message before any upload.
  let verified;
  let files: ZipFile[];
  try {
    files = readZip(options.zip);
    verified = verifyFiles(files);
  } catch (error) {
    if (error instanceof ZipError) throw new PublishError(`That is not a module zip tavora-pack can read: ${error.message}.`);
    throw error;
  }
  if (!verified.ok) throw new PublishError(`The zip was refused: ${verified.reason}.`);
  if (!verified.signed) throw new PublishError("The zip is not signed. Pack it with tavora-pack, which signs it with your publisher key.");
  const signer = asSigner(options.key);
  if (verified.owner !== signer.fingerprint) throw new PublishError("The zip was signed with another publisher key. Publish it with the key that packed it.");
  // What the catalog would refuse only once all of it has arrived: said now, without sending it.
  const problem = uploadProblem(files, options.zip.length);
  if (problem) throw new PublishError(`The catalog won't take this zip: ${problem}`);
  if (!options.token) throw new PublishError(MESSAGES["sign-in-needed"]!);
  const sha256 = createHash("sha256").update(options.zip).digest("hex");
  const signature = (await signer.signPublish(options.zip, sha256)).toString("base64");

  const url = `${(options.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "")}/v1/catalog/publish`;
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/zip",
        Accept: "application/json",
        "X-Tavora-Signature": signature,
        Authorization: `Bearer ${options.token}`,
        ...(options.language ? { "Accept-Language": options.language } : {}),
      },
      body: new Uint8Array(options.zip),
      redirect: "error",
      signal: AbortSignal.timeout(publishTimeoutMs(options.zip.length)),
    });
  } catch {
    throw new PublishError(`Tavora's service could not be reached (${url}). Check your internet connection.`);
  }
  const answer = (await response.json().catch(() => ({}))) as { reason?: unknown; error?: unknown; id?: unknown; version?: unknown; sha256?: unknown; status?: unknown; reasons?: unknown };
  if (!response.ok) {
    // A token was sent, so it is the token that doesn't work.
    const sent = apiReason(answer);
    const known = sent === undefined ? undefined : MESSAGES[sent === "sign-in-needed" ? "token-not-working" : sent];
    // "invalid" and "conflict" carry the service's own sentence about this zip.
    throw new PublishError(known ?? (typeof answer.error === "string" ? answer.error : `The service refused the upload (${response.status}).`));
  }
  if (typeof answer.id !== "string" || typeof answer.version !== "string" || typeof answer.sha256 !== "string") throw new PublishError("The service gave an answer tavora-pack does not understand.");
  const reasons = (Array.isArray(answer.reasons) ? answer.reasons : [])
    .filter((item): item is { check: string; text: string } => typeof item === "object" && item !== null && typeof (item as { check?: unknown }).check === "string" && typeof (item as { text?: unknown }).text === "string")
    .map(({ check, text }) => ({ check, text }));
  // Anything but a plain "published" answer is not listed yet.
  return { id: answer.id, version: answer.version, sha256: answer.sha256, status: answer.status === "waiting" ? "waiting" : "published", reasons };
}

/** Takes back a version that waits for review (its zip's SHA-256). Resolves with what was withdrawn. */
export async function withdrawVersion(options: { token: string | undefined; sha256: string; apiUrl?: string; fetch?: typeof fetch }): Promise<{ id: string; version: string }> {
  if (!options.token) throw new PublishError(MESSAGES["sign-in-needed"]!);
  if (!/^[0-9a-f]{64}$/.test(options.sha256)) throw new PublishError("Give the zip's SHA-256 (64 letters and digits), or the zip file.");
  const url = `${(options.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "")}/v1/catalog/waiting/${options.sha256}`;
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, { method: "DELETE", headers: { Accept: "application/json", Authorization: `Bearer ${options.token}` }, redirect: "error", signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new PublishError(`Tavora's service could not be reached (${url}). Check your internet connection.`);
  }
  const answer = (await response.json().catch(() => ({}))) as { reason?: unknown; id?: unknown; version?: unknown };
  if (response.ok && typeof answer.id === "string" && typeof answer.version === "string") return { id: answer.id, version: answer.version };
  if (apiReason(answer) === "not-waiting") throw new PublishError("None of your versions with this hash is waiting for review. To take a listed version off the catalog, use tavora-pack pull.");
  if (apiReason(answer) === "sign-in-needed") throw new PublishError(MESSAGES["token-not-working"]!);
  throw new PublishError(`The service refused the request (${response.status}).`);
}

/** What is signed to pull a version: this line, then the zip's SHA-256 in hex. Nothing else Tavora signs starts like it. */
export const PULL_STATEMENT = "tavora-catalog-pull-1";

/** The signature (base64) the service checks before a publish token pulls a version: this key over the pull statement and the hash. */
export function pullSignature(key: KeyObject, sha256: string): string {
  return sign(null, Buffer.from(`${PULL_STATEMENT}\n${sha256}`, "utf8"), key).toString("base64");
}

/** What the catalog says when it won't pull a version. */
const PULL_MESSAGES: Partial<Record<ApiReason, string>> = {
  "not-found": "None of your modules has a listed version with this hash.",
  "bad-signature": "The pull must be signed with this module's publisher key, linked to your account. Pass it with --key <file>.",
  "still-waiting": "This version is still waiting for review. Take it back with tavora-pack withdraw.",
  "last-version": "Players would have no version left to install, so this one stays. Publish a fixed version instead, or write to tavora.app@gmail.com to take the module down.",
  "already-pulled": "This version was pulled already.",
  "taken-down": "This module was taken down. Write to tavora.app@gmail.com about it.",
  "reason-link": "The reason can't hold links or email addresses.",
  "reason-words": "Some words in the reason aren't allowed.",
  "bad-reason": "Write the reason as plain text of at most 200 characters.",
};

/**
 * Pulls a listed version by its zip's SHA-256: it's never handed out again, and the catalog serves the module's previous
 * version. Needs a publish token and the module's publisher key, which signs the pull, so a leaked token alone pulls nothing.
 * A pulled version's number can't be used again: the fix ships as a higher version. `reason` (at most 200 characters) shows
 * on the module's page. Resolves with what was pulled and the version the catalog serves now.
 */
export async function pullVersion(options: { key: KeyObject; token: string | undefined; sha256: string; reason?: string | undefined; apiUrl?: string; fetch?: typeof fetch }): Promise<{ id: string; version: string; current: string }> {
  if (!options.token) throw new PublishError(MESSAGES["sign-in-needed"]!);
  if (!/^[0-9a-f]{64}$/.test(options.sha256)) throw new PublishError("Give the zip's SHA-256 (64 letters and digits), or the zip file.");
  const url = `${(options.apiUrl ?? DEFAULT_API_URL).replace(/\/+$/, "")}/v1/catalog/versions/${options.sha256}/pull`;
  const reason = options.reason?.trim();
  let response: Response;
  try {
    response = await (options.fetch ?? fetch)(url, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", Authorization: `Bearer ${options.token}`, "X-Tavora-Signature": pullSignature(options.key, options.sha256) },
      body: JSON.stringify(reason ? { reason } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new PublishError(`Tavora's service could not be reached (${url}). Check your internet connection.`);
  }
  const answer = (await response.json().catch(() => ({}))) as { reason?: unknown; error?: unknown; id?: unknown; version?: unknown; current?: unknown };
  if (response.ok && typeof answer.id === "string" && typeof answer.version === "string" && typeof answer.current === "string") return { id: answer.id, version: answer.version, current: answer.current };
  const sent = apiReason(answer);
  const known = sent === "sign-in-needed" ? MESSAGES["token-not-working"] : sent === undefined ? undefined : PULL_MESSAGES[sent];
  // A service from before pulls has no such route.
  if (!known && response.status === 404) throw new PublishError("Tavora's service can't pull versions yet. Try again later.");
  throw new PublishError(known ?? (typeof answer.error === "string" ? answer.error : `The service refused the request (${response.status}).`));
}

/**
 * What to warn about after a plain `tavora-pack <folder>`: why the catalog wouldn't take this zip (uploadProblem). A zip made
 * to install by hand may go past those limits, so it is a warning there, not a failure. Null when it fits, or can't be read.
 */
export function catalogWarning(zip: Buffer): string | null {
  try {
    return uploadProblem(readZip(zip), zip.length);
  } catch {
    return null;
  }
}

/** Why the catalog would refuse this zip after the upload (catalogUploadProblem), in English; null when none of its checks stop it. */
export function uploadProblem(files: readonly ZipFile[], zipBytes: number): string | null {
  const data = files.find((file) => file.name === MANIFEST_FILE)?.data;
  let manifest: { version?: unknown; games?: unknown; readme?: unknown; screenshots?: unknown };
  try {
    manifest = data ? JSON.parse(data.toString("utf8")) : {};
  } catch {
    // The packer wrote it; one that isn't JSON gets the catalog's own answer.
    return null;
  }
  if (typeof manifest.version !== "string" || !Array.isArray(manifest.games)) return null;
  const problem = catalogUploadProblem(
    {
      version: manifest.version,
      games: manifest.games as string[],
      readme: typeof manifest.readme === "string" ? manifest.readme : undefined,
      screenshots: Array.isArray(manifest.screenshots) ? (manifest.screenshots as string[]) : undefined,
    },
    files,
    zipBytes,
  );
  return problem ? describeUploadProblem(problem) : null;
}
