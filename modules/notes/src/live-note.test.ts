// @vitest-environment jsdom
import type { JsonValue } from "@tavora/sdk";
import { describe, expect, it } from "vitest";
import { drawNote } from "./liveNote";
import type { RichText } from "./notes";
import { buildLiveNote, LIVE_MAX_BLOCKS, LIVE_MAX_BYTES, LIVE_MAX_TEXT, parseOverGame, readLiveNote } from "./overGame";

const COLORS = { text: "white", heading: "orange", muted: "gray", plate: "black", border: "gray", code: "gray" };
const LOOK = { font: "inter", size: 14 };
const text = (value: string, marks: string[] = []): JsonValue => ({ type: "text", text: value, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) });
const paragraph = (...content: JsonValue[]): JsonValue => ({ type: "paragraph", content });
const doc = (...content: JsonValue[]): RichText => ({ type: "doc", content });
const item = (type: "listItem" | "taskItem", value: string, extra: Record<string, JsonValue> = {}, ...nested: JsonValue[]): JsonValue => ({ type, ...extra, content: [paragraph(text(value)), ...nested] });

describe("the settings", () => {
  it("start with Keep on screen off, read only a real yes, and keep what a newer version added", () => {
    expect(parseOverGame(null)).toEqual({ keepOnScreen: false });
    expect(parseOverGame({ keepOnScreen: "yes" })).toEqual({ keepOnScreen: false });
    expect(parseOverGame([true] as JsonValue)).toEqual({ keepOnScreen: false });
    const kept = parseOverGame({ keepOnScreen: true, fade: 3 });
    expect(JSON.parse(JSON.stringify({ ...kept, keepOnScreen: false }))).toEqual({ keepOnScreen: false, fade: 3 });
  });
});

describe("the live view's note", () => {
  it("has the note's blocks from the top, in the editor's kinds, marks and depths", () => {
    const content = doc(
      { type: "heading", attrs: { level: 2 }, content: [text("Boss: Crypt Warden")] },
      paragraph(text("Dodge "), text("left", ["bold", "italic"]), { type: "hardBreak" }, text("then heal")),
      { type: "taskList", content: [item("taskItem", "Sell the armor", { attrs: { checked: true } }), item("taskItem", "Craft arrows", { attrs: { checked: false } })] },
      { type: "orderedList", attrs: { start: 3 }, content: [item("listItem", "third", {}, { type: "bulletList", content: [item("listItem", "inside")] }), item("listItem", "fourth")] },
      { type: "blockquote", content: [paragraph(text("quoted"))] },
      { type: "codeBlock", content: [text("let a = 1")] },
      { type: "horizontalRule" },
      { type: "image", attrs: { blobId: "x" } },
      paragraph(text("last", ["code", "link", "strike"])),
    );
    const note = buildLiveNote(content, LOOK, COLORS);
    expect(note.blocks.map((block) => [block.kind, block.depth, block.runs.map((run) => run.text).join("")])).toEqual([
      ["h2", 0, "Boss: Crypt Warden"],
      ["p", 0, "Dodge left\nthen heal"],
      ["task", 0, "Sell the armor"],
      ["task", 0, "Craft arrows"],
      ["number", 0, "third"],
      ["bullet", 1, "inside"],
      ["number", 0, "fourth"],
      ["quote", 0, "quoted"],
      ["code", 0, "let a = 1"],
      ["rule", 0, ""],
      ["p", 0, "last"],
    ]);
    expect(note.blocks[1]!.runs[1]).toMatchObject({ text: "left", bold: true, italic: true, strike: false });
    expect(note.blocks.filter((block) => block.kind === "task").map((block) => block.done)).toEqual([true, false]);
    expect(note.blocks.filter((block) => block.kind === "number").map((block) => block.number)).toEqual([3, 4]);
    expect(note.blocks.at(-1)!.runs[0]).toMatchObject({ code: true, link: true, strike: true });
    expect(note).toMatchObject({ font: "inter", size: 14, colors: COLORS });
  });

  it("stays well below what Tavora takes, cuts long paragraphs, and leaves out empty lines at the end", () => {
    const long = "é".repeat(LIVE_MAX_TEXT + 50);
    const many = doc(...Array.from({ length: 400 }, (_, index) => paragraph(text(`${index} ${"word ".repeat(30)}`))));
    const note = buildLiveNote(many, LOOK, COLORS);
    expect(new TextEncoder().encode(JSON.stringify(note)).byteLength).toBeLessThanOrEqual(LIVE_MAX_BYTES);
    expect(note.blocks.length).toBeLessThanOrEqual(LIVE_MAX_BLOCKS);
    expect(note.blocks[0]!.runs[0]!.text.startsWith("0 ")).toBe(true);
    const cut = buildLiveNote(doc(paragraph(text(long))), LOOK, COLORS).blocks[0]!.runs[0]!.text;
    expect(Array.from(cut)).toHaveLength(LIVE_MAX_TEXT + 1);
    expect(cut.endsWith("…")).toBe(true);
    expect(buildLiveNote(doc(paragraph(text("a")), paragraph(), paragraph(text("  "))), LOOK, COLORS).blocks).toHaveLength(1);
    expect(buildLiveNote(doc(paragraph()), LOOK, COLORS).blocks).toEqual([]);
  });

  it("reads back what the panel sent, and nothing from what isn't a note", () => {
    const note = buildLiveNote(doc(paragraph(text("hi"))), LOOK, COLORS);
    expect(readLiveNote(JSON.parse(JSON.stringify(note)))).toEqual(note);
    expect(readLiveNote(null)).toBeNull();
    expect(readLiveNote("note")).toBeNull();
    expect(readLiveNote({ blocks: [{ kind: "script", runs: [{ text: 5 }], depth: 99 }], size: 900, colors: { text: 3 } })).toMatchObject({
      blocks: [{ kind: "p", runs: [{ text: "" }], depth: 8 }],
      size: 40,
      colors: { text: "" },
    });
  });
});

describe("drawing it", () => {
  it("draws the editor's elements, nests lists, and puts every text in as text", () => {
    const content = doc(
      { type: "heading", attrs: { level: 1 }, content: [text("<img src=x onerror=alert(1)>")] },
      { type: "taskList", content: [item("taskItem", "done", { attrs: { checked: true } }, { type: "taskList", content: [item("taskItem", "sub", { attrs: { checked: false } })] })] },
      { type: "orderedList", attrs: { start: 2 }, content: [item("listItem", "two")] },
      paragraph(text("bold", ["bold"])),
    );
    const root = document.createElement("div");
    drawNote(root, buildLiveNote(content, LOOK, COLORS).blocks);
    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector("h1")!.textContent).toBe("<img src=x onerror=alert(1)>");
    const task = root.querySelector<HTMLElement>('ul[data-type="taskList"] > li')!;
    expect(task.dataset.checked).toBe("true");
    expect(task.querySelector<HTMLInputElement>("label input")!.checked).toBe(true);
    // The sub-item sits in the item's text part, as in the editor.
    expect(task.querySelector(':scope > div > ul[data-type="taskList"] > li')!.textContent).toBe("sub");
    expect(root.querySelector("ol")!.getAttribute("start")).toBe("2");
    expect(root.querySelector("p > strong")!.textContent).toBe("bold");
  });
});
