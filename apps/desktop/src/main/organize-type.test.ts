import { ORGANIZE_TYPES, organizeKey } from "@tavora/module-schema";
import { expect, it } from "vitest";
import { ORGANIZE_TYPE_NAMES, organizeEntries, organizeExtensions, organizeText } from "../shared/organize-type";

it("names every type Tavora organizes", () => {
  expect(Object.keys(ORGANIZE_TYPE_NAMES).sort()).toEqual([...ORGANIZE_TYPES].sort());
  for (const [type, { extension }] of Object.entries(ORGANIZE_TYPE_NAMES)) expect(extension.toLowerCase()).toBe(`.${type}`);
});

it("reads grant keys, and nothing that is none", () => {
  const entry = { path: "Documents/StarCraft II", types: ["sc2replay"] };
  expect(organizeEntries([organizeKey(entry), "Documents/Game|sav|", "Documents/Game", ""])).toEqual([{ key: organizeKey(entry), ...entry }]);
  expect(organizeEntries(undefined)).toEqual([]);
});

it("uses the words for any file for several types or an unknown one", () => {
  expect([organizeText(["sc2replay"]), organizeText(["sc2replay", "other"]), organizeText(["constructor"]), organizeText([""])]).toEqual(["replays", "files", "files", "files"]);
  expect(organizeExtensions(["sc2replay", "other"])).toBe(".SC2Replay, .other");
});
