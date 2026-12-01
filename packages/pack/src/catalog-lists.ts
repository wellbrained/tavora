// Lists signed by Tavora's catalogue key (catalog threat model, C2, C6, C7,
// C14, and the file rules of 2026-12-01). The key stays offline on a PC and signs with the tavora-catalog-sign
// script; the service only serves the signed files, and the app checks them
// against the catalogue public key built into it. Each file holds the list as
// a JSON string and an Ed25519 signature over exactly those bytes, so nothing
// depends on how JSON is written out.
import { sign, verify, type KeyObject } from "node:crypto";
import { fileRulesProblem, type FileRules, type FolderRoot, type OrganizeRule } from "@tavora/module-schema";
import { publicKeyFromRaw, rawPublicKey } from "./signature.ts";

const FORMAT = "tavora-catalog-list-1";
/** Bigger files are not read. */
export const MAX_CATALOG_LIST_BYTES = 1024 * 1024;
const MAX_ENTRIES = 10_000;
const FINGERPRINT = /^[0-9a-f]{32}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export const CATALOG_LIST_KINDS = ["revocations", "blocks", "successions", "rules"] as const;
export type CatalogListKind = (typeof CATALOG_LIST_KINDS)[number];

/** A publisher key that no longer signs, and the zips (SHA-256) it signed that stay accepted (C6). */
export interface Revocation {
  fingerprint: string;
  /** When the account revoked it. */
  revoked: string;
  allow: string[];
}

/** A zip that Tavora stopped, and why, in words a user can read (C14). */
export interface Block {
  /**
   * The zip's SHA-256, or the SHA-256 of what its signature covers (signedHash), which holds when the same signed files
   * are packed again. Older apps match only the zip's.
   */
  sha256: string;
  reason: string;
}

/** The account's new key replaces its lost one; data stays with the first key (C7). */
export interface Succession {
  old: string;
  new: string;
  account: string;
}

/**
 * One entry of the file rules (module-schema FileRules): a type modules may save, a type Tavora organizes with the
 * folders its files stay in and where, or a word or ending that marks a setting's value as secret. An entry of a kind
 * this Tavora doesn't know (a newer one's) is left out, and so is a `save` or `organize` entry with a field it doesn't
 * know: a newer field may narrow it, so reading it without the field could allow more than was signed. A secret word
 * or ending is read without fields it doesn't know, since leaving it out would hide less. A newer list still counts
 * here, with what it says that this Tavora understands. What the known ones say must stay within the hard
 * limits (fileRulesProblem), or the whole list is refused.
 */
export type RuleEntry =
  | { rule: "save"; type: string }
  | { rule: "organize"; type: string; home: string[]; roots: FolderRoot[] }
  | { rule: "secret-word"; word: string }
  | { rule: "secret-ending"; ending: string }
  | { rule: string; [field: string]: unknown };

interface Head {
  /** Goes up by one with every list of this kind; an older list is ignored. */
  sequence: number;
  /** When it was signed. */
  issued: string;
}
export interface RevocationList extends Head {
  kind: "revocations";
  revoked: Revocation[];
}
export interface BlockList extends Head {
  kind: "blocks";
  blocked: Block[];
}
export interface SuccessionList extends Head {
  kind: "successions";
  successions: Succession[];
}
export interface RulesList extends Head {
  kind: "rules";
  rules: RuleEntry[];
}
export type CatalogList = RevocationList | BlockList | SuccessionList | RulesList;
export type CatalogListOf<K extends CatalogListKind> = Extract<CatalogList, { kind: K }>;

const ENTRIES = { revocations: "revoked", blocks: "blocked", successions: "successions", rules: "rules" } as const;
const RULE_KIND = /^[a-z][a-z0-9-]{0,39}$/;
/** The fields of each kind of rules entry this Tavora knows, sorted and joined. */
const RULE_FIELDS: Record<string, string> = { save: "rule,type", organize: "home,roots,rule,type", "secret-word": "rule,word", "secret-ending": "ending,rule" };
/**
 * Whether this Tavora reads a rules entry: a kind it knows, and for one that allows something (`save`, `organize`) only
 * the fields it knows. Secret words and endings only ever hide more, so a field more doesn't leave them out.
 */
