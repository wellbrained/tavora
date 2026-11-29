// @vitest-environment jsdom
// The Overlay page's key line and the header button's tooltip keys, with the host faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, type App, type Component } from "vue";
import type { GameOverlaysView } from "../../shared/host-api";

const host = vi.hoisted(() => ({ act: vi.fn(), state: null as unknown as { value: { gameOverlays: Partial<GameOverlaysView> } } }));
vi.mock("../host", async () => {
  const { ref } = await import("vue");
  host.state = ref({ gameOverlays: {} }) as typeof host.state;
  return { act: host.act, state: host.state };
});

import OverlayKeyLine from "./layout/OverlayKeyLine.vue";
import OverlayButton from "./workspace/OverlayButton.vue";

let app: App | undefined;
let root: HTMLElement;
const overlays = (fields: Partial<GameOverlaysView>) => (host.state.value = { gameOverlays: { supported: true, enabled: true, hidden: true, showing: false, layerKey: null, startKey: null, ...fields } });
const show = (component: Component) => {
  app = createApp(component);
  app.mount(root);
};
const $ = (id: string) => root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const text = (element: HTMLElement) => element.textContent!.replace(/\s+/g, " ").trim();
const caps = () => [...root.querySelectorAll("kbd")].map((cap) => cap.textContent!.trim());

beforeEach(() => {
  host.act.mockReset();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = "";
});

describe("the Overlay page's key line", () => {
  it("names the key in a sentence and changes it", () => {
    overlays({ layerKey: { accelerator: "Ctrl+Shift+Space", taken: false } });
    show(OverlayKeyLine);
    expect(caps()).toEqual(["Ctrl", "Shift", "Space"]);
    expect(text($("overlay-key-line")!)).toBe("In game, pressCtrlShiftSpaceto use and move your overlaysChange");
    expect(root.querySelector("[title]")!.getAttribute("title")).toContain("Press it in your game");
    $("overlay-page-layer-key")!.click();
    expect(host.act).toHaveBeenCalledWith({ type: "set-overlay-key" });
  });

  it("offers to set one while there is none, and follows when it is set", async () => {
    overlays({});
    show(OverlayKeyLine);
    expect(caps()).toEqual([]);
    expect(text($("overlay-key-line")!)).toBe("No key yet for your overlays in gameSet key");
    overlays({ layerKey: { accelerator: "F8", taken: false } });
    await nextTick();
    expect(caps()).toEqual(["F8"]);
    expect(text($("overlay-page-layer-key")!)).toBe("Change");
  });

  it("says when another app holds the key", () => {
    overlays({ layerKey: { accelerator: "F8", taken: true } });
    show(OverlayKeyLine);
    expect(text($("overlay-key-line")!)).toContain("Taken by another app");
  });
});

describe("the header button", () => {
  it("names what it starts, and shows the start or stop key with its tooltip", () => {
    overlays({ startKey: { accelerator: "Ctrl+Shift+O", taken: false } });
    show(OverlayButton);
    expect(text($("overlay-live")!)).toBe("Start overlays");
    expect($("overlay-live")!.getAttribute("aria-keyshortcuts")).toBe("Control+Shift+O");
  });

  it.each([[null], [{ accelerator: "F8", taken: true }]])("names no key that wouldn't work: %j", (startKey) => {
    overlays({ startKey, hidden: false });
    show(OverlayButton);
    expect(text($("overlay-live")!)).toBe("Stop overlays");
    expect($("overlay-live")!.hasAttribute("aria-keyshortcuts")).toBe(false);
  });
});
