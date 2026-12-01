// @vitest-environment jsdom
// A dialog that waits for work closes only itself when the work ends (CLAUDE.md "State"): a dialog shown meanwhile, such
// as a consent a module asked for, stays, and is not answered for the user. The real host.ts runs (its slot, queue and
// closeDialog) on a stand-in for the main process: `act` answers when the test says so.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp, h, nextTick, shallowRef, type App, type Component } from "vue";
import type { ActionResult, HostAction, HostViewState } from "../../shared/host-api";

const bridge = vi.hoisted(() => {
  const act = vi.fn<(action: HostAction) => Promise<ActionResult>>(async () => ({ ok: true }));
  // Every listener is taken and never called, every other call answers nothing: the test drives the slot and the state itself.
  // A test can answer one call itself through `answers`.
  const answers: Record<string, unknown> = {};
  const api = new Proxy({} as Record<string, unknown>, {
    get: (_, key) => (key === "act" ? act : typeof key === "string" && key in answers ? answers[key] : typeof key === "string" && key.startsWith("on") ? () => () => undefined : () => Promise.resolve(null)),
  });
  (window as unknown as { tavoraHost: unknown }).tavoraHost = api;
  document.elementsFromPoint ??= () => [];
  if (!("PerformanceObserver" in globalThis)) (globalThis as Record<string, unknown>).PerformanceObserver = class { observe() {} disconnect() {} };
  return { act, answers };
});
// The dialog frame and its buttons as plain elements, so the test needs no popups. `modal-dismiss` is Esc, the backdrop
// or X: like the kit's, it closes nothing while the dialog is busy.
vi.mock("./ModalDialog.vue", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    default: defineComponent({
      props: { busy: Boolean },
      emits: ["close"],
      setup: (props, { slots, emit }) => () =>
        h("div", { "data-busy": String(props.busy) }, [h("button", { "data-testid": "modal-dismiss", onClick: () => !props.busy && emit("close") }), slots.default?.()]),
    }),
  };
});
vi.mock("@tavora/official-ui/components/ui/dialog", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    DialogFooter: defineComponent({ setup: (_, { slots }) => () => h("div", slots.default?.()) }),
    DialogButton: defineComponent({
      inheritAttrs: false,
      props: { type: String },
      setup: (props, { slots, attrs }) => () => h("button", { type: props.type ?? "button", "data-testid": attrs["data-testid"], onClick: attrs.onClick }, slots.default?.()),
    }),
  };
});

import { account, dialog, pairing, state, updateQueue, type GrantRequest, type PromptRequest, type ShareIconsRequest } from "../host";
import CopyExampleDialog from "./developer/CopyExampleDialog.vue";
import GrantDialog from "./GrantDialog.vue";
import PairingDialog from "./PairingDialog.vue";
import PromptDialog from "./PromptDialog.vue";
import ShareIconsDialog from "./ShareIconsDialog.vue";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((ok) => (resolve = ok));
  return { promise, resolve };
}
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const MODULE = "community.notes";
const PUBLISHER = "0123456789abcdef0123456789abcdef";
/** Just enough of the host's state for these dialogs: one module that asks for a site, and one example to copy. */
function hostState(owner = PUBLISHER): HostViewState {
  const module = (id: string) => ({ id, owner, name: "Notes", version: "1.0.0", provenance: "local", origin: { kind: "catalog" }, publisher: null, permissions: { asks: { network: ["example.com"], connectors: [], folders: [] }, missing: { network: ["example.com"], connectors: [], folders: [] } } });
  return {
    language: { resolved: "en" },
    appearance: { themes: [], themeId: "", variationId: "" },
    library: { onboarded: false, workspaces: { w1: { id: "w1", name: "Valheim", shareIcon: "data:image/png;base64,AA" } } },
    modules: [module(MODULE), module("local.example.vue-module")],
    panels: [],
    developmentFolders: [],
  } as unknown as HostViewState;
}

