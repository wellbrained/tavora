import { describe, expect, it } from "vitest";
import { parseLayoutMessage, parseRect } from "./layout-view";

describe("parseRect", () => {
  it("takes plain numbers and nothing else", () => {
    expect(parseRect({ x: 1, y: 2, width: 3, height: 4 })).toEqual({ x: 1, y: 2, width: 3, height: 4 });
    expect(parseRect({ x: "1", y: 2, width: 3, height: 4 })).toBeNull();
    expect(parseRect({ x: 1, y: 2, width: -3, height: 4 })).toBeNull();
    expect(parseRect({ x: Number.NaN, y: 2, width: 3, height: 4 })).toBeNull();
    expect(parseRect({ x: 1e9, y: 2, width: 3, height: 4 })).toBeNull();
    expect(parseRect(null)).toBeNull();
    expect(parseRect([1, 2, 3, 4])).toBeNull();
  });

  it("drops extra fields", () => {
    expect(parseRect({ x: 1, y: 2, width: 3, height: 4, evil: true })).toEqual({ x: 1, y: 2, width: 3, height: 4 });
  });
});

describe("parseLayoutMessage", () => {
  it("takes the messages the pages send", () => {
    const rect = { x: 10, y: 20, width: 30, height: 40 };
    expect(parseLayoutMessage({ type: "game", gameId: "poe2" })).toEqual({ type: "game", gameId: "poe2" });
    expect(parseLayoutMessage({ type: "grid", grid: "coarse" })).toEqual({ type: "grid", grid: "coarse" });
    expect(parseLayoutMessage({ type: "samples", show: false })).toEqual({ type: "samples", show: false });
    expect(parseLayoutMessage({ type: "copy-setup", to: "valheim", mode: "add" })).toEqual({ type: "copy-setup", to: "valheim", mode: "add" });
    expect(parseLayoutMessage({ type: "copy-setup", to: "valheim", mode: "add", ids: ["a", "b", "a"] })).toEqual({ type: "copy-setup", to: "valheim", mode: "add", ids: ["a", "b"] });
    expect(parseLayoutMessage({ type: "copy-setup", to: "valheim", mode: "replace", extra: 1 })).toEqual({ type: "copy-setup", to: "valheim", mode: "replace" });
    expect(parseLayoutMessage({ type: "select", id: "a" })).toEqual({ type: "select", id: "a" });
    expect(parseLayoutMessage({ type: "select", id: null })).toEqual({ type: "select", id: null });
    expect(parseLayoutMessage({ type: "bounds", bounds: rect })).toEqual({ type: "bounds", bounds: rect });
    expect(parseLayoutMessage({ type: "bounds", bounds: null })).toEqual({ type: "bounds", bounds: null });
    expect(parseLayoutMessage({ type: "cover", covered: true })).toEqual({ type: "cover", covered: true });
    expect(parseLayoutMessage({ type: "drag", id: "a", rect })).toEqual({ type: "drag", id: "a", rect });
    expect(parseLayoutMessage({ type: "commit", id: "a", rect })).toEqual({ type: "commit", id: "a", rect });
    expect(parseLayoutMessage({ type: "canvas-hidden", id: "a", hidden: true })).toEqual({ type: "canvas-hidden", id: "a", hidden: true });
    expect(parseLayoutMessage({ type: "reset", id: "a" })).toEqual({ type: "reset", id: "a" });
    expect(parseLayoutMessage({ type: "reset-size", id: "a" })).toEqual({ type: "reset-size", id: "a" });
    expect(parseLayoutMessage({ type: "remove", id: "a" })).toEqual({ type: "remove", id: "a" });
    expect(parseLayoutMessage({ type: "undo-removal", step: 3 })).toEqual({ type: "undo-removal", step: 3 });
    for (const step of [0, -1, 1.5, "3", null]) expect(parseLayoutMessage({ type: "undo-removal", step })).toBeNull();
    expect(parseLayoutMessage({ type: "settings", id: "a" })).toEqual({ type: "settings", id: "a" });
    expect(parseLayoutMessage({ type: "remove", id: "" })).toBeNull();
    expect(parseLayoutMessage({ type: "preview", choice: "21:9" })).toEqual({ type: "preview", choice: "21:9" });
    expect(parseLayoutMessage({ type: "preview", choice: "" })).toBeNull();
    expect(parseLayoutMessage({ type: "preview", choice: 3 })).toBeNull();
    for (const type of ["undo", "redo", "drag-end", "take-picture", "choose-picture", "dismiss-notice", "done"]) expect(parseLayoutMessage({ type })).toEqual({ type });
    // Gone with per-game positions: each setup has its own.
    for (const type of ["customize", "follow-all", "follow-item"]) expect(parseLayoutMessage({ type, id: "a" })).toBeNull();
  });

  it("refuses what is malformed, unknown or too big", () => {
    expect(parseLayoutMessage(null)).toBeNull();
    expect(parseLayoutMessage("undo")).toBeNull();
    expect(parseLayoutMessage({ type: "nope" })).toBeNull();
    expect(parseLayoutMessage({ type: "game", gameId: "" })).toBeNull();
    expect(parseLayoutMessage({ type: "game", gameId: "x".repeat(200) })).toBeNull();
    expect(parseLayoutMessage({ type: "grid", grid: "huge" })).toBeNull();
    expect(parseLayoutMessage({ type: "samples", show: "no" })).toBeNull();
    expect(parseLayoutMessage({ type: "copy-setup", to: "valheim", mode: "merge" })).toBeNull();
    // A list of frames that is empty or broken is refused, never read as the whole setup.
    for (const ids of [[], [""], "a", [1]]) expect(parseLayoutMessage({ type: "copy-setup", to: "valheim", mode: "add", ids })).toBeNull();
    expect(parseLayoutMessage({ type: "copy-setup", to: "", mode: "add" })).toBeNull();
    expect(parseLayoutMessage({ type: "copy-setup", mode: "add" })).toBeNull();
    expect(parseLayoutMessage({ type: "select", id: 3 })).toBeNull();
    expect(parseLayoutMessage({ type: "bounds", bounds: { x: 0 } })).toBeNull();
    expect(parseLayoutMessage({ type: "cover", covered: "yes" })).toBeNull();
    expect(parseLayoutMessage({ type: "drag", id: "a", rect: null })).toBeNull();
    expect(parseLayoutMessage({ type: "commit", id: "", rect: { x: 0, y: 0, width: 1, height: 1 } })).toBeNull();
    expect(parseLayoutMessage({ type: "canvas-hidden", id: "a", hidden: 1 })).toBeNull();
    expect(parseLayoutMessage({ type: "reset-size", id: "" })).toBeNull();
  });

  it("takes the messages of the page's lists", () => {
    expect(parseLayoutMessage({ type: "add-source", id: "p1" })).toEqual({ type: "add-source", id: "p1" });
    expect(parseLayoutMessage({ type: "add-source", id: "p1", key: "d-1" })).toEqual({ type: "add-source", id: "p1", key: "d-1" });
    expect(parseLayoutMessage({ type: "add-source", id: "p1", key: "" })).toBeNull();
    expect(parseLayoutMessage({ type: "add-source", id: "p1", key: 3 })).toBeNull();
    expect(parseLayoutMessage({ type: "move", id: "panel\np1", to: "$all" })).toEqual({ type: "move", id: "panel\np1", to: "$all" });
    expect(parseLayoutMessage({ type: "move", id: "panel\np1" })).toBeNull();
    // Adding a game's setup is only on the rail, never a message of the page.
    expect(parseLayoutMessage({ type: "add-setup", gameId: "poe2" })).toBeNull();
    expect(parseLayoutMessage({ type: "add-source", id: 3 })).toBeNull();
    expect(parseLayoutMessage({ type: "move" })).toBeNull();
  });
});

