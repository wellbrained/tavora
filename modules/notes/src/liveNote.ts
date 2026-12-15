// Draws the live view's note (overGame.ts LiveNote) as the editor's own elements, so note-content.css styles it the same.
// Everything goes in as text: nothing the note holds is read as markup.
import { fontStack } from "./notes";
import type { LiveBlock, LiveNote, LiveRun } from "./overGame";

/** The theme's colours the panel sent, as the variables note-content.css reads. */
const COLOR_VARS: Record<keyof LiveNote["colors"], string> = {
  text: "--foreground",
  heading: "--primary",
  muted: "--muted-foreground",
  plate: "--card",
  border: "--border",
  code: "--muted",
};

/** Sets the plate's colours (each only when it is a colour; the page's own default otherwise), font and size. */
export function styleNote(plate: HTMLElement, note: LiveNote): void {
  for (const [key, name] of Object.entries(COLOR_VARS) as [keyof LiveNote["colors"], string][]) {
    const value = note.colors[key];
    if (typeof value === "string" && value && CSS.supports("color", value)) plate.style.setProperty(name, value);
    else plate.style.removeProperty(name);
  }
  plate.style.setProperty("--note-font", fontStack(note.font));
  plate.style.setProperty("--note-size", `${note.size}px`);
}

/** A run of text in its marks. */
function runNode(run: LiveRun): Node {
  let node: Node = document.createTextNode(run.text);
  const wrap = (tag: string) => {
    const element = document.createElement(tag);
    element.append(node);
    node = element;
  };
  if (run.code) wrap("code");
  if (run.bold) wrap("strong");
  if (run.italic) wrap("em");
  if (run.strike) wrap("s");
  if (run.link) wrap("a");
  return node;
}

function textBlock(tag: string, block: Pick<LiveBlock, "runs">): HTMLElement {
  const element = document.createElement(tag);
  element.append(...block.runs.map(runNode));
  return element;
}

const LIST_TAG = { bullet: "ul", number: "ol", task: "ul" } as const;
type ListKind = keyof typeof LIST_TAG;
const isListKind = (kind: LiveBlock["kind"]): kind is ListKind => Object.hasOwn(LIST_TAG, kind);

/** One list item as the editor draws it; a checklist item with its box and its text in a `div`. */
function listItem(kind: ListKind, block: LiveBlock): HTMLElement {
  const item = document.createElement("li");
  if (kind !== "task") {
    item.append(textBlock("p", block));
    return item;
  }
  item.dataset.checked = String(block.done);
  const label = document.createElement("label");
  const box = document.createElement("input");
  box.type = "checkbox";
  box.checked = block.done;
  box.disabled = true;
  box.tabIndex = -1;
  label.append(box);
  const text = document.createElement("div");
  text.append(textBlock("p", block));
  item.append(label, text);
  return item;
}

/** The note's blocks as the editor's elements, list items gathered into their (nested) lists, in place of what `root` had. */
export function drawNote(root: HTMLElement, blocks: readonly LiveBlock[]): void {
  const out: HTMLElement[] = [];
  /** The lists open now, the deepest last. */
  const open: { kind: ListKind; depth: number; list: HTMLElement }[] = [];
  for (const block of blocks) {
    const kind = block.kind;
    if (isListKind(kind)) {
      while (open.length && (open.at(-1)!.depth > block.depth || (open.at(-1)!.depth === block.depth && open.at(-1)!.kind !== kind))) open.pop();
      if (!open.length || open.at(-1)!.depth < block.depth) {
        const list = document.createElement(LIST_TAG[kind]);
        if (kind === "task") list.dataset.type = "taskList";
        if (kind === "number" && block.number !== 1) list.setAttribute("start", String(block.number));
        // A deeper list goes into the item above it (a checklist item's text part); the first one onto the page.
        const above = open.at(-1)?.list.lastElementChild;
        const holder = above?.querySelector(":scope > div") ?? above;
        if (holder) holder.append(list);
        else out.push(list);
        open.push({ kind, depth: block.depth, list });
      }
      open.at(-1)!.list.append(listItem(kind, block));
      continue;
    }
    open.length = 0;
    if (kind === "rule") out.push(document.createElement("hr"));
    else if (kind === "code") {
      const pre = document.createElement("pre");
      pre.append(textBlock("code", { runs: block.runs.map((run) => ({ ...run, code: false })) }));
      out.push(pre);
    } else if (kind === "quote") {
      const quote = document.createElement("blockquote");
      quote.append(textBlock("p", block));
      out.push(quote);
    } else out.push(textBlock(kind, block));
  }
  root.replaceChildren(...out);
}