let app: App | undefined;
let root: HTMLElement;
beforeEach(() => {
  bridge.act.mockReset();
  bridge.act.mockResolvedValue({ ok: true });
  state.value = hostState();
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  app?.unmount();
  app = undefined;
  // A connector question that ended is dropped from the queue, as the host does when main no longer asks it.
  state.value = hostState();
  await nextTick();
  dialog.value = null;
  document.body.innerHTML = "";
});

/** Mounts `component` as App.vue does: in the slot, with the request shown now (props follow the slot, as `:request="dialog"`). */
function mount(component: Component, props: () => Record<string, unknown> = () => ({})) {
  app = createApp({ render: () => h(component, props()) });
  app.mount(root);
}
const button = (id: string) => root.querySelector(`[data-testid="${id}"]`) as HTMLElement;
async function submit(input: string, value: string) {
  const field = root.querySelector(`[data-testid="${input}"]`) as HTMLInputElement;
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
  root.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await settle();
}
/** The first `act` of `type` waits until the test answers it; the rest answer ok at once. */
function holdAct(type: HostAction["type"]) {
  const answer = deferred<ActionResult>();
  bridge.act.mockImplementation(async (action) => (action.type === type ? answer.promise : { ok: true }));
  return answer;
}

/**
 * A question shown while the first dialog waited: another module's consent, opened by the user (a question the host asks
 * on its own waits behind a dialog the user is working in, dialog-queue.ts, so it comes up only once that one was closed).
 */
const consent: GrantRequest = { kind: "grant", moduleId: "community.other", slot: null, review: true };

