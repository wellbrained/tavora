// @vitest-environment jsdom
// The developer's side of a "stops working" report: a badge, what Tavora added under the message, and Still usable,
// which can be undone. The host is a fake.
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, type App } from "vue";

const host = vi.hoisted(() => ({ conversation: vi.fn() }));
vi.mock("../../host", async () => {
  const { shallowRef } = await import("vue");
  return { api: host, act: vi.fn(async () => ({ ok: true })), confirmAction: vi.fn(), submitAction: vi.fn(), inbox: shallowRef({ items: [] }) };
});
vi.mock("./CloseConversationDialog.vue", async () => ({ default: (await import("vue")).defineComponent({ render: () => null }) }));
vi.mock("./ReportConversationDialog.vue", async () => ({ default: (await import("vue")).defineComponent({ render: () => null }) }));

Element.prototype.scrollTo = () => undefined;
import { act } from "../../host";
import ConversationView from "./ConversationView.vue";

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
};
const detail = (conversation: object, errors: number | null = 4) => ({
  status: "ok",
  conversation: { id: "c1", kind: "developer", role: "developer", type: "bug", state: "open", label: "K7", title: "User · K7", module: { id: "wellbrained.map", name: "Mistlands Map" }, lastMessageAt: "2026-12-02T19:20:00.000Z", unread: false, stopsWorking: null, stillUsable: false, ...conversation },
  messages: [{ id: 1, text: "Markers are gone.", at: "2026-12-02T19:20:00.000Z", mine: false, from: "user", versions: { tavora: "1.0.20", module: "1.3.0" }, stopsWorking: { version: "1.3.0", errors } }],
});

let app: App | undefined;
let root: HTMLElement;
async function mount() {
  root = document.createElement("div");
  document.body.append(root);
  app = createApp(defineComponent({ render: () => h(ConversationView, { id: "c1" }) }));
  app.mount(root);
  await settle();
}
const find = (testid: string) => root.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = "";
  vi.mocked(act).mockClear();
});

describe("ConversationView: stops working", () => {
  it("shows the report, and Still usable marks it and offers Undo", async () => {
    host.conversation.mockResolvedValueOnce(detail({ stopsWorking: { version: "1.3.0" } }));
    await mount();
    expect(find("conversation-stops-working")?.textContent).toBe("Stops working");
    expect(find("message-facts-1")?.textContent).toBe("From Tavora: the panel stopped with an error 4 times since 1.3.0.");
    expect(find("conversation-unmark-usable")).toBeNull();

    host.conversation.mockResolvedValueOnce(detail({ stillUsable: true }));
    find("conversation-mark-usable")!.click();
    await settle();
    expect(vi.mocked(act).mock.calls[0]![0]).toEqual({ type: "inbox-still-usable", id: "c1", stillUsable: true });
    expect(find("conversation-stops-working")).toBeNull();
    expect(find("conversation-still-usable")?.textContent).toBe("Still usable");

    host.conversation.mockResolvedValueOnce(detail({ stopsWorking: { version: "1.3.0" } }));
    find("conversation-unmark-usable")!.click();
    await settle();
    expect(vi.mocked(act).mock.calls[1]![0]).toEqual({ type: "inbox-still-usable", id: "c1", stillUsable: false });
    expect(find("conversation-stops-working")).not.toBeNull();
  });

  it("words the facts without a count it doesn't have", async () => {
    host.conversation.mockResolvedValueOnce(detail({}, 0));
    await mount();
    expect(find("message-facts-1")?.textContent).toBe("From Tavora: no panel errors since 1.3.0.");
    expect(find("conversation-mark-usable")).toBeNull();
    app!.unmount();
    document.body.innerHTML = "";
    host.conversation.mockResolvedValueOnce(detail({}, null));
    await mount();
    expect(find("message-facts-1")?.textContent).toBe("Reported: 1.3.0 stops working.");
  });
});
