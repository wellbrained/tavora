// Notes over the game: the settings (Keep on screen), the hotkey that opens the note, and the live view's state, the
// top of the note Tavora shows over the game while the in-game layer is closed. Pure functions, so the rules are easy
// to test; App.vue wires them to the SDK and overlay.ts draws the state.

import { unknownFields } from "@tavora/official-ui/lib/utils";
import type { JsonValue } from "@tavora/sdk";
import type { RichText } from "./notes";

/** Where the settings are kept in the module's storage of this workspace. */
export const OVER_GAME_KEY = "overGame";
/** The manifest action of the note key, and the target its hotkey is set for (one per workspace). */
export const OPEN_ACTION = "open-note";
export const KEY_TARGET = "note";

/** What the user chose for notes over this game. */
export interface OverGameSettings {
  [key: string]: JsonValue;
  /** The note stays over the game, read-only, while the in-game layer is closed. Off at first. */
  keepOnScreen: boolean;
}

/** The settings as stored, anything else falling back to the default; what a newer version added stays (unknownFields). */
export function parseOverGame(raw: JsonValue | null | undefined): OverGameSettings {
  const value = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return { ...unknownFields<JsonValue>(value, ["keepOnScreen"]), keepOnScreen: value.keepOnScreen === true };
}

// ── The live view ────────────────────────────────────────────────────

/** A piece of text with its marks, as the editor shows it. */
export interface LiveRun {
  [key: string]: JsonValue;
  text: string;
  bold: boolean;
  italic: boolean;
  strike: boolean;
  code: boolean;
  link: boolean;
}

export type LiveBlockKind = "p" | "h1" | "h2" | "h3" | "bullet" | "number" | "task" | "quote" | "code" | "rule";

/** One line or paragraph of the note. */
export interface LiveBlock {
  [key: string]: JsonValue;
  kind: LiveBlockKind;
  runs: LiveRun[];
  /** How deep in a list it sits: 0 for the first level. */
  depth: number;
  /** A ticked checklist item. */
  done: boolean;
  /** The number of a numbered list item. */
  number: number;
}

/** The theme's colours as the panel has them (CSS colour values); an empty one is left to the page's default. */
export interface LiveColors {
  [key: string]: JsonValue;
  text: string;
  heading: string;
  muted: string;
  plate: string;
  border: string;
  code: string;
}

export interface LiveNote {
  [key: string]: JsonValue;
  blocks: LiveBlock[];
  /** The note's font (an id of FONTS) and its text size in px. */
  font: string;
  size: number;
  colors: LiveColors;
}

/** Tavora takes at most 16 KB; the note's top stays well below that. */
export const LIVE_MAX_BYTES = 12_000;
/** More never fits a frame over the game. */
export const LIVE_MAX_BLOCKS = 80;
/** Characters of one block; a longer paragraph is cut there. */
export const LIVE_MAX_TEXT = 600;

type Node = { [key: string]: JsonValue };
const isNode = (value: JsonValue | undefined): value is Node => value !== null && typeof value === "object" && !Array.isArray(value);
const childrenOf = (node: Node): Node[] => (Array.isArray(node.content) ? node.content.filter(isNode) : []);
const attr = (node: Node, name: string): JsonValue | undefined => (isNode(node.attrs) ? node.attrs[name] : undefined);

/** The text of a block's inline content, with its marks; a line break stays one. Cut at LIVE_MAX_TEXT characters. */
function runsOf(node: Node): LiveRun[] {
  const runs: LiveRun[] = [];
  let left = LIVE_MAX_TEXT;
  for (const child of childrenOf(node)) {
    if (left <= 0) break;
    const text = child.type === "text" && typeof child.text === "string" ? child.text : child.type === "hardBreak" ? "\n" : "";
    if (!text) continue;
    const chars = Array.from(text);
    const piece = chars.length > left ? `${chars.slice(0, left).join("")}…` : text;
    left -= chars.length;
    const marks = new Set((Array.isArray(child.marks) ? child.marks.filter(isNode) : []).map((mark) => mark.type));
    runs.push({ text: piece, bold: marks.has("bold"), italic: marks.has("italic"), strike: marks.has("strike"), code: marks.has("code"), link: marks.has("link") });
  }
  return runs;
}

const plain = (text: string): LiveRun => ({ text, bold: false, italic: false, strike: false, code: false, link: false });