describe("a dialog that waits closes only itself", () => {
  it("prompt: a dialog shown while the answer was saved stays", async () => {
    const saved = deferred<string | null>();
    const request: PromptRequest = { kind: "prompt", title: "Rename", label: "Name", confirm: "Save", value: "", maxLength: 80, submit: () => saved.promise };
    dialog.value = request;
    mount(PromptDialog, () => ({ request }));
    await submit("prompt-input", "New name");
    dialog.value = consent;
    saved.resolve(null);
    await settle();
    expect(dialog.value).toBe(consent);
  });

  it("prompt: still closes itself when nothing else came", async () => {
    const request: PromptRequest = { kind: "prompt", title: "Rename", label: "Name", confirm: "Save", value: "", maxLength: 80, submit: async () => null };
    dialog.value = request;
    mount(PromptDialog, () => ({ request }));
    await submit("prompt-input", "New name");
    expect(dialog.value).toBeNull();
  });

  it("copy an example: a dialog shown while it was copied stays, and it closes itself when nothing came", async () => {
    const copied = holdAct("copy-example");
    dialog.value = { kind: "copy-example", moduleId: "local.example.vue-module" };
    mount(CopyExampleDialog, () => ({ moduleId: "local.example.vue-module" }));
    await submit("copy-example-name", "My notes");
    dialog.value = consent;
    copied.resolve({ ok: true, id: "C:\\Projects\\my-notes" });
    await settle();
    expect(dialog.value).toBe(consent);

    app!.unmount();
    bridge.act.mockResolvedValue({ ok: true, id: "C:\\Projects\\my-notes" });
    dialog.value = { kind: "copy-example", moduleId: "local.example.vue-module" };
    mount(CopyExampleDialog, () => ({ moduleId: "local.example.vue-module" }));
    await submit("copy-example-name", "My notes");
    expect(dialog.value).toBeNull();
  });

  it("share icons: a dialog shown while they were sent stays, and it closes itself when nothing came", async () => {
    const shared = holdAct("share-icons");
    const request: ShareIconsRequest = { kind: "share-icons", workspaceIds: ["w1"] };
    account.value = { account: { id: "u1" } } as unknown as typeof account.value;
    dialog.value = request;
    mount(ShareIconsDialog, () => ({ request }));
    await settle();
    button("share-icons-submit").click();
    await settle();
    dialog.value = consent;
    shared.resolve({ ok: true, shared: 1 });
    await settle();
    expect(dialog.value).toBe(consent);

    app!.unmount();
    bridge.act.mockResolvedValue({ ok: true, shared: 1 });
    dialog.value = request;
    mount(ShareIconsDialog, () => ({ request }));
    await settle();
    button("share-icons-submit").click();
    await settle();
    expect(dialog.value).toBeNull();
  });

  it("share icons: a later turn that fails keeps the dialog with its reason, and Esc can't close it mid-share", async () => {
    // One more game than a turn holds: two turns, the second one fails.
    const ids = Array.from({ length: 51 }, (_, at) => `w${at}`);
    const workspaces = Object.fromEntries(ids.map((id) => [id, { id, name: id, shareIcon: "data:image/png;base64,AA" }]));
    state.value = { ...hostState(), library: { onboarded: false, workspaces } } as unknown as HostViewState;
    const second = deferred<ActionResult>();
    bridge.act.mockResolvedValueOnce({ ok: true, shared: 50 }).mockReturnValueOnce(second.promise);
    const request: ShareIconsRequest = { kind: "share-icons", workspaceIds: ids };
    account.value = { account: { id: "u1" } } as unknown as typeof account.value;
    dialog.value = request;
    mount(ShareIconsDialog, () => ({ request }));
    await settle();
    button("share-icons-submit").click();
    await settle();
    expect(root.querySelector("[data-busy]")!.getAttribute("data-busy")).toBe("true");
    button("modal-dismiss").click();
    await settle();
    expect(dialog.value).toBe(request);
    second.resolve({ ok: false, error: "Can't reach the service." });
    await settle();
    expect(dialog.value).toBe(request);
    expect(button("share-icons-error").textContent).toBe("Can't reach the service.");
  });

  it("share icons: after a later Steam turn fails, Share sends only the games not shared yet", async () => {
    const appids = Array.from({ length: 51 }, (_, at) => at + 1);
    bridge.answers.steamShareIcons = async () => ({ status: "ok", games: appids.map((appid) => ({ appid, name: `Game ${appid}`, icon: "data:image/png;base64,AA" })) });
    try {
      bridge.act.mockResolvedValueOnce({ ok: true, shared: 50 }).mockResolvedValueOnce({ ok: false, error: "Can't reach the service." });
      const request: ShareIconsRequest = { kind: "share-icons", workspaceIds: [], steam: appids };
      account.value = { account: { id: "u1" } } as unknown as typeof account.value;
      dialog.value = request;
      mount(ShareIconsDialog, () => ({ request }));
      await settle();
      button("share-icons-submit").click();
      await settle();
      expect(button("share-icons-error").textContent).toBe("Can't reach the service.");
      bridge.act.mockClear();
      button("share-icons-submit").click();
      await settle();
      expect(bridge.act.mock.calls.map(([action]) => action)).toEqual([{ type: "share-steam-icons", appids: [51] }]);
    } finally {
      delete bridge.answers.steamShareIcons;
    }
  });
});

describe("the pairing question", () => {
  afterEach(() => (pairing.value = null));

  it("sends one answer: Esc after Add, before main takes the question away, refuses nothing", async () => {
    const added = holdAct("pairing-decide");
    pairing.value = { approve: { id: "p1", code: "123456", name: "Laptop" } } as unknown as typeof pairing.value;
    mount(PairingDialog);
    await settle();
    button("pairing-add").click();
    await settle();
    button("modal-dismiss").click();
    added.resolve({ ok: true });
    await settle();
    button("modal-dismiss").click();
    await settle();
    expect(bridge.act).toHaveBeenCalledTimes(1);
    expect(bridge.act.mock.calls[0]![0]).toEqual({ type: "pairing-decide", id: "p1", allow: true });
  });
});