const isKnownRule = (entry: RuleEntry) =>
  Object.hasOwn(RULE_FIELDS, entry.rule) && (entry.rule.startsWith("secret-") || Object.keys(entry).sort().join() === RULE_FIELDS[entry.rule]);
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");

/** The file rules an entry list says, leaving out entries of kinds this Tavora doesn't know. Not checked against the hard limits. */
function rulesOf(entries: readonly RuleEntry[]): Omit<FileRules, "sequence"> {
  const save: string[] = [];
  const organize: OrganizeRule[] = [];
  const secretWords: string[] = [];
  const secretEndings: string[] = [];
  for (const entry of entries) {
    if (!isKnownRule(entry)) continue;
    if (entry.rule === "save") save.push(entry.type as string);
    else if (entry.rule === "organize") organize.push({ type: entry.type as string, home: [...(entry.home as string[])], roots: [...(entry.roots as FolderRoot[])] });
    else if (entry.rule === "secret-word") secretWords.push(entry.word as string);
    else if (entry.rule === "secret-ending") secretEndings.push(entry.ending as string);
  }
  return { save, organize, secretWords, secretEndings };
}

/** The file rules of a signed rules list, with its sequence number: what this Tavora uses once it is the newest it has. */
export function fileRulesOf(list: RulesList): FileRules {
  return { sequence: list.sequence, ...rulesOf(list.rules) };
}

/** A rules entry as the next list would hold it: only its kind's fields, from rules made in the admin panel or by hand. */
export function ruleEntries(rules: Omit<FileRules, "sequence">): RuleEntry[] {
  return [
    ...rules.save.map((type) => ({ rule: "save" as const, type })),
    ...rules.organize.map(({ type, home, roots }) => ({ rule: "organize" as const, type, home: [...home], roots: [...roots] })),
    ...rules.secretWords.map((word) => ({ rule: "secret-word" as const, word })),
    ...rules.secretEndings.map((ending) => ({ rule: "secret-ending" as const, ending })),
  ];
}

/** Plain text of one line: no control or direction characters. */
function isPlain(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max && !/[\p{Cc}‎‏‪-‮⁦-⁩]/u.test(value);
}

function isDate(value: unknown): value is string {
  return typeof value === "string" && DATE.test(value) && !Number.isNaN(Date.parse(value));
}

function hasKeys(value: unknown, keys: string): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) && Object.keys(value).sort().join() === keys;
}

function isEntry(kind: CatalogListKind, entry: unknown): boolean {
  if (kind === "revocations") {
    return (
      hasKeys(entry, "allow,fingerprint,revoked") &&
      FINGERPRINT.test(String(entry.fingerprint)) &&
      isDate(entry.revoked) &&
      Array.isArray(entry.allow) &&
      entry.allow.length <= MAX_ENTRIES &&
      entry.allow.every((hash) => typeof hash === "string" && SHA256.test(hash))
    );
  }
  if (kind === "blocks") return hasKeys(entry, "reason,sha256") && SHA256.test(String(entry.sha256)) && isPlain(entry.reason, 300);
  if (kind === "rules") {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return false;
    const rule = entry as Record<string, unknown>;
    if (typeof rule.rule !== "string" || !RULE_KIND.test(rule.rule)) return false;
    if (rule.rule === "save" || rule.rule === "organize") {
      if (typeof rule.type !== "string") return false;
      if (rule.rule === "organize" && !(isStrings(rule.home) && isStrings(rule.roots))) return false;
    }
    if (rule.rule === "secret-word" && typeof rule.word !== "string") return false;
    if (rule.rule === "secret-ending" && typeof rule.ending !== "string") return false;
    return true;
  }
  return hasKeys(entry, "account,new,old") && FINGERPRINT.test(String(entry.old)) && FINGERPRINT.test(String(entry.new)) && entry.old !== entry.new && isPlain(entry.account, 100);
}