/** The blocks of a note in reading order: headings, paragraphs, list and checklist items (with their depth), quotes, code. */
function blocksOf(content: RichText): LiveBlock[] {
  const out: LiveBlock[] = [];
  const block = (kind: LiveBlockKind, runs: LiveRun[], depth = 0, extra: Partial<Pick<LiveBlock, "done" | "number">> = {}) =>
    out.push({ kind, runs, depth, done: extra.done ?? false, number: extra.number ?? 0 });
  const visit = (node: Node, depth: number, inQuote: boolean): void => {
    if (out.length >= LIVE_MAX_BLOCKS) return;
    switch (node.type) {
      case "paragraph":
        return void block(inQuote ? "quote" : "p", runsOf(node));
      case "heading": {
        const level = attr(node, "level");
        return void block(level === 1 ? "h1" : level === 2 ? "h2" : "h3", runsOf(node));
      }
      case "blockquote":
        return childrenOf(node).forEach((child) => visit(child, depth, true));
      case "codeBlock":
        return void block("code", [{ ...plain(runsOf(node).map((run) => run.text).join("")), code: true }]);
      case "horizontalRule":
        return void block("rule", []);
      case "bulletList":
      case "orderedList":
      case "taskList": {
        const start = attr(node, "start");
        let number = typeof start === "number" && Number.isFinite(start) ? Math.trunc(start) : 1;
        for (const item of childrenOf(node)) {
          const parts = childrenOf(item);
          const first = parts[0]?.type === "paragraph" ? parts.shift() : undefined;
          const runs = first ? runsOf(first) : [];
          if (node.type === "taskList") block("task", runs, depth, { done: attr(item, "checked") === true });
          else if (node.type === "orderedList") block("number", runs, depth, { number: number++ });
          else block("bullet", runs, depth);
          // A paragraph that isn't first, or a list inside the item, goes one level deeper.
          for (const child of parts) visit(child, depth + 1, inQuote);
          if (out.length >= LIVE_MAX_BLOCKS) return;
        }
        return;
      }
      default:
        // Pictures and anything a newer version adds stay out of the live view.
        return;
    }
  };
  for (const node of childrenOf(content as Node)) visit(node, 0, false);
  return out;
}

const bytes = (value: JsonValue) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

/**
 * The live state for a note: its blocks from the top, as many as stay below LIVE_MAX_BYTES (the frame over the game
 * shows what fits of them, never scrolling), in the note's font and size and the theme's colours. Empty blocks at the
 * end are left out.
 */
export function buildLiveNote(content: RichText, look: { font: string; size: number }, colors: LiveColors): LiveNote {
  const note: LiveNote = { blocks: [], font: look.font, size: look.size, colors };
  let used = bytes(note);
  for (const one of blocksOf(content)) {
    const size = bytes(one) + 1;
    if (used + size > LIVE_MAX_BYTES) break;
    note.blocks.push(one);
    used += size;
  }
  while (note.blocks.length && note.blocks.at(-1)!.kind !== "rule" && note.blocks.at(-1)!.runs.every((run) => !run.text.trim())) note.blocks.pop();
  return note;
}

/** A live state as the overlay page got it, checked: anything that isn't one reads as nothing to show. */
export function readLiveNote(raw: JsonValue | null): LiveNote | null {
  if (!isNode(raw ?? null)) return null;
  const state = raw as Node;
  const kinds: readonly LiveBlockKind[] = ["p", "h1", "h2", "h3", "bullet", "number", "task", "quote", "code", "rule"];
  const blocks = (Array.isArray(state.blocks) ? state.blocks.filter(isNode) : []).map(
    (one): LiveBlock => ({
      kind: kinds.includes(one.kind as LiveBlockKind) ? (one.kind as LiveBlockKind) : "p",
      runs: (Array.isArray(one.runs) ? one.runs.filter(isNode) : []).map((run) => ({
        text: typeof run.text === "string" ? run.text : "",
        bold: run.bold === true,
        italic: run.italic === true,
        strike: run.strike === true,
        code: run.code === true,
        link: run.link === true,
      })),
      depth: typeof one.depth === "number" && Number.isFinite(one.depth) ? Math.min(8, Math.max(0, Math.trunc(one.depth))) : 0,
      done: one.done === true,
      number: typeof one.number === "number" && Number.isFinite(one.number) ? Math.trunc(one.number) : 0,
    }),
  );
  const colors = isNode(state.colors) ? state.colors : {};
  const color = (name: string) => (typeof colors[name] === "string" ? (colors[name] as string) : "");
  return {
    blocks,
    font: typeof state.font === "string" ? state.font : "inter",
    size: typeof state.size === "number" && Number.isFinite(state.size) ? Math.min(40, Math.max(8, state.size)) : 14,
    colors: { text: color("text"), heading: color("heading"), muted: color("muted"), plate: color("plate"), border: color("border"), code: color("code") },
  };
}
