// @vitest-environment jsdom
// A frame's name on the Overlay canvas stays on one line beside its keys: the name gives way ("…"), the keys keep their
// size and place, and a name that is cut says itself whole in a tooltip, only then. The main process and menus are fakes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";
import type { LayoutItemView, LayoutView } from "../../../shared/layout-view";

vi.mock("@tavora/official-ui/lib/bind-drag", () => ({ bindDrag: () => ({ start: () => {}, cancel: () => {} }) }));
vi.mock("./layout-state", async () => {
  const { shallowRef } = await import("vue");
  return {
    view: shallowRef<LayoutView | null>(null),
    canvasPlace: shallowRef(null),
    send: vi.fn(),
    useLayoutKeys: () => {},
    selectedItems: () => [],
  };
});
vi.mock("../../host", async () => ({ state: (await import("vue")).shallowRef(null) }));
vi.mock("../../i18n", () => ({ t: (key: string) => key }));
vi.mock("./FrameMenu.vue", () => ({ default: { render: () => null } }));
vi.mock("./FrameToolbar.vue", () => ({ default: { render: () => null } }));
vi.mock("./ToolbarCustomize.vue", () => ({ default: { render: () => null } }));

import LayoutCanvas from "./LayoutCanvas.vue";
import { view } from "./layout-state";

const LONG = "Bosskampf-Timer für Malenia, Klinge von Miquella (Phase 2)";
const item = (name: string, hotkey: string | null) =>
  ({
    id: "a",
    name,
    placed: { x: 100, y: 100, width: 160, height: 120 },
    hiddenOnCanvas: false,
    live: false,
    sample: null,
    locked: false,
    natural: null,
    scale: 1,
    min: { width: 50, height: 50 },
    mode: hotkey ? "toggle" : "always",
    hotkey: hotkey ? { accelerator: hotkey } : null,
    off: false,
    idle: null,
    z: 1,
  }) as unknown as LayoutItemView;
const layout = (frame: LayoutItemView) =>
  ({ canvas: { width: 1920, height: 1080 }, cell: 0, minSize: 20, selection: null, selected: [], items: [frame], toolbar: { show: false, buttons: [] }, dropped: null }) as unknown as LayoutView;

let app: App | undefined;
let root: HTMLElement;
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
});

async function show(frame: LayoutItemView) {
  root = document.createElement("div");
  document.body.append(root);
  view.value = layout(frame);
  app = createApp(defineComponent({ render: () => h(LayoutCanvas) }));
  app.mount(root);
  await nextTick();
  return root.querySelector<HTMLElement>('[data-testid="layout-frame-name"]')!;
}

/** Hovers the name as wide as it is, with its text `needs` wide, and gives the tooltip time to come. */
async function hover(name: HTMLElement, needs: number) {
  Object.defineProperty(name, "clientWidth", { configurable: true, get: () => 100 });
  Object.defineProperty(name, "scrollWidth", { configurable: true, get: () => needs });
  name.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
  vi.advanceTimersByTime(1000);
  await nextTick();
  return document.querySelector<HTMLElement>(".tavora-tooltip");
}

describe("LayoutCanvas frame name", () => {
  it("puts the name and the keys on one line, the name giving way and the keys keeping their size", async () => {
    const name = await show(item(LONG, "Alt+B"));
    const head = root.querySelector('[data-testid="layout-frame-head"]')!;
    const keys = root.querySelector('[data-testid="layout-frame-keys"]')!;
    expect([...head.children]).toEqual([name, keys]);
    expect(name.classList).toContain("truncate");
    expect(name.classList).toContain("min-w-0");
    expect(name.classList).toContain("flex-1");
    expect(keys.classList).toContain("flex-none");
    expect(keys.textContent).toContain("Alt");
    expect(keys.textContent).toContain("B");
  });

  it("has no keys beside a name of a frame without one", async () => {
    await show(item(LONG, null));
    expect(root.querySelector('[data-testid="layout-frame-keys"]')).toBeNull();
  });

  it("says a cut name whole in the tooltip", async () => {
    const name = await show(item(LONG, "Alt+B"));
    const card = await hover(name, 400);
    expect(card?.textContent).toContain(LONG);
  });

  it("shows no tooltip for a name that fits", async () => {
    const name = await show(item("Karte", "Alt+B"));
    expect(await hover(name, 60)).toBeNull();
  });
});
