// @vitest-environment jsdom
// A frame dropped on the Overlay canvas stays where it was dropped until the main process answers that drop, however
// long that takes and whatever other views come first; then it shows where the main process put it. The main process,
// the drag gesture and the menus are fakes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";
import type { LayoutItemView, LayoutView } from "../../../shared/layout-view";

type Handlers = { move: (event: unknown, delta: { x: number; y: number }) => void; drop: () => void };
const gestures = vi.hoisted(() => ({ handlers: null as Handlers | null }));

vi.mock("@tavora/official-ui/lib/bind-drag", () => ({
  bindDrag: () => ({
    start: (_event: unknown, setup: () => Handlers) => (gestures.handlers = setup()),
    cancel: () => {},
  }),
}));
vi.mock("./layout-state", async () => {
  const { shallowRef } = await import("vue");
  const view = shallowRef<LayoutView | null>(null);
  return {
    view,
    canvasPlace: shallowRef(null),
    send: vi.fn(),
    useLayoutKeys: () => {},
    selectedItems: (current: LayoutView | null) => (current ? current.items.filter((item) => current.selected.includes(item.id)) : []),
  };
});
vi.mock("../../host", async () => ({ state: (await import("vue")).shallowRef(null) }));
vi.mock("../../i18n", () => ({ t: (key: string) => key }));
vi.mock("./FrameMenu.vue", () => ({ default: { render: () => null } }));
vi.mock("./FrameToolbar.vue", () => ({ default: { render: () => null } }));
vi.mock("./ToolbarCustomize.vue", () => ({ default: { render: () => null } }));

import LayoutCanvas from "./LayoutCanvas.vue";
import { send, view } from "./layout-state";

const item = (x: number, y: number) =>
  ({ id: "a", name: "Map", placed: { x, y, width: 300, height: 200 }, hiddenOnCanvas: false, live: false, sample: null, locked: false, natural: null, scale: 1, min: { width: 50, height: 50 }, mode: "always", hotkey: null, off: false, idle: null, z: 1 }) as unknown as LayoutItemView;
const layout = (x: number, y: number, dropped: number | null = null) =>
  ({ canvas: { width: 1920, height: 1080 }, cell: 0, minSize: 20, selection: "a", selected: ["a"], items: [item(x, y)], toolbar: { show: false, buttons: [] }, dropped }) as unknown as LayoutView;

let app: App | undefined;
beforeEach(() => {
  vi.useFakeTimers();
  globalThis.ResizeObserver = class {
    constructor(private readonly callback: () => void) {}
    observe() {
      this.callback();
    }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1920 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 1080 });
});
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.mocked(send).mockClear();
});

async function dropAt(dx: number, dy: number) {
  const root = document.createElement("div");
  document.body.append(root);
  view.value = layout(100, 100);
  app = createApp(defineComponent({ render: () => h(LayoutCanvas) }));
  app.mount(root);
  await nextTick();
  const frame = root.querySelector<HTMLElement>('[data-testid="layout-item-a"]')!;
  frame.dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));
  gestures.handlers!.move({ altKey: true }, { x: dx, y: dy });
  gestures.handlers!.drop();
  await nextTick();
  return () => ({ left: root.querySelector<HTMLElement>('[data-testid="layout-item-a"]')!.style.left, top: root.querySelector<HTMLElement>('[data-testid="layout-item-a"]')!.style.top });
}

describe("LayoutCanvas drop", () => {
  it("keeps a dropped frame in place while the main process is slow to answer", async () => {
    const place = await dropAt(100, 50);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "commit", id: "a", rect: { x: 200, y: 150, width: 300, height: 200 } }));
    vi.advanceTimersByTime(2000);
    await nextTick();
    expect(place()).toEqual({ left: "200px", top: "150px" });
  });

  it("keeps it in place through views sent before the drop's answer, then shows the answer", async () => {
    const place = await dropAt(100, 50);
    const commit = vi.mocked(send).mock.calls.map(([message]) => message).find((message) => message.type === "commit") as { drop: number };
    // A view the main process sent before it had the drop (a selection, a sample) still has the old place.
    view.value = layout(100, 100);
    await nextTick();
    expect(place()).toEqual({ left: "200px", top: "150px" });
    // The answer: where the main process put it (here a little off, as it rounds to its anchors).
    view.value = layout(201, 150, commit.drop);
    await nextTick();
    expect(place()).toEqual({ left: "201px", top: "150px" });
  });
});
