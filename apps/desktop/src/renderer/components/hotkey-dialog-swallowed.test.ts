// @vitest-environment jsdom
// A key another app holds never reaches the hotkey dialog. When only modifiers come through, the dialog says which; when
// no key comes in at all for a while, it says a key may be taken. Both are hints, never errors, and the next key clears them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";

vi.mock("../host", async () => {
  const { shallowRef } = await import("vue");
  return { act: vi.fn(), state: shallowRef({ hotkeyRequest: { id: 1, actionName: "Jump", label: "Jump", moduleName: "Notes", current: null, error: null } }) };
});
vi.mock("./ModalDialog.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) }) };
});
vi.mock("@tavora/official-ui/components/ui/dialog", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    DialogFooter: defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) }),
    DialogButton: defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", { type: "button", "data-testid": attrs["data-testid"] }, slots.default?.()) }),
  };
});

import HotkeyDialog from "./HotkeyDialog.vue";

let app: App | undefined;
let root: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  root = document.createElement("div");
  document.body.append(root);
  app = createApp(defineComponent({ render: () => h(HotkeyDialog) }));
  app.mount(root);
});
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function key(type: "keydown" | "keyup", code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}) {
  window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...mods }));
}
const text = (testid: string) => root.querySelector(`[data-testid="${testid}"]`)?.textContent ?? null;

describe("HotkeyDialog: keys that don't come through", () => {
  it("names the modifier that was pressed and let go on its own", async () => {
    key("keydown", "ShiftLeft", { shiftKey: true });
    key("keyup", "ShiftLeft");
    await nextTick();
    expect(text("hotkey-modifiers-only")).toBe("Only Shift came through. If you pressed a key with it, another app may be using that combination.");
    expect(root.querySelector('[data-testid="hotkey-error"]')).toBeNull();
  });

  it("names every modifier seen", async () => {
    key("keydown", "ControlLeft", { ctrlKey: true });
    key("keydown", "ShiftLeft", { ctrlKey: true, shiftKey: true });
    key("keyup", "ShiftLeft", { ctrlKey: true });
    key("keyup", "ControlLeft");
    await nextTick();
    expect(text("hotkey-modifiers-only")).toContain("Only Ctrl and Shift came through.");
  });

  it("says nothing when the key came through with the modifier", async () => {
    key("keydown", "ShiftLeft", { shiftKey: true });
    key("keydown", "F9", { shiftKey: true });
    key("keyup", "F9", { shiftKey: true });
    key("keyup", "ShiftLeft");
    await nextTick();
    expect(text("hotkey-modifiers-only")).toBeNull();
  });

  it("clears the hint at the next key", async () => {
    key("keydown", "ShiftLeft", { shiftKey: true });
    key("keyup", "ShiftLeft");
    await nextTick();
    // Pressing a modifier again keeps it until that press is over.
    key("keydown", "ShiftLeft", { shiftKey: true });
    await nextTick();
    expect(text("hotkey-modifiers-only")).not.toBeNull();
    key("keydown", "F9", { shiftKey: true });
    await nextTick();
    expect(text("hotkey-modifiers-only")).toBeNull();
  });

  it("forgets a modifier held when the window lost focus", async () => {
    key("keydown", "ShiftLeft", { shiftKey: true });
    window.dispatchEvent(new Event("blur"));
    key("keyup", "ShiftLeft");
    await nextTick();
    expect(text("hotkey-modifiers-only")).toBeNull();
  });

  it("says a key may be taken once no key came in for a while, and not before", async () => {
    vi.advanceTimersByTime(4900);
    await nextTick();
    expect(text("hotkey-idle")).toBeNull();
    vi.advanceTimersByTime(200);
    await nextTick();
    expect(text("hotkey-idle")).toBe("Nothing happens when you press a key? Another app may be using it.");
  });

  it("never says it once a key came in", async () => {
    key("keydown", "ControlLeft", { ctrlKey: true });
    key("keyup", "ControlLeft");
    vi.advanceTimersByTime(6000);
    await nextTick();
    expect(text("hotkey-idle")).toBeNull();
  });

  it("hides the idle line at the first key", async () => {
    vi.advanceTimersByTime(6000);
    await nextTick();
    expect(text("hotkey-idle")).not.toBeNull();
    key("keydown", "KeyK", { ctrlKey: true });
    await nextTick();
    expect(text("hotkey-idle")).toBeNull();
  });
});
