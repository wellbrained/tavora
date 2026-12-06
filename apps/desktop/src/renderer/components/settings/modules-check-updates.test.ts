// @vitest-environment jsdom
// Settings > Modules' Check for updates (ModulesSection.vue, ModuleCheckButton.vue): what it says after the catalog
// answered, on the button itself. The host is a fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, type App } from "vue";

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
vi.mock("./ModuleRow.vue", () => pass());
vi.mock("./ModuleNotesDialog.vue", () => pass());

import { state } from "../../host";
import ModulesSection from "./ModulesSection.vue";

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const set = (ref: unknown, value: unknown) => ((ref as { value: unknown }).value = value);
const module = (more: Record<string, unknown> = {}) => ({
  id: "wellbrained.map",
  name: "Map",
  version: "1.2.0",
  provenance: "local",
  fromCatalog: true,
  updatable: true,
  development: false,
  removable: true,
  update: null,
  notes: { latest: null, unseen: false },
  ...more,
});
const view = (modules: unknown[]) => ({
  modules,
  moduleProblems: [],
  leftoverModuleData: [],
  moduleFiles: { folder: "C:/modules", available: true, custom: false, moving: false },
  panels: [],
  library: { onlineSearch: true, autoUpdateModules: true, newModules: true },
});

let app: App | undefined;
let root: HTMLElement;
async function mount() {
  root = document.body.appendChild(document.createElement("div"));
  app = createApp(defineComponent({ render: () => h(ModulesSection, { highlight: null }) }));
  app.mount(root);
  await settle();
}
const button = () => root.querySelector('[data-testid="check-module-updates"]') as HTMLButtonElement;
async function check(answer: Record<string, unknown>) {
  host.act.mockResolvedValue(answer);
  button().click();
  await settle();
}
/** Everything the check told the user: its toasts and its button. */
const told = () => [...host.showToast.mock.calls.map((call) => String(call[0])), button().textContent!.trim()].join(" | ");
const waiting = { version: "1.3.0", asks: { network: [], connectors: [], folders: [] }, notes: [] };

beforeEach(() => {
  for (const fn of Object.values(host)) fn.mockReset();
});
afterEach(() => {
  app?.unmount();
  document.body.innerHTML = "";
});

describe("Check for updates in Settings > Modules", () => {
  it("never says 0 when it installed an update", async () => {
    set(state, view([module()]));
    await mount();
    await check({ updated: 1, waiting: 0 });
    expect(told()).not.toMatch(/\b0\b/);
  });
});
