// @vitest-environment jsdom
// The Overlay page's key line and the header button's tooltip keys, with the host faked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, type App, type Component } from "vue";
import type { GameOverlaysView } from "../../shared/host-api";

type View = { screen: string; currentWorkspaceId: string | null; library: { workspaces: Record<string, { id: string; name: string; kind: string }> }; gameOverlays: Partial<GameOverlaysView> };
const host = vi.hoisted(() => ({ act: vi.fn(), state: null as unknown as { value: View } }));
vi.mock("../host", async () => {
  const { ref } = await import("vue");
  host.state = ref({ gameOverlays: {} }) as unknown as typeof host.state;
  return { act: host.act, state: host.state };
});

import OverlayKeyLine from "./layout/OverlayKeyLine.vue";
import OverlayButton from "./workspace/OverlayButton.vue";

let app: App | undefined;
let root: HTMLElement;
const workspaces = { sc2: { id: "sc2", name: "StarCraft II", kind: "game" }, obs: { id: "obs", name: "OBS", kind: "personal" } };
const overlays = (fields: Partial<GameOverlaysView>, screen = "workspace", currentWorkspaceId: string | null = null) =>
  (host.state.value = { screen, currentWorkspaceId, library: { workspaces }, gameOverlays: { supported: true, enabled: true, hidden: true, showing: false, layerKey: null, startKey: null, gameSetups: [], ...fields } });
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

describe("the way to a game's overlay in the header", () => {
  it("adds the overlay and opens it, then only opens it", async () => {
    host.act.mockResolvedValue({ ok: true });
    overlays({}, "workspace", "sc2");
    show(OverlayButton);
    expect($("overlay-edit")!.getAttribute("aria-label")).toBe("Add overlay for StarCraft II");
    $("overlay-edit")!.click();
    await vi.waitFor(() => expect(host.act.mock.calls).toEqual([[{ type: "add-game-overlay", workspaceId: "sc2" }], [{ type: "open-overlay-page", setup: "sc2" }]]));
    host.act.mockClear();
    overlays({ gameSetups: ["sc2"] }, "workspace", "sc2");
    await nextTick();
    expect($("overlay-edit")!.getAttribute("aria-label")).toBe("Edit overlay for StarCraft II");
    $("overlay-edit")!.click();
    expect(host.act.mock.calls).toEqual([[{ type: "open-overlay-page", setup: "sc2" }]]);
  });

  it("is there for a game only", () => {
    overlays({}, "workspace", "obs");
    show(OverlayButton);
    expect($("overlay-live")).not.toBeNull();
    expect($("overlay-edit")).toBeNull();
  });

  it("stays on the Overlay page for the workspace shown last, and can't be used there", async () => {
    overlays({ gameSetups: ["sc2"] }, "workspace", "sc2");
    show(OverlayButton);
    overlays({ gameSetups: ["sc2"] }, "overlay");
    await nextTick();
    expect($("overlay-edit")!.hasAttribute("inert")).toBe(true);
  });
});
