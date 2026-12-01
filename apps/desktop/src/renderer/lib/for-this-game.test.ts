// Which modules the library's For this game lists, and which view the library opens on.
import { describe, expect, it } from "vitest";
import type { HostViewState } from "../../shared/host-api";
import { installedForGame, matchesListing, notInstalled, startView } from "./for-this-game";

type ModuleState = HostViewState["modules"][number];
const installed = (id: string, extra: Partial<ModuleState> = {}) => ({ id, available: true, ...extra }) as ModuleState;

describe("For this game", () => {
  const modules = [installed("manifest", { madeForGame: true }), installed("listed"), installed("general"), installed("elsewhere", { available: false })];
  const listed = [{ id: "listed" }, { id: "elsewhere" }, { id: "new" }];

  it("lists the installed modules whose manifest or listing names the game", () => {
    expect(installedForGame(modules, listed).map((module) => module.id)).toEqual(["manifest", "listed"]);
  });

  it("lists the catalog's modules that are not installed", () => {
    expect(notInstalled(listed, modules)).toEqual([{ id: "new" }]);
  });

  it("matches a listing by name, description, id, publisher or game", () => {
    const module = { id: "dev.boss", name: "Boss Timers", description: "Over your game", publisher: "Mira", games: [{ id: "poe2", name: "Path of Exile 2", aliases: ["PoE2", "PoE 2"] }] };
    for (const query of ["", " boss ", "OVER", "dev.", "mira", "poe", "poe 2", "path of exile"]) expect(matchesListing(module, query)).toBe(true);
    expect(matchesListing(module, "map")).toBe(false);
  });
});

describe("the view the library opens on", () => {
  it("is For this game when the game has something to show, else All modules", () => {
    expect(startView({}, true)).toBe("game");
    expect(startView({}, false)).toBe("all");
  });

  it("is the one asked for", () => {
    expect(startView({ view: "updates" }, true)).toBe("updates");
    expect(startView({ view: "catalog" }, true)).toBe("catalog");
    expect(startView({ browse: "dev.notes" }, true)).toBe("catalog");
  });
});
