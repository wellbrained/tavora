import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { GameNames, MAX_GAME_NAMES } from "./game-names";
import { moduleGames } from "./module-games";

const game = (id: string, name: string | null) => ({ id, name, steamAppId: null });
let file: string;
beforeEach(async () => {
  file = path.join(await mkdtemp(path.join(os.tmpdir(), "tavora-game-names-")), "game-names.json");
});

describe("the catalog's names for games", () => {
  it("are there after a restart, without asking the catalog again", async () => {
    const before = new GameNames(file);
    expect(before.keep([game("9-kings", "9 Kings"), game("unnamed", null)])).toBe(true);
    await before.saved();

    const after = new GameNames(file);
    expect(after.name("9-kings")).toBeUndefined();
    await after.load();
    expect(moduleGames(["9-kings", "unnamed"], (id) => after.name(id)).map(({ name }) => name)).toEqual(["9 Kings", "unnamed"]);
  });

  it("only change with a new name, and stay when a listing can't name the game", async () => {
    const names = new GameNames(file);
    expect(names.keep([game("9-kings", "9 Kings")])).toBe(true);
    expect(names.keep([game("9-kings", "9 Kings")])).toBe(false);
    expect(names.keep([game("9-kings", null)])).toBe(false);
    expect(names.keep([])).toBe(false);
    expect(names.keep([game("9-kings", "Nine Kings")])).toBe(true);
    await names.saved();
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ "9-kings": "Nine Kings" });
  });

  it("from a listing that came before the file was read stay", async () => {
    await writeFile(file, JSON.stringify({ "9-kings": "Old name", valheim: "Valheim" }));
    const names = new GameNames(file);
    names.keep([game("9-kings", "9 Kings")]);
    // Reads what was there when it started or what was just written: either way the listing's name counts.
    await names.load();
    expect(names.name("9-kings")).toBe("9 Kings");
    await names.saved();
  });

  it("leave out what isn't a game's id or name, and a damaged file starts over", async () => {
    await writeFile(file, JSON.stringify({ "9-kings": "9 Kings", "local-mine": "Mine", "Not an id": "x", empty: " ", long: "x".repeat(101), number: 3 }));
    const names = new GameNames(file);
    await names.load();
    expect(["9-kings", "local-mine", "Not an id", "empty", "long", "number"].map((id) => names.name(id))).toEqual(["9 Kings", undefined, undefined, undefined, undefined, undefined]);

    await writeFile(file, "{ not json");
    const damaged = new GameNames(file);
    await damaged.load();
    expect(damaged.name("9-kings")).toBeUndefined();
  });

  it("keep the last listing's first when there are too many, and the same listing changes nothing", () => {
    const names = new GameNames(file);
    names.keep([game("gone", "Gone")]);
    const many = Array.from({ length: MAX_GAME_NAMES + 5 }, (_, index) => game(`game-${index}`, `Game ${index}`));
    expect(names.keep(many)).toBe(true);
    expect([names.name("gone"), names.name("game-0"), names.name(`game-${MAX_GAME_NAMES}`)]).toEqual([undefined, "Game 0", undefined]);
    expect(names.keep(many)).toBe(false);
  });
});