/** The slot as App.vue draws it: the consent dialog of the request shown now, keyed by its module. */
function mountSlot() {
  app = createApp({
    render: () => {
      const shown = dialog.value;
      return shown?.kind === "grant" ? h(GrantDialog, { key: shown.moduleId, request: shown }) : null;
    },
  });
  app.mount(root);
}
const asking = (id: number) => ({ ...hostState(), pendingConnector: { id, moduleId: MODULE, connectors: ["media"] } }) as HostViewState;

describe("the consent dialog answers only the question it showed", () => {
  const grant: GrantRequest = { kind: "grant", moduleId: MODULE, slot: null, review: true };

  it("the module's next connector question, put in its place while Allow was saved, stays and waits for the user", async () => {
    const answered = holdAct("connector-answer");
    state.value = asking(3);
    await settle();
    mountSlot();
    await settle();
    button("grant-allow").click();
    await settle();
    // The module asks again before the answer is saved: the queue puts the new question in the place of the one shown.
    state.value = asking(4);
    await settle();
    const next = dialog.value as GrantRequest;
    expect(next).toMatchObject({ kind: "grant", moduleId: MODULE, onRequest: { id: 4 } });
    answered.resolve({ ok: true });
    await settle();
    expect(dialog.value).toBe(next);
    expect(button("grant-allow")).not.toBeNull();
    // Only question 3 was answered; 4 waits for the user.
    expect(bridge.act.mock.calls.map(([action]) => action)).toEqual([{ type: "connector-answer", id: 3, allow: true }]);
  });

  it("an answer that wasn't saved says so under its own question only", async () => {
    const saved = holdAct("grant-module");
    const next: GrantRequest = { kind: "grant", moduleId: MODULE, slot: null, review: true, backToLibrary: true };
    const shown = shallowRef<GrantRequest>(grant);
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: shown.value }));
    await settle();
    button("grant-allow").click();
    await settle();
    dialog.value = next;
    shown.value = next;
    await nextTick();
    saved.resolve({ ok: false, error: "Couldn't save that." });
    await settle();
    expect(root.textContent).not.toContain("Couldn't save that.");

    // Under the question it belongs to, it shows.
    bridge.act.mockResolvedValue({ ok: false, error: "Couldn't save that." });
    button("grant-allow").click();
    await settle();
    expect(root.querySelector('[role="alert"]')?.textContent).toBe("Couldn't save that.");
  });

  it("another module's question shown while the access was saved stays, unanswered", async () => {
    const saved = holdAct("grant-module");
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: grant }));
    await settle();
    button("grant-allow").click();
    await settle();
    dialog.value = consent;
    saved.resolve({ ok: true });
    await settle();
    expect(dialog.value).toBe(consent);
    expect(bridge.act.mock.calls.map(([action]) => action.type)).toEqual(["grant-module"]);
  });

  it("this module's next question, shown in the same dialog while the access was saved, stays, unanswered", async () => {
    // App.vue keys the dialog by module, so the next question of the same module comes in as new props.
    const saved = holdAct("grant-module");
    const next: GrantRequest = { kind: "grant", moduleId: MODULE, slot: null, review: true, onRequest: { id: 9, connectors: ["media"] } };
    const shown = shallowRef<GrantRequest>(grant);
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: shown.value }));
    await settle();
    button("grant-allow").click();
    await settle();
    dialog.value = next;
    shown.value = next;
    await nextTick();
    saved.resolve({ ok: true });
    await settle();
    expect(dialog.value).toBe(next);
    // Nobody said no to the question the user hasn't seen yet.
    expect(bridge.act.mock.calls.map(([action]) => action)).toEqual([expect.objectContaining({ type: "grant-module", moduleId: MODULE })]);
  });

  it("a connector question: a dialog shown while the answer was saved stays", async () => {
    const answered = holdAct("connector-answer");
    // Main asks, and the host shows the question in the window.
    state.value = { ...hostState(), pendingConnector: { id: 3, moduleId: MODULE, connectors: ["media"] } } as HostViewState;
    await settle();
    const asked = dialog.value as GrantRequest;
    expect(asked).toMatchObject({ kind: "grant", moduleId: MODULE, onRequest: { id: 3 } });
    mount(GrantDialog, () => ({ request: asked }));
    await settle();
    button("grant-allow").click();
    await settle();
    dialog.value = consent;
    answered.resolve({ ok: true });
    await settle();
    expect(dialog.value).toBe(consent);
  });

  it("still closes itself when nothing else came", async () => {
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: grant }));
    await settle();
    button("grant-allow").click();
    await settle();
    expect(dialog.value).toBeNull();
  });
});

