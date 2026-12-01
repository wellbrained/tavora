import type { GameChange } from "@tavora/sdk/protocol";
import { describe, expect, it } from "vitest";
import { HostError } from "./errors";
import { GameRunning } from "./game-running";

function setUp() {
  let watched = 0;
  const games = new GameRunning({ listenersChanged: () => watched++ });
  return { games, changedWatch: () => watched };
}

describe("whether a module's games run", () => {
  it("answers yes or no only for the games the manifest names, never a local game or another one", () => {
    const { games } = setUp();
    let named = ["starcraft2", "local-my-game"];
    const module = games.of(() => named);
    games.update(new Set(["starcraft2", "valheim", "local-my-game"]));
    expect(module.running("starcraft2")).toBe(true);
    for (const other of ["valheim", "local-my-game", ""]) expect(() => module.running(other), other).toThrow(HostError);
    // The copy installed now decides: a version that no longer names the game gets nothing for it.
    named = [];
    expect(() => module.running("starcraft2")).toThrow(HostError);
  });

  it("tells each listener of its own games' starts and stops, once each, and keeps the watch on while one listens", () => {
    const { games, changedWatch } = setUp();
    const heard: GameChange[] = [];
    const other: GameChange[] = [];
    const stop = games.of(() => ["starcraft2"]).onChange((change) => heard.push(change));
    games.of(() => ["valheim"]).onChange((change) => other.push(change));
    expect(games.watched).toBe(true);
    expect(changedWatch()).toBe(2);
    games.update(new Set(["starcraft2", "valheim"]));
    games.update(new Set(["starcraft2", "valheim"]));
    games.update(new Set(["valheim"]));
    expect(heard).toEqual([{ game: "starcraft2", running: true }, { game: "starcraft2", running: false }]);
    expect(other).toEqual([{ game: "valheim", running: true }]);
    stop();
    stop();
    expect(changedWatch()).toBe(3);
    games.update(new Set(["starcraft2"]));
    expect(heard).toHaveLength(2);
  });
});
