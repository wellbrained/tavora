import { expect, it } from "vitest";
import { countsAsPress, opensOtherWay } from "./press";

const event = (type: string, fields: Record<string, unknown> = {}) => ({ type, isTrusted: true, repeat: false, key: "a", ...fields }) as unknown as Event;

it("counts a real click and a real key press", () => {
  expect(countsAsPress(event("pointerdown"))).toBe(true);
  expect(countsAsPress(event("keydown", { key: "Enter" }))).toBe(true);
  expect(countsAsPress(event("keydown", { key: "c", ctrlKey: true }))).toBe(true);
});

it("doesn't count a script's event, a held key's repeats or a modifier alone", () => {
  expect(countsAsPress(event("pointerdown", { isTrusted: false }))).toBe(false);
  expect(countsAsPress(event("keydown", { isTrusted: false }))).toBe(false);
  expect(countsAsPress(event("keydown", { repeat: true }))).toBe(false);
  for (const key of ["Control", "Shift", "Alt", "AltGraph", "Meta", "CapsLock"]) expect(countsAsPress(event("keydown", { key }))).toBe(false);
});

it("sends a link the other way only for Shift with a main click, a tap or Enter", () => {
  const pointer = (fields: Record<string, unknown> = {}) => event("pointerdown", { button: 0, isPrimary: true, shiftKey: true, ...fields });
  const key = (name: string, fields: Record<string, unknown> = {}) => event("keydown", { key: name, shiftKey: true, ...fields });
  for (const yes of [pointer(), pointer({ pointerType: "touch" }), pointer({ pointerType: "pen" }), key("Enter")]) expect(opensOtherWay(yes)).toBe(true);
  for (const no of [pointer({ shiftKey: false }), pointer({ button: 1 }), pointer({ button: 2 }), pointer({ isPrimary: false }), key("Enter", { shiftKey: false })]) expect(opensOtherWay(no)).toBe(false);
  for (const name of ["A", "Tab", " ", "Shift", "F10"]) expect(opensOtherWay(key(name))).toBe(false);
});

it("never for a script's event, a held Enter, or a Shift that isn't a real true", () => {
  const enter = { key: "Enter", shiftKey: true };
  expect(opensOtherWay(event("keydown", { ...enter, isTrusted: false }))).toBe(false);
  expect(opensOtherWay(event("pointerdown", { button: 0, isPrimary: true, shiftKey: true, isTrusted: false }))).toBe(false);
  expect(opensOtherWay(event("keydown", { ...enter, repeat: true }))).toBe(false);
  for (const shiftKey of [1, "true", {}]) expect(opensOtherWay(event("keydown", { ...enter, shiftKey }))).toBe(false);
});
