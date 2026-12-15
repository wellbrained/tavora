// @vitest-environment jsdom
import type { JsonValue, TavoraSDK } from "@tavora/sdk";
import { createMemoryHost, type MemoryHost } from "@tavora/sdk/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp, nextTick, type App as VueApp } from "vue";
import { parseNote, SCRATCHPAD_ID, type NoteData } from "./notes";
import { KEY_TARGET, OPEN_ACTION, OVER_GAME_KEY, readLiveNote } from "./overGame";

// Notes over the game: the note key opens the panel over the game with one note (the scratchpad at first) and a
// switcher, the key again closes it, and Keep on screen hands the top of that note to the live view.

/** The SDK the page connects with; connectModule normally finds Tavora's bridge. */
const current = vi.hoisted(() => ({ sdk: null as unknown }));
vi.mock("@tavora/official-ui", async (original) => {
  const kit = await original<typeof import("@tavora/official-ui")>();
  return { ...kit, connectModule: (options: Parameters<typeof kit.connectModule>[0]) => kit.connectModule({ ...options, sdk: current.sdk as TavoraSDK }) };
});

// jsdom measures nothing: the toolbar, the toasts and the editor ask.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
const empty = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect;
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect ??= empty;
document.elementFromPoint ??= () => null;

const { default: App } = await import("./App.vue");

let app: VueApp | undefined;
afterEach(() => {
  app?.unmount();
  app = undefined;
  document.body.innerHTML = "";
});

const settle = async (ms = 0) => {
  for (let turn = 0; turn < 10; turn++) {
    await nextTick();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
  await nextTick();
};

const note = (text: string, extra: Partial<NoteData> = {}): JsonValue =>
  ({ ...parseNote(null), content: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] }, text, ...extra }) as unknown as JsonValue;

async function mount(options: { version?: string; state?: JsonValue; keep?: boolean } = {}) {
  const { sdk, host } = createMemoryHost({ ...(options.version ? { version: options.version } : {}), ...(options.state !== undefined ? { state: options.state } : {}) });
  host.documents.put({ id: SCRATCHPAD_ID, title: "Scratchpad", data: note("Try the frost build next") });
  host.documents.put({ id: "n1", title: "Boss weaknesses", data: note("Boss weaknesses", { pinned: true }) });
  host.documents.put({ id: "n2", title: "Build ideas", data: note("Build ideas") });
  if (options.keep) await sdk.storage.set(OVER_GAME_KEY, { keepOnScreen: true });
  current.sdk = sdk;
  const root = document.createElement("div");
  root.id = "app";
  document.body.append(root);
  app = createApp(App);
  app.mount(root);
  await settle();
  return { sdk, host };
}

const $ = (selector: string) => document.querySelector<HTMLElement>(selector);

/**
 * Opens a kit menu from its trigger with ArrowDown (which only opens, so asking again is safe) and waits for `item`: the
 * menu's content comes in through a portal after its open state, a few ticks later on some machines.
 */
async function openMenu(trigger: string, item: string): Promise<HTMLElement> {
  const button = $(trigger);
  if (!button) throw new Error(`no ${trigger}`);
  button.focus();
  for (let tries = 0; tries < 40; tries++) {
    if (tries % 10 === 0) button.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    await settle(25);
    const found = $(item);
    if (found) return found;
  }
  throw new Error(`${item} did not show after opening ${trigger}`);
}
const place = () => $("[data-testid=notes-app]")?.dataset.place;
const pressKey = (host: MemoryHost) => host.emit("hotkeys.pressed", { action: OPEN_ACTION, target: KEY_TARGET });
const liveText = (host: MemoryHost) => readLiveNote(host.live)?.blocks.map((block) => block.runs.map((run) => run.text).join(""));