/** Whether a value is a list of this kind, exactly in the format above. */
export function isCatalogList<K extends CatalogListKind>(kind: K, value: unknown): value is CatalogListOf<K> {
  const field = ENTRIES[kind];
  if (!hasKeys(value, ["issued", "kind", "sequence", field].sort().join())) return false;
  if (value.kind !== kind || !Number.isSafeInteger(value.sequence) || (value.sequence as number) < 1 || !isDate(value.issued)) return false;
  const entries = value[field];
  if (!(Array.isArray(entries) && entries.length <= MAX_ENTRIES && entries.every((entry) => isEntry(kind, entry)))) return false;
  if (kind !== "rules") return true;
  // Within the hard limits, each entry once: otherwise the whole list counts for nothing, so it never widens anything.
  const ids = (entries as RuleEntry[]).map((entry) => entryId("rules", entry as unknown as Record<string, unknown>));
  return new Set(ids).size === ids.length && fileRulesProblem(rulesOf(entries as RuleEntry[])) === null;
}

/** Why rules entries can't be signed (a hard limit, a type twice...), or null when they can. For the signing tool and the admin panel. */
export function ruleEntriesProblem(entries: unknown): string | null {
  if (!Array.isArray(entries) || entries.length > MAX_ENTRIES) return `the rules must be a list of at most ${MAX_ENTRIES} entries`;
  const bad = entries.findIndex((entry) => !isEntry("rules", entry));
  if (bad !== -1) return `rules entry ${bad + 1} isn't one: { "rule": "save", "type": "ini" }, { "rule": "organize", "type": "sc2replay", "home": ["Replays", "Multiplayer"], "roots": ["Documents", "Saved Games"] }, { "rule": "secret-word", "word": "password" } or { "rule": "secret-ending", "ending": "pwd" }`;
  const ids = (entries as Record<string, unknown>[]).map((entry) => entryId("rules", entry));
  const twice = ids.find((id, index) => ids.indexOf(id) !== index);
  if (twice !== undefined) return `the rules name ${twice} twice`;
  return fileRulesProblem(rulesOf(entries as RuleEntry[]));
}

/** The signed file for a list, as text. Throws when the list is not in the format. */
export function signCatalogList(list: CatalogList, privateKey: KeyObject): string {
  if (!isCatalogList(list.kind, list)) throw new Error(`not a valid ${(list as CatalogList).kind} list`);
  const payload = JSON.stringify(list);
  const signature = sign(null, Buffer.from(payload, "utf8"), privateKey).toString("base64");
  const text = `${JSON.stringify({ format: FORMAT, payload, signature }, null, 2)}\n`;
  if (Buffer.byteLength(text) > MAX_CATALOG_LIST_BYTES) throw new Error(`the ${list.kind} list is bigger than ${MAX_CATALOG_LIST_BYTES} bytes`);
  return text;
}

/**
 * The list in a signed file, or null unless it is a list of this kind signed
 * by this catalogue key (its raw public half, base64). A list signed by any
 * other key is ignored, whatever it says (C2).
 */
export function readCatalogList<K extends CatalogListKind>(kind: K, text: string, catalogueKey: string): CatalogListOf<K> | null {
  const publicKey = publicKeyFromRaw(catalogueKey);
  if (!publicKey || Buffer.byteLength(text) > MAX_CATALOG_LIST_BYTES) return null;
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return null;
  }
  if (!hasKeys(file, "format,payload,signature") || file.format !== FORMAT || typeof file.payload !== "string" || typeof file.signature !== "string") return null;
  const signature = Buffer.from(file.signature, "base64");
  if (signature.length !== 64 || !verify(null, Buffer.from(file.payload, "utf8"), publicKey, signature)) return null;
  let list: unknown;
  try {
    list = JSON.parse(file.payload);
  } catch {
    return null;
  }
  return isCatalogList(kind, list) ? list : null;
}

/** Whether `next` may replace `held`: a higher sequence number, and not issued before it. */
export function isNewerCatalogList(next: CatalogList, held: CatalogList | null): boolean {
  return held === null || (next.sequence > held.sequence && Date.parse(next.issued) >= Date.parse(held.issued));
}

