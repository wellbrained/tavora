// @vitest-environment jsdom
// The access question a new module's panel shows in its own place (PanelContent.vue): while the user answers it, the
// state keeps changing around it (a toast, another panel). The question must stay the same question then, or the
// dialog starts over and drops what the user did, such as the folder step after Allow.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApp, h, nextTick, type App } from "vue";
import type { HostViewState } from "../shared/host-api";
import type { GrantRequest } from "./host";

vi.hoisted(() => {
  (window as unknown as { tavoraHost: unknown }).tavoraHost = new Proxy({} as Record<string, unknown>, {
    get: (_, key) => (typeof key === "string" && key.startsWith("on") ? () => () => undefined : () => Promise.resolve(null)),
  });
  document.elementsFromPoint ??= () => [];
  if (!("PerformanceObserver" in globalThis)) (globalThis as Record<string, unknown>).PerformanceObserver = class { observe() {} disconnect() {} };
});
const requests = vi.hoisted(() => [] as unknown[]);
vi.mock("./components/GrantDialog.vue", async () => {
  const { defineComponent, h, watch } = await import("vue");
  return {
    default: defineComponent({
      props: { request: { type: Object, required: true }, inPanel: Boolean },
      setup(props) {
        watch(() => props.request, (request) => requests.push(request), { immediate: true });
        return () => h("div");
      },
    }),
  };
});
const empty = vi.hoisted(() => async () => {
  const { defineComponent, h } = await import("vue");
  return { default: defineComponent({ setup: () => () => h("div") }) };
});
vi.mock("./components/LeaderboardQuestion.vue", empty);
vi.mock("./components/workspace/BrowserToolbar.vue", empty);
vi.mock("./components/workspace/CampfireLoader.vue", empty);

import { state } from "./host";
import PanelContent from "./components/workspace/PanelContent.vue";
import { DOCK } from "./components/workspace/dock-context";

const MODULE = { id: "local.sc2", name: "SC2 Hotkeys", origin: { kind: "local" }, panels: [], permissions: { asks: { network: [], connectors: [], folders: [] }, missing: { network: [], connectors: [], folders: [] } } };
const PANEL = { instanceId: "p1", moduleId: "local.sc2", panelType: null, name: "SC2 Hotkeys", status: "ready", waiting: false, content: null, question: "ask" };

let app: App | undefined;
beforeEach(() => {
  requests.length = 0;
  state.value = {
    language: { resolved: "en" },
    appearance: { themes: [], themeId: "", variationId: "" },
    library: { onboarded: true, workspaces: {}, onlineSearch: true },
    modules: [MODULE],
    panels: [PANEL],
    developmentFolders: [],
    gameOverlays: { supported: false },
  } as unknown as HostViewState;
  const root = document.createElement("div");
  document.body.append(root);
  app = createApp({ render: () => h(PanelContent, { params: { api: { id: "p1" } } as never }) });
  app.provide(DOCK, { register: () => undefined, unregister: () => undefined } as never);
  app.mount(root);
});
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = "";
});

it("keeps the same question while the state changes around it, and a new one for a new question", async () => {
  await nextTick();
  expect(requests).toHaveLength(1);
  const first = requests[0] as GrantRequest;
  expect(first).toMatchObject({ kind: "grant", moduleId: "local.sc2", review: false });
  // A new state with the same panel, as every push brings.
  state.value = { ...state.value!, panels: [{ ...PANEL }], notice: "SC2 Hotkeys opened" } as unknown as HostViewState;
  await nextTick();
  state.value = { ...state.value!, modules: [{ ...MODULE }] } as unknown as HostViewState;
  await nextTick();
  expect(requests).toEqual([first]);
  // A connector asked for on request is another question.
  state.value = { ...state.value!, pendingConnector: { id: "q1", moduleId: "local.sc2", connectors: ["stream-overlay"] } } as unknown as HostViewState;
  await nextTick();
  expect(requests).toHaveLength(2);
  expect(requests[1]).toMatchObject({ review: true, onRequest: { id: "q1", connectors: ["stream-overlay"] } });
});
