// @vitest-environment jsdom
// Your modules: when players say the version the catalog lists now stops working, the row says how many, with Read
// them (the inbox, at the first such conversation) and Take back. The host is a fake.
import type { DevModule } from "./dev-modules";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, defineComponent, h, type App } from "vue";

vi.mock("../../host", async () => {
  const { shallowRef } = await import("vue");
  return {
    act: vi.fn(async () => ({ ok: true })),
    api: { catalogPage: vi.fn(async () => ({ status: "ok", module: { version: "1.3.0" }, versions: [{ version: "1.3.0" }, { version: "1.2.1" }] })) },
    inbox: shallowRef({ items: [], stopsWorking: [] }),
    openInbox: vi.fn(),
    publishModule: vi.fn(),
    releaseStats: shallowRef(null),
    saveModuleZip: vi.fn(),
    showToast: vi.fn(),
  };
});
const plain = vi.hoisted(() => async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ inheritAttrs: false, setup: (_, { slots, attrs }) => () => h("div", attrs, slots.default?.()) }) };
});
vi.mock("../CatalogModuleDialog.vue", plain);
vi.mock("../CatalogRating.vue", plain);
vi.mock("../ModuleIcon.vue", plain);
vi.mock("./ContactChoice.vue", plain);
// Take back opens its dialog: shown here with the version it takes back.
vi.mock("./TakeBackDialog.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ props: { version: String, previous: String }, setup: (props) => () => h("div", { "data-testid": "take-back-dialog" }, `${props.version} ${props.previous}`) }) };
});

import { inbox, openInbox, releaseStats } from "../../host";
import DevModuleRow from "./DevModuleRow.vue";

const settle = async () => {
  for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0));
};
const copy = { project: "D:/Code/map", module: { id: "wellbrained.map", name: "Mistlands Map", version: "1.3.0" } };
const entry = { key: "map", name: "Mistlands Map", publishes: copy, local: null, release: copy, status: "current" };
const set = (target: unknown, value: unknown) => ((target as { value: unknown }).value = value);

let app: App | undefined;
let root: HTMLElement;
async function mount(fields: object = {}) {
  root = document.createElement("div");
  document.body.append(root);
  app = createApp(defineComponent({ render: () => h("ul", [h(DevModuleRow, { entry: { ...entry, ...fields } as unknown as DevModule, contact: null, accounts: true, signedIn: true })]) }));
  app.mount(root);
  await settle();
}
const find = (testid: string) => root.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = "";
  vi.mocked(openInbox).mockClear();
});

describe("Your modules: stops working", () => {
  it("says how many players report the listed version, and opens their conversation and Take back", async () => {
    set(releaseStats, { "wellbrained.map": { version: "1.3.0", installs: 2840, rating: null } });
    set(inbox, {
      items: [{ id: "AbCdEfGhIjKlMnOp", module: { id: "wellbrained.map", name: "Mistlands Map" }, stopsWorking: { version: "1.3.0" } }],
      stopsWorking: [
        { moduleId: "wellbrained.map", version: "1.3.0", players: 3 },
        { moduleId: "wellbrained.map", version: "1.2.1", players: 9 },
      ],
    });
    await mount();
    expect(find("dev-breaks-wellbrained.map")?.textContent).toContain("3 players say 1.3.0 stops working");
    find("dev-breaks-read-wellbrained.map")!.click();
    expect(openInbox).toHaveBeenCalledWith("AbCdEfGhIjKlMnOp");
    expect(find("dev-breaks-take-back-wellbrained.map")?.textContent).toContain("Take back 1.3.0");
    find("dev-breaks-take-back-wellbrained.map")!.click();
    await settle();
    expect(find("take-back-dialog")?.textContent).toMatch(/^1\.3\.0 /);
  });

  it("says nothing about an older version, or for a row that can't take back", async () => {
    set(releaseStats, { "wellbrained.map": { version: "1.3.1", installs: 2840, rating: null } });
    set(inbox, { items: [], stopsWorking: [{ moduleId: "wellbrained.map", version: "1.3.0", players: 3 }] });
    await mount();
    expect(find("dev-breaks-wellbrained.map")).toBeNull();
    app!.unmount();
    document.body.innerHTML = "";
    set(releaseStats, { "wellbrained.map": { version: "1.3.0", installs: 2840, rating: null } });
    set(inbox, { items: [], stopsWorking: [{ moduleId: "wellbrained.map", version: "1.3.0", players: 1 }] });
    await mount({ status: "in-review" });
    expect(find("dev-breaks-wellbrained.map")).toBeNull();
    app!.unmount();
    document.body.innerHTML = "";
    await mount();
    expect(find("dev-breaks-wellbrained.map")?.textContent).toContain("1 player says 1.3.0 stops working");
  });
});
