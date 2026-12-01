// What Tavora's save dialog shows of each file (folder-save-host.ts): the lines that change, worked out by Tavora from
// the file on the drive and the one the module sent, never by the module. Values of secret-looking settings are marked,
// so the dialog hides them until the user presses Show.
import { isSecretKeyName, type FileRules } from "@tavora/module-schema";
import type { SaveDiffLine, SaveDiffView } from "../shared/host-api";

/** The biggest file whose lines are compared; past it the dialog only gives the sizes. */
export const MAX_DIFF_BYTES = 1024 * 1024;
/** Most lines one file shows, and all files of one save together; the rest is counted. */
export const MAX_DIFF_LINES = 400;
export const MAX_SAVE_DIFF_LINES = 3000;
/** Most characters of one line shown. */
export const MAX_LINE_CHARS = 400;
/** Unchanged lines shown around a change. */
const CONTEXT = 2;
/** The most edits the comparison looks for; past it a file "changed a lot". */
const MAX_EDITS = 2000;

const decoder = new TextDecoder("utf-8", { fatal: true });

/** A file's text as lines, or null when it isn't text: not UTF-8, or with a NUL in it. A BOM is not part of the text. */
export function textLines(bytes: Uint8Array): string[] | null {
  if (bytes.byteLength > MAX_DIFF_BYTES) return null;
  let text: string;
  try {
    text = decoder.decode(bytes);
  } catch {
    return null;
  }
  if (text.includes("\u0000")) return null;
  if (text.startsWith("\uFEFF")) text = text.slice(1);
  if (text.length === 0) return [];
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

type Edit = { kind: " " | "-" | "+"; old: number; new: number };

/**
 * The edits that turn `a` into `b` (Myers' algorithm), or null past MAX_EDITS. Lines are compared exactly. `old` and
 * `new` are indexes into a and b (-1 where the line isn't on that side).
 */
export function diffLines(a: readonly string[], b: readonly string[], maxEdits = MAX_EDITS): Edit[] | null {
  // Lines the same at the start and the end are left out of the search, which keeps a few changes in a long file cheap.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const n = endA - start;
  const m = endB - start;
  const max = Math.min(n + m, maxEdits);
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1]! < v[offset + k + 1]!) ? v[offset + k + 1]! : v[offset + k - 1]! + 1;
      let y = x - k;
      while (x < n && y < m && a[start + x] === b[start + y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  if (found < 0) return null;
  // Back through the trace, from the end.
  const middle: Edit[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const prev = trace[d]!;
    const k = x - y;
    const down = k === -d || (k !== d && prev[offset + k - 1]! < prev[offset + k + 1]!);
    const prevK = down ? k + 1 : k - 1;
    const prevX = prev[offset + prevK]!;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      middle.push({ kind: " ", old: start + x, new: start + y });
    }
    if (down) {
      y--;
      middle.push({ kind: "+", old: -1, new: start + y });
    } else {
      x--;
      middle.push({ kind: "-", old: start + x, new: -1 });
    }
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    middle.push({ kind: " ", old: start + x, new: start + y });
  }
  middle.reverse();
  const edits: Edit[] = [];
  for (let i = 0; i < start; i++) edits.push({ kind: " ", old: i, new: i });
  for (const edit of middle) edits.push(edit);
  for (let i = 0; i < a.length - endA; i++) edits.push({ kind: " ", old: endA + i, new: endB + i });
  return edits;
}

