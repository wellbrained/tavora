// @vitest-environment jsdom
// A catalog module's version list for the copy installed here (ModuleVersions.vue): Installed and Taken back badges, the
// developer's reason, Install this version only where the copy may go back, and the notice when the installed version
// was taken back. Also the Take back dialog's refusal text (TakeBackDialog.vue). The host is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, type App } from "vue";
import type { CatalogVersionView } from "../../shared/host-api";

const host = vi.hoisted(() => ({ act: vi.fn(), followDialog: vi.fn(), updateModuleNow: vi.fn(), showToast: vi.fn(), refreshReleaseStatuses: vi.fn() }));
vi.mock("../host", async () => {
  const { shallowRef } = await import("vue");
  return { ...host, dialog: shallowRef({ kind: "add-module" }), state: shallowRef(null) };
});
const plain = vi.hoisted(() => async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ inheritAttrs: false, setup: (_, { slots }) => () => h("div", slots.default?.()) }) };
});
vi.mock("./ConfirmDialog.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ props: { request: Object }, setup: (props) => () => h("div", { "data-testid": "confirm" }, (props.request as { title: string }).title) }) };
});
vi.mock("@tavora/official-ui/components/ui/expandable", async () => ({ Expandable: (await plain()).default }));
vi.mock("./ModalDialog.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ props: { title: String, description: String }, setup: (props, { slots }) => () => h("div", [h("h2", props.title), h("p", props.description), slots.default?.()]) }) };
});
vi.mock("@tavora/official-ui/components/ui/dialog", async () => {
  const { defineComponent, h } = await import("vue");
  const pass = (tag: string) => defineComponent({ inheritAttrs: true, setup: (_, { slots }) => () => h(tag, slots.default?.()) });
  return { DialogButton: pass("button"), DialogFooter: pass("div") };
});

import { state } from "../host";
import ModuleVersions from "./ModuleVersions.vue";
import TakeBackDialog from "./developer/TakeBackDialog.vue";

const ID = "wellbrained.map";
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const set = (ref: unknown, value: unknown) => ((ref as { value: unknown }).value = value);
const installed = (version: string, more: Record<string, unknown> = {}) => ({ modules: [{ id: ID, version, fromCatalog: true, provenance: "local", development: false, ...more }] });

let app: App | undefined;
let root: HTMLElement;
function mount(component: unknown, props: Record<string, unknown>) {
  root = document.body.appendChild(document.createElement("div"));
  app = createApp(defineComponent({ render: () => h(component as never, props) }));
  app.mount(root);
  return settle();
}
beforeEach(() => {
  for (const fn of Object.values(host)) fn.mockReset();
});
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = "";
});

const versions: CatalogVersionView[] = [
  { version: "1.3.0", publishedAt: "", notes: ["New map."], takenBack: { reason: "Crashes on start" } },
  { version: "1.2.1", publishedAt: "", notes: ["Fix."], installable: true },
  { version: "1.2.0", publishedAt: "", notes: [], installable: true },
  { version: "1.1.0", publishedAt: "", notes: [] },
];
const row = (version: string) => root.querySelector(`[data-testid="catalog-info-version-${version}"]`)!;

describe("the version list on a module's page", () => {
  it("marks the installed and the taken-back version, with the reason, and offers Install this version on older ones still handed out", async () => {
    set(state, installed("1.2.1"));
    await mount(ModuleVersions, { moduleId: ID, versions, version: "1.2.1" });
    expect(row("1.2.1").getAttribute("data-status")).toBe("installed");
    expect(row("1.2.1").textContent).toContain("Installed");
    expect(row("1.3.0").getAttribute("data-status")).toBe("taken-back");
    expect(row("1.3.0").textContent).toContain("Taken back");
    expect(row("1.3.0").textContent).toContain("Why: Crashes on start");
    expect(row("1.3.0").textContent).toContain("New map.");
    expect(root.querySelector('[data-testid="catalog-info-install-version-1.2.0"]')).not.toBeNull();
    for (const version of ["1.3.0", "1.2.1", "1.1.0"]) expect(root.querySelector(`[data-testid="catalog-info-install-version-${version}"]`)).toBeNull();
    // Nothing was taken back from this copy: no notice.
    expect(root.querySelector('[data-testid="catalog-info-taken-back"]')).toBeNull();
  });

  it("asks before going back, naming the version", async () => {
    set(state, installed("1.2.1"));
    await mount(ModuleVersions, { moduleId: ID, versions, version: "1.2.1" });
    (root.querySelector('[data-testid="catalog-info-install-version-1.2.0"]') as HTMLElement).click();
    await settle();
    expect(root.querySelector('[data-testid="confirm"]')?.textContent).toBe("Go back to 1.2.0?");
  });

  it("offers no going back for a copy not from the catalog, Tavora's own or a development one", async () => {
    for (const more of [{ fromCatalog: false }, { provenance: "official" }, { development: true }]) {
      set(state, installed("1.2.1", more));
      await mount(ModuleVersions, { moduleId: ID, versions, version: "1.2.1" });
      expect(root.querySelector('[data-testid^="catalog-info-install-version-"]')).toBeNull();
      app?.unmount();
      document.body.innerHTML = "";
    }
  });

  it("says a new version is there when the installed one was taken back, with what it fixes, and Update runs it", async () => {
    set(state, installed("1.3.0"));
    host.updateModuleNow.mockResolvedValue(null);
    await mount(ModuleVersions, { moduleId: ID, versions, version: "1.2.1" });
    const notice = root.querySelector('[data-testid="catalog-info-taken-back"]')!;
    expect(notice.textContent).toContain("New version available");
    expect(notice.textContent).toContain("Fixes: Crashes on start");
    (root.querySelector('[data-testid="catalog-info-taken-back-update"]') as HTMLElement).click();
    await settle();
    expect(host.updateModuleNow).toHaveBeenCalledWith(ID, { kind: "add-module" });
  });
});

describe("the Take back dialog", () => {
  it("says who gets which version, and shows the catalog's refusal in the dialog", async () => {
    host.act.mockResolvedValue({ ok: false, error: "Leave out links and email addresses." });
    await mount(TakeBackDialog, { moduleId: ID, version: "1.3.0", previous: "1.2.1" });
    expect(root.textContent).toContain("Take back 1.3.0?");
    expect(root.textContent).toContain("Players get 1.2.1 again.");
    const reason = root.querySelector('[data-testid="take-back-reason"]') as HTMLTextAreaElement;
    reason.value = "  See   example.com  ";
    reason.dispatchEvent(new Event("input"));
    await settle();
    root.querySelector("form")!.dispatchEvent(new Event("submit"));
    await settle();
    await settle();
    expect(host.act).toHaveBeenCalledWith({ type: "take-back-catalog-version", moduleId: ID, version: "1.3.0", reason: "See example.com" }, { quiet: true });
    expect(root.querySelector('[data-testid="take-back-error"]')?.textContent).toBe("Leave out links and email addresses.");
    expect(host.showToast).not.toHaveBeenCalled();
  });

  it("words it without a number when the version players get isn't known", async () => {
    await mount(TakeBackDialog, { moduleId: ID, version: "1.3.0", previous: null });
    expect(root.textContent).toContain("Players get the version before it again.");
  });
});