describe("the consent dialog grants only the owner it showed", () => {
  const grant: GrantRequest = { kind: "grant", moduleId: MODULE, slot: null, review: true };

  it("sends the owner with the id, and closes, unanswered, when it's another owner's when the answer is back", async () => {
    const saved = holdAct("grant-module");
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: grant }));
    await settle();
    button("grant-allow").click();
    await settle();
    expect(bridge.act.mock.calls.map(([action]) => action)).toEqual([expect.objectContaining({ type: "grant-module", owner: PUBLISHER, moduleId: MODULE })]);
    // A development folder takes the id while the answer is on its way; main grants nothing and says the module went.
    state.value = hostState("local");
    await nextTick();
    saved.resolve({ ok: false, error: "That module is no longer installed." });
    await settle();
    expect(dialog.value).toBeNull();
  });

  it("opens no panels when another owner's copy took the id while the answer was on its way", async () => {
    const adding: GrantRequest = { kind: "grant", moduleId: MODULE, slot: null, review: false };
    const saved = holdAct("grant-module");
    dialog.value = adding;
    mount(GrantDialog, () => ({ request: adding }));
    await settle();
    button("grant-allow").click();
    await settle();
    state.value = hostState("local");
    await nextTick();
    saved.resolve({ ok: true });
    await settle();
    expect(bridge.act.mock.calls.map(([action]) => action.type)).toEqual(["grant-module"]);
    expect(dialog.value).toBeNull();
  });

  it("goes on with Update all's next update when another owner's copy takes the id of the one shown", async () => {
    /** Both modules have an update that asks for more; `firstOwner` is whose copy holds the first one's id. */
    const withUpdates = (firstOwner: string): HostViewState => {
      const base = hostState();
      const update = { version: "2.0.0", notes: [], asks: { network: ["more.example.com"], connectors: [], folders: [] } };
      return { ...base, modules: base.modules.map((item, index) => ({ ...item, ...(index === 0 ? { owner: firstOwner } : {}), update })) } as unknown as HostViewState;
    };
    state.value = withUpdates(PUBLISHER);
    const asking: GrantRequest = { kind: "grant", moduleId: MODULE, slot: null, review: true, update: true, backToUpdates: true };
    updateQueue.value = ["local.example.vue-module"];
    dialog.value = asking;
    mount(GrantDialog, () => ({ request: asking }));
    await settle();
    state.value = withUpdates("local");
    await settle();
    expect(dialog.value).toEqual({ kind: "grant", moduleId: "local.example.vue-module", slot: null, review: true, update: true, backToUpdates: true });
    expect(updateQueue.value).toEqual([]);
    expect(bridge.act).not.toHaveBeenCalled();
    app?.unmount();
    app = undefined;
  });

  it("closes, without asking for the new copy, when another owner's copy takes the id while it is open", async () => {
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: grant }));
    await settle();
    state.value = hostState("local");
    await settle();
    expect(dialog.value).toBeNull();
    expect(bridge.act).not.toHaveBeenCalled();
  });
});

