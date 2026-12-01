// The games a module is made for: found by the search, sorted for the open workspace, and their pictures.
import { describe, expect, it } from "vitest";
import type { ModuleGame, WorkspaceView } from "../../shared/host-api";
import { byGameGroup, matchesModule, openGameFirst, pictureOf } from "./module-games";

const game = (id: string, name: string, aliases: string[] = []): ModuleGame => ({ id, name, aliases });
const poe2 = game("poe2", "Path of Exile 2", ["PoE2", "PoE 2"]);
const starcraft = game("starcraft-2", "StarCraft II", ["SC2", "StarCraft 2"]);
const workspace = (id: string, extra: Partial<WorkspaceView> = {}) =>
  ({ id, gameIds: [id], icon: { kind: "monogram", text: "X" }, steamIcon: null, ...extra }) as WorkspaceView;

describe("the search", () => {
  const finds = (query: string, ...games: ModuleGame[]) => matchesModule(["Market Helper", null], games, query);

  it("finds a module by its game's name and other names, not by its id", () => {
    for (const query of ["poe", "poe2", "PoE 2", "  Path of Exile", "exile 2"]) expect(finds(query, poe2), query).toBe(true);
    expect(finds("diablo", poe2)).toBe(false);
    expect(finds("local", game("local-mine", "My game"))).toBe(false);
  });

  it("takes a number either way, also while it is typed", () => {
    for (const query of ["StarCraft 2", "starcraft2", "starcraft i", "StarCraft II"]) expect(finds(query, game("sc", "StarCraft II")), query).toBe(true);
    expect(finds("diablo iv", game("d4", "Diablo 4"))).toBe(true);
  });

  it("doesn't mind accents and punctuation", () => {
    expect(finds("pokemon", game("p", "Pokémon"))).toBe(true);
    expect(finds("baldurs gate", game("b", "Baldur's Gate 3"))).toBe(true);
  });

  it("only takes a game's name from the start of a word", () => {
    expect(finds("xile", poe2)).toBe(false);
    expect(finds("!!", poe2)).toBe(false);
  });

  it("finds a module by any of its games, and one for any game by its own texts only", () => {
    expect(finds("sc2", poe2, starcraft)).toBe(true);
    expect(finds("sc2")).toBe(false);
    expect(finds("market")).toBe(true);
  });
});

describe("a module's games", () => {
  it("start with the open workspace's, by every id its game goes by", () => {
    const local = workspace("local-sc", { gameIds: ["local-sc", "starcraft-2"] });
    expect(openGameFirst([poe2, starcraft], local)).toEqual([starcraft, poe2]);
    expect(openGameFirst([poe2, starcraft], workspace("me", { gameIds: [] }))).toEqual([poe2, starcraft]);
    expect(openGameFirst([poe2, starcraft], undefined)).toEqual([poe2, starcraft]);
  });

  it("have the picture of the user's copy, if it has one", () => {
    const local = workspace("local-sc", { gameIds: ["local-sc", "starcraft-2"], steamIcon: "icon" });
    expect(pictureOf(starcraft, { poe2: workspace("poe2"), [local.id]: local })).toBe(local);
    expect(pictureOf(poe2, { poe2: workspace("poe2") })).toBeUndefined();
  });
});

it("puts this game's modules first, then any game's, then other games', each in the order given", () => {
  const module = (id: string, games: ModuleGame[], fits: boolean) => ({ id, games, fits });
  const listed = [module("other", [starcraft], false), module("any", [], true), module("b", [poe2], true), module("a", [poe2, starcraft], true)];
  expect(byGameGroup(listed).map(({ id }) => id)).toEqual(["b", "a", "any", "other"]);
});
