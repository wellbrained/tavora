import { describe, expect, it, vi } from "vitest";
import { LIMITS, MIN_TAVORA, TAB_OVERFLOW_TAVORA, TAB_OVERFLOWS, tabOverflowOf, TavoraError } from "./index.js";
import { LEADERBOARD_SUBMIT_MAX_BYTES, leaderboardSubmitBody, METHOD_INFO, OVERLAY_PICTURES_TAVORA, PICK_IN_FOLDER_TAVORA, versionAtLeast, type PickNear } from "./protocol.js";
import { ADD_DIALOG_MS, createMemoryHost, GESTURE_MS, LATEST_TAVORA } from "./testing.js";

const failure = (promise: Promise<unknown>) => promise.then(() => undefined, (error: unknown) => error);

describe("handshake", () => {
  it("reports the module, the granted capabilities and the Tavora version", async () => {
    const { sdk, host } = createMemoryHost({ panelType: "editor", capabilities: ["network"] });
    expect(sdk.host).toEqual({
      protocol: 1,
      host: { name: "tavora-desktop", version: LATEST_TAVORA },
      module: { id: "local.test.module", version: "1.0.0" },
      capabilities: ["network"],
      panel: { type: "editor" },
    });
    expect(sdk.panel.type).toBe("editor");
    expect(host.calls["bridge.handshake"]).toHaveLength(1);
    expect(MIN_TAVORA <= LATEST_TAVORA).toBe(true);
  });

  it("refuses a method whose capability was not granted", async () => {
    const { sdk } = createMemoryHost({ capabilities: [] });
    expect(await failure(sdk.network.fetch("https://example.com"))).toMatchObject({ code: "PERMISSION_DENIED", capability: "network" });
  });
});

describe("storage", () => {
  it("sets, reads, lists and deletes, and keeps workspace and app storage apart", async () => {
    const { sdk, host } = createMemoryHost();
    await sdk.storage.set("b", { n: 1 });
    await sdk.storage.set("a", [1, "x"]);
    await sdk.storage.app.set("shared", true);
    expect(await sdk.storage.get("b")).toEqual({ n: 1 });
    expect(await sdk.storage.get("missing")).toBeNull();
    expect(await sdk.storage.keys()).toEqual(["a", "b"]);
    expect(await sdk.storage.app.keys()).toEqual(["shared"]);
    await sdk.storage.delete("a");
    await sdk.storage.delete("never-set");
    expect(host.storage.entries()).toEqual({ b: { n: 1 } });
    expect(host.appStorage.entries()).toEqual({ shared: true });
  });

  it("hands out copies, so changing a read value changes nothing", async () => {
    const { sdk } = createMemoryHost();
    await sdk.storage.set("k", { list: [1] });
    const value = (await sdk.storage.get<{ list: number[] }>("k"))!;
    value.list.push(2);
    expect(await sdk.storage.get("k")).toEqual({ list: [1] });
  });

  it("checks keys, values and the quota like the host", async () => {
    const { sdk } = createMemoryHost({ limits: { maxStoreBytes: 40 } });
    expect(await failure(sdk.storage.set("", 1))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.storage.set("k".repeat(LIMITS.maxKeyLength + 1), 1))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.storage.set("k", { at: new Date() } as never))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.storage.set("k", NaN))).toMatchObject({ code: "INVALID_PARAMS" });
    await sdk.storage.set("k", "x".repeat(30));
    expect(await failure(sdk.storage.set("other", "x".repeat(30)))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    // Replacing a value counts only the difference.
    await sdk.storage.set("k", "y".repeat(34));
  });

  it("compareAndSet sets only while the key holds what was expected, whatever the order of keys", async () => {
    const { sdk } = createMemoryHost();
    expect(await sdk.storage.compareAndSet("run", null, { a: 1, b: 2 })).toBe(true);
    expect(await sdk.storage.compareAndSet("run", null, 1)).toBe(false);
    expect(await sdk.storage.compareAndSet("run", { b: 2, a: 1 }, { a: 3 })).toBe(true);
    expect(await sdk.storage.compareAndSet("run", { a: 1 }, 5)).toBe(false);
    expect(await sdk.storage.get("run")).toEqual({ a: 3 });
    expect(await sdk.storage.app.compareAndSet("run", null, 1)).toBe(true);
    expect(await sdk.storage.get("run")).toEqual({ a: 3 });
  });

  it("compareAndSet throws QUOTA_EXCEEDED rather than answering false when the value is too big", async () => {
    const { sdk } = createMemoryHost({ limits: { maxStoreBytes: 20 } });
    expect(await failure(sdk.storage.compareAndSet("k", null, "x".repeat(30)))).toMatchObject({ code: "QUOTA_EXCEEDED" });
  });
});

