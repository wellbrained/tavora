import { describe, expect, it } from "vitest";
import { lookAtGames } from "./game-start";

const later = { initial: false, atStart: false, afterUpdate: false };
const atStart = { initial: true, atStart: true, afterUpdate: false };

describe("lookAtGames", () => {
  it("counts a game running when Tavora starts as started", () => {
    expect(lookAtGames([], new Set(["elden"]), atStart)).toEqual({ running: ["elden"], started: "elden", closed: [] });
  });

  it("starts nothing at start right after an update: Tavora comes back where the user was", () => {
    expect(lookAtGames([], new Set(["elden"]), { ...atStart, afterUpdate: true })).toEqual({ running: ["elden"], closed: [] });
  });

  it("starts nothing when the watcher begins later in the session (a setting or module changed)", () => {
    expect(lookAtGames([], new Set(["elden"]), { initial: true, atStart: false, afterUpdate: false })).toEqual({ running: ["elden"], closed: [] });
  });

  it("starts nothing at start when no game runs", () => {
    expect(lookAtGames([], new Set(), atStart)).toEqual({ running: [], closed: [] });
  });

  it("takes the last of several games running at start", () => {
    expect(lookAtGames([], new Set(["a", "b"]), atStart).started).toBe("b");
  });

  it("reports games started and closed after the first look, keeping the order they started in", () => {
    expect(lookAtGames(["a"], new Set(["a", "b"]), later)).toEqual({ running: ["a", "b"], started: "b", closed: [] });
    expect(lookAtGames(["a", "b"], new Set(["b"]), later)).toEqual({ running: ["b"], closed: ["a"] });
    expect(lookAtGames(["a"], new Set(["a"]), later)).toEqual({ running: ["a"], closed: [] });
  });

  it("closes nothing on a first look, whatever was known before", () => {
    expect(lookAtGames(["old"], new Set(["new"]), { initial: true, atStart: false, afterUpdate: false })).toEqual({ running: ["new"], closed: [] });
  });
});