describe("the note key", () => {
  it("opens the scratchpad over the game with the switcher, and the key again brings the panel back to the note it showed", async () => {
    const { host } = await mount({ state: { selected: "n2" } });
    expect($("[data-testid=note-editor]")!.dataset.loaded).toBe("n2");

    pressKey(host);
    await settle();
    expect(host.panelOverGame).toBe(true);
    expect(place()).toBe("game");
    expect($("[data-testid=note-editor]")!.dataset.loaded).toBe(SCRATCHPAD_ID);
    expect($("[data-testid=game-note-switch]")!.textContent).toContain("Scratchpad");
    expect($("[data-testid=game-footer]")).not.toBeNull();
    // The list and the note's own tools wait for the full panel.
    expect($("[data-testid=sidebar]")!.style.display).toBe("none");
    expect($("[data-testid=toggle-pin]")).toBeNull();
    expect($("[data-testid=appearance]")).toBeNull();
    // What the panel keeps for its slot stays the note it showed there.
    expect(host.state).toMatchObject({ selected: "n2", gameNote: SCRATCHPAD_ID });

    pressKey(host);
    await settle();
    expect(host.panelOverGame).toBe(false);
    expect(place()).toBe("slot");
    expect($("[data-testid=note-editor]")!.dataset.loaded).toBe("n2");
    expect($("[data-testid=game-footer]")).toBeNull();
  });

  it("opens the note picked over the game last, and the scratchpad once that note is gone", async () => {
    const { host } = await mount({ state: { selected: SCRATCHPAD_ID, gameNote: "n1" } });
    host.setPanelOverGame(true);
    await settle();
    expect($("[data-testid=note-editor]")!.dataset.loaded).toBe("n1");
    expect($("[data-testid=game-note-switch]")!.textContent).toContain("Boss weaknesses");
    host.setPanelOverGame(false);
    await settle();
    host.documents.delete("n1");
    await settle();
    host.setPanelOverGame(true);
    await settle();
    expect($("[data-testid=note-editor]")!.dataset.loaded).toBe(SCRATCHPAD_ID);
  });

  it("does nothing on a Tavora without it, and says so in the settings", async () => {
    const { host } = await mount({ version: "1.0.93" });
    pressKey(host);
    await settle();
    expect(host.panelOverGame).toBe(false);
    host.setDialog(true);
    await settle();
    const set = $("[data-testid=note-key-set]")!;
    expect(set.getAttribute("aria-disabled") ?? set.getAttribute("disabled")).not.toBeNull();
  });
});

describe("the settings", () => {
  it("set the note key in Tavora's dialog and say a key is set", async () => {
    const { sdk, host } = await mount();
    host.setDialog(true);
    await settle();
    expect($("[data-testid=notes-settings]")).not.toBeNull();
    expect($("[data-testid=note-key-state]")!.textContent).toBe("No key");
    $("[data-testid=note-key-set]")!.click();
    await settle();
    expect(await sdk.hotkeys.list()).toEqual([{ action: OPEN_ACTION, target: KEY_TARGET }]);
    expect($("[data-testid=note-key-state]")!.textContent).toBe("Key set");
    expect($("[data-testid=note-key-set]")!.textContent!.trim()).toBe("Change");
  });

  it("turn Keep on screen on and off: the live view gets the top of the game note, then nothing", async () => {
    const { sdk, host } = await mount();
    expect(host.live).toBeNull();
    host.setDialog(true);
    await settle();
    $("[data-testid=keep-on-screen]")!.click();
    await settle(300);
    expect(await sdk.storage.get(OVER_GAME_KEY)).toEqual({ keepOnScreen: true });
    expect(liveText(host)).toEqual(["Try the frost build next"]);
    $("[data-testid=keep-on-screen]")!.click();
    await settle(300);
    expect(host.live).toBeNull();
  });
});

describe("keep on screen", () => {
  it("follows the game note as another panel saves it, and the note picked over the game", async () => {
    const { host } = await mount({ keep: true });
    await settle(300);
    expect(liveText(host)).toEqual(["Try the frost build next"]);
    host.documents.put({ id: SCRATCHPAD_ID, title: "Scratchpad", data: note("Farm the east gate") });
    await settle(300);
    expect(liveText(host)).toEqual(["Farm the east gate"]);
    host.setPanelOverGame(true);
    await settle();
    // Picked from the switcher, opened from the keyboard as a user would.
    (await openMenu("[data-testid=game-note-switch]", "[data-testid=game-note-n2]")).click();
    await settle(300);
    expect(host.state).toMatchObject({ gameNote: "n2" });
    expect(liveText(host)).toEqual(["Build ideas"]);
  });
});