describe("documents", () => {
  it("numbers revisions from 1, and keeps title, size and time", async () => {
    let clock = Date.parse("2026-10-29T10:00:00.000Z");
    const { sdk } = createMemoryHost({ now: () => clock });
    const first = await sdk.documents.put({ id: "plan", title: "Plan", data: { a: 1 } });
    expect(first).toEqual({ id: "plan", title: "Plan", revision: 1, updatedAt: "2026-10-29T10:00:00.000Z", bytes: 7 });
    clock += 1000;
    const second = await sdk.documents.put({ id: "plan", title: "Plan 2", data: { a: 2 }, ifRevision: 1 });
    expect(second).toMatchObject({ revision: 2, title: "Plan 2", updatedAt: "2026-10-29T10:00:01.000Z" });
    expect(await sdk.documents.get("plan")).toEqual({ ...second, data: { a: 2 } });
    expect(await sdk.documents.get("nope")).toBeNull();
  });

  it("makes an id when none is given, and lists the newest first", async () => {
    const { sdk } = createMemoryHost({ now: () => 0 });
    const a = await sdk.documents.put({ title: "A", data: 1 });
    await sdk.documents.put({ id: "b", title: "B", data: 2 });
    expect(a.id).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
    expect((await sdk.documents.list()).map((doc) => doc.id)).toEqual(["b", a.id]);
  });

  it("answers CONFLICT with the current revision when ifRevision is stale", async () => {
    const { sdk } = createMemoryHost();
    await sdk.documents.put({ id: "d", title: "D", data: 1 });
    await sdk.documents.put({ id: "d", title: "D", data: 2 });
    const error = await failure(sdk.documents.put({ id: "d", title: "D", data: 3, ifRevision: 1 }));
    expect(error).toBeInstanceOf(TavoraError);
    expect(error).toMatchObject({ code: "CONFLICT", revision: 2, message: "document is at revision 2, not 1" });
    expect((await sdk.documents.get("d"))!.data).toBe(2);
  });

  it("treats ifRevision on a new document as revision 0, and ifRevision 0 as 'must not exist'", async () => {
    const { sdk } = createMemoryHost();
    expect(await failure(sdk.documents.put({ id: "n", title: "N", data: 1, ifRevision: 3 }))).toMatchObject({ code: "CONFLICT", revision: 0 });
    await sdk.documents.put({ id: "n", title: "N", data: 1, ifRevision: 0 });
    expect(await failure(sdk.documents.put({ id: "n", title: "N", data: 1, ifRevision: 0 }))).toMatchObject({ code: "CONFLICT", revision: 1 });
  });

  it("deletes, honouring ifRevision, and ignores a document that is not there", async () => {
    const { sdk } = createMemoryHost();
    await sdk.documents.put({ id: "d", title: "D", data: 1 });
    expect(await failure(sdk.documents.delete("d", { ifRevision: 5 }))).toMatchObject({ code: "CONFLICT", revision: 1 });
    await sdk.documents.delete("d", { ifRevision: 1 });
    await sdk.documents.delete("d", { ifRevision: 99 });
    expect(await sdk.documents.list()).toEqual([]);
  });

  it("refuses the ids Tavora refuses for a new document, as Tavora does", async () => {
    const { sdk, host } = createMemoryHost();
    for (const id of ["index", "INDEX", "con", "Nul", "com1", "LPT9", "com0", "lpt0"]) {
      expect(await failure(sdk.documents.put({ id, title: "T", data: 1 }))).toMatchObject({ code: "INVALID_PARAMS", message: `"${id}" can't be a document id: Windows or Tavora keeps that name for itself` });
    }
    await sdk.documents.put({ id: "notes", title: "N", data: 1 });
    expect(await failure(sdk.documents.put({ id: "Notes", title: "N", data: 2 }))).toMatchObject({ code: "INVALID_PARAMS", message: 'document id "Notes" differs from "notes" only by case' });
    expect(() => host.documents.put({ id: "aux", title: "A", data: 1 })).toThrow("Windows or Tavora keeps that name");
    // Fine: the same id again, and names that only start like a device name.
    await sdk.documents.put({ id: "notes", title: "N", data: 3 });
    for (const id of ["console", "com10", "indexes", "nul_list"]) await sdk.documents.put({ id, title: "T", data: 1 });
    expect((await sdk.documents.list()).map((doc) => doc.id).sort()).toEqual(["com10", "console", "indexes", "notes", "nul_list"]);
  });

  it("checks the id before the revision, as Tavora does", async () => {
    const { sdk } = createMemoryHost();
    expect(await failure(sdk.documents.put({ id: "con", title: "C", data: 1, ifRevision: 3 }))).toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("takes com0 and lpt0 on a Tavora from before they were refused", async () => {
    const { sdk } = createMemoryHost({ version: "0.24.102" });
    await sdk.documents.put({ id: "com0", title: "C", data: 1 });
    await sdk.documents.put({ id: "LPT0", title: "L", data: 1 });
    expect(await failure(sdk.documents.put({ id: "com1", title: "C", data: 1 }))).toMatchObject({ code: "INVALID_PARAMS" });
    const { sdk: newer } = createMemoryHost({ version: "0.24.103" });
    expect(await failure(newer.documents.put({ id: "com0", title: "C", data: 1 }))).toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("takes those ids on a Tavora from before the rule", async () => {
    const { sdk } = createMemoryHost({ version: "0.24.72" });
    await sdk.documents.put({ id: "index", title: "I", data: 1 });
    await sdk.documents.put({ id: "Index", title: "I", data: 1 });
    expect((await sdk.documents.list()).map((doc) => doc.id).sort()).toEqual(["Index", "index"]);
  });

  it("checks ids, titles, data and quotas", async () => {
    const { sdk } = createMemoryHost({ limits: { maxDocumentBytes: 20, maxDocuments: 2, maxDocumentsBytes: 30 } });
    expect(await failure(sdk.documents.put({ id: "bad id", title: "T", data: 1 }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.documents.put({ title: "T".repeat(LIMITS.maxTitleLength + 1), data: 1 }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.documents.put({ id: "d", title: "T", data: undefined as never }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.documents.put({ id: "d", title: "T", data: 1, ifRevision: 1.5 }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.documents.put({ id: "d", title: "T", data: "x".repeat(30) }))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    await sdk.documents.put({ id: "a", title: "A", data: "x".repeat(15) });
    expect(await failure(sdk.documents.put({ id: "b", title: "B", data: "x".repeat(15) }))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    await sdk.documents.put({ id: "b", title: "B", data: 1 });
    expect(await failure(sdk.documents.put({ id: "c", title: "C", data: 1 }))).toMatchObject({ code: "QUOTA_EXCEEDED" });
  });

  it("hands out copies of the data", async () => {
    const { sdk } = createMemoryHost();
    const data = { list: [1] };
    await sdk.documents.put({ id: "d", title: "D", data });
    data.list.push(2);
    expect((await sdk.documents.get("d"))!.data).toEqual({ list: [1] });
  });

  it("lets the test seed and read documents through host.documents", async () => {
    const { sdk, host } = createMemoryHost();
    host.documents.put({ id: "seed", title: "Seed", data: { n: 1 } });
    expect(host.documents.get("seed")).toMatchObject({ revision: 1, data: { n: 1 } });
    expect(await sdk.documents.list()).toHaveLength(1);
    host.documents.delete("seed");
    host.documents.clear();
    expect(host.documents.list()).toEqual([]);
  });
});

describe("a second panel sharing the host", () => {
  it("sees the other panel's storage and documents, and hears its changes but not its own", async () => {
    const first = createMemoryHost();
    const second = createMemoryHost({ share: first.host });
    const heardFirst = vi.fn();
    const heardSecond = vi.fn();
    first.sdk.documents.onChange(heardFirst);
    second.sdk.documents.onChange(heardSecond);

    await first.sdk.storage.set("k", 1);
    expect(await second.sdk.storage.get("k")).toBe(1);

    const saved = await first.sdk.documents.put({ id: "d", title: "D", data: 1 });
    await Promise.resolve();
    expect(saved.revision).toBe(1);
    expect(heardSecond).toHaveBeenCalledWith({ id: "d", revision: 1, deleted: false });
    expect(heardFirst).not.toHaveBeenCalled();

    // The other panel saved first: the first one's save with the old revision is a conflict.
    await second.sdk.documents.put({ id: "d", title: "D", data: 2, ifRevision: 1 });
    expect(await failure(first.sdk.documents.put({ id: "d", title: "D", data: 3, ifRevision: 1 }))).toMatchObject({ code: "CONFLICT", revision: 2 });
    await second.sdk.documents.delete("d");
    await Promise.resolve();
    expect(heardFirst.mock.calls).toEqual([[{ id: "d", revision: 2, deleted: false }], [{ id: "d", revision: 2, deleted: true }]]);
  });

  it("keeps panel state, content and recorded calls per panel, and broadcasts theme and language", async () => {
    const first = createMemoryHost({ panelType: "main" });
    const second = createMemoryHost({ share: first.host, panelType: "side" });
    await first.sdk.panel.setState({ tab: 1 });
    expect(await second.sdk.panel.getState()).toBeNull();
    expect(second.host.calls["panel.setState"]).toBeUndefined();
    const themes = vi.fn();
    const languages = vi.fn();
    second.sdk.ui.onThemeChange(themes);
    second.sdk.ui.onLanguageChange(languages);
    first.host.changeTheme({ mode: "light" });
    first.host.setLanguage("de");
    expect(themes).toHaveBeenCalledWith(expect.objectContaining({ mode: "light" }));
    expect(languages).toHaveBeenCalledWith("de");
    expect(await second.sdk.ui.getLanguage()).toBe("de");
  });

  it("stops telling a panel that was disposed", async () => {
    const first = createMemoryHost();
    const second = createMemoryHost({ share: first.host });
    const heard = vi.fn();
    second.sdk.documents.onChange(heard);
    second.host.dispose();
    await first.sdk.documents.put({ id: "d", title: "D", data: 1 });
    await Promise.resolve();
    expect(heard).not.toHaveBeenCalled();
  });

  it("rejects something that is not a memory host", () => {
    expect(() => createMemoryHost({ share: {} as never })).toThrow(TypeError);
  });
});

describe("panel", () => {
  it("keeps state, clears it with null, and refuses too much", async () => {
    const { sdk, host } = createMemoryHost({ limits: { maxPanelStateBytes: 20 } });
    await sdk.panel.setState({ a: 1 });
    expect(await sdk.panel.getState()).toEqual({ a: 1 });
    expect(host.state).toEqual({ a: 1 });
    expect(await failure(sdk.panel.setState("x".repeat(30)))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    await sdk.panel.setState(null);
    expect(await sdk.panel.getState()).toBeNull();
  });

  it("starts with the state it is given, as a panel Tavora restores, within the same limit", async () => {
    const { sdk, host } = createMemoryHost({ state: { tab: "maps" } });
    expect(host.state).toEqual({ tab: "maps" });
    expect(await sdk.panel.getState()).toEqual({ tab: "maps" });
    expect(createMemoryHost({ state: null }).host.state).toBeNull();
    expect(() => createMemoryHost({ limits: { maxPanelStateBytes: 20 }, state: "x".repeat(30) })).toThrow(TypeError);
  });

  it("tells why the page loaded, and keeps the content it shows", async () => {
    const { sdk, host } = createMemoryHost({ launch: { reason: "restore", content: { id: "b1", title: "Build 1" } } });
    expect(await sdk.panel.getLaunch()).toEqual({ reason: "restore", content: { id: "b1", title: "Build 1" } });
    await sdk.panel.setContent({ id: "b2", title: "Build 2" });
    expect(host.content).toEqual({ id: "b2", title: "Build 2" });
    expect(await failure(sdk.panel.setContent({ id: "", title: "x" }))).toMatchObject({ code: "INVALID_PARAMS" });
    await sdk.panel.setContent(null);
    expect(host.content).toBeNull();
  });

  it("runs the navigate handler for host.navigate and says how it went", async () => {
    const { sdk, host } = createMemoryHost();
    expect(await host.navigate({ id: "x", title: "X" })).toEqual({ handled: false, ok: false });
    const seen: string[] = [];
    const off = sdk.panel.onNavigate((content) => void seen.push(content.id));
    expect(await host.navigate({ id: "a", title: "A" })).toEqual({ handled: true, ok: true });
    sdk.panel.onNavigate(() => {
      throw new Error("cannot");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await host.navigate({ id: "b", title: "B" })).toEqual({ handled: true, ok: false });
    off();
    expect(seen).toEqual(["a"]);
    expect(host.calls["panel.navigated"]).toEqual([
      { requestId: 1, handled: false, ok: false },
      { requestId: 2, handled: true, ok: true },
      { requestId: 3, handled: true, ok: false },
    ]);
  });

  it("maximizes and opens a dialog, and tells listeners when it changes whoever did it", async () => {
    const { sdk, host } = createMemoryHost();
    const maximized = vi.fn();
    const dialog = vi.fn();
    sdk.panel.onMaximizedChange(maximized);
    sdk.panel.onDialogChange(dialog);
    await sdk.panel.setMaximized(true);
    await sdk.panel.setMaximized(true);
    expect(await sdk.panel.isMaximized()).toBe(true);
    host.setMaximized(false);
    expect(maximized.mock.calls).toEqual([[true], [false]]);
    await sdk.panel.openDialog({ width: 300 });
    expect(host.dialog).toEqual({ open: true, width: 300, height: 640 });
    host.setDialog(false);
    await sdk.panel.closeDialog();
    expect(dialog.mock.calls).toEqual([[true], [false]]);
    expect(await failure(sdk.panel.openDialog({ width: 10 }))).toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("says whether the panel is over the game, and tells listeners when it goes over or comes back", async () => {
    const { sdk, host } = createMemoryHost();
    const over = vi.fn();
    sdk.panel.onOverGameChange(over);
    expect(sdk.supports("panel.isOverGame")).toBe(true);
    expect(await sdk.panel.isOverGame()).toBe(false);
    host.setPanelOverGame(true);
    host.setPanelOverGame(true);
    expect(await sdk.panel.isOverGame()).toBe(true);
    expect(host.panelOverGame).toBe(true);
    host.setPanelOverGame(false);
    expect(over.mock.calls).toEqual([[true], [false]]);
  });

  it("opens and closes the layer with the panel from a hotkey press, and needs the press when gestures are enforced", async () => {
    const { sdk, host } = createMemoryHost({ gestures: "enforce" });
    const over = vi.fn();
    sdk.panel.onOverGameChange(over);
    expect(sdk.supports("panel.toggleOverGame")).toBe(true);
    expect(await failure(sdk.panel.toggleOverGame())).toMatchObject({ code: "PERMISSION_DENIED" });
    host.gesture();
    expect(await sdk.panel.toggleOverGame()).toBe("opened");
    expect(host.panelOverGame).toBe(true);
    host.gesture();
    expect(await sdk.panel.toggleOverGame()).toBe("closed");
    expect(over.mock.calls).toEqual([[true], [false]]);
  });

  it("has no toggleOverGame on a Tavora older than PANEL_TOGGLE_OVER_GAME_TAVORA", async () => {
    const { sdk } = createMemoryHost({ version: "1.0.93" });
    expect(sdk.supports("panel.toggleOverGame")).toBe(false);
    expect(await failure(sdk.panel.toggleOverGame())).toMatchObject({ code: "UNKNOWN_METHOD" });
  });

  it("has no over-the-game signal on a Tavora older than PANEL_OVER_GAME_TAVORA", async () => {
    const { sdk, host } = createMemoryHost({ version: "0.24.89" });
    const over = vi.fn();
    sdk.panel.onOverGameChange(over);
    expect(sdk.supports("panel.isOverGame")).toBe(false);
    expect(await failure(sdk.panel.isOverGame())).toMatchObject({ code: "UNKNOWN_METHOD" });
    host.setPanelOverGame(true);
    expect(over).not.toHaveBeenCalled();
  });

  it("tells Tavora the page is ready, and skips that on a Tavora older than PANEL_READY_TAVORA", async () => {
    const { sdk, host } = createMemoryHost();
    expect(host.ready).toBe(false);
    await sdk.panel.ready();
    expect(host.ready).toBe(true);
    const older = createMemoryHost({ version: "1.0.34" });
    expect(older.sdk.supports("panel.ready")).toBe(false);
    await expect(older.sdk.panel.ready()).resolves.toBeUndefined();
    expect(older.host.ready).toBe(false);
  });

  it("keeps the dialog's title only while the dialog is open", async () => {
    const { sdk, host } = createMemoryHost();
    expect(sdk.supports("panel.setDialogTitle")).toBe(true);
    await sdk.panel.setDialogTitle("Countdown");
    expect(host.dialogTitle).toBeNull();
    await sdk.panel.openDialog();
    await sdk.panel.setDialogTitle("  Countdown ");
    expect(host.dialogTitle).toBe("Countdown");
    await sdk.panel.setDialogTitle(null);
    expect(host.dialogTitle).toBeNull();
    await sdk.panel.setDialogTitle("Boss");
    host.setDialog(false);
    expect(host.dialogTitle).toBeNull();
    expect(await failure(sdk.panel.setDialogTitle(" "))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.panel.setDialogTitle("x".repeat(LIMITS.maxTitleLength + 1)))).toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("keeps the live state", async () => {
    const { sdk, host } = createMemoryHost({ limits: { maxOverlayStateBytes: 10 } });
    await sdk.panel.setLive({ a: 1 });
    expect(host.live).toEqual({ a: 1 });
    expect(await failure(sdk.panel.setLive("x".repeat(20)))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    await sdk.panel.setLive(null);
    expect(host.live).toBeNull();
  });

  it("keeps the overlay sources, last call wins, and checks them", async () => {
    const { sdk, host } = createMemoryHost({ limits: { maxOverlaySources: 2 } });
    await sdk.overlay.setSources([{ key: "a", name: "Countdown", size: { width: 120, height: 60 } }, { key: "g-1", name: "7 Deaths", group: true }]);
    expect(host.sources).toEqual([{ key: "a", name: "Countdown", size: { width: 120, height: 60 } }, { key: "g-1", name: "7 Deaths", group: true }]);
    await sdk.overlay.setSources([]);
    expect(host.sources).toEqual([]);
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "A" }, { key: "b", name: "B" }, { key: "c", name: "C" }]))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "A" }, { key: "a", name: "B" }]))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.overlay.setSources([{ key: "bad key", name: "A" }]))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "" }]))).toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("tells the panel when the Overlay page changed the overlays, and when Settings was pressed", async () => {
    const { sdk, host } = createMemoryHost();
    const changed = vi.fn();
    const settings = vi.fn();
    const dialog = vi.fn();
    sdk.overlay.onOverGameChange(changed);
    sdk.panel.onOpenSettings(settings);
    sdk.panel.onDialogChange(dialog);
    host.setOverGame(["a", "b"]);
    expect(changed).toHaveBeenCalledWith(["a", "b"]);
    expect(await sdk.overlay.overGame()).toEqual(["a", "b"]);
    host.openSettings("a");
    expect(dialog).toHaveBeenCalledWith(true);
    expect(settings).toHaveBeenCalledWith({ key: "a" });
    expect(host.dialog.open).toBe(true);
  });

  it("panels.open shows, switches or opens, like the host", async () => {
    const main = createMemoryHost({ panelType: "main", panelTypes: ["main", "side"] });
    const content = { id: "b1", title: "Build 1" };
    expect(await main.sdk.panels.open("side", { content })).toBe("opened");
    expect(main.host.opened).toEqual([{ type: "side", content }]);
    expect(await failure(main.sdk.panels.open("other"))).toMatchObject({ code: "INVALID_PARAMS" });

    const side = createMemoryHost({ share: main.host, panelType: "side" });
    expect(await main.sdk.panels.open("side", { content })).toBe("opened");
    side.sdk.panel.onNavigate(async () => {});
    await side.sdk.panel.setContent({ id: "b0", title: "Build 0" });
    expect(await main.sdk.panels.open("side", { content })).toBe("switched");
    await side.sdk.panel.setContent(content);
    expect(await main.sdk.panels.open("side", { content })).toBe("shown");
    side.sdk.panel.onNavigate(() => {
      throw new Error("no");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await main.sdk.panels.open("side", { content: { id: "b9", title: "B9" } })).toBe("failed");
  });

  it("panels.openMany opens each type once, shows the ones open already, and refuses a bad list", async () => {
    const main = createMemoryHost({ panelType: "main", panelTypes: ["main", "map", "bosses"], gestures: "enforce" });
    expect(main.sdk.supports("panels.openMany")).toBe(true);
    expect(await failure(main.sdk.panels.openMany(["map"]))).toMatchObject({ code: "PERMISSION_DENIED" });
    // One press covers the whole call.
    main.host.gesture();
    expect(await main.sdk.panels.openMany(["main", "map", "bosses"])).toEqual({ main: "shown", map: "opened", bosses: "opened" });
    expect(main.host.opened).toEqual([
      { type: "map", content: null },
      { type: "bosses", content: null },
    ]);
    main.host.gesture();
    expect(await main.sdk.panels.openMany(["map"])).toEqual({ map: "shown" });
    for (const types of [[], ["map", "map"], ["other"]]) {
      main.host.gesture();
      expect(await failure(main.sdk.panels.openMany(types))).toMatchObject({ code: "INVALID_PARAMS" });
    }
    expect(createMemoryHost({ version: "0.23.28" }).sdk.supports("panels.openMany")).toBe(false);
  });
});

describe("workspace and ui", () => {
  it("answers the workspace, the viewport, the theme and the language, and tells about changes", async () => {
    const { sdk, host } = createMemoryHost({ workspace: { id: "poe2", displayName: "Path of Exile 2", kind: "game" }, language: "de", viewport: { width: 1, height: 2 } });
    expect(await sdk.workspace.getCurrent()).toEqual({ id: "poe2", displayName: "Path of Exile 2", kind: "game" });
    expect(await sdk.workspace.getViewport()).toEqual({ width: 1, height: 2 });
    expect(await sdk.ui.getLanguage()).toBe("de");
    expect((await sdk.ui.getTheme()).mode).toBe("dark");

    const sizes = vi.fn();
    const themes = vi.fn();
    const languages = vi.fn();
    const off = sdk.workspace.onResize(sizes);
    sdk.ui.onThemeChange(themes);
    sdk.ui.onLanguageChange(languages);
    host.resize({ width: 10, height: 20 });
    host.changeTheme({ mode: "light", radius: 2 });
    host.setLanguage("en");
    off();
    host.resize({ width: 30, height: 40 });
    expect(sizes.mock.calls).toEqual([[{ width: 10, height: 20 }]]);
    expect(themes.mock.calls[0]![0]).toMatchObject({ mode: "light", radius: 2 });
    expect(languages.mock.calls).toEqual([["en"]]);
    expect(await sdk.ui.getLanguage()).toBe("en");
    expect(await sdk.workspace.getViewport()).toEqual({ width: 30, height: 40 });
  });

  describe("anchors", () => {
    const ITEMS = [{ type: "item" as const, id: "a", label: "A" }];
    const element = (box: { x: number; y: number; width: number; height: number }) =>
      ({ getBoundingClientRect: () => ({ ...box, left: box.x, top: box.y }) }) as unknown as Element;

    it("sends an element's box as the menu's `at`, read when called", async () => {
      const { sdk, host } = createMemoryHost();
      const box = { x: 10, y: 20, width: 30, height: 40 };
      let current = box;
      const el = { getBoundingClientRect: () => current } as unknown as Element;
      current = { x: 1, y: 2, width: 3, height: 4 };
      await sdk.ui.showMenu({ anchor: el, items: ITEMS, align: "end" });
      expect(host.calls["ui.showMenu"]).toEqual([{ items: ITEMS, align: "end", at: { x: 1, y: 2, width: 3, height: 4 } }]);
    });

    it("passes a box anchor and a bare `at` through", async () => {
      const { sdk, host } = createMemoryHost();
      await sdk.ui.showMenu({ anchor: { x: 5, y: 6, width: 7, height: 8 }, items: ITEMS });
      await sdk.ui.showMenu({ at: { x: 1, y: 2 }, items: ITEMS });
      expect(host.calls["ui.showMenu"]).toEqual([
        { items: ITEMS, at: { x: 5, y: 6, width: 7, height: 8 } },
        { items: ITEMS, at: { x: 1, y: 2 } },
      ]);
    });

    it("rejects a menu with neither anchor nor at", async () => {
      const { sdk, host } = createMemoryHost();
      expect(await failure(sdk.ui.showMenu({ items: [] } as never))).toMatchObject({ code: "INVALID_PARAMS" });
      expect(host.calls["ui.showMenu"] ?? []).toEqual([]);
    });

    it("puts a tooltip next to its element: the middle of the right edge", async () => {
      const { sdk, host } = createMemoryHost();
      await sdk.ui.tooltip.move({ id: "t", anchor: element({ x: 10, y: 20, width: 30, height: 40 }) });
      await sdk.ui.tooltip.move({ id: "t", at: { x: 1, y: 2 } });
      await sdk.ui.tooltip.show({ id: "t", anchor: { x: 0, y: 0, width: 10, height: 10 }, content: { title: "T" } });
      // With the box, so a Tavora takes the hover anywhere over the element.
      expect(host.calls["ui.tooltip.move"]).toEqual([{ id: "t", at: { x: 40, y: 40 }, box: { x: 10, y: 20, width: 30, height: 40 } }, { id: "t", at: { x: 1, y: 2 } }]);
      expect(host.calls["ui.tooltip.show"]).toEqual([{ id: "t", content: { title: "T" }, at: { x: 10, y: 5 }, box: { x: 0, y: 0, width: 10, height: 10 } }]);
      expect(await failure(sdk.ui.tooltip.move({ id: "t" } as never))).toMatchObject({ code: "INVALID_PARAMS" });
    });
  });

  it("records menus and tooltips and answers them as scripted", async () => {
    const { sdk, host } = createMemoryHost();
    const request = { items: [{ type: "item", id: "a", label: "A" }], at: { x: 1, y: 2, width: 3, height: 4 } } as never;
    expect(await sdk.ui.showMenu(request)).toBeNull();
    host.answer("ui.showMenu", () => "a");
    expect(await sdk.ui.showMenu(request)).toBe("a");
    expect(host.calls["ui.showMenu"]).toEqual([request, request]);
    expect(await sdk.ui.tooltip.show({ id: "t", at: { x: 0, y: 0 }, content: { title: "T" } })).toBe(true);
    await sdk.ui.tooltip.hide("t");
    host.emit("ui.tooltipClosed", { id: "t" });
    expect(host.calls["ui.tooltip.hide"]).toEqual([{ id: "t" }]);
  });
});

describe("scripted answers", () => {
  it("answers with what the test says, records the call, and can be taken away", async () => {
    const { sdk, host } = createMemoryHost();
    host.answer("network.fetch", ({ url }) => ({ status: 200, url, headers: {}, body: "hi" }));
    expect(await sdk.network.fetch("https://example.com/a")).toMatchObject({ status: 200, body: "hi" });
    expect(host.calls["network.fetch"]).toEqual([{ url: "https://example.com/a" }]);
    host.answer("network.fetch", () => {
      throw new TavoraError({ code: "NETWORK_ERROR", message: "down" });
    });
    expect(await failure(sdk.network.fetch("https://example.com/a"))).toMatchObject({ code: "NETWORK_ERROR" });
    host.unanswer("network.fetch");
    expect(await failure(sdk.network.fetch("https://example.com/a"))).toMatchObject({ code: "INTERNAL", message: expect.stringContaining("host.answer") });
    expect(host.log.map((call) => call.method)).toEqual(["bridge.handshake", "network.fetch", "network.fetch", "network.fetch"]);
  });

  it("can replace a call the memory host implements, and a scripted answer may be async", async () => {
    const { sdk, host } = createMemoryHost();
    host.answer("storage.get", async () => "scripted");
    expect(await sdk.storage.get("anything")).toBe("scripted");
  });

  // Bug hunt leftovers (2026-11-25), D L3.
  it("refuses an export of nothing, and an empty picture or file, as Tavora does", async () => {
    const { sdk, host } = createMemoryHost({ limits: { maxClipboardImageBytes: 8 } });
    expect(await failure(sdk.files.exportJson(undefined as never))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.pictures.save(new Blob([], { type: "image/png" })))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.clipboard.writeImage(new Blob([], { type: "image/png" })))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.pictures.save(new Blob(["123456789"], { type: "image/png" })))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    expect(await failure(sdk.blobs.put(new Blob([], { type: "image/png" })))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(host.saved).toEqual([]);
  });

  it("answers the file, picture and blob calls like the host does, and records what was saved", async () => {
    const { sdk, host } = createMemoryHost();
    expect(await sdk.files.saveJson({ a: 1 }, "Build")).toEqual({ fileName: "Build.json" });
    expect(await sdk.files.openJson()).toBeNull();
    host.answer("files.openJson", () => ({ fileName: "a.json", value: { x: 1 } }));
    expect(await sdk.files.openJson()).toEqual({ fileName: "a.json", value: { x: 1 } });
    expect(await sdk.pictures.save(new Blob(["x"], { type: "image/png" }), "Shot")).toEqual({ fileName: "Shot.png" });
    expect(host.saved.map((item) => [item.kind, item.fileName])).toEqual([["json", "Build.json"], ["picture", "Shot.png"]]);
    expect(await failure(sdk.pictures.save(new Blob(["x"], { type: "text/plain" })))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.files.saveJson(undefined as never))).toMatchObject({ code: "INVALID_PARAMS" });

    const info = await sdk.blobs.put(new Blob(["abc"], { type: "image/webp" }));
    expect(info).toMatchObject({ bytes: 3, type: "image/webp" });
    expect(info.id).toMatch(/^[a-f0-9]{32}$/);
    expect(sdk.blobs.url(info.id)).toContain(info.id);
    expect(await sdk.blobs.usage()).toMatchObject({ bytes: 3, count: 1 });
    expect(await failure(sdk.blobs.put(new Blob(["abc"], { type: "text/plain" })))).toMatchObject({ code: "INVALID_PARAMS" });
    const pdf = await sdk.blobs.put(new Blob(["%PDF-1.7"], { type: "application/pdf" }));
    expect(pdf.type).toBe("application/pdf");
    await sdk.blobs.delete(pdf.id);
    await sdk.blobs.delete(info.id);
    expect(await sdk.blobs.list()).toEqual([]);
  });

  it("saves and opens csv and xlsx files like the host does", async () => {
    const { sdk, host } = createMemoryHost({ gestures: "enforce" });
    const book = new Uint8Array([0x50, 0x4b, 3, 4]);
    expect(await failure(sdk.files.save("a,b\n", { type: "csv" }))).toMatchObject({ code: "PERMISSION_DENIED" });
    // One press per file, as in Tavora.
    const pressed = <T>(fn: () => Promise<T>) => host.click(fn);
    expect(await pressed(() => sdk.files.save("a,b\n1,2\n", { type: "csv", name: "Farm.csv" }))).toEqual({ fileName: "Farm.csv" });
    expect(await pressed(() => sdk.files.save(book, { type: "xlsx", name: "Book" }))).toEqual({ fileName: "Book.xlsx" });
    expect(await pressed(() => sdk.files.save("x", { type: "csv" }))).toEqual({ fileName: "Untitled.csv" });
    expect(host.saved.map((item) => [item.kind, item.fileName])).toEqual([["csv", "Farm.csv"], ["xlsx", "Book.xlsx"], ["csv", "Untitled.csv"]]);
    expect(host.saved[1]!.value).toEqual(book);
    expect(await failure(pressed(() => sdk.files.save("x", { type: "pdf" as never })))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(pressed(() => sdk.files.save(book, { type: "csv" })))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(pressed(() => sdk.files.save("x", { type: "xlsx" })))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(pressed(() => sdk.files.save("x".repeat(8 * 1024 * 1024 + 1), { type: "csv" })))).toMatchObject({ code: "QUOTA_EXCEEDED" });

    expect(await pressed(() => sdk.files.open())).toBeNull();
    expect(await failure(pressed(() => sdk.files.open({ types: ["json" as never] })))).toMatchObject({ code: "INVALID_PARAMS" });
    host.answer("files.open", () => ({ fileName: "a.csv", type: "csv", text: "a;b" }));
    expect(await pressed(() => sdk.files.open({ types: ["csv"] }))).toEqual({ fileName: "a.csv", type: "csv", text: "a;b" });
    expect(await failure(sdk.files.open())).toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("only has files.save and files.open from Tavora 0.23.102", async () => {
    expect(createMemoryHost({ version: "0.23.101" }).sdk.supports("files.save")).toBe(false);
    expect(createMemoryHost({ version: "0.23.101" }).sdk.supports("files.open")).toBe(false);
    const { sdk } = createMemoryHost({ version: "0.23.102" });
    expect(sdk.supports("files.save")).toBe(true);
    expect(sdk.supports("files.open")).toBe(true);
    expect(await failure(createMemoryHost({ version: "0.23.101" }).sdk.files.open())).toMatchObject({ code: "UNKNOWN_METHOD" });
  });

  it("shows a folder's file only with the folders permission, from Tavora 0.23.116 and after a click", async () => {
    const show = (sdk: ReturnType<typeof createMemoryHost>["sdk"]) => sdk.folders.showInFolder("Documents/StarCraft II", "Replays/a.SC2Replay");
    expect(createMemoryHost({ version: "0.23.115", capabilities: ["folders"] }).sdk.supports("folders.showInFolder")).toBe(false);
    expect(await failure(show(createMemoryHost({ version: "0.23.115", capabilities: ["folders"] }).sdk))).toMatchObject({ code: "UNKNOWN_METHOD" });
    expect(await failure(show(createMemoryHost({ version: "0.23.116", capabilities: [] }).sdk))).toMatchObject({ code: "PERMISSION_DENIED", capability: "folders" });
    const { sdk, host } = createMemoryHost({ version: "0.23.116", capabilities: ["folders"], gestures: "enforce" });
    expect(sdk.supports("folders.showInFolder")).toBe(true);
    expect(await failure(show(sdk))).toMatchObject({ code: "PERMISSION_DENIED" });
    await host.click(() => show(sdk));
    expect(await failure(show(sdk))).toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("keeps overlays and hotkeys in memory", async () => {
    const { sdk, host } = createMemoryHost();
    await sdk.overlay.publish("score", { n: 1 });
    expect(host.overlays).toEqual({ score: { n: 1 } });
    await sdk.overlay.remove("score");
    expect(host.overlays).toEqual({});
    expect(await sdk.overlay.showOverGame("score")).toBe("shown");
    expect(await sdk.overlay.overGame()).toEqual(["score"]);
    await sdk.hotkeys.set("undo", "board", "Undo");
    expect(await sdk.hotkeys.list()).toHaveLength(1);
    await sdk.hotkeys.remove("board");
    expect(await sdk.hotkeys.list()).toEqual([]);
  });
});

describe("leaderboards", () => {
  it("follows the user's status, and refuses results until they are shown", async () => {
    const { sdk, host } = createMemoryHost();
    expect(await sdk.leaderboards.status()).toMatchObject({ online: true, signedIn: true, shown: false, name: null });
    expect(await failure(sdk.leaderboards.submit("daily", [{ id: "a", outcome: "won", at: 1, day: "2026-10-28" }]))).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await sdk.leaderboards.show()).toMatchObject({ shown: true, name: "Player" });
    const noon = new Date(2026, 9, 28, 12).getTime();
    expect(await sdk.leaderboards.submit("daily", [{ id: "a", outcome: "won", at: noon }])).toEqual({ accepted: ["a"], rejected: [] });
    expect(host.calls["leaderboards.submit"]).toEqual([
      { board: "daily", results: [{ id: "a", outcome: "won", at: 1, day: "2026-10-28" }] },
      { board: "daily", results: [{ id: "a", outcome: "won", at: noon, day: "2026-10-28" }] },
    ]);
    host.leaderboards.setStatus({ online: false });
    expect(await failure(sdk.leaderboards.submit("daily", [{ id: "b", outcome: "won", at: noon }]))).toMatchObject({ code: "NETWORK_ERROR" });
    expect(await sdk.leaderboards.hide()).toMatchObject({ shown: false });
  });

  // Bug hunt leftovers (2026-11-25): the body Tavora sends depends on the board's kind, so the limit does too.
  it("refuses a submit past 30 KB by the board's kind, as Tavora does before it asks the service", async () => {
    const size = (results: unknown[]) => new TextEncoder().encode(JSON.stringify(leaderboardSubmitBody({ kind: "score" }, results))).length;
    const results = Array.from({ length: 100 }, (_, index) => ({ id: `r${index}`, outcome: "won" as const, at: 1, day: "2026-10-28" }));
    // As big as a plain score board's submit may be.
    results[99]!.id += "x".repeat(LEADERBOARD_SUBMIT_MAX_BYTES - size(results));
    expect(size(results)).toBe(LEADERBOARD_SUBMIT_MAX_BYTES);
    const boards = [
      { id: "plain", name: "Plain", kind: "score" },
      { id: "low", name: "Low", kind: "average", order: "low", minGames: 5 },
    ];
    const { sdk, host } = createMemoryHost({ leaderboards: boards, limits: { maxLeaderboardResults: 1000 } });
    await sdk.leaderboards.show();
    expect(await sdk.leaderboards.submit("plain", results)).toMatchObject({ accepted: expect.any(Array) });
    // Its declaration (order, minGames) is longer, so the same results are too big for it.
    expect(await failure(sdk.leaderboards.submit("low", results))).toMatchObject({ code: "INVALID_PARAMS" });
    // Checked before the sign-in, like the params.
    host.leaderboards.setStatus({ signedIn: false });
    expect(await failure(sdk.leaderboards.submit("low", results))).toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("takes scripted answers for top, mine and submit", async () => {
    const { sdk, host } = createMemoryHost();
    expect(await sdk.leaderboards.top("daily")).toEqual({ rows: [] });
    host.answer("leaderboards.top", () => ({ rows: [{ name: "Ann", self: true, rank: 1, value: 5 } as never] }));
    expect((await sdk.leaderboards.top("daily", { period: "week", limit: 3 })).rows).toHaveLength(1);
    expect(host.calls["leaderboards.top"]![1]).toEqual({ board: "daily", period: "week", limit: 3 });
    expect(await sdk.leaderboards.mine({ day: "2026-10-28" })).toEqual({ boards: [] });
    host.answer("leaderboards.submit", ({ results }) => ({ accepted: [], rejected: results.map((r) => ({ id: r.id, reason: "duplicate" as never })) }));
    expect((await sdk.leaderboards.submit("daily", [{ id: "z", outcome: "lost", at: 1 }])).rejected).toHaveLength(1);
  });

  // Bug hunt D (2026-11-25) M1: the memory host checks these params with Tavora's own functions (@tavora/sdk/protocol).
  it("refuses the params Tavora refuses, scripted or not", async () => {
    const { sdk, host } = createMemoryHost();
    expect(await failure(sdk.leaderboards.top("daily", { limit: 1000 }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.leaderboards.top("daily", { period: "decade" as never }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.leaderboards.mine({ day: "yesterday" }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.leaderboards.submit("daily", []))).toMatchObject({ code: "INVALID_PARAMS" });
    host.answer("leaderboards.top", () => ({ rows: [] }));
    expect(await failure(sdk.leaderboards.top("Daily"))).toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("knows the manifest's boards: another one is refused, and mine lists each of them, signed out too", async () => {
    const { sdk, host } = createMemoryHost({ leaderboards: [{ id: "daily", name: "Daily" }, { id: "best", name: "Best run" }] });
    // Refused for the board before anything else, also while the user isn't shown yet.
    expect(await failure(sdk.leaderboards.submit("weekly", [{ id: "a", outcome: "won", at: 1 }]))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.leaderboards.top("weekly"))).toMatchObject({ code: "INVALID_PARAMS" });
    const empty = { day: null, week: null, month: null, year: null, all: null };
    const listed = { boards: [{ id: "daily", name: "Daily", periods: empty }, { id: "best", name: "Best run", periods: empty }] };
    expect(await sdk.leaderboards.mine()).toEqual(listed);
    host.leaderboards.setStatus({ signedIn: false, online: false });
    expect(await sdk.leaderboards.mine()).toEqual(listed);
  });
});

describe("menus, tooltips and Discord pictures", () => {
  const item = (label = "A", id = "a") => ({ type: "item" as const, id, label });

  it("refuses a menu Tavora refuses: too many entries, a long label or hint, an unknown field", async () => {
    const { sdk, host } = createMemoryHost();
    const at = { x: 0, y: 0 };
    const many = Array.from({ length: 101 }, (_, index) => item("A", `a${index}`));
    expect(await failure(sdk.ui.showMenu({ at, items: many }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.ui.showMenu({ at, items: [item("x".repeat(81))] }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.ui.showMenu({ at, items: [{ ...item(), hint: "x".repeat(31) }] }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.ui.showMenu({ at, items: [{ ...item(), color: "url(x)" }] }))).toMatchObject({ code: "INVALID_PARAMS" });
    host.answer("ui.showMenu", () => "a");
    expect(await failure(sdk.ui.showMenu({ at, items: [item(), item()] }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await sdk.ui.showMenu({ at, items: Array.from({ length: 100 }, (_, index) => item("x".repeat(80), `a${index}`)) })).toBe("a");
  });

  it("takes why an item is off: one line of up to 120 characters, only on a switched-off item", async () => {
    const { sdk, host } = createMemoryHost();
    const at = { x: 0, y: 0 };
    const off = (disabledReason: unknown) => ({ ...item(), disabled: true, disabledReason }) as never;
    for (const bad of ["x".repeat(121), "  ", "", "two\nlines", "tab\there", "\u2028", "a\u202eb", "zero\u200bwidth", 5]) {
      expect(await failure(sdk.ui.showMenu({ at, items: [off(bad)] }))).toMatchObject({ code: "INVALID_PARAMS" });
    }
    expect(await failure(sdk.ui.showMenu({ at, items: [{ ...item(), disabledReason: "In use" }] }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.ui.showMenu({ at, items: [{ ...item(), disabled: false, disabledReason: "In use" }] }))).toMatchObject({ code: "INVALID_PARAMS" });
    const items = [off("x".repeat(120)), { ...item("B", "b"), radio: true, checked: false, disabled: true, disabledReason: "Already used by another line." }];
    await sdk.ui.showMenu({ at, items });
    expect(host.calls["ui.showMenu"]?.at(-1)).toEqual({ at, items });
  });

  it("makes the reason the hint on a Tavora without reasons, and leaves it out where there is a hint", async () => {
    const { sdk, host } = createMemoryHost({ version: "0.25.67" });
    expect(sdk.supports("ui.showMenu.disabledReason")).toBe(false);
    const at = { x: 0, y: 0 };
    await sdk.ui.showMenu({
      at,
      items: [
        { ...item(), disabled: true, disabledReason: "In use" },
        { ...item("B", "b"), disabled: true, hint: "Ctrl+B", disabledReason: "In use" },
        { type: "submenu", label: "More", items: [{ ...item("C", "c"), disabled: true, disabledReason: "This one is already used by another line, so pick another." }] },
      ],
    });
    expect(host.calls["ui.showMenu"]).toEqual([{
      at,
      items: [
        { ...item(), disabled: true, hint: "In use" },
        { ...item("B", "b"), disabled: true, hint: "Ctrl+B" },
        { type: "submenu", label: "More", items: [{ ...item("C", "c"), disabled: true, hint: "This one is already used by a…" }] },
      ],
    }]);
  });

  it("refuses a tooltip or skin Tavora refuses", async () => {
    const { sdk } = createMemoryHost();
    const at = { x: 0, y: 0 };
    expect(await failure(sdk.ui.tooltip.show({ id: "t", at, content: { title: "x".repeat(201) } }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.ui.tooltip.show({ id: "t", at, content: { title: "T", look: "fancy" as never } }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.ui.tooltip.show({ id: "t", at, content: { title: "T", image: "https://example.com/a.png" } }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.ui.tooltip.hide("bad id!"))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.ui.tooltip.defineSkin("Card", {}))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.ui.tooltip.defineSkin("card", { colors: { surface: "gold" } }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await sdk.ui.tooltip.show({ id: "t", at, content: { title: "T", look: "poe", image: "dist/a.png" } })).toBe(true);
  });

  it("refuses an empty or overlong Discord picture address", async () => {
    const { sdk } = createMemoryHost();
    expect(await failure(sdk.connectors.discord.image(""))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.connectors.discord.image(`https://cdn.discordapp.com/${"a".repeat(300)}`))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await sdk.connectors.discord.image("https://cdn.discordapp.com/avatars/1/2.png")).toBeNull();
  });
});

describe("events", () => {
  it("raises any event in the panel, and listeners can stop listening", async () => {
    const { sdk, host } = createMemoryHost();
    const changes: unknown[] = [];
    const off = sdk.documents.onChange((change) => changes.push(change));
    host.emit("documents.changed", { id: "a", revision: 2, deleted: false });
    off();
    host.emit("documents.changed", { id: "a", revision: 3, deleted: false });
    expect(changes).toEqual([{ id: "a", revision: 2, deleted: false }]);
  });

  it("keeps other listeners running when one throws", () => {
    const { sdk, host } = createMemoryHost();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const second = vi.fn();
    sdk.lifecycle.onResume(() => {
      throw new Error("boom");
    });
    sdk.lifecycle.onResume(second);
    host.resume();
    expect(second).toHaveBeenCalled();
    expect(error).toHaveBeenCalled();
  });

  it("tells onBehindChange when the window goes behind the game and back, and a late listener about a window that is behind", () => {
    const { sdk, host } = createMemoryHost();
    const seen: boolean[] = [];
    sdk.lifecycle.onBehindChange((behind) => seen.push(behind));
    host.behind();
    host.behind(false);
    expect(seen).toEqual([true, false]);
    host.behind(true);
    const late = vi.fn();
    sdk.lifecycle.onBehindChange(late);
    expect(late).toHaveBeenCalledWith(true);
    host.behind(false);
    const after = vi.fn();
    sdk.lifecycle.onBehindChange(after);
    expect(after).not.toHaveBeenCalled();
  });

  it("tells a late onSuspend listener about a current suspension, and onDispose about the end", () => {
    const { sdk, host } = createMemoryHost();
    host.suspend();
    const suspended = vi.fn();
    sdk.lifecycle.onSuspend(suspended);
    expect(suspended).toHaveBeenCalledOnce();
    host.resume();
    const late = vi.fn();
    sdk.lifecycle.onSuspend(late);
    expect(late).not.toHaveBeenCalled();
    const disposed = vi.fn();
    sdk.lifecycle.onDispose(disposed);
    host.dispose();
    expect(disposed).toHaveBeenCalledOnce();
  });

  it("passes on hotkey presses and account changes raised by the test", () => {
    const { sdk, host } = createMemoryHost();
    const pressed = vi.fn();
    const accounts = vi.fn();
    sdk.hotkeys.onPress(pressed);
    sdk.connectors.aiUsage.onAccountsChange(accounts);
    host.emit("hotkeys.pressed", { action: "undo", target: "board" });
    host.emit("aiUsage.accountsChanged", null);
    expect(pressed).toHaveBeenCalledWith({ action: "undo", target: "board" });
    expect(accounts).toHaveBeenCalledOnce();
  });
});

describe("gestures", () => {
  it("lets everything through by default", async () => {
    const { sdk } = createMemoryHost();
    await sdk.links.open("https://example.com");
    await sdk.panel.setMaximized(true);
  });

  it("refuses gated calls without a click when enforced, and lets one through per click", async () => {
    const { sdk, host } = createMemoryHost({ gestures: "enforce" });
    expect(await failure(sdk.links.open("https://example.com"))).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await failure(sdk.panel.setMaximized(true))).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await failure(sdk.files.saveJson({}))).toMatchObject({ code: "PERMISSION_DENIED" });
    await host.click(() => sdk.links.open("https://example.com"));
    expect(await failure(sdk.links.open("https://example.com"))).toMatchObject({ code: "PERMISSION_DENIED" });
    host.gesture();
    await sdk.panel.setMaximized(true);
    host.gesture();
    await sdk.ui.showMenu({ items: [{ type: "item", id: "a", label: "A" }], at: { x: 0, y: 0 } });
    expect(await failure(sdk.ui.showMenu({ items: [{ type: "item", id: "a", label: "A" }], at: { x: 0, y: 0 } }))).toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("keeps one press, as Tavora does: presses don't add up, and one lasts GESTURE_MS", async () => {
    let time = 1_000;
    const { sdk, host } = createMemoryHost({ gestures: "enforce", now: () => time });
    const open = () => sdk.links.open("https://example.com");
    host.gesture(3);
    host.gesture();
    await open();
    expect(await failure(open())).toMatchObject({ code: "PERMISSION_DENIED" });
    const twice = host.click(async () => {
      await open();
      await open();
    });
    expect(await failure(twice)).toMatchObject({ code: "PERMISSION_DENIED" });

    host.gesture();
    time += GESTURE_MS;
    await open();
    host.gesture();
    time += GESTURE_MS + 1;
    expect(await failure(open())).toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("checks a link before it takes the press, as Tavora does", async () => {
    const { sdk, host } = createMemoryHost({ gestures: "enforce" });
    // Without a press, a bad link is still a bad link.
    expect(await failure(sdk.links.open("javascript:alert(1)"))).toMatchObject({ code: "INVALID_PARAMS" });
    host.gesture();
    expect(await failure(sdk.links.open("not a link"))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.links.open("ftp://example.com/a"))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.links.open(`https://example.com/${"a".repeat(2048)}`))).toMatchObject({ code: "INVALID_PARAMS" });
    for (const local of [
      "http://localhost:3000",
      "http://127.0.0.1/",
      "http://192.168.1.1",
      "http://router/",
      "http://nas.local",
      "http://[::1]/",
      "http://fritz.box/",
      "http://routerlogin.net/",
      "http://[::ffff:192.168.0.1]/",
      "http://[fe80::1]/",
    ]) {
      expect(await failure(sdk.links.open(local))).toMatchObject({ code: "PERMISSION_DENIED", message: expect.stringContaining("public addresses") });
    }
    // None of those used the press; a public address mapped into IPv6 is no local one.
    await sdk.links.open("http://[::ffff:8.8.8.8]/");
    expect(await failure(sdk.links.open("https://example.com"))).toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("checks links even when it lets every call through without a click", async () => {
    const { sdk } = createMemoryHost();
    expect(await failure(sdk.links.open("http://localhost:5173/"))).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await failure(sdk.links.open("mailto:a@example.com"))).toMatchObject({ code: "INVALID_PARAMS" });
    await sdk.links.open("https://example.com");
  });

  it("checks the params before it takes the press or the add pass, as Tavora's bridge does", async () => {
    const { sdk, host } = createMemoryHost({ gestures: "enforce", launch: { reason: "restore", content: null }, panelTypes: ["main", "map"] });
    host.gesture();
    expect(await failure(sdk.panel.openDialog({ width: 99999 }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.panel.setMaximized("yes" as never))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.panels.open("map", { content: { id: "", title: "" } }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.panels.openMany(["map", "map"]))).toMatchObject({ code: "INVALID_PARAMS" });
    // The press is still there.
    await sdk.panel.openDialog({ width: 600 });
    expect(host.dialog).toMatchObject({ open: true, width: 600 });

    // Whether the type is the module's own is asked after the press, as in Tavora.
    host.gesture();
    expect(await failure(sdk.panels.open("elsewhere"))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.panels.open("map"))).toMatchObject({ code: "PERMISSION_DENIED" });

    // A panel just added keeps its add pass through a dialog Tavora refuses for its size.
    const added = createMemoryHost({ gestures: "enforce" });
    expect(await failure(added.sdk.panel.openDialog({ height: 10 }))).toMatchObject({ code: "INVALID_PARAMS" });
    await added.sdk.panel.openDialog();
    expect(added.host.dialog.open).toBe(true);
  });

  it("lets a panel just added open its dialog once without a click, within ADD_DIALOG_MS", async () => {
    let time = 0;
    const added = createMemoryHost({ gestures: "enforce", now: () => time });
    time = ADD_DIALOG_MS;
    await added.sdk.panel.openDialog();
    expect(added.host.dialog.open).toBe(true);
    added.host.setDialog(false);
    expect(await failure(added.sdk.panel.openDialog())).toMatchObject({ code: "PERMISSION_DENIED" });

    // Too late: the pass is gone.
    time = 0;
    const late = createMemoryHost({ gestures: "enforce", now: () => time });
    time = ADD_DIALOG_MS + 1;
    expect(await failure(late.sdk.panel.openDialog())).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(late.host.dialog.open).toBe(false);
  });

  it("gives the add pass only to a panel just added, only for its dialog, and not when turned off", async () => {
    const restored = createMemoryHost({ gestures: "enforce", launch: { reason: "restore", content: null } });
    expect(await failure(restored.sdk.panel.openDialog())).toMatchObject({ code: "PERMISSION_DENIED" });
    const off = createMemoryHost({ gestures: "enforce", addPass: false });
    expect(await failure(off.sdk.panel.openDialog())).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(off.host.dialog.open).toBe(false);

    // Other calls that need a click don't get it, and leave it for the dialog.
    const { sdk, host } = createMemoryHost({ gestures: "enforce" });
    expect(await failure(sdk.panel.setMaximized(true))).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await failure(sdk.links.open("https://example.com"))).toMatchObject({ code: "PERMISSION_DENIED" });
    await sdk.panel.openDialog();
    expect(host.dialog.open).toBe(true);
  });

  it("uses a waiting press before the add pass, and the pass is gone after the first dialog either way", async () => {
    const { sdk, host } = createMemoryHost({ gestures: "enforce" });
    host.gesture();
    await sdk.panel.openDialog();
    host.setDialog(false);
    // The press went to the dialog, and the pass went with it.
    expect(await failure(sdk.links.open("https://example.com"))).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await failure(sdk.panel.openDialog())).toMatchObject({ code: "PERMISSION_DENIED" });
  });

  it("does not ask for a click where the host does not", async () => {
    const { sdk } = createMemoryHost({ gestures: "enforce" });
    await sdk.panel.setMaximized(false);
    await sdk.panel.closeDialog();
    await sdk.ui.tooltip.show({ id: "t", at: { x: 0, y: 0 }, content: { title: "T" } });
    expect(await failure(sdk.ui.tooltip.show({ id: "t", at: { x: 0, y: 0 }, content: { title: "T" }, pinned: true }))).toMatchObject({ code: "PERMISSION_DENIED" });
    await sdk.storage.set("k", 1);
  });
});

describe("an older Tavora", () => {
  it("throws UNKNOWN_METHOD for methods the version did not have yet", async () => {
    const { sdk, host } = createMemoryHost({ version: "0.21.50" });
    expect(sdk.host.host.version).toBe("0.21.50");
    expect(await failure(sdk.storage.compareAndSet("k", null, 1))).toMatchObject({ code: "UNKNOWN_METHOD" });
    expect(await failure(sdk.panel.openDialog())).toMatchObject({ code: "UNKNOWN_METHOD" });
    expect(await failure(sdk.leaderboards.status())).toMatchObject({ code: "UNKNOWN_METHOD" });
    await sdk.storage.set("k", 1);
    expect(host.calls["storage.compareAndSet"]).toHaveLength(1);
  });

  it("throws UNKNOWN_METHOD for workspace.getCurrent on a Tavora older than 0.21.43", async () => {
    const { sdk } = createMemoryHost({ version: "0.21.42" });
    await expect(sdk.workspace.getCurrent()).rejects.toMatchObject({ code: "UNKNOWN_METHOD" });
  });

  it("is by default the newest Tavora of every call the SDK has", async () => {
    for (const { since } of Object.values(METHOD_INFO)) expect(versionAtLeast(LATEST_TAVORA, since)).toBe(true);
    const { sdk } = createMemoryHost({ capabilities: ["folders"] });
    expect(sdk.supports("folders.list")).toBe(true);
    expect(sdk.supports("folders.showInFolder")).toBe(true);
    expect(await sdk.folders.choose("saves")).toBe(false);
  });

  it("knows every version up to the newest", async () => {
    const { sdk } = createMemoryHost({ version: LATEST_TAVORA });
    expect(await sdk.storage.compareAndSet("k", null, 1)).toBe(true);
    expect(await sdk.leaderboards.mine()).toEqual({ boards: [] });
  });
});

describe("tabOverflow in the theme", () => {
  it("comes as the list by default, follows the host's changes and goes with an older Tavora", async () => {
    const { sdk, host } = createMemoryHost();
    expect((await sdk.ui.getTheme()).tabOverflow).toBe("list");
    const themes = vi.fn();
    sdk.ui.onThemeChange(themes);
    host.changeTheme({ tabOverflow: "arrows" });
    expect(themes.mock.calls.at(-1)![0]).toMatchObject({ tabOverflow: "arrows" });
    expect((await sdk.ui.getTheme()).tabOverflow).toBe("arrows");
    host.changeTheme({ tabOverflow: undefined });
    expect("tabOverflow" in (await sdk.ui.getTheme())).toBe(false);

    expect(versionAtLeast(TAB_OVERFLOW_TAVORA, "0.24.135")).toBe(true);
    expect(versionAtLeast(LATEST_TAVORA, TAB_OVERFLOW_TAVORA)).toBe(true);
    const older = createMemoryHost({ version: "0.24.134", theme: { tabOverflow: "arrows" } });
    expect((await older.sdk.ui.getTheme()).tabOverflow).toBeUndefined();
    older.host.changeTheme({ tabOverflow: "arrows" });
    expect(tabOverflowOf(await older.sdk.ui.getTheme())).toBe("list");
  });

  it("reads as the list when it is missing or unknown", () => {
    expect(tabOverflowOf(undefined)).toBe("list");
    expect(tabOverflowOf({})).toBe("list");
    expect(tabOverflowOf({ tabOverflow: "arrows" })).toBe("arrows");
    expect(tabOverflowOf({ tabOverflow: "wheel" as never })).toBe("list");
    expect(TAB_OVERFLOWS).toEqual(["list", "arrows"]);
  });
});

describe("params, checked as Tavora's bridge checks them", () => {
  it("refuses overlay keys Tavora refuses, in every overlay call", async () => {
    const { sdk } = createMemoryHost();
    for (const call of [
      () => sdk.overlay.publish("boss:1", { hp: 3 }),
      () => sdk.overlay.remove("boss:1"),
      () => sdk.overlay.copyLink("boss fight"),
      () => sdk.overlay.resetLink("a/b"),
      () => sdk.overlay.showOverGame("boss fight"),
      () => sdk.overlay.hideOverGame(""),
      () => sdk.overlay.preview("-starts-with-a-dash"),
    ]) {
      expect(await failure(call())).toMatchObject({ code: "INVALID_PARAMS" });
    }
    await expect(sdk.overlay.publish("boss-1", { hp: 3 })).resolves.toBeUndefined();
  });

  it("refuses a hotkey action, target or label Tavora refuses, before it takes the press", async () => {
    const { sdk, host } = createMemoryHost({ gestures: "enforce" });
    host.gesture();
    expect(await failure(sdk.hotkeys.set("Start Pause!", "clock-1", "Clock"))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.hotkeys.set("start", "a/b", "Clock"))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.hotkeys.set("start", "clock-1", " "))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.hotkeys.set("start", "clock-1", "x".repeat(61)))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.hotkeys.set("start", "clock-1", "two\nlines"))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.hotkeys.remove("a/b"))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.hotkeys.remove("clock-1", "Start!"))).toMatchObject({ code: "INVALID_PARAMS" });
    // The refused calls left the press for this one.
    await expect(sdk.hotkeys.set("start", "clock-1", "Clock")).resolves.toBe("set");
  });

  it("refuses file extensions Tavora refuses in files.pickReadOnly", async () => {
    const { sdk } = createMemoryHost();
    for (const extensions of [[".ksd"], ["KSD"], [], Array.from({ length: 11 }, (_, i) => `e${i}`), ["a".repeat(13)]]) {
      expect(await failure(sdk.files.pickReadOnly({ extensions }))).toMatchObject({ code: "INVALID_PARAMS" });
    }
    expect(await failure(sdk.files.pickReadOnly({ extensions: ["ksd"], near: { file: "nope" } }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.files.pickReadOnly({ extensions: ["ksd"], near: { file: "a".repeat(32), up: 4 } }))).toMatchObject({ code: "INVALID_PARAMS" });
    const file = "a".repeat(32);
    const bad: unknown[] = [
      { folder: "" }, { folder: 1 }, { folder: "a".repeat(401) }, { folder: "Documents/Game", file }, { folder: "Documents/Game", up: 1 }, {},
      ...["", ".", "..", "../a", "a/..", "a//b", "/a", "a/", "a\\b", "C:", "C:/a", "//server/share", ".git", "a/.git", "a/b ", "a.", "NUL", "a\n", "a/".repeat(8) + "a", "a".repeat(256), 7, null].map((path) => ({ folder: "Documents/Game", path })),
    ];
    for (const near of bad) {
      expect(await failure(sdk.files.pickReadOnly({ extensions: ["ksd"], near: near as PickNear })), JSON.stringify(near)).toMatchObject({ code: "INVALID_PARAMS" });
    }
    for (const near of [{ folder: "Steam cloud/892970" }, { folder: "Documents/Game", path: "characters" }, { folder: "Documents/Game", path: "a/b.c/d e/f/g/h/i/j" }]) {
      await expect(sdk.files.pickReadOnly({ extensions: ["ksd"], near })).resolves.toBeNull();
    }
    await expect(sdk.files.pickReadOnly({ extensions: ["ksd", "sav2"] })).resolves.toBeNull();
    expect(await failure(sdk.files.forget("nope"))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.files.check("nope"))).toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("leaves a folder to start in out of files.pickReadOnly for a Tavora that doesn't know it", async () => {
    const sent = async (version: string, near: PickNear) => {
      const { sdk, host } = createMemoryHost({ version });
      const params: unknown[] = [];
      host.answer("files.pickReadOnly", (given) => (params.push(given), null));
      await sdk.files.pickReadOnly({ extensions: ["fch"], near });
      return params;
    };
    const folder = { folder: "Steam cloud/892970", path: "characters" };
    const file = { file: "a".repeat(32), up: 1 };
    expect(await sent("1.0.2", folder)).toEqual([{ extensions: ["fch"] }]);
    expect(await sent(PICK_IN_FOLDER_TAVORA, folder)).toEqual([{ extensions: ["fch"], near: folder }]);
    expect(await sent("1.0.2", file)).toEqual([{ extensions: ["fch"], near: file }]);
  });

  it("refuses to delete a stored file by an id Tavora never made", async () => {
    const { sdk } = createMemoryHost();
    expect(await failure(sdk.blobs.delete("not-a-blob"))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.blobs.app.delete("not-a-blob"))).toMatchObject({ code: "INVALID_PARAMS" });
    await expect(sdk.blobs.delete("0".repeat(32))).resolves.toBeUndefined();
  });

  it("grants every capability by default, folders too", async () => {
    const { sdk, host } = createMemoryHost();
    expect(host.handshake.capabilities).toContain("folders");
    host.answer("folders.state", () => ({ found: true }));
    await expect(sdk.folders.state("Documents/My Game")).resolves.toEqual({ found: true });
  });

  it("keeps a Settings press that comes before the handler for the first handler, as the SDK does", () => {
    const { sdk, host } = createMemoryHost();
    host.openSettings("clock-1");
    const first = vi.fn();
    const second = vi.fn();
    sdk.panel.onOpenSettings(first);
    sdk.panel.onOpenSettings(second);
    expect(first).toHaveBeenCalledWith({ key: "clock-1" });
    expect(second).not.toHaveBeenCalled();
  });

  it("asks for the stream-overlay connector on copyLink when the module asks for it on request", async () => {
    const asked = createMemoryHost({ capabilities: [], onRequest: ["overlay"] });
    await expect(asked.sdk.overlay.copyLink("a")).resolves.toBe("copied");
    // Granted from then on.
    await expect(asked.sdk.overlay.resetLink("a")).resolves.toBeUndefined();
    const denied = createMemoryHost({ capabilities: [], onRequest: ["overlay"], consent: "deny" });
    await expect(denied.sdk.overlay.copyLink("a")).resolves.toBe("denied");
    expect(await failure(denied.sdk.overlay.resetLink("a"))).toMatchObject({ code: "PERMISSION_DENIED", capability: "overlay" });
    // Without onRequest Tavora refuses it as without the grant.
    const plain = createMemoryHost({ capabilities: [] });
    expect(await failure(plain.sdk.overlay.copyLink("a"))).toMatchObject({ code: "PERMISSION_DENIED", capability: "overlay" });
  });

  it("keeps published state without the connector only for a key a game overlay shows, as Tavora does", async () => {
    const { sdk, host } = createMemoryHost({ capabilities: [] });
    await sdk.overlay.publish("a", { n: 1 });
    expect(host.overlays).toEqual({});
    await sdk.overlay.showOverGame("b");
    await sdk.overlay.publish("b", { n: 2 });
    expect(host.overlays).toEqual({ b: { n: 2 } });
  });

  it("checks overlay sources as Tavora does", async () => {
    const { sdk, host } = createMemoryHost();
    expect(await failure(sdk.overlay.setSources("nope" as never))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "   " }]))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "A", group: "yes" as never }]))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "A", size: { width: 0, height: 10 } }]))).toMatchObject({ code: "INVALID_PARAMS" });
    await sdk.overlay.setSources([{ key: "a", name: "Two\nlines", size: { width: 10.4, height: 20.6 } }]);
    expect(host.sources).toEqual([{ key: "a", name: "Two lines", size: { width: 10, height: 21 } }]);
  });

  it("keeps a source's sample as its own copy and checks its size, as Tavora does", async () => {
    const { sdk, host } = createMemoryHost({ limits: { maxOverlayStateBytes: 40, maxOverlaySamplesBytes: 60 } });
    const sample = { mode: "build", time: 70 };
    await sdk.overlay.setSources([{ key: "a", name: "Card", sample }, { key: "b", name: "Versus", sample: null }]);
    sample.time = 0;
    expect(host.sources).toEqual([{ key: "a", name: "Card", sample: { mode: "build", time: 70 } }, { key: "b", name: "Versus" }]);
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "A", sample: { at: new Date() } as never }]))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "A", sample: { n: Number.NaN } }]))).toMatchObject({ code: "INVALID_PARAMS" });
    // One past 40 bytes, then two that fit alone but not together (60).
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "A", sample: "x".repeat(40) }]))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "A", sample: "x".repeat(30) }, { key: "b", name: "B", sample: "y".repeat(30) }]))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    // Counted in UTF-8: 12 characters of 3 bytes each are 38 bytes with the quotes, and two of them are past 60 together.
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "A", sample: "界".repeat(12) }, { key: "b", name: "B", sample: "界".repeat(12) }]))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    expect(await failure(sdk.overlay.setSources([{ key: "a", name: "A", sample: { n: 1n } as never }]))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(sdk.supports("overlay.setSources.sample")).toBe(true);
  });

  it("measures a dialog title once it is trimmed, as Tavora does", async () => {
    const { sdk, host } = createMemoryHost();
    host.setDialog(true);
    await sdk.panel.setDialogTitle(`  ${"x".repeat(200)}  `);
    expect(host.dialogTitle).toBe("x".repeat(200));
    expect(await failure(sdk.panel.setDialogTitle("   "))).toMatchObject({ code: "INVALID_PARAMS" });
  });
});

