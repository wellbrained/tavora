// @vitest-environment jsdom
// Settings > Modules' Installed list (ModulesSection.vue): it shows the modules that want something from the user, and
// Show all lists every one. The host is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, nextTick, type App } from "vue";

const host = vi.hoisted(() => ({ act: vi.fn(), showToast: vi.fn(), confirmAction: vi.fn(), submitAction: vi.fn(), workspacesUsing: vi.fn(() => []), listOf: vi.fn() }));
vi.mock("../../host", async () => {
  const { ref, shallowRef } = await import("vue");
  return { ...host, connectedAccounts: shallowRef(null), dialog: shallowRef(null), settingsOpen: ref(true), state: shallowRef(null) };
});

const pass = vi.hoisted(() => async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ inheritAttrs: false, setup: (_, { slots }) => () => h("div", [slots.default?.(), slots.below?.()]) }) };
});
vi.mock("./SettingRow.vue", () => pass());
vi.mock("./SettingGroup.vue", () => pass());
vi.mock("./SettingExpand.vue", () => pass());
vi.mock("./ModuleNotesDialog.vue", () => pass());
vi.mock("./ModuleRow.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ props: { module: { type: Object, required: true } }, setup: (props) => () => h("li", { "data-row": (props.module as { id: string }).id }) }) };
});

import { state } from "../../host";
import ModulesSection from "./ModulesSection.vue";

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const set = (ref: unknown, value: unknown) => ((ref as { value: unknown }).value = value);
const module = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  name: id,
  version: "1.0.0",
  provenance: "official",
  fromCatalog: false,
  development: false,
  removable: false,
  update: null,
  notes: { latest: "1.0.0", unseen: false },
  ...more,
});
const view = (modules: unknown[]) => ({
  modules,
  moduleProblems: [],
  leftoverModuleData: [],
  moduleFiles: { folder: "C:/modules", available: true, custom: false, moving: false },
  panels: [],
  library: { onlineSearch: false, autoUpdateModules: true, newModules: true },
});
const update = { version: "1.1.0", asks: { network: [], connectors: [], folders: [] }, notes: [] };

let app: App | undefined;
let root: HTMLElement;
async function mount(highlight: string | null = null) {
  root = document.body.appendChild(document.createElement("div"));
  app = createApp(defineComponent({ render: () => h(ModulesSection, { highlight }) }));
  app.mount(root);
  await settle();
}
const rows = () => [...root.querySelectorAll("[data-row]")].map((row) => row.getAttribute("data-row"));
const showAll = () => root.querySelector('[data-testid="modules-show-all"]') as HTMLButtonElement | null;

beforeEach(() => {
  for (const fn of Object.values(host)) fn.mockReset();
});
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = "";
});

describe("Settings > Modules' Installed list", () => {
  it("shows the modules that want something, and Show all lists every one", async () => {
    set(state, view([module("calc"), module("notes", { update }), module("monitor", { updateNeedsNewer: { version: "2.0.0", needs: "1.0.48" } }), module("todos", { notes: { latest: "1.0.0", unseen: true } })]));
    await mount();
    expect(rows()).toEqual(["monitor", "notes", "todos"]);
    expect(showAll()!.textContent).toContain("Show all 4");
    showAll()!.click();
    await nextTick();
    expect(rows()).toEqual(["calc", "monitor", "notes", "todos"]);
    expect(showAll()).toBeNull();
  });

  it("keeps a row once its update is in, while the page is open", async () => {
    set(state, view([module("calc"), module("notes", { update })]));
    await mount();
    set(state, view([module("calc"), module("notes", { version: "1.1.0" })]));
    await nextTick();
    expect(rows()).toEqual(["notes"]);
  });

  it("says nothing needs you when every module is fine, and has no Show all when nothing is hidden", async () => {
    set(state, view([module("calc"), module("notes")]));
    await mount();
    expect(rows()).toEqual([]);
    expect(root.querySelector('[data-testid="modules-nothing-waiting"]')?.textContent).toBe("Nothing needs you here right now.");
    app!.unmount();
    document.body.innerHTML = "";
    set(state, view([module("notes", { update })]));
    await mount();
    expect(rows()).toEqual(["notes"]);
    expect(showAll()).toBeNull();
  });

  it("lists a module added while the page is open", async () => {
    set(state, view([module("calc")]));
    await mount();
    set(state, view([module("calc"), module("mini")]));
    await nextTick();
    expect(rows()).toEqual(["mini"]);
  });

  it("lists every module when the search led to them", async () => {
    set(state, view([module("calc"), module("notes", { update })]));
    await mount("installed-modules");
    expect(rows()).toEqual(["calc", "notes"]);
  });
});
