<script setup lang="ts">
// The layer over the Overlay layout's canvas: a transparent page that takes the mouse (the live pages below it can't) and
// draws what the user works with: each item's outline, the selection with its eight handles, the key of a toggle
// item, and the guide lines while something snaps. Dragging works in canvas units (the game window at 1080 high); the
// main process moves the live pages and keeps the result. Holding Alt places freely. A double-click opens the item's settings. The selected item gets a small
// toolbar (what the user picked in Customize toolbar) at its top right, above it, or below it where there is no room above. A right-click or the menu key opens the frame menu next to the frame.
// Several can be selected: Ctrl (Cmd on a Mac) or Shift and a click adds or takes one away, and a box drawn on the empty
// canvas selects every frame it touches. They move together (drag or the arrow keys) and share one toolbar (Hide, Reset
// position, Reset size, Remove) over the box around them.
// The canvas can be smaller than the frame menu: while the menu (or Customize toolbar) is open, the layer's view takes the
// whole window (main/overlay-canvas.ts) and the layer draws the canvas where it was, so nothing moves and the menu fits.
import { Lock } from "@lucide/vue";
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from "vue";
import { Badge } from "@tavora/official-ui/components/ui/badge";
import { Button } from "@tavora/official-ui/components/ui/button";
import { ContextMenu, ContextMenuTrigger } from "@tavora/official-ui/components/ui/context-menu";
import { Popover, PopoverAnchor, PopoverContent } from "@tavora/official-ui/components/ui/popover";
import { Kbd } from "@tavora/official-ui/components/ui/kbd";
import { Tooltip, isTruncated, useTooltip } from "@tavora/official-ui/components/tooltip";
import { bindDrag, type DragDelta } from "@tavora/official-ui/lib/bind-drag";
import { cn } from "@tavora/official-ui/lib/utils";
import { hotkeyKeys } from "../../../shared/hotkey-keys";
import { boundsOf, snapMove, snapResize, touches, type Edges, type Guide } from "../../../shared/layout-math";
import type { LayoutItemView } from "../../../shared/layout-view";
import type { Rect } from "../../../shared/overlay-anchor";
import { resizeContentRect } from "../../../shared/overlay-content";
import { holdShape, resizeFloor } from "../../../shared/overlay-minimum";
import { SAMPLE_TAG, SMALL_FRAME_HEIGHT, sampleTagPlaces } from "../../../shared/sample-tag";
import { state } from "../../host";
import { t } from "../../i18n";
import { isGroupAction, offered, selectionOf } from "../../../shared/layout-toolbar";
import FrameMenu from "./FrameMenu.vue";
import FrameToolbar from "./FrameToolbar.vue";
import ToolbarCustomize from "./ToolbarCustomize.vue";
import { canvasPlace, selectedItems, send, useLayoutKeys, view } from "./layout-state";

useLayoutKeys();

const root = ref<HTMLElement>();
/** A frame's name cut short says itself whole in this tooltip, and only then. */
const tip = useTooltip<string>();
// The canvas's size, from the canvas's own box: while the view is grown that is not the window's.
const width = ref(1);
const height = ref(1);
let observer: ResizeObserver | undefined;
onMounted(() => {
  observer = new ResizeObserver(() => {
    width.value = root.value?.clientWidth || 1;
    height.value = root.value?.clientHeight || 1;
  });
  if (root.value) observer.observe(root.value);
  placeRoot();
  root.value?.focus();
  // A page that was loaded again knows of no drag; the main process may still hold where the last one was.
  send({ type: "drag-end" });
  addEventListener("blur", gesture.cancel);
  addEventListener("keydown", menuKey);
  addEventListener("resize", placeRoot);
  addEventListener("pointerdown", pressed, true);
  // On the window, so the frame's own handler (`aim`) has run first.
  addEventListener("contextmenu", letGo);
  addEventListener("blur", letGo);
});
onBeforeUnmount(() => {
  observer?.disconnect();
  removeEventListener("blur", gesture.cancel);
  removeEventListener("keydown", menuKey);
  removeEventListener("resize", placeRoot);
  removeEventListener("pointerdown", pressed, true);
  removeEventListener("contextmenu", letGo);
  removeEventListener("blur", letGo);
  tellGrown(false);
});

/**
 * While the view is as big as the window (grown for a menu), the canvas is drawn where it is in the window; else it fills
 * the view. Set on the element at once, in the resize event, so the first frame at the new size is already right.
 */