describe("connected accounts", () => {
  const accounts = [
    { id: "twitch", service: "twitch", declared: ["user:read:chat", "bits:read"] },
    { id: "faceit", kind: "api-key" as const, status: "signed-in" as const },
  ];

  it("lists the accounts the test sets up, signs in with the scopes asked for and out with a forget request", async () => {
    const { sdk, host } = createMemoryHost({ accounts, gestures: "enforce" });
    expect(await sdk.accounts.list()).toEqual([
      { id: "twitch", service: "twitch", kind: "oauth", status: "signed-out", scopes: [], can: [] },
      { id: "faceit", service: "faceit", kind: "api-key", status: "signed-in", scopes: [], can: [] },
    ]);
    const changed = vi.fn();
    const forgotten = vi.fn();
    sdk.accounts.onChange(changed);
    sdk.accounts.onForget(forgotten);
    // A click, as in Tavora.
    expect(await failure(sdk.accounts.signIn("twitch"))).toMatchObject({ code: "PERMISSION_DENIED" });
    expect(await host.click(() => sdk.accounts.signIn("twitch", { scopes: ["user:read:chat"] }))).toMatchObject({ status: "signed-in", name: "test_user", scopes: ["user:read:chat"] });
    expect(changed).toHaveBeenCalledTimes(1);
    // Only what the manifest lists, refused before the click is taken.
    expect(await failure(host.click(() => sdk.accounts.signIn("twitch", { scopes: ["user:write:chat"] })))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.accounts.signIn("youtube"))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await host.click(() => sdk.accounts.signOut("twitch"))).toBe(true);
    expect(forgotten).toHaveBeenCalledWith(expect.objectContaining({ account: "twitch", userId: "12345" }));
    expect(host.accounts.forgets).toHaveLength(1);
    await sdk.accounts.forgotten(host.accounts.forgets[0]!.id);
    expect(host.accounts.forgets).toEqual([]);
    expect(await host.click(() => sdk.accounts.signOut("twitch"))).toBe(false);
  });

  it("replays forget requests left while no panel was open, and pushes new ones", async () => {
    const { sdk, host } = createMemoryHost({ accounts });
    const left = host.accounts.forget("twitch", "999");
    const heard = vi.fn();
    sdk.accounts.onForget(heard);
    await sdk.accounts.list();
    expect(heard.mock.calls).toEqual([[left]]);
    host.accounts.forget("twitch", "1000");
    expect(heard).toHaveBeenCalledTimes(2);
  });

  it("answers network.fetch with an account only once it is checked, as Tavora does", async () => {
    const { sdk, host } = createMemoryHost({ accounts });
    host.accounts.answerFetch("twitch", (request) => ({ status: 200, url: request.url, headers: {}, body: JSON.stringify({ account: request.account }) }));
    expect(await failure(sdk.network.fetch("https://api.twitch.tv/helix/users", { account: "twitch" }))).toMatchObject({ code: "PERMISSION_DENIED" });
    host.accounts.set("twitch", { status: "signed-in", name: "nik_streams" });
    expect(await sdk.network.fetch("https://api.twitch.tv/helix/users", { account: "twitch" })).toMatchObject({ status: 200, body: '{"account":"twitch"}' });
    expect(await failure(sdk.network.fetch("https://api.twitch.tv/helix/users", { account: "twitch", headers: { Authorization: "Bearer mine" } }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.network.fetch("https://api.twitch.tv/helix/users", { account: "youtube" }))).toMatchObject({ code: "INVALID_PARAMS" });
    // Settings signs out: every panel hears it, with a forget request.
    expect(host.accounts.signOut("twitch")).toMatchObject({ account: "twitch" });
    expect((await sdk.accounts.list())[0]!.status).toBe("signed-out");
  });

  it("is unknown to a Tavora older than ACCOUNTS_TAVORA", async () => {
    const { sdk } = createMemoryHost({ accounts, version: "1.0.45" });
    expect(sdk.supports("accounts.list")).toBe(false);
    expect(await failure(sdk.accounts.list())).toMatchObject({ code: "UNKNOWN_METHOD" });
    expect(await failure(sdk.network.fetch("https://api.twitch.tv/helix/users", { account: "twitch" }))).toMatchObject({ code: "UNKNOWN_METHOD" });
  });
});

