// @vitest-environment jsdom
// While a Tavora key on a Stream Deck can take the action (the host says so), the dialog says it can be pressed too;
// otherwise it says nothing about Stream Deck. The host is a fake.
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
    DialogButton: defineComponent({ setup: (_, { slots }) => () => h("button", { type: "button" }, slots.default?.()) }),
  };
});

import { state } from "../host";
import HotkeyDialog from "./HotkeyDialog.vue";

let app: App | undefined;
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = "";
});

describe("HotkeyDialog and Stream Deck", () => {
  it("says a Stream Deck key can be pressed only while the host says one can take the action", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    app = createApp(defineComponent({ render: () => h(HotkeyDialog) }));
    app.mount(root);
    const line = () => root.querySelector('[data-testid="hotkey-stream-deck"]')?.textContent ?? null;
    expect(line()).toBeNull();

    const current = state.value as unknown as { hotkeyRequest: Record<string, unknown> };
    (state as unknown as { value: unknown }).value = { hotkeyRequest: { ...current.hotkeyRequest, streamDeck: true } };
    await nextTick();
    expect(line()).toBe("Or press a key on your Stream Deck.");
  });
});
