import { describe, expect, it } from "vitest";
import { moduleGames } from "./module-games";

describe("a module's games", () => {
  it("come from the built-in list first, with the other names people search for", () => {
    expect(moduleGames(["poe2"], () => "My PoE")).toEqual([{ id: "poe2", name: "Path of Exile 2", aliases: ["PoE2", "PoE 2"] }]);
  });

  it("are named otherwise when the list doesn't know them, else go by their id", () => {
    const names: Record<string, string> = { "9-kings": "9 Kings" };
    expect(moduleGames(["9-kings", "unnamed"], (id) => names[id] ?? null)).toEqual([
      { id: "9-kings", name: "9 Kings", aliases: [] },
      { id: "unnamed", name: "unnamed", aliases: [] },
    ]);
  });

  it("are none for a module for any game", () => {
    expect(moduleGames([], () => "Any")).toEqual([]);
  });
});