// Where secret values are in a line: a setting's name and its value, in the forms settings files use. A value may end
// where the text given ends, so a line cut short never shows the start of one. Every pattern is linear in the line.
/** `key=value` or `key: value` as the whole line (INI, CFG, properties, YAML, also after `- `): the value to the line's end. */
const SETTING_LINE = /^(\s*(?:-\s+)?([A-Za-z_][\w .-]{0,79}?)\s*[=:]\s*)(.*?)\s*$/;
/** `key value` with spaces or a tab between, a name in quotes or not, after `set` or `seta` (Source and id Tech cfg, Valve KeyValues). */
const SPACED_LINE = /^(\s*(?:seta?\s+)?"?([A-Za-z_][\w.-]{0,79})"?[ \t]+)("(?:[^"\\]|\\.)*(?:"|$)|[^\s";/][^;]*?)(?=\s*(?:;|\/\/|$))/;
/** `key=value` or `key: value` anywhere in a line, ending at `;`, `&`, `,`, a space or a quote (connection strings, query strings). */
const PAIR = /(?:^|[;&,?\s[])([A-Za-z_][\w.-]{0,79})\s*[=:]\s*([^;&,\s"'<>]+)/g;
/** `"key": value` anywhere in a line (JSON, also minified): a string to its closing quote, or a bare value. */
const JSON_PAIR = /"([^"\\\n]{1,80})"\s*:\s*("(?:[^"\\]|\\.)*(?:"|$)|\[[^\[\]{}]*(?:\]|$)|[^,{}[\]\s"][^,}\]\s]*)/g;
/** `<key>value` anywhere in a line: the value to the next tag. */
const XML_ELEMENT = /<([A-Za-z_][\w.-]{0,79})(?:\s[^<>]*)?>(<!\[CDATA\[(?:[^\]]|\](?!\]>))*(?:\]\]>|$)|[^<]*)/g;
/** `<entry key="password">value` (and `name=`): a setting named by an attribute, its value the element's text. */
const KEY_ELEMENT = /<[A-Za-z_][\w.-]{0,79}\s[^<>]*?\b(?:key|name)\s*=\s*["']([^"']{1,80})["'][^<>]*>([^<]*)/g;
/** `key="value"` attributes anywhere in a line. */
const ATTRIBUTE = /([A-Za-z_][\w.-]{0,79})\s*=\s*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$))/g;
/** `key="ApiToken" value="…"` (and `name=`): a setting named by one attribute, its value in the next. */
const KEY_VALUE = /\b(?:key|name)\s*=\s*["']([^"']{1,80})["']\s+value\s*=\s*(?:"([^"]*)(?:"|$)|'([^']*)(?:'|$))/gi;

/**
 * Where the secret values are in a line (from, to), sorted, each to show as •••• until Show. None when it holds none.
 * `rules`: the file rules in force, whose secret words count on top of Tavora's own.
 */
export function secretSpans(line: string, rules?: Pick<FileRules, "secretWords" | "secretEndings">): [number, number][] {
  const isSecretName = (name: string) => isSecretKeyName(name, rules);
  const spans: [number, number][] = [];
  const add = (start: number, end: number) => {
    if (end > start && !spans.some(([a, b]) => start < b && end > a)) spans.push([start, end]);
  };
  // The whole-line forms first: their value runs to the line's end, so nothing after a secret shows past it.
  if (!/^\s*[<{[]/.test(line)) {
    for (const pattern of [SETTING_LINE, SPACED_LINE]) {
      const match = pattern.exec(line);
      if (match && isSecretName(match[2]!)) add(match[1]!.length, match[1]!.length + match[3]!.length);
    }
  }
  for (const match of line.matchAll(JSON_PAIR)) {
    if (isSecretName(match[1]!)) add(match.index! + match[0].length - match[2]!.length, match.index! + match[0].length);
  }
  for (const match of line.matchAll(XML_ELEMENT)) {
    if (isSecretName(match[1]!)) add(match.index! + match[0].length - match[2]!.length, match.index! + match[0].length);
  }
  for (const match of line.matchAll(KEY_ELEMENT)) {
    if (isSecretName(match[1]!)) add(match.index! + match[0].length - match[2]!.length, match.index! + match[0].length);
  }
  // A quoted value: from after its opening quote, as long as it is.
  const quoted = (match: RegExpMatchArray, name: string, value: string) => {
    if (!isSecretName(name)) return;
    const closed = /["']$/.test(match[0]) && match[0].length > 0 && value.length < match[0].length;
    const start = match.index! + match[0].length - value.length - (closed ? 1 : 0);
    add(start, start + value.length);
  };
  for (const match of line.matchAll(KEY_VALUE)) quoted(match, match[1]!, match[2] ?? match[3] ?? "");
  for (const match of line.matchAll(ATTRIBUTE)) quoted(match, match[1]!, match[2] ?? match[3] ?? "");
  for (const match of line.matchAll(PAIR)) {
    if (isSecretName(match[1]!)) add(match.index! + match[0].length - match[2]!.length, match.index! + match[0].length);
  }
  return spans.sort((a, b) => a[0] - b[0]);
}

function lineView(kind: SaveDiffLine["kind"], text: string, old: number | null, next: number | null, rules?: Pick<FileRules, "secretWords" | "secretEndings">): SaveDiffLine {
  // Only as much as can show is looked at, so a long line costs little. A secret that reaches the cut moves the cut to
  // its start, so nothing of it shows.
  const spans = secretSpans(text.slice(0, MAX_LINE_CHARS + 1), rules);
  let cut = text.length > MAX_LINE_CHARS ? MAX_LINE_CHARS : text.length;
  if (cut < text.length) for (const [start, end] of spans) if (end >= cut) cut = Math.min(cut, start);
  const kept = spans.filter(([, end]) => end <= cut);
  const shown = cut < text.length ? `${text.slice(0, cut)}…` : text;
  return { kind, old, new: next, text: shown, ...(kept.length ? { secrets: kept } : {}) };
}

/**
 * What the dialog shows of one file: its changed lines with CONTEXT around them (`gap`: how many unchanged lines are
 * left out), a new file's first lines, or only the sizes for a file that isn't text, is too big, or changed a lot.
 * At most `room` lines; `more` counts the changed lines left out past it.
 */
export function diffView(before: Uint8Array | null, after: Uint8Array, room = MAX_DIFF_LINES, rules?: Pick<FileRules, "secretWords" | "secretEndings">): SaveDiffView {
  const next = textLines(after);
  const old = before === null ? [] : textLines(before);
  if (next === null || old === null) return { kind: Math.max(after.byteLength, before?.byteLength ?? 0) > MAX_DIFF_BYTES ? "too-big" : "binary" };
  if (before !== null && Buffer.compare(Buffer.from(before), Buffer.from(after)) === 0) return { kind: "same" };
  const edits = before === null ? next.map((_, index) => ({ kind: "+" as const, old: -1, new: index })) : diffLines(old, next);
  if (!edits) return { kind: "many" };
  const changed = edits.filter((edit) => edit.kind !== " ").length;
  // The bytes differ but no line does: only the line endings, a BOM or the encoding change.
  if (changed === 0 && before !== null) return { kind: "format" };
  // The lines worth showing: each change and CONTEXT on each side.
  const show = new Uint8Array(edits.length);
  edits.forEach((edit, index) => {
    if (edit.kind === " ") return;
    for (let i = Math.max(0, index - CONTEXT); i <= Math.min(edits.length - 1, index + CONTEXT); i++) show[i] = 1;
  });
  const lines: SaveDiffView & { kind: "lines" } = { kind: "lines", changed, lines: [], more: 0 };
  let skipped = 0;
  let shown = 0;
  for (const [index, edit] of edits.entries()) {
    if (!show[index]) {
      skipped++;
      continue;
    }
    if (shown >= room) {
      if (edit.kind !== " ") lines.more++;
      continue;
    }
    if (skipped > 0) lines.lines.push({ gap: skipped });
    skipped = 0;
    const text = edit.kind === "+" ? next[edit.new]! : old[edit.old]!;
    lines.lines.push(lineView(edit.kind, text, edit.old >= 0 ? edit.old + 1 : null, edit.new >= 0 ? edit.new + 1 : null, rules));
    shown++;
  }
  if (skipped > 0 && shown < room) lines.lines.push({ gap: skipped });
  return lines;
}
