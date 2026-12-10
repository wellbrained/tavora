// @vitest-environment jsdom
// When Save is refused ("that key is taken"), the host keeps the dialog open with its error. Picking other keys hides
// that error, since it was about the keys sent; picking the same keys again shows it again. The host is a fake.
import { afterEach, describe, expect, it, vi } from "vitest";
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
    DialogButton: defineComponent({
      inheritAttrs: false,
      setup: (_, { slots, attrs }) => () => h("button", { type: "button", "data-testid": attrs["data-testid"], onClick: attrs.onClick }, slots.default?.()),
    }),
  };
});

import { act, state } from "../host";
import HotkeyDialog from "./HotkeyDialog.vue";

let app: App | undefined;
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = "";
});

function press(code: string) {
  document.body.dispatchEvent(new KeyboardEvent("keydown", { code, key: code.replace("Key", "").toLowerCase(), ctrlKey: true, altKey: true, bubbles: true, cancelable: true }));
}

describe("HotkeyDialog error", () => {
  it("hides the host's error once other keys are picked", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    app = createApp(defineComponent({ render: () => h(HotkeyDialog) }));
    app.mount(root);
    const error = () => root.querySelector('[data-testid="hotkey-error"]')?.textContent ?? null;

    press("KeyK");
    await nextTick();
    (root.querySelector('[data-testid="hotkey-save"]') as HTMLButtonElement).click();
    expect(vi.mocked(act)).toHaveBeenCalledWith(expect.objectContaining({ type: "hotkey-answer", accelerator: "Ctrl+Alt+K" }));
    // The host refuses the keys and keeps the same request open with its error.
    const current = state.value as unknown as { hotkeyRequest: Record<string, unknown> };
    (state as unknown as { value: unknown }).value = { hotkeyRequest: { ...current.hotkeyRequest, error: "That key is taken." } };
    await nextTick();
    expect(error()).toBe("That key is taken.");

    press("KeyL");
    await nextTick();
    expect(error()).toBeNull();

    press("KeyK");
    await nextTick();
    expect(error()).toBe("That key is taken.");
  });
});
