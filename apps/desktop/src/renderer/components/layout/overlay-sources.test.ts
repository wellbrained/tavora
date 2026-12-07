// @vitest-environment jsdom
// The Sources panel's folding modules: closed until something of theirs is in the overlay, open from then on while the
// page is up, and what the user opened or closed kept per overlay.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, type App } from "vue";
import type { LayoutView } from "../../../shared/layout-view";

const layout = vi.hoisted(() => ({ view: null as unknown, send: vi.fn() }));
vi.mock("./layout-state", async () => {
  const { shallowRef } = await import("vue");
  const view = shallowRef(null);
  layout.view = view;
  return { view, send: layout.send };
});
vi.mock("../../host", async () => {
  const { ref } = await import("vue");
  return { state: ref({ modules: [{ id: "clock", name: "Clock & Counter" }] }) };
});
vi.mock("../ModuleIcon.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ setup: () => () => h("span") }) };
});

import OverlaySources from "./OverlaySources.vue";

/** The view of one overlay: a whole panel, and a panel that lists two things, `used` of them in the overlay. */
function show(gameId: string, used: string[] = []): void {
  const child = (key: string, name: string) => ({ key, name, group: false, block: null, item: used.includes(key) ? `item-${key}` : null });
  const panel = (id: string, moduleId: string, name: string, children: unknown) => ({ id, moduleId, name, from: "Personal", workspaceId: "w", game: null, block: null, children });
  (layout.view as { value: unknown }).value = {
    gameId,
    limit: 8,
    selected: [],
    selection: null,
    sources: [panel("todos", "todos", "To-Dos", null), panel("cc", "clock", "Clock & Counter", [child("a", "Stopwatch"), child("b", "Countdown")])],
    items: used.map((key) => ({ id: `item-${key}`, name: key, moduleId: "clock", from: "Personal", hiddenOnCanvas: false, target: { kind: "overlay" }, keyTarget: { workspaceId: "w" } })),
  } as unknown as LayoutView;
}

let app: App | undefined;
let root: HTMLElement;
function mount(): void {
  root = document.createElement("div");
  document.body.append(root);
  app = createApp(OverlaySources);
  app.mount(root);
}
function leave(): void {
  app?.unmount();
  app = undefined;
  root.remove();
}

const trigger = () => root.querySelector<HTMLButtonElement>('[data-testid="layout-module-w:clock"] button')!;
const open = () => trigger().getAttribute("aria-expanded") === "true";
const listed = (name: string) => [...root.querySelectorAll('[data-testid^="layout-source-"]')].some((row) => row.textContent?.includes(name));
async function press(): Promise<void> {
  trigger().click();
  await nextTick();
}

beforeEach(() => localStorage.clear());
afterEach(() => leave());

describe("the Sources panel's modules", () => {
  it("starts closed, and open where something of the module is in the overlay", async () => {
    show("$everywhere");
    mount();
    expect(open()).toBe(false);
    expect(listed("Stopwatch")).toBe(false);
    expect(listed("To-Dos")).toBe(true);
    show("$all", ["a"]);
    await nextTick();
    expect(open()).toBe(true);
    expect(listed("Stopwatch")).toBe(true);
  });

  it("doesn't close by itself when the last thing is taken out, until the page is left", async () => {
    show("$everywhere", ["a"]);
    mount();
    show("$everywhere");
    await nextTick();
    expect(open()).toBe(true);
    leave();
    mount();
    expect(open()).toBe(false);
  });

  it("keeps what the user opened or closed, per overlay, after the page is left", async () => {
    show("$everywhere");
    mount();
    await press();
    expect(open()).toBe(true);
    show("$all", ["a"]);
    await nextTick();
    await press();
    expect(open()).toBe(false);
    leave();
    mount();
    expect(open()).toBe(false);
    show("$everywhere");
    await nextTick();
    expect(open()).toBe(true);
  });

  it("starts from the overlay when what was saved can't be read", () => {
    localStorage.setItem("tavora.overlay.sourceFolds", "not json");
    show("$everywhere", ["a"]);
    mount();
    expect(open()).toBe(true);
  });

  it("says nothing after the name of a whole panel", () => {
    show("$everywhere");
    mount();
    expect(root.querySelector('[data-testid="layout-source-todos"]')?.textContent?.trim()).toBe("To-Dos");
  });
});