describe("the consent dialog's folder step", () => {
  const STEAM = "Steam cloud/892970|fch|ok";
  const LOCAL_LOW = "AppData/LocalLow/IronGate/Valheim|fch|ok";
  const grant: GrantRequest = { kind: "grant", moduleId: MODULE, slot: null, review: true };
  /** The module asks for Valheim's two folders and nothing else. */
  function withFolders(): HostViewState {
    const base = hostState();
    const asks = { network: [], connectors: [], folders: [LOCAL_LOW, STEAM] };
    return { ...base, modules: base.modules.map((item, index) => (index === 0 ? { ...item, permissions: { asks, missing: asks, granted: { network: [], connectors: [], folders: [] } } } : item)) } as unknown as HostViewState;
  }
  /**
   * Main's answers: where each folder stands, which turns `chosen` once the user chose it. `chooses`: what the system's
   * dialog does (chosen, closed, or an error); `answer`: what the grant or update answers.
   */
  function main(choice: "choose" | "missing" = "choose", { chooses = "chosen", answer = { ok: true } }: { chooses?: "chosen" | "closed" | "error"; answer?: ActionResult } = {}) {
    let steam: "choose" | "chosen" | "missing" = choice;
    bridge.act.mockImplementation(async (action) => {
      if (action.type === "grant-folder-choices") return { ok: true, folderChoices: [{ key: LOCAL_LOW, choice: "found" }, { key: STEAM, choice: steam }] };
      if (action.type === "choose-grant-folder") {
        if (chooses === "error") return { ok: false, error: "That module is no longer installed." };
        if (chooses === "closed") return { ok: true, cancelled: true };
        steam = "chosen";
        return { ok: true };
      }
      if (action.type === "grant-module" || action.type === "apply-module-update") {
        // A folder chosen before that can't be used anymore: main granted nothing, and the folder is to choose again.
        if (answer.ok && answer.cancelled) steam = "choose";
        return answer;
      }
      return { ok: true };
    });
  }
  /** Allow, in the dialog for `request`. */
  async function allowIn(request: GrantRequest) {
    dialog.value = request;
    mount(GrantDialog, () => ({ request }));
    await settle();
    button("grant-allow").click();
    await settle();
  }
  const types = () => bridge.act.mock.calls.map(([action]) => action.type);
  const rows = () => [...root.querySelectorAll('[data-testid="grant-folder-row"]')].map((row) => [row.textContent?.replace(/\s+/g, " ").trim(), row.getAttribute("data-choice")]);

  beforeEach(() => {
    state.value = withFolders();
  });

  it("shows every folder after Allow, with the Steam account explained, and grants only after Done", async () => {
    main();
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: grant }));
    await settle();
    button("grant-allow").click();
    await settle();
    expect(types()).toEqual(["grant-folder-choices"]);
    expect(rows()).toEqual([
      [expect.stringMatching(/AppData.LocalLow.IronGate.Valheim Found/), "found"],
      [expect.stringMatching(/Steam.userdata.<your Steam account>.892970.remote.*The number folder is your Steam account/), "choose"],
    ]);
    // Done waits for the folder to be chosen.
    button("grant-folder-done").click();
    await settle();
    expect(types()).toEqual(["grant-folder-choices"]);
    button("grant-folder-choose").click();
    await settle();
    await settle();
    expect(types()).toEqual(["grant-folder-choices", "choose-grant-folder", "grant-folder-choices"]);
    expect(rows()[1]![1]).toBe("chosen");
    button("grant-folder-done").click();
    await settle();
    expect(bridge.act.mock.calls.at(-1)![0]).toMatchObject({ type: "grant-module", owner: PUBLISHER, folders: [LOCAL_LOW, STEAM] });
    expect(dialog.value).toBeNull();
  });

  it("Back goes back to the question, which grants nothing", async () => {
    main();
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: grant }));
    await settle();
    button("grant-allow").click();
    await settle();
    button("grant-folder-back").click();
    await settle();
    expect(button("grant-allow")).not.toBeNull();
    expect(types()).toEqual(["grant-folder-choices"]);
  });

  it("skips the step when there is nothing to choose", async () => {
    main("missing");
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: grant }));
    await settle();
    button("grant-allow").click();
    await settle();
    expect(types()).toEqual(["grant-folder-choices", "grant-module"]);
    expect(dialog.value).toBeNull();
  });

  it("closing the system's dialog keeps the step as it was and allows nothing", async () => {
    main("choose", { chooses: "closed" });
    await allowIn(grant);
    button("grant-folder-choose").click();
    await settle();
    await settle();
    expect(rows()[1]![1]).toBe("choose");
    button("grant-folder-done").click();
    await settle();
    expect(types()).not.toContain("grant-module");
    expect(root.querySelector("[role=alert]")).toBeNull();
    expect(dialog.value).toBe(grant);
  });

  it("says why a Choose failed, and stays", async () => {
    main("choose", { chooses: "error" });
    await allowIn(grant);
    button("grant-folder-choose").click();
    await settle();
    await settle();
    expect(root.querySelector("[role=alert]")?.textContent).toBe("That module is no longer installed.");
    expect(types()).toEqual(["grant-folder-choices", "choose-grant-folder"]);
    expect(button("grant-folder-step")).not.toBeNull();
  });

  it("shows the folder to choose again when the answer granted nothing", async () => {
    main("choose", { answer: { ok: true, cancelled: true } });
    await allowIn(grant);
    button("grant-folder-choose").click();
    await settle();
    await settle();
    button("grant-folder-done").click();
    await settle();
    await settle();
    expect(types().slice(-2)).toEqual(["grant-module", "grant-folder-choices"]);
    expect(rows()[1]![1]).toBe("choose");
    expect(dialog.value).toBe(grant);
  });

  it("Esc in the step closes the question, grants nothing and forgets the folders chosen", async () => {
    main();
    await allowIn(grant);
    button("grant-folder-choose").click();
    await settle();
    await settle();
    button("modal-dismiss").click();
    await settle();
    expect(dialog.value).toBeNull();
    expect(types()).not.toContain("grant-module");
    expect(bridge.act.mock.calls.at(-1)![0]).toEqual({ type: "forget-grant-folders", owner: PUBLISHER, moduleId: MODULE });
  });

  it("Cancel on the question forgets the folders chosen too", async () => {
    main();
    await allowIn(grant);
    button("grant-folder-back").click();
    await settle();
    button("grant-cancel").click();
    await settle();
    expect(bridge.act.mock.calls.at(-1)![0]).toEqual({ type: "forget-grant-folders", owner: PUBLISHER, moduleId: MODULE });
    expect(dialog.value).toBeNull();
  });

  it("closes, granting nothing, when the module is removed while the step is open", async () => {
    main();
    await allowIn(grant);
    expect(button("grant-folder-step")).not.toBeNull();
    state.value = { ...withFolders(), modules: withFolders().modules.slice(1) } as HostViewState;
    await settle();
    expect(dialog.value).toBeNull();
    expect(types()).not.toContain("grant-module");
  });

  it("an update: the step and its Choose name the version shown, and Done installs it", async () => {
    const asks = { network: [], connectors: [], folders: [LOCAL_LOW, STEAM] };
    const base = withFolders();
    state.value = { ...base, modules: base.modules.map((item, index) => (index === 0 ? { ...item, update: { version: "2.0.0", notes: [], asks } } : item)) } as unknown as HostViewState;
    const updating: GrantRequest = { kind: "grant", moduleId: MODULE, slot: null, review: true, update: true };
    main();
    await allowIn(updating);
    button("grant-folder-choose").click();
    await settle();
    await settle();
    button("grant-folder-done").click();
    await settle();
    const sent = bridge.act.mock.calls.map(([action]) => action);
    expect(sent.slice(0, 3)).toEqual([
      expect.objectContaining({ type: "grant-folder-choices", update: "2.0.0" }),
      expect.objectContaining({ type: "choose-grant-folder", folder: STEAM, update: "2.0.0" }),
      expect.objectContaining({ type: "grant-folder-choices", update: "2.0.0" }),
    ]);
    expect(sent.at(-1)).toEqual({ type: "apply-module-update", moduleId: MODULE, version: "2.0.0" });
  });

  it("sends no empty version for an update that is gone", async () => {
    main();
    const updating: GrantRequest = { kind: "grant", moduleId: MODULE, slot: null, review: true, update: true };
    await allowIn(updating);
    expect(bridge.act.mock.calls.some(([action]) => "update" in action && action.update === "")).toBe(false);
  });
});