function placeRoot() {
  const element = root.value;
  const place = canvasPlace.value;
  if (!element) return;
  const grown = place !== null && Math.abs(innerWidth - place.area.width) <= 1 && Math.abs(innerHeight - place.area.height) <= 1;
  const box = grown ? place.canvas : null;
  // What the flow is in, for tests and docs/state-machines.md: on the canvas, or grown over the window.
  element.dataset.status = box ? "grown" : "canvas";
  element.style.position = box ? "fixed" : "";
  element.style.left = box ? `${box.x - place!.area.x}px` : "";
  element.style.top = box ? `${box.y - place!.area.y}px` : "";
  element.style.width = box ? `${box.width}px` : "";
  element.style.height = box ? `${box.height}px` : "";
}
watch(canvasPlace, placeRoot);

/** Screen pixels per canvas unit. */
const scale = computed(() => (view.value ? width.value / view.value.canvas.width : 1));
const mac = navigator.platform.startsWith("Mac");

/**
 * One gesture at a time: a frame moved or resized, or a box drawn on the empty canvas. It begins 3 px from the press;
 * the window losing the focus puts it back too. Escape keeps its own meaning here: it lets go of the selection.
 */
const gesture = bindDrag({ threshold: 3, escape: false });

interface Drag {
  /** The frame grabbed; with `edges`, the one resized. */
  id: string;
  /** Every frame that moves (the grabbed one and the others selected with it). */
  ids: string[];
  edges: Edges | null;
  origins: Record<string, Rect>;
  /** A click on one of several selected frames that didn't move selects only it. */
  only: string | null;
  moved: boolean;
}
const drag = ref<Drag | null>(null);
/** Where the items are while being dragged, and until the main process has sent the result. */
const local = shallowRef<Record<string, Rect>>({});
const guides = ref<Guide[]>([]);
let frame = 0;
let pending: { id: string; rect: Rect }[] | null = null;
/** Numbers each drop (LayoutMessage commit `drop`), from the time the page loaded so a page loaded again never repeats one. */
let drops = Date.now();
/** The last drop the main process has not answered yet: until a view names it, what was dropped stays where it was let go. */
let awaiting: number | null = null;

// A view that answers the last drop has the frames where the main process put them; one sent before that still has the old places.
watch(view, (next) => {
  if (awaiting !== null && next?.dropped === awaiting) awaiting = null;
  if (!drag.value && awaiting === null) local.value = {};
});

