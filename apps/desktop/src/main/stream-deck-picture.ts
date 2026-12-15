// Stream Deck key pictures (approved by Nik from the previews, 2026-12-15): the Keycap look of the key pack
// (apps/docs/scripts/stream-deck-keys.mjs) in Tavora's colours, 144 × 144, drawn as SVG for Elgato's app. A glyph (an
// icon, the flame, a module's picture, or a number or time), words under it as Inter outlines (stream-deck-text.ts),
// a lit or empty dot for on and off, a small mark for what kind of thing a key is for. Something that can't act now
// is drawn dim.
import { translate, type Language } from "../shared/i18n";
import { FLAME, ICONS, type IconNode } from "./stream-deck-art";
import type { KeyFace } from "./stream-deck";
import { clockText, counterText } from "./stream-deck-clock";
import { fitSize, measure, textSvg } from "./stream-deck-text";

export const KEY_SIZE = 144;
const COLOUR = { rail: "#100e0d", border: "#35302b", foreground: "#f2ece0", muted: "#9a958c", gold: "#e0a243" };
/** How wide words may be: the key less a margin each side. */
const WORDS_WIDTH = 112;

/** A key's picture before it is drawn. */
export interface KeyLook {
  glyph: { icon: string } | { flame: true } | { picture: string } | { text: string };
  /** One or two lines under the glyph. */
  label?: string | readonly [string, string];
  dim?: boolean;
  led?: "on" | "off";
  /** A small icon at the top left: what kind of thing the key is for. */
  badge?: string;
}

/** The line icons of the built-in modules (renderer ModuleIcon.vue), by module id. */
export const MODULE_LINE_ICONS: Record<string, string> = {
  "wellbrained.ai-usage": "gauge",
  "tavora.browser": "globe",
  "tavora.calculator": "calculator",
  "tavora.clock-counter": "timer",
  "tavora.notes": "notebook-pen",
  "tavora.pdf-viewer": "file-text",
  "tavora.system-monitor": "activity",
  "tavora.todos": "list-todo",
  "tavora.whiteboard": "pen-tool",
};

const attributes = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([name, value]) => `${name}="${value}"`)
    .join(" ");
const drawn = (nodes: IconNode) => nodes.map(([tag, values]) => `<${tag} ${attributes(values)}/>`).join("");
/** A module's picture may only be a data address of a PNG, JPEG or WebP (moduleIconUrl): nothing that loads. */
const isPicture = (address: string) => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(address) && address.length <= 400_000;

/** What a face looks like, in Tavora's language. */
export function lookOf(face: KeyFace, language: Language): KeyLook {
  const say = (key: Parameters<typeof translate>[1]) => translate(language, key);
  switch (face.kind) {
    case "set-up":
      return { glyph: { flame: true }, dim: true, label: say("streamDeck.key.setUp") };
    case "open":
      return { glyph: { flame: true } };
    case "overlays":
      return { glyph: { icon: "layers" }, label: say("streamDeck.key.overlays"), led: face.on ? "on" : "off", dim: face.on !== true };
    case "layer":
      return { glyph: { icon: "picture-in-picture-2" }, label: say("streamDeck.key.inGame"), led: face.on ? "on" : "off", dim: face.on !== true };
    case "overlay":
      return { glyph: { icon: face.on ? "eye" : "eye-off" }, label: face.label, led: face.on ? "on" : "off", dim: face.on !== true };
    case "module": {
      if (face.live?.kind === "counter") return { glyph: { text: counterText(face.live.value, face.live.goal) }, label: face.live.label || face.action, badge: "hash" };
      if (face.live?.kind === "clock") return { glyph: { text: clockText(face.live.seconds) }, label: face.live.label || face.action, badge: "timer", led: face.live.running ? "on" : "off", dim: !face.live.running };
      const icon = face.icon;
      const glyph = icon && "picture" in icon ? { picture: icon.picture } : { icon: icon && "line" in icon && Object.hasOwn(ICONS, icon.line) ? icon.line : "puzzle" };
      return { glyph, label: face.action };
    }
  }
}

/** Words that fit the key: the largest size from `max` down to 14 px, else cut short with an ellipsis at 14 px. */
function fitted(text: string, max: number): { text: string; size: number } {
  const size = fitSize(text, 600, WORDS_WIDTH, max, 14);
  if (measure(text, size, 600) <= WORDS_WIDTH) return { text, size };
  const letters = [...text];
  while (letters.length > 1 && measure(`${letters.join("").trimEnd()}…`, 14, 600) > WORDS_WIDTH) letters.pop();
  return { text: `${letters.join("").trimEnd()}…`, size: 14 };
}