describe("the folder step for a game's install folder", () => {
  const SC2 = "Game/StarCraft II|||.build.info,SC2Data/data/*.idx";
  const grant: GrantRequest = { kind: "grant", moduleId: MODULE, slot: null, review: true };
  const rows = () => [...root.querySelectorAll('[data-testid="grant-folder-row"]')].map((row) => [row.textContent?.replace(/\s+/g, " ").trim(), row.getAttribute("data-choice")]);
  const types = () => bridge.act.mock.calls.map(([action]) => action.type);

  beforeEach(() => {
    const base = hostState();
    const asks = { network: [], connectors: [], folders: [SC2] };
    state.value = { ...base, modules: base.modules.map((item, index) => (index === 0 ? { ...item, permissions: { asks, missing: asks, granted: { network: [], connectors: [], folders: [] } } } : item)) } as unknown as HostViewState;
  });

  function main(first: "found" | "missing") {
    let choice: "found" | "chosen" | "missing" = first;
    bridge.act.mockImplementation(async (action) => {
      if (action.type === "grant-folder-choices") {
        return { ok: true, folderChoices: [{ key: SC2, choice, ...(choice === "missing" ? {} : { place: choice === "found" ? "G:\\Blizzard Games\\StarCraft II" : "D:\\Games\\StarCraft II" }) }] };
      }
      if (action.type === "choose-grant-folder") {
        choice = "chosen";
        return { ok: true };
      }
      return { ok: true };
    });
  }

  it("names the game and the paths it reads, and that it never reads the running game", async () => {
    main("found");
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: grant }));
    await settle();
    const text = root.querySelector('[data-testid="grant-folders"]')?.textContent ?? "";
    expect(text).toContain("StarCraft II's install folder");
    expect(root.querySelector('[data-testid="grant-folder-paths"]')?.textContent).toMatch(/^Can read: \.build\.info, SC2Data.data.\*\.idx \(\* is any text/);
    expect(text).toContain("never the running game");
  });

  it("always shows where it was found before Done, which grants it; Change chooses another", async () => {
    main("found");
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: grant }));
    await settle();
    button("grant-allow").click();
    await settle();
    expect(types()).toEqual(["grant-folder-choices"]);
    expect(rows()).toEqual([[expect.stringMatching(/StarCraft II's install folder.*G:\\Blizzard Games\\StarCraft II.*Found.*Change/), "found"]]);
    button("grant-folder-choose").click();
    await settle();
    await settle();
    expect(rows()).toEqual([[expect.stringMatching(/D:\\Games\\StarCraft II.*Chosen.*Change/), "chosen"]]);
    button("grant-folder-done").click();
    await settle();
    expect(bridge.act.mock.calls.at(-1)![0]).toMatchObject({ type: "grant-module", folders: [SC2] });
    expect(dialog.value).toBeNull();
  });

  it("offers Choose when it wasn't found, without holding up Done", async () => {
    main("missing");
    dialog.value = grant;
    mount(GrantDialog, () => ({ request: grant }));
    await settle();
    button("grant-allow").click();
    await settle();
    expect(rows()).toEqual([[expect.stringMatching(/StarCraft II's install folder.*Not found.*Choose/), "missing"]]);
    button("grant-folder-done").click();
    await settle();
    expect(bridge.act.mock.calls.at(-1)![0]).toMatchObject({ type: "grant-module", folders: [SC2] });
  });
});