describe("messages about several frames", () => {
  it("takes one id or a list of ids", () => {
    expect(parseLayoutMessage({ type: "remove", ids: ["a", "b", "a"] })).toEqual({ type: "remove", ids: ["a", "b"] });
    expect(parseLayoutMessage({ type: "remove", id: "a" })).toEqual({ type: "remove", id: "a" });
    expect(parseLayoutMessage({ type: "remove", ids: [] })).toEqual({ type: "remove", ids: [] });
    expect(parseLayoutMessage({ type: "remove", ids: "a" })).toBeNull();
    expect(parseLayoutMessage({ type: "reset", ids: [1] })).toBeNull();
    expect(parseLayoutMessage({ type: "canvas-hidden", ids: ["a"], hidden: true })).toEqual({ type: "canvas-hidden", ids: ["a"], hidden: true });
    expect(parseLayoutMessage({ type: "select", ids: ["a", "b"] })).toEqual({ type: "select", ids: ["a", "b"] });
    expect(parseLayoutMessage({ type: "select", ids: Array.from({ length: 65 }, (_, index) => `i${index}`) })).toBeNull();
  });

  it("takes the rectangles of a drag or a drop of several", () => {
    const rect = { x: 1, y: 2, width: 3, height: 4 };
    expect(parseLayoutMessage({ type: "commit", rects: [{ id: "a", rect }, { id: "b", rect }] })).toEqual({ type: "commit", rects: [{ id: "a", rect }, { id: "b", rect }] });
    expect(parseLayoutMessage({ type: "drag", rects: [{ id: "a", rect }] })).toEqual({ type: "drag", rects: [{ id: "a", rect }] });
    expect(parseLayoutMessage({ type: "commit", rects: [] })).toBeNull();
    expect(parseLayoutMessage({ type: "commit", rects: [{ id: "a", rect }, { id: "a", rect }] })).toBeNull();
    expect(parseLayoutMessage({ type: "drag", rects: [{ id: "a", rect: { x: "1" } }] })).toBeNull();
  });

  it("takes the frame menu's Show and Opacity, and nothing else", () => {
    expect(parseLayoutMessage({ type: "set", ids: ["a"], change: { opacity: 50, mode: "toggle" } })).toEqual({ type: "set", ids: ["a"], change: { opacity: 50, mode: "toggle" } });
    // Hide from capture is gone: nothing can ask for it any more.
    expect(parseLayoutMessage({ type: "set", ids: ["a"], change: { hideFromCapture: true } })).toBeNull();
    expect(parseLayoutMessage({ type: "set", ids: ["a"], change: { opacity: 40 } })).toBeNull();
    expect(parseLayoutMessage({ type: "set", ids: ["a"], change: { mode: "sometimes" } })).toBeNull();
    expect(parseLayoutMessage({ type: "set", ids: ["a"], change: {} })).toBeNull();
    expect(parseLayoutMessage({ type: "set", ids: ["a"], change: { rect: { x: 1 } } })).toBeNull();
  });

  it("takes the frame menu's Key row, for one frame", () => {
    expect(parseLayoutMessage({ type: "key", id: "a" })).toEqual({ type: "key", id: "a" });
    expect(parseLayoutMessage({ type: "key", id: "" })).toBeNull();
    expect(parseLayoutMessage({ type: "key", ids: ["a"] })).toBeNull();
    expect(parseLayoutMessage({ type: "key", id: "a", accelerator: "Alt+B" })).toEqual({ type: "key", id: "a" });
  });

  it("takes the layer's menu opening and closing", () => {
    expect(parseLayoutMessage({ type: "menu", open: true })).toEqual({ type: "menu", open: true });
    expect(parseLayoutMessage({ type: "menu", open: false })).toEqual({ type: "menu", open: false });
    expect(parseLayoutMessage({ type: "menu", open: "yes" })).toBeNull();
    expect(parseLayoutMessage({ type: "menu" })).toBeNull();
  });
});
