import { describe, expect, it } from "vitest";
import { createModifierWatch, hotkeyAria, hotkeyFromInput, hotkeyKeys, isHotkey, modifierOf } from "./hotkey-keys";

const press = (code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}) => ({
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe("hotkeyFromInput", () => {
  it.each([
    [press("KeyK", { ctrlKey: true, altKey: true }), "Ctrl+Alt+K"],
    [press("Digit1", { altKey: true, shiftKey: true }), "Alt+Shift+1"],
    [press("Numpad5"), "num5"],
    [press("NumpadAdd", { ctrlKey: true }), "Ctrl+numadd"],
    [press("F9"), "F9"],
    [press("F13", { shiftKey: true }), "Shift+F13"],
    [press("ArrowUp", { metaKey: true }), "Super+Up"],
    [press("Space", { ctrlKey: true, shiftKey: true }), "Ctrl+Shift+Space"],
  ])("takes %j as %s", (input, accelerator) => {
    expect(hotkeyFromInput(input)).toEqual({ accelerator });
  });

  it("goes by the key's place, not the letter a layout gives it", () => {
    // Z on a German keyboard sits where Y is on an English one; both report KeyY.
    expect(hotkeyFromInput(press("KeyY", { ctrlKey: true }))).toEqual({ accelerator: "Ctrl+Y" });
  });

  it.each([
    [press("KeyK"), "needs-modifier"],
    [press("KeyK", { shiftKey: true }), "needs-modifier"],
    [press("Digit3"), "needs-modifier"],
    [press("Space"), "needs-modifier"],
    [press("ControlLeft", { ctrlKey: true }), "modifier-only"],
    [press("ShiftRight", { shiftKey: true }), "modifier-only"],
    [press("Comma", { ctrlKey: true }), "unsupported"],
    [press("CapsLock"), "unsupported"],
  ])("refuses %j: %s", (input, problem) => {
    expect(hotkeyFromInput(input)).toEqual({ problem });
  });
});

describe("createModifierWatch", () => {
  const watch = () => createModifierWatch();

  it("answers with the modifier when it was pressed and let go on its own", () => {
    const w = watch();
    w.down("ShiftLeft");
    expect(w.up("ShiftLeft")).toEqual(["Shift"]);
  });

  it("names every modifier of the press, in a fixed order, once the last one is let go", () => {
    const w = watch();
    w.down("ShiftRight");
    w.down("ControlLeft");
    expect(w.up("ControlLeft")).toBeNull();
    expect(w.up("ShiftRight")).toEqual(["Ctrl", "Shift"]);
  });

  it("counts both sides of a modifier as one", () => {
    const w = watch();
    w.down("AltLeft");
    w.down("AltRight");
    expect(w.up("AltLeft")).toBeNull();
    expect(w.up("AltRight")).toEqual(["Alt"]);
  });

  it("stays quiet when another key came through with the modifier", () => {
    const w = watch();
    w.down("ShiftLeft");
    w.down("F9");
    expect(w.up("F9")).toBeNull();
    expect(w.up("ShiftLeft")).toBeNull();
  });

  it("starts over for the next press", () => {
    const w = watch();
    w.down("ControlLeft");
    w.down("KeyK");
    w.up("ControlLeft");
    w.down("MetaLeft");
    expect(w.up("MetaLeft")).toEqual(["Super"]);
  });

  it("forgets a press when reset (the window lost focus with a key held)", () => {
    const w = watch();
    w.down("ShiftLeft");
    w.reset();
    expect(w.up("ShiftLeft")).toBeNull();
    w.down("AltLeft");
    expect(w.up("AltLeft")).toEqual(["Alt"]);
  });

  it("ignores the release of a key that is not a modifier", () => {
    const w = watch();
    expect(w.up("F9")).toBeNull();
  });
});

describe("modifierOf", () => {
  it.each([
    ["ControlLeft", "Ctrl"],
    ["AltRight", "Alt"],
    ["ShiftLeft", "Shift"],
    ["MetaLeft", "Super"],
    ["OSRight", "Super"],
  ])("reads %s as %s", (code, modifier) => expect(modifierOf(code)).toBe(modifier));

  it.each(["KeyK", "F9", "CapsLock", ""])("reads %j as no modifier", (code) => expect(modifierOf(code)).toBeNull());
});

describe("isHotkey", () => {
  it.each(["Ctrl+Alt+K", "num0", "F24", "Shift+F1", "Super+Home", "Ctrl+Alt+Shift+Super+Delete"])("takes %s", (value) => expect(isHotkey(value)).toBe(true));

  it.each(["K", "Shift+K", "Alt+Ctrl+K", "Ctrl+Ctrl+K", "Ctrl+", "Ctrl+Comma", "Ctrl+F25", "", 5, null, "Ctrl+Alt+K+L"])("refuses %j", (value) =>
    expect(isHotkey(value)).toBe(false),
  );
});

describe("hotkeyKeys", () => {
  it("names each key the way it is printed on the keyboard", () => {
    expect(hotkeyKeys("Ctrl+Alt+K")).toEqual(["Ctrl", "Alt", "K"]);
    expect(hotkeyKeys("Super+num5")).toEqual(["Win", "Num 5"]);
    expect(hotkeyKeys("Ctrl+numsub")).toEqual(["Ctrl", "Num −"]);
    expect(hotkeyKeys("Ctrl+Alt+K", true)).toEqual(["⌃", "⌥", "K"]);
  });
});

describe("hotkeyAria", () => {
  it.each([
    ["Ctrl+Shift+O", "Control+Shift+O"],
    ["Super+Up", "Meta+Up"],
    ["Ctrl+num5", "Control+Num 5"],
    ["F9", "F9"],
  ])("writes %s as %s", (accelerator, aria) => {
    expect(hotkeyAria(accelerator)).toBe(aria);
  });
});