const shown = computed(() => (view.value?.items ?? []).filter((item) => !item.hiddenOnCanvas));
/** The selected frames, and while a box is drawn, the ones it will select. */
const chosen = computed(() => new Set(band.value ? band.value.ids : (view.value?.selected ?? [])));
/** Exactly one frame is selected: it has handles to resize and the full toolbar. */
const single = computed(() => (chosen.value.size === 1 ? (view.value?.selection ?? null) : null));
const rectOf = (item: LayoutItemView): Rect => local.value[item.id] ?? item.placed;
/** A frame's place in screen pixels. */
const onScreen = (item: LayoutItemView): Rect => {
  const rect = rectOf(item);
  const k = scale.value;
  return { x: rect.x * k, y: rect.y * k, width: rect.width * k, height: rect.height * k };
};
const styleOf = (item: LayoutItemView) => {
  const rect = onScreen(item);
  return { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.width}px`, height: `${rect.height}px` };
};
const tagFrames = computed(() => shown.value.map((item) => ({ id: item.id, rect: onScreen(item), sample: item.live && item.sample === "shown", locked: item.locked })));
/** Where each frame's "Sample" tag goes (sample-tag.ts); it moves along while frames are dragged. The toolbar keeps clear of the selected frames' own. */
const restingTags = computed(() => sampleTagPlaces(tagFrames.value, { width: width.value, height: height.value }));
/** The same, with any tag the toolbar would cover moved aside. */
const sampleTags = computed(() => {
  return toolbar.value ? sampleTagPlaces(tagFrames.value, { width: width.value, height: height.value }, toolbar.value.box) : restingTags.value;
});
/**
 * How a frame with its sample hidden says so, by its room on screen: a low one in one line, a narrow one with the short
 * button, and one too small for a button with the words alone (the switch in the Sources is the way back).
 */
function hiddenLook(item: LayoutItemView) {
  const frame = onScreen(item);
  const line = frame.height < SMALL_FRAME_HEIGHT;
  return { line, button: !line || (frame.width >= 130 && frame.height >= 28), short: line || frame.width < 140 };
}
function showSamples() {
  send({ type: "samples", show: true });
  // The button goes with the click: the keys go back to the layer.
  root.value?.focus();
}
const tagClass = (id: string) => {
  const place = sampleTags.value.get(id);
  if (!place || place.side === "inside") return [place?.top ? "top-1" : "bottom-1", place?.end ? "right-1" : "left-1"];
  return [place.side === "below" ? "top-full mt-2" : "bottom-full mb-2", place.end ? "right-0" : "left-0"];
};

const HANDLES = [
  { edge: "tl", edges: { left: true, top: true }, cursor: "nwse-resize", at: "left-0 top-0 -translate-x-1/2 -translate-y-1/2" },
  { edge: "t", edges: { top: true }, cursor: "ns-resize", at: "left-1/2 top-0 -translate-x-1/2 -translate-y-1/2" },
  { edge: "tr", edges: { right: true, top: true }, cursor: "nesw-resize", at: "right-0 top-0 translate-x-1/2 -translate-y-1/2" },
  { edge: "r", edges: { right: true }, cursor: "ew-resize", at: "right-0 top-1/2 translate-x-1/2 -translate-y-1/2" },
  { edge: "br", edges: { right: true, bottom: true }, cursor: "nwse-resize", at: "right-0 bottom-0 translate-x-1/2 translate-y-1/2" },
  { edge: "b", edges: { bottom: true }, cursor: "ns-resize", at: "left-1/2 bottom-0 -translate-x-1/2 translate-y-1/2" },
  { edge: "bl", edges: { left: true, bottom: true }, cursor: "nesw-resize", at: "left-0 bottom-0 -translate-x-1/2 translate-y-1/2" },
  { edge: "l", edges: { left: true }, cursor: "ew-resize", at: "left-0 top-1/2 -translate-x-1/2 -translate-y-1/2" },
] as const satisfies readonly { edge: string; edges: Edges; cursor: string; at: string }[];

/** A rectangle moved back onto the canvas where it ran past an edge (its size stays, as far as the canvas allows). */
function onCanvas(rect: Rect, canvas: { width: number; height: number }): Rect {
  const width = Math.min(rect.width, canvas.width);
  const height = Math.min(rect.height, canvas.height);
  return { x: Math.min(canvas.width - width, Math.max(0, rect.x)), y: Math.min(canvas.height - height, Math.max(0, rect.y)), width, height };
}

/** Ctrl or Cmd, or Shift: a click adds to the selection or takes away from it. */
const adds = (event: PointerEvent | MouseEvent) => event.shiftKey || (mac ? event.metaKey : event.ctrlKey);

function begin(event: PointerEvent, item: LayoutItemView, edges: Edges | null) {
  if (event.button !== 0) return;
  event.stopPropagation();
  // The layer takes the pointer for the drag, so the name's own leave never comes: its tooltip goes now.
  tip.hide();
  root.value?.focus();
  const selected = view.value?.selected ?? [];
  let ids: string[];
  let only: string | null = null;
  if (edges) ids = [item.id];
  else if (adds(event)) {
    // Taken away: nothing to drag. Added: it moves with the others at once.
    if (selected.includes(item.id)) {
      send({ type: "select", ids: selected.filter((id) => id !== item.id) });
      return;
    }
    ids = [...selected, item.id];
    send({ type: "select", ids });
  } else if (selected.includes(item.id) && selected.length > 1) {
    ids = selected;
    only = item.id;
  } else {
    ids = [item.id];
    if (view.value?.selection !== item.id || selected.length !== 1) send({ type: "select", id: item.id });
  }
  // Set up once a gesture still going on is put back, so its clean-up can't clear this one.
  gesture.start(
    event,
    () => {
      // A locked frame is selected and clicked like any other, but never moves (with others, they move and it stays).
      const moving = shown.value.filter((one) => ids.includes(one.id) && !one.locked);
      drag.value = { id: item.id, ids: moving.map((one) => one.id), edges, origins: Object.fromEntries(moving.map((one) => [one.id, rectOf(one)])), only, moved: false };
      return { move, drop: end, release: end, cancel: abort };
    },
    { capture: root.value },
  );
}

function move(event: PointerEvent, delta: DragDelta) {
  const current = drag.value;
  const now = view.value;
  if (!current || !now || current.ids.length === 0) return;
  const dx = delta.x / scale.value;
  const dy = delta.y / scale.value;
  current.moved = true;
  const others = shown.value.filter((item) => !current.ids.includes(item.id)).map(rectOf);
  const options = { cell: now.cell, threshold: 8 / scale.value, free: event.altKey };
  let rects: Record<string, Rect>;
  if (current.edges) {
    const origin = current.origins[current.id]!;
    const pulled = {
      x: origin.x + (current.edges.left ? dx : 0),
      y: origin.y + (current.edges.top ? dy : 0),
      width: origin.width + (current.edges.right ? dx : 0) - (current.edges.left ? dx : 0),
      height: origin.height + (current.edges.bottom ? dy : 0) - (current.edges.top ? dy : 0),
    };
    const item = shown.value.find((one) => one.id === current.id);
    if (item?.natural) {
      // A frame that follows its content scales in the content's shape, so it doesn't snap to the grid or to other frames.
      rects = { [current.id]: onCanvas(resizeContentRect(origin, pulled, item.natural, item.scale, 1, now.minSize).rect, now.canvas) };
      guides.value = [];
    } else {
      const result = snapResize(pulled, current.edges, now.canvas, others, options, item ? resizeFloor(item.min, origin, now.minSize) : now.minSize);
      rects = { [current.id]: item ? holdShape(result.rect, origin, item.min, current.edges) : result.rect };
      guides.value = result.guides;
    }
  } else {
    // The box around the frames snaps (and stays on the canvas); each frame moves by as much, so they keep their places to each other.
    const box = boundsOf(Object.values(current.origins))!;
    const result = snapMove({ ...box, x: box.x + dx, y: box.y + dy }, now.canvas, others, options);
    const shiftX = result.rect.x - box.x;
    const shiftY = result.rect.y - box.y;
    rects = Object.fromEntries(Object.entries(current.origins).map(([id, rect]) => [id, { ...rect, x: rect.x + shiftX, y: rect.y + shiftY }]));
    guides.value = result.guides;
  }
  local.value = { ...local.value, ...rects };
  // The live pages follow, once per frame.
  pending = Object.entries(rects).map(([id, rect]) => ({ id, rect }));
  frame ||= requestAnimationFrame(() => {
    frame = 0;
    if (pending) send({ type: "drag", rects: pending });
  });
}

function end() {
  const current = drag.value;
  if (!current) return;
  drag.value = null;
  guides.value = [];
  cancelAnimationFrame(frame);
  frame = 0;
  pending = null;
  if (!current.moved) {
    // A drop answered while the button was down shows where the main process put it.
    if (awaiting === null) local.value = {};
    // A click on one of several selected frames: only that one stays selected.
    if (current.only) send({ type: "select", id: current.only });
    return;
  }
  const rects = current.ids.flatMap((id) => (local.value[id] ? [{ id, rect: local.value[id]! }] : []));
  if (!rects.length) return;
  // The view that answers it always comes, as it names this drop.
  awaiting = ++drops;
  if (rects.length === 1) send({ type: "commit", ...rects[0]!, drop: awaiting });
  else send({ type: "commit", rects, drop: awaiting });
}

/** The pointer was lost (cancelled, the window lost the focus): the drag ends without a drop, and the items stay where they were. */
function abort() {
  const current = drag.value;
  if (!current) return;
  drag.value = null;
  guides.value = [];
  cancelAnimationFrame(frame);
  frame = 0;
  pending = null;
  // A drop not answered yet keeps its frames where they were let go; these go back to where this drag took them from.
  local.value = awaiting === null ? {} : { ...local.value, ...current.origins };
  send({ type: "drag-end" });
}

/** A double-click on the selected item opens its settings (the pointer is captured by the layer, so the click lands here). */
function openSettingsAt(event: MouseEvent) {
  const item = shown.value.find((candidate) => candidate.id === single.value);
  const box = root.value?.getBoundingClientRect();
  if (!item || !box) return;
  const rect = rectOf(item);
  const x = (event.clientX - box.left) / scale.value;
  const y = (event.clientY - box.top) / scale.value;
  if (x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height) send({ type: "settings", id: item.id });
}

// ── The box drawn on the empty canvas ───────────────────────────────

interface Band {
  /** Where it started and where the pointer is, in canvas units. */
  from: { x: number; y: number };
  to: { x: number; y: number };
  /** What was selected before, kept with Ctrl, Cmd or Shift. */
  base: string[];
  /** What it selects now: the base and every frame it touches. */
  ids: string[];
  /** Past the threshold: it is drawn and selects what it touches. */
  moved: boolean;
}
const band = ref<Band | null>(null);

function pointAt(event: PointerEvent): { x: number; y: number } {
  const box = root.value?.getBoundingClientRect();
  return { x: (event.clientX - (box?.left ?? 0)) / scale.value, y: (event.clientY - (box?.top ?? 0)) / scale.value };
}

const bandRect = computed<Rect | null>(() => {
  const current = band.value;
  if (!current) return null;
  return { x: Math.min(current.from.x, current.to.x), y: Math.min(current.from.y, current.to.y), width: Math.abs(current.to.x - current.from.x), height: Math.abs(current.to.y - current.from.y) };
});

function beginBand(event: PointerEvent) {
  root.value?.focus();
  if (event.button !== 0) return;
  gesture.start(
    event,
    () => {
      const base = adds(event) ? [...(view.value?.selected ?? [])] : [];
      const at = pointAt(event);
      band.value = { from: at, to: at, base, ids: base, moved: false };
      return { move: moveBand, drop: endBand, release: endBand, cancel: () => (band.value = null) };
    },
    { capture: root.value },
  );
}

function moveBand(event: PointerEvent) {
  const current = band.value;
  if (!current) return;
  const to = pointAt(event);
  const rect = { x: Math.min(current.from.x, to.x), y: Math.min(current.from.y, to.y), width: Math.abs(to.x - current.from.x), height: Math.abs(to.y - current.from.y) };
  const touched = shown.value.filter((item) => touches(rect, rectOf(item))).map((item) => item.id);
  band.value = { ...current, to, moved: true, ids: [...current.base, ...touched.filter((id) => !current.base.includes(id))] };
}

function endBand() {
  const current = band.value;
  if (!current) return;
  band.value = null;
  // A click on the empty canvas lets go of the selection (with Ctrl or Shift, it keeps it).
  // Copies: what is sent can't be the page's own reactive lists.
  send({ type: "select", ids: [...(current.moved ? current.ids : current.base)] });
}

/** A toolbar button's width in screen pixels, with the gap between buttons; a submenu button has its small arrow too. */
const BUTTON = { width: 30, group: 42, padding: 10, height: 38, gap: 12 } as const;

/** Where the toolbar sits: at the top right of the selected frames, above them (below them when there is no room above, else inside their top edge). It keeps clear of their own "Sample" tags. */
const toolbar = computed(() => {
  if (drag.value || band.value) return null;
  const setting = view.value?.toolbar;
  if (!setting?.show || !setting.buttons.length) return null;
  const items = selectedItems(view.value).filter((item) => !item.hiddenOnCanvas);
  const rect = boundsOf(items.map(rectOf));
  if (!rect) return null;
  const k = scale.value;
  const selection = selectionOf(items);
  const bar = BUTTON.padding + setting.buttons.filter((id) => offered(id, selection)).reduce((sum, id) => sum + (isGroupAction(id) ? BUTTON.group : BUTTON.width), 0);
  // The usual gap, or more where a tag of a selected frame reaches past that side of the box around them.
  const gapPast = (side: "above" | "below") => {
    const reaches = items
      .filter((item) => restingTags.value.get(item.id)?.side === side)
      .map((item) => {
        const frame = onScreen(item);
        return SAMPLE_TAG.height - (side === "above" ? frame.y - rect.y * k : (rect.y + rect.height) * k - frame.y - frame.height);
      });
    return Math.max(BUTTON.gap, ...reaches.map((reach) => reach + 8));
  };
  let side: "top" | "bottom" = "top";
  let y = rect.y * k - BUTTON.height - gapPast("above");
  if (y < 0) {
    side = "bottom";
    y = (rect.y + rect.height) * k + gapPast("below");
    if (y + BUTTON.height > height.value) y = Math.max(0, Math.min(rect.y * k + BUTTON.gap, height.value - BUTTON.height));
  }
  // Its right edge is the frame's right edge; a frame too close to the left edge pushes it to the canvas's left edge instead.
  const edge = (rect.x + rect.width) * k;
  const style = edge >= bar ? { right: `${Math.max(0, width.value - edge)}px`, top: `${y}px` } : { left: "0px", top: `${y}px` };
  // Where that puts it, for the tags to step aside.
  const box = { x: edge >= bar ? Math.min(edge, width.value) - bar : 0, y, width: bar, height: BUTTON.height };
  return { items, side, style, box };
});

// ── The right-click menu ───────────────────────────────────────────

/** The frame the menu was opened on; the menu is for the selected frames when it is one of them, else for it alone. */
const menuId = ref<string | null>(null);
const menuItems = computed(() => {
  const selected = selectedItems(view.value);
  const own = shown.value.filter((item) => item.id === menuId.value);
  return selected.some((item) => item.id === menuId.value) ? selected.filter((item) => !item.hiddenOnCanvas) : own;
});
/** The frames' elements, to open the menu from the keyboard next to a frame. */
const frameEls = new Map<string, HTMLElement>();
const setEl = (id: string, el: unknown) => (el instanceof HTMLElement ? frameEls.set(id, el) : frameEls.delete(id));

/** A right-click selects the frame when it isn't selected already, then the menu opens (the kit's trigger does that, next to the frame). */
function aim(item: LayoutItemView) {
  menuId.value = item.id;
  // This right-click opens the frame's menu: a menu still closing on another frame no longer counts, so the layer stays grown.
  menuOpen.value = item.id;
  if (!(view.value?.selected ?? []).includes(item.id)) send({ type: "select", id: item.id });
}

// ── Customize toolbar… ─────────────────────────────────────────────

const customizing = ref(false);
const customAnchor = shallowRef<HTMLElement | null>(null);

/** The popover points at the toolbar, or at the frame when the toolbar is off. */
function customizeAnchor(): HTMLElement | null {
  const bar = view.value?.toolbar.show ? root.value?.querySelector<HTMLElement>('[data-testid="layout-frame-toolbar"]') : null;
  return bar ?? (menuId.value ? (frameEls.get(menuId.value) ?? null) : null);
}

/** Customize toolbar… was picked: the popover opens once the menu has closed and let go of the focus, or it would take it back. */
let customizeNext = false;
function customize() {
  customizeNext = true;
}

/** The menu closed: the keyboard goes back to the layer, or to the popover that was asked for. */
function menuClosed(id: string) {
  // Another frame's menu has opened meanwhile: it has the keyboard, and Customize toolbar was dropped by the right-click.
  if (menuOpen.value !== null && menuOpen.value !== id) {
    customizeNext = false;
    return;
  }
  const gone = () => menuOpen.value === id && (menuOpen.value = null);
  if (!customizeNext) {
    gone();
    root.value?.focus();
    return;
  }
  customizeNext = false;
  // The layer stays grown from the menu to the popover: the popover is shown before the menu counts as gone.
  requestAnimationFrame(() => {
    customAnchor.value = customizeAnchor();
    customizing.value = customAnchor.value !== null;
    popoverShown.value = customizing.value;
    gone();
  });
}

// The toolbar comes and goes while its buttons are ticked: the popover follows whatever is there.
watch(
  () => [view.value?.toolbar.show, view.value?.toolbar.buttons.length === 0, toolbar.value === null],
  async () => {
    if (!customizing.value) return;
    await nextTick();
    customAnchor.value = customizeAnchor();
  },
);

// ── The layer grows while a menu of its own is open ────────────────

/**
 * The frame whose menu is shown: from its opening (`update:open`) until it has gone, closing motion included, which
 * the menu says with `closed` (its close-auto-focus). No timer decides it.
 */
const menuOpen = ref<string | null>(null);
/** The Customize toolbar popover is shown: from its opening until it has gone (its close-auto-focus). */
const popoverShown = ref(false);
function menuOpened(id: string, open: boolean) {
  if (open) menuOpen.value = id;
}
// A frame that goes takes its menu with it, and another setup has other frames.
watch(shown, (items) => {
  if (menuOpen.value !== null && !items.some((item) => item.id === menuOpen.value)) menuOpen.value = null;
});
watch(
  () => view.value?.gameId,
  () => (menuOpen.value = null),
);
/**
 * A right-click while a menu is shown: the press closes that menu, and the next one opens with `contextmenu`, which
 * Windows sends only when the button is let go. The layer stays grown in between; any other press or leaving the
 * window ends it too.
 */
const pressing = ref(false);
function pressed(event: PointerEvent) {
  pressing.value = event.button === 2 && (menuOpen.value !== null || popoverShown.value);
}
const letGo = () => (pressing.value = false);
/** A menu or the Customize toolbar popover is shown, or a right-click may open the next: the layer needs the whole window. */
const growing = computed(() => menuOpen.value !== null || popoverShown.value || pressing.value);
let grown = false;
function tellGrown(open: boolean) {
  if (open === grown) return;
  grown = open;
  send({ type: "menu", open });
}
watch(growing, tellGrown);

/** The menu key and Shift+F10 open the menu for the selected frames, next to the first of them. */
function menuKey(event: KeyboardEvent) {
  if (event.key !== "ContextMenu" && !(event.key === "F10" && event.shiftKey)) return;
  if (!root.value || (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable], [role=menu], [role=dialog]"))) return;
  const first = selectedItems(view.value).find((item) => !item.hiddenOnCanvas);
  const el = first ? frameEls.get(first.id) : undefined;
  if (!first || !el) return;
  event.preventDefault();
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
}

/** The empty canvas names the side the Sources list is on (Settings > Overlays puts it left or right). */
const emptyHint = computed(() => t(state.value?.gameOverlays.sidebar === "left" ? "overlays.layout.addHint.left" : "overlays.layout.addHint.right"));

/** The frames being moved lift a little (scale only: they sit over a running game, so no shadow or blur) and settle when let go. */
const lifted = computed(() => new Set(drag.value?.moved && !drag.value.edges ? drag.value.ids : []));

const keyOf = (item: LayoutItemView) => (item.mode === "toggle" && item.hotkey ? hotkeyKeys(item.hotkey.accelerator, mac) : []);
</script>

<template>
  <div
    ref="root"
    class="canvas-layer relative h-screen w-screen overflow-hidden outline-none select-none"
    tabindex="0"
    @pointerdown.self="beginBand"
    @dblclick="openSettingsAt"
  >
    <!-- An empty setup says where to find something to add instead of staying blank. -->
    <p
      v-if="view && !view.items.length"
      class="text-muted-foreground pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sm"
      data-testid="layout-canvas-empty"
    >
      {{ emptyHint }}
    </p>
    <ContextMenu v-for="item in shown" :key="item.id" @update:open="(open: boolean) => menuOpened(item.id, open)">
      <ContextMenuTrigger as-child>
        <div
          :ref="(el) => setEl(item.id, el)"
          :style="{ ...styleOf(item), zIndex: item.z }"
          :class="
            cn(
              'absolute box-border transition-[scale] duration-(--duration-reorder) ease-(--ease-out-strong)',
              item.locked ? 'cursor-default' : 'cursor-move',
              lifted.has(item.id) && 'motion-safe:scale-[1.03]',
              item.live ? 'border border-dashed border-white/40' : 'bg-card/85 border-border border',
              item.off && !item.live && 'opacity-50',
              chosen.has(item.id) && 'border-primary border-2 border-solid',
            )
          "
          :data-testid="`layout-item-${item.id}`"
          :data-selected="chosen.has(item.id) || undefined"
          :data-locked="item.locked || undefined"
          @pointerdown="begin($event, item, null)"
          @contextmenu="aim(item)"
        >
          <!-- The name ends in "…" before the keys, which keep their size and place; a cut name says itself whole in the tooltip. -->
          <div v-if="!item.live" class="flex items-start justify-end" data-testid="layout-frame-head">
            <span
              class="text-foreground min-w-0 flex-1 truncate px-2 py-1 text-xs font-medium"
              data-testid="layout-frame-name"
              v-bind="tip.on(item.name, { when: isTruncated, side: 'top', align: 'start' })"
            >{{ item.name }}</span>
            <span v-if="keyOf(item).length" class="pointer-events-none mt-1 mr-1 flex flex-none items-center gap-0.5" :class="item.off && 'opacity-60'" data-testid="layout-frame-keys">
              <Kbd v-for="key in keyOf(item)" :key="key">{{ key }}</Kbd>
            </span>
          </div>
          <!-- Samples are off: the frame says why it is empty, with the way back where there is room. -->
          <span
            v-else-if="item.sample === 'hidden'"
            :class="cn('pointer-events-none flex h-full items-center justify-center overflow-hidden text-xs', hiddenLook(item).line ? 'gap-2 px-1' : 'flex-col gap-1 px-2 text-center', hiddenLook(item).line && item.locked && 'pr-8')"
            data-testid="layout-frame-sample-hidden"
          >
            <span v-if="!hiddenLook(item).line" class="text-foreground max-w-full truncate font-medium">{{ item.name }}</span>
            <span class="text-foreground/80 max-w-full min-w-0 truncate">{{ t("overlays.layout.sampleHidden") }}</span>
            <Button
              v-if="hiddenLook(item).button"
              type="button"
              variant="secondary"
              size="xs"
              class="bg-card pointer-events-auto flex-none cursor-pointer"
              :aria-label="t('overlays.layout.showSamples')"
              data-testid="layout-frame-show-samples"
              @pointerdown.stop
              @dblclick.stop
              @click="showSamples"
            >
              {{ t(hiddenLook(item).short ? "overlays.layout.showSamplesShort" : "overlays.layout.showSamples") }}
            </Button>
          </span>
          <span v-else-if="item.idle" class="text-foreground/80 pointer-events-none flex h-full flex-col items-center justify-center gap-0.5 px-2 text-center text-xs">
            <span class="max-w-full truncate font-medium">{{ item.name }}</span>
            <span class="max-w-full truncate">{{ t(item.idle === "stopped" ? "overlays.layout.idle" : "overlays.layout.empty") }}</span>
          </span>
          <!-- Its page shows the sample its panel listed (nothing is published): only here, never over the game. -->
          <!-- rules-allow: palette the dark plate of the lock badge, readable over any game picture -->
          <Badge :class="cn('pointer-events-none absolute border-transparent bg-black/65 text-white', tagClass(item.id))"
            v-if="item.live && item.sample === 'shown'"
            data-testid="layout-frame-sample"
            :data-side="sampleTags.get(item.id)?.side"
          >
            {{ t("overlays.layout.sample") }}
          </Badge>
          <span v-if="item.live && keyOf(item).length" class="pointer-events-none absolute top-1 right-1 flex items-center gap-0.5" :class="item.off && 'opacity-60'">
            <Kbd v-for="key in keyOf(item)" :key="key">{{ key }}</Kbd>
          </span>
          <!-- The lock of the whiteboard's pictures: shown while the frame is locked, and the way to free it. -->
          <Button
            v-if="item.locked"
            type="button"
            variant="ghost"
            size="icon-xs"
            class="absolute right-1 bottom-1 size-6 bg-black/65 text-white hover:bg-black/80 hover:text-white"
            :aria-label="t('overlays.layout.unlock')"
            :title="t('overlays.layout.unlock')"
            data-testid="layout-frame-lock-badge"
            @pointerdown.stop
            @click="send({ type: 'lock', id: item.id, locked: false })"
          >
            <Lock />
          </Button>
          <template v-if="single === item.id && !item.locked">
            <span
              v-for="handle in HANDLES"
              :key="handle.edge"
              :class="cn('bg-primary border-background absolute size-3 rounded-sm border', handle.at)"
              :style="{ cursor: handle.cursor }"
              :data-testid="`layout-handle-${handle.edge}`"
              @pointerdown="begin($event, item, handle.edges)"
            />
          </template>
        </div>
      </ContextMenuTrigger>
      <FrameMenu v-if="menuId === item.id" :items="menuItems" @closed="menuClosed(item.id)" @customize="customize" />
    </ContextMenu>
    <Tooltip v-bind="tip.props" compact :description="tip.content ?? undefined" />
    <FrameToolbar v-if="toolbar" :items="toolbar.items" :side="toolbar.side" :style="toolbar.style" @done="root?.focus()" />
    <Popover v-model:open="customizing">
      <PopoverAnchor v-if="customAnchor" :reference="customAnchor" />
      <PopoverContent :side="toolbar && view?.toolbar.show ? toolbar.side : 'right'" align="end" class="max-h-(--reka-popover-content-available-height) w-64 overflow-y-auto" data-testid="layout-customize" @close-auto-focus="(event: Event) => (event.preventDefault(), (popoverShown = false), root?.focus())">
        <ToolbarCustomize :items="menuItems" />
      </PopoverContent>
    </Popover>
    <div
      v-if="bandRect && band?.moved"
      class="border-primary bg-primary/10 pointer-events-none absolute rounded-sm border"
      :style="{ left: `${bandRect.x * scale}px`, top: `${bandRect.y * scale}px`, width: `${bandRect.width * scale}px`, height: `${bandRect.height * scale}px` }"
      data-testid="layout-band"
    />
    <div
      v-for="(guide, index) in guides"
      :key="`${guide.axis}${index}`"
      class="bg-primary/80 pointer-events-none absolute"
      :style="guide.axis === 'x' ? { left: `${guide.at * scale}px`, top: 0, bottom: 0, width: '1px' } : { top: `${guide.at * scale}px`, left: 0, right: 0, height: '1px' }"
    />
  </div>
</template>

<style>
html:has(.canvas-layer),
html:has(.canvas-layer) body {
  background: transparent !important;
}
</style>
