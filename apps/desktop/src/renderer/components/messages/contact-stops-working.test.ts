// @vitest-environment jsdom
// A bug report asks whether the module can still be used. Yes is picked at first; a player who picks No sends a
// "stops working" report, and sees what Tavora adds (the panel error count) before sending. The host is a fake.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";

const host = vi.hoisted(() => ({ contactDraft: vi.fn() }));
vi.mock("../../host", () => ({ api: host, act: vi.fn(async () => ({ ok: true, id: "AbCdEfGhIjKlMnOp" })), openInbox: vi.fn(), openProfile: vi.fn(), showToast: vi.fn() }));
const plain = vi.hoisted(() => async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("div", attrs, slots.default?.()) }) };
});
vi.mock("../ModalDialog.vue", plain);
vi.mock("@tavora/official-ui/components/ui/dialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { DialogFooter: (await plain()).default, DialogButton: defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("button", attrs, slots.default?.()) }) };
});

import { act } from "../../host";
import ContactDeveloperDialog from "./ContactDeveloperDialog.vue";

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await nextTick();
};
const draft = (errors: number | null) => ({ status: "ok", moduleName: "Mistlands Map", versions: { tavora: "1.0.20", module: "1.3.0" }, errors });

let app: App | undefined;
let root: HTMLElement;
async function mount(errors: number | null) {
  host.contactDraft.mockResolvedValueOnce(draft(errors));
  root = document.createElement("div");
  document.body.append(root);
  app = createApp(defineComponent({ render: () => h(ContactDeveloperDialog, { moduleId: "wellbrained.map", moduleName: "Mistlands Map" }) }));
  app.mount(root);
  await settle();
}
const find = (testid: string) => root.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
/** The radio button inside a kit RadioField. */
const radio = (testid: string) => find(testid)!.querySelector<HTMLElement>('[role="radio"]') ?? find(testid)!;
async function write(text: string) {
  const area = find("contact-text") as HTMLTextAreaElement;
  area.value = text;
  area.dispatchEvent(new Event("input"));
  await settle();
}

afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = "";
  vi.mocked(act).mockClear();
});

describe("Contact the developer: stops working", () => {
  it("starts at Yes and sends a plain bug report", async () => {
    await mount(4);
    expect(find("contact-use")).not.toBeNull();
    expect(radio("contact-use-works").getAttribute("aria-checked")).toBe("true");
    expect(find("contact-facts")).toBeNull();
    await write("Markers look odd.");
    find("contact-send")!.click();
    await settle();
    expect(vi.mocked(act).mock.calls[0]![0]).toEqual({ type: "inbox-send-request", moduleId: "wellbrained.map", requestType: "bug", text: "Markers look odd." });
  });

  it("says what Tavora adds once No is picked, and sends it as stops working", async () => {
    await mount(4);
    radio("contact-use-breaks").click();
    await settle();
    expect(find("contact-facts")?.textContent).toBe("Tavora adds: the panel stopped with an error 4 times since 1.3.0.");
    await write("Markers are gone after loading a save.");
    find("contact-send")!.click();
    await settle();
    expect(vi.mocked(act).mock.calls[0]![0]).toMatchObject({ type: "inbox-send-request", requestType: "bug", stopsWorking: true });
  });

  it("words it without a count when Tavora saw no errors or doesn't know", async () => {
    await mount(0);
    radio("contact-use-breaks").click();
    await settle();
    expect(find("contact-facts")?.textContent).toBe("Tavora adds that 1.3.0 stops working for you.");
    app!.unmount();
    document.body.innerHTML = "";
    await mount(1);
    radio("contact-use-breaks").click();
    await settle();
    expect(find("contact-facts")?.textContent).toBe("Tavora adds: the panel stopped with an error once since 1.3.0.");
  });

  it("asks only for a bug report, and starts at Yes again after another type", async () => {
    await mount(4);
    radio("contact-use-breaks").click();
    await settle();
    radio("contact-type-question").click();
    await settle();
    expect(find("contact-use")).toBeNull();
    radio("contact-type-bug").click();
    await settle();
    expect(radio("contact-use-works").getAttribute("aria-checked")).toBe("true");
    expect(find("contact-facts")).toBeNull();
  });
});