/** The catalogue public key to build into the app: the raw public half, base64. */
export function catalogPublicKey(key: KeyObject): string {
  return rawPublicKey(key).toString("base64");
}

/** One entry the next list adds, drops or changes against the one before it. */
export interface CatalogListChange {
  change: "added" | "removed" | "changed";
  /** What names the entry: a block's SHA-256, a revoked key's fingerprint, a succession's old key, a rule's `save:ini`. */
  id: string;
  /** The entries with this id in the previous list, and in the next one. */
  before: unknown[];
  after: unknown[];
}

const ENTRY_ID = { revocations: "fingerprint", blocks: "sha256", successions: "old" } as const;

/** What names an entry: a block's SHA-256, a revoked key's fingerprint, a succession's old key, a rule's kind and type or word (`save:ini`). */
function entryId(kind: CatalogListKind, entry: Record<string, unknown>): string {
  if (kind !== "rules") return String(entry[ENTRY_ID[kind]]);
  const { rule } = entry;
  if (rule === "save" || rule === "organize") return `${rule}:${String(entry.type)}`;
  if (rule === "secret-word") return `${rule}:${String(entry.word)}`;
  if (rule === "secret-ending") return `${rule}:${String(entry.ending)}`;
  return `${String(rule)}:${entryText(entry)}`;
}

/** An entry as text that doesn't depend on the order of its fields, or of a revocation's allowed zips. */
function entryText(entry: Record<string, unknown>): string {
  // Only a revocation's allowed zips are a set; a rule's folders are in order (a home's Replays/Multiplayer).
  return JSON.stringify(Object.fromEntries(Object.keys(entry).sort().map((key) => [key, key === "allow" && Array.isArray(entry[key]) ? [...(entry[key] as string[])].sort() : entry[key]])));
}

/**
 * Every entry `next` adds, drops or changes against `previous` (null: every entry is new), by its id. Only what an
 * entry says counts, not where it is in the list.
 */
export function catalogListChanges<K extends CatalogListKind>(kind: K, previous: CatalogListOf<K> | null, next: CatalogListOf<K>): CatalogListChange[] {
  const byId = (list: CatalogList | null) => {
    const map = new Map<string, Record<string, unknown>[]>();
    const entries = list ? ((list as unknown as Record<string, unknown>)[ENTRIES[kind]] as Record<string, unknown>[]) : [];
    for (const entry of entries) {
      const id = entryId(kind, entry);
      map.set(id, [...(map.get(id) ?? []), entry]);
    }
    return map;
  };
  const text = (entries: Record<string, unknown>[]) => entries.map(entryText).sort().join("\n");
  const before = byId(previous);
  const after = byId(next);
  const changes: CatalogListChange[] = [];
  for (const [id, entries] of after) {
    const old = before.get(id);
    if (!old) changes.push({ change: "added", id, before: [], after: entries });
    else if (text(old) !== text(entries)) changes.push({ change: "changed", id, before: old, after: entries });
  }
  for (const [id, entries] of before) if (!after.has(id)) changes.push({ change: "removed", id, before: entries, after: [] });
  return changes;
}

/**
 * The next list of a kind: these entries, the sequence number after the
 * previous list's (1 for the first), issued now. Throws when the entries are
 * not in the format, so a typo is never signed.
 */
export function nextCatalogList<K extends CatalogListKind>(kind: K, entries: unknown, previous: CatalogListOf<K> | null, now: Date): CatalogListOf<K> {
  const issued = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const list = { kind, sequence: (previous?.sequence ?? 0) + 1, issued, [ENTRIES[kind]]: entries };
  if (!isCatalogList(kind, list)) throw new Error(`the entries are not a valid ${kind} list; see the format in scripts/catalog-sign.ts`);
  if (previous && !isNewerCatalogList(list, previous)) throw new Error(`the previous ${kind} list was issued after ${issued}; check this PC's clock`);
  return list;
}