/** A key's picture as an SVG document. `picture(moduleId)` gives a module's own picture (the face only names it). */
export function drawKey(look: KeyLook, picture: (moduleId: string) => string | null = () => null): string {
  const lines = look.label === undefined ? [] : typeof look.label === "string" ? [look.label] : [...look.label];
  const two = lines.length === 2;
  const colour = look.dim ? COLOUR.muted : COLOUR.gold;
  const words = lines.length > 0;
  let glyph = "";
  if ("flame" in look.glyph) {
    const size = words ? (two ? 58 : 70) : 92;
    const y = words ? (two ? 14 : 22 + (64 - size) / 2) : 72 - size / 2;
    // The flame's ids are its own: one key's picture holds one flame.
    glyph = `<g opacity="${look.dim ? 0.38 : 1}"${look.dim ? ' filter="url(#grey)"' : ""}><svg x="${72 - size / 2}" y="${y}" width="${size}" height="${size}" viewBox="${FLAME.viewBox}">${FLAME.body}</svg></g>`;
  } else if ("icon" in look.glyph) {
    const size = words ? (two ? 50 : 62) : 80;
    const y = words ? (two ? 18 : 22 + (64 - size) / 2) : 72 - size / 2;
    glyph = `<g transform="translate(${72 - size / 2} ${y}) scale(${size / 24})" fill="none" stroke="${colour}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${drawn(Object.hasOwn(ICONS, look.glyph.icon) ? ICONS[look.glyph.icon]! : ICONS.puzzle!)}</g>`;
  } else if ("picture" in look.glyph) {
    const address = picture(look.glyph.picture);
    const size = words ? (two ? 52 : 60) : 80;
    glyph =
      address && isPicture(address)
        ? `<image href="${address}" x="${72 - size / 2}" y="${words ? (two ? 16 : 24) : 72 - size / 2}" width="${size}" height="${size}" opacity="${look.dim ? 0.5 : 1}"/>`
        : `<g transform="translate(${72 - 31} 24) scale(${62 / 24})" fill="none" stroke="${colour}" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${drawn(ICONS.puzzle!)}</g>`;
  } else {
    // A number or time: as big as fits, down to 16 px (counterText keeps it short: "99.9k/999k" at most).
    const size = fitSize(look.glyph.text, 700, 120, 54, 16);
    glyph = textSvg(look.glyph.text, { x: 72, y: words ? 80 : 90, size, weight: 700, fill: colour });
  }
  const badge = look.badge
    ? `<g transform="translate(16 15) scale(${22 / 24})" fill="none" stroke="${COLOUR.muted}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${drawn(Object.hasOwn(ICONS, look.badge) ? ICONS[look.badge]! : [])}</g>`
    : "";
  const led =
    look.led === "on"
      ? `<circle cx="120" cy="24" r="8" fill="${COLOUR.gold}" opacity=".28"/><circle cx="120" cy="24" r="5" fill="${COLOUR.gold}"/>`
      : look.led === "off"
        ? `<circle cx="120" cy="24" r="5" fill="none" stroke="${COLOUR.muted}" stroke-width="2"/>`
        : "";
  const fill = look.dim ? COLOUR.muted : COLOUR.foreground;
  let text = "";
  if (two) {
    const size = Math.min(...lines.map((line) => fitted(line, 19).size));
    text = lines.map((line, index) => textSvg(fitted(line, size).text, { x: 72, y: index ? 128 : 106, size, weight: 600, fill })).join("");
  } else if (words) {
    const { text: line, size } = fitted(lines[0]!, 21);
    text = textSvg(line, { x: 72, y: 120, size, weight: 600, fill });
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${KEY_SIZE} ${KEY_SIZE}" width="${KEY_SIZE}" height="${KEY_SIZE}">
<defs><linearGradient id="face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b2622"/><stop offset="1" stop-color="#1c1815"/></linearGradient><filter id="grey"><feColorMatrix type="saturate" values="0"/></filter></defs>
<rect width="144" height="144" fill="${COLOUR.rail}"/>
<rect x="6" y="8" width="132" height="132" rx="4" fill="#000" opacity=".5"/>
<rect x="6" y="6" width="132" height="132" rx="4" fill="url(#face)" stroke="${COLOUR.border}"/>
<rect x="7" y="7" width="130" height="1" fill="#fff" opacity=".1"/>
<rect x="7" y="136" width="130" height="1" fill="#000" opacity=".35"/>
${glyph}${badge}${led}${text}
</svg>`;
}

/** The picture of a face, in Tavora's language. */
export function paintKey(face: KeyFace, language: Language, picture?: (moduleId: string) => string | null): string {
  return drawKey(lookOf(face, language), picture);
}