describe("memory host: live connections", () => {
  const twitch = [{ id: "twitch", status: "signed-in" as const, name: "nik_streams", userId: "1", liveHosts: ["eventsub.wss.twitch.tv"] }, { id: "faceit", kind: "api-key" as const, status: "signed-in" as const }];
  const URL_WS = "wss://eventsub.wss.twitch.tv/ws";

  it("shares one connection per account and key between panels; the test pushes messages and closes it with a reason", async () => {
    const { sdk, host } = createMemoryHost({ accounts: twitch });
    const other = createMemoryHost({ share: host });
    const mine = await sdk.live.open("twitch", URL_WS, { key: "events" });
    const theirs = await other.sdk.live.open("twitch", URL_WS, { key: "events" });
    expect(host.liveConnections.list()).toEqual([{ account: "twitch", key: "events", url: URL_WS, sent: [], listeners: 2 }]);
    // Pushed before onMessage: kept for it.
    host.liveConnections.push("twitch", "events", "welcome");
    const heard: [string, number][] = [];
    mine.onMessage((text, { dropped }) => void heard.push([text, dropped]));
    const theirsHeard = vi.fn();
    theirs.onMessage(theirsHeard);
    host.liveConnections.push("twitch", "events", "follow", { dropped: 7 });
    expect(heard).toEqual([["welcome", 0], ["follow", 7]]);
    expect(theirsHeard).toHaveBeenCalledTimes(2);
    await mine.send("hi");
    await mine.reconnect(`${URL_WS}?id=2`);
    expect(host.liveConnections.list()[0]).toMatchObject({ url: `${URL_WS}?id=2`, sent: ["hi"] });
    const closed = vi.fn();
    theirs.onClose(closed);
    host.liveConnections.close("twitch", "events", "server");
    expect(closed).toHaveBeenCalledWith("server", { dropped: 0 });
    expect(mine.closed).toBe("server");
    expect(host.liveConnections.list()).toEqual([]);
  });

  it("refuses what Tavora refuses: the address, the account, and more than the limit", async () => {
    const { sdk, host } = createMemoryHost({ accounts: [...twitch, { id: "alt", liveLimit: 1 }] });
    for (const url of ["ws://eventsub.wss.twitch.tv/ws", "wss://evil.example.com/ws", "wss://eventsub.wss.twitch.tv:8443/ws", "wss://u:p@eventsub.wss.twitch.tv/ws", `${URL_WS}#x`]) {
      expect(await failure(sdk.live.open("twitch", url, { key: "events" })), url).toMatchObject({ code: "PERMISSION_DENIED" });
    }
    expect(await failure(sdk.live.open("youtube", URL_WS, { key: "events" }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.live.open("faceit", URL_WS, { key: "events" }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.live.open("twitch", URL_WS, { key: "not a key" }))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.live.open("alt", URL_WS, { key: "events" }))).toMatchObject({ code: "PERMISSION_DENIED" });
    for (const key of ["a", "b", "c"]) await sdk.live.open("twitch", URL_WS, { key });
    expect(await failure(sdk.live.open("twitch", URL_WS, { key: "d" }))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    const connection = await sdk.live.open("twitch", URL_WS, { key: "a" });
    expect(await failure(connection.send("x".repeat(LIMITS.maxLiveMessageBytes + 1)))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    host.accounts.set("alt", { status: "signed-in" });
    await sdk.live.open("alt", URL_WS, { key: "a" });
    expect(await failure(sdk.live.open("alt", URL_WS, { key: "b" }))).toMatchObject({ code: "QUOTA_EXCEEDED" });
  });

  it("closes the account's connections with signed-out when the user signs out, and one the last panel closes", async () => {
    const { sdk, host } = createMemoryHost({ accounts: twitch });
    const events = await sdk.live.open("twitch", URL_WS, { key: "events" });
    const chat = await sdk.live.open("twitch", URL_WS, { key: "chat" });
    await chat.close();
    expect(host.liveConnections.list().map((item) => item.key)).toEqual(["events"]);
    const closed = vi.fn();
    events.onClose(closed);
    host.accounts.signOut("twitch");
    expect(closed).toHaveBeenCalledWith("signed-out", { dropped: 0 });
    expect(host.liveConnections.list()).toEqual([]);
  });

  it("is unknown to a Tavora older than LIVE_TAVORA", async () => {
    const { sdk } = createMemoryHost({ accounts: twitch, version: "1.0.46" });
    expect(sdk.supports("live.open")).toBe(false);
    expect(await failure(sdk.live.open("twitch", URL_WS, { key: "events" }))).toMatchObject({ code: "UNKNOWN_METHOD" });
  });
});

describe("memory host: overlay pictures", () => {
  /** A PNG's signature and IHDR, `seed` making it another picture. */
  const png = (width: number, height: number, seed = 0) => {
    const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
    return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), 0x49, 0x48, 0x44, 0x52, ...be32(width), ...be32(height), 8, 6, 0, 0, 0, ...be32(seed)]);
  };

  it("keeps a picture by an id from its bytes, once, with its size", async () => {
    const { sdk, host } = createMemoryHost();
    const first = await sdk.overlay.pictures.put(png(28, 20));
    expect(first).toEqual({ id: expect.stringMatching(/^[0-9a-f]{32}$/), width: 28, height: 20 });
    expect(await sdk.overlay.pictures.put(new Blob([png(28, 20)]))).toEqual(first);
    expect(host.overlayPictures).toHaveLength(1);
    expect(host.overlayPictures[0]).toMatchObject({ id: first.id, type: "image/png", width: 28, height: 20 });
    const second = await sdk.overlay.pictures.put(png(28, 20, 1));
    expect(second.id).not.toBe(first.id);
    await sdk.overlay.pictures.delete(first.id);
    expect(host.overlayPictures.map((picture) => picture.id)).toEqual([second.id]);
    await sdk.overlay.pictures.clear();
    expect(host.overlayPictures).toEqual([]);
  });

  it("refuses what Tavora refuses", async () => {
    const { sdk } = createMemoryHost({ limits: { maxOverlayPictureBytes: 100 } });
    expect(await failure(sdk.overlay.pictures.put(new TextEncoder().encode("<svg/>")))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.overlay.pictures.put(png(1025, 10)))).toMatchObject({ code: "INVALID_PARAMS" });
    expect(await failure(sdk.overlay.pictures.put(new Uint8Array(101)))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    expect(await failure(sdk.overlay.pictures.delete("nope"))).toMatchObject({ code: "INVALID_PARAMS" });
  });

  it("drops the picture used longest ago when the module's are full", async () => {
    const { sdk, host } = createMemoryHost({ limits: { maxOverlayPictures: 2 } });
    const a = await sdk.overlay.pictures.put(png(1, 1, 1));
    const b = await sdk.overlay.pictures.put(png(1, 1, 2));
    // Handed over again: used now, so b goes first.
    await sdk.overlay.pictures.put(png(1, 1, 1));
    const c = await sdk.overlay.pictures.put(png(1, 1, 3));
    expect(host.overlayPictures.map((picture) => picture.id)).toEqual([a.id, c.id]);
    expect(host.overlayPictures.map((picture) => picture.id)).not.toContain(b.id);
  });

  it("is shared by the panels of the module in the workspace", async () => {
    const { sdk, host } = createMemoryHost();
    const other = createMemoryHost({ share: host });
    const { id } = await sdk.overlay.pictures.put(png(2, 2));
    expect(other.host.overlayPictures.map((picture) => picture.id)).toEqual([id]);
  });

  it("is UNKNOWN_METHOD on a Tavora before overlay pictures", async () => {
    const { sdk } = createMemoryHost({ version: "1.0.66" });
    expect(sdk.supports("overlay.pictures")).toBe(false);
    expect(await failure(sdk.overlay.pictures.put(png(1, 1)))).toMatchObject({ code: "UNKNOWN_METHOD" });
    expect(createMemoryHost({ version: OVERLAY_PICTURES_TAVORA }).sdk.supports("overlay.pictures")).toBe(true);
  });
});
