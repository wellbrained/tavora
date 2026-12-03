import { describe, expect, it } from "vitest";
import { startPlanOf } from "./start-plan";
import type { InstalledGame } from "./launcher-games";

const game = (name: string, steamAppId: number | null = null) => ({ name, steamAppId });
const installed = (over: Partial<InstalledGame> & Pick<InstalledGame, "source" | "name">): InstalledGame => ({ file: "D:\\G\\x\\x.exe", index: 0, ...over });

describe("starting a game", () => {
  it("opens Steam's link for a game Steam installed, by its Steam id", () => {
    const list = [installed({ source: "steam", name: "Valheim", steamAppId: 892970 })];
    expect(startPlanOf(game("Valheim"), null, list)).toEqual({ open: "link", url: "steam://rungameid/892970", label: "start" });
    expect(startPlanOf(game("Something else", 892970), null, list)).toMatchObject({ url: "steam://rungameid/892970" });
    expect(startPlanOf(game("Other"), null, list)).toBeNull();
    expect(startPlanOf(game("Valheim"), null, [installed({ source: "steam", name: "Valheim" })])).toBeNull();
    expect(startPlanOf(game("Valheim"), null, [installed({ source: "steam", name: "Valheim", steamAppId: 1.5 })])).toBeNull();
  });

  it("opens Epic's link from the ids of its manifest", () => {
    const epic = { namespace: "fn", itemId: "4fe75bbc", appName: "Fortnite" };
    expect(startPlanOf(game("Fortnite"), null, [installed({ source: "epic", name: "Fortnite", epic })])).toEqual({
      open: "link",
      url: "com.epicgames.launcher://apps/fn%3A4fe75bbc%3AFortnite?action=launch&silent=true",
      label: "start",
    });
  });

  it("can't start an Epic game without its ids, or with ones that are not plain", () => {
    expect(startPlanOf(game("Fortnite"), null, [installed({ source: "epic", name: "Fortnite" })])).toBeNull();
    for (const bad of [{ namespace: "a b" }, { itemId: "x/y" }, { appName: "" }, { appName: "a%3Ab" }, { namespace: "n".repeat(101) }]) {
      const epic = { namespace: "fn", itemId: "4fe75bbc", appName: "Fortnite", ...bad };
      expect(startPlanOf(game("Fortnite"), null, [installed({ source: "epic", name: "Fortnite", epic })])).toBeNull();
    }
  });

  it("opens Battle.net for a Battle.net game, which starts it from there", () => {
    expect(startPlanOf(game("Diablo IV"), null, [installed({ source: "battlenet", name: "Diablo IV" })])).toEqual({ open: "link", url: "battlenet://", label: "battlenet" });
  });

  it("opens the file of a GOG game, only when it is a program on a drive", () => {
    const file = "D:\\GOG\\Satisfactory\\FactoryGame.exe";
    expect(startPlanOf(game("Satisfactory"), null, [installed({ source: "gog", name: "Satisfactory", file })])).toEqual({ open: "file", file, label: "start" });
    for (const bad of ["D:\\GOG\\Satisfactory\\game.ico", "relative\\x.exe", "D:\\GOG\\Satisfactory\\unins000.exe", "C:\\Program Files\\WindowsApps\\G\\g.exe"]) {
      expect(startPlanOf(game("Satisfactory"), null, [installed({ source: "gog", name: "Satisfactory", file: bad })])).toBeNull();
    }
  });

  it("takes a game from Windows' list of programs only when it is a built-in game", () => {
    const file = "D:\\Games\\Elden\\eldenring.exe";
    expect(startPlanOf(game("Elden Ring"), null, [installed({ source: "windows", name: "Elden Ring", file })])).toEqual({ open: "file", file, label: "start" });
    expect(startPlanOf(game("My Tool"), null, [installed({ source: "windows", name: "My Tool", file })])).toBeNull();
  });

  it("starts the file the user picked, and opens the Xbox app for a Game Pass game", () => {
    const list = [installed({ source: "steam", name: "Hades", steamAppId: 1145360 })];
    expect(startPlanOf(game("Hades"), "D:\\itch\\Hades\\Hades.exe", list)).toEqual({ open: "file", file: "D:\\itch\\Hades\\Hades.exe", label: "start" });
    expect(startPlanOf(game("Hades"), "D:\\XboxGames\\Hades\\Content\\Hades.exe", list)).toEqual({ open: "link", url: "msxbox://", label: "xbox" });
    expect(startPlanOf(game("Hades"), "d:\\xboxgames\\Hades\\Content\\Hades.exe", [])?.label).toBe("xbox");
    expect(startPlanOf(game("Hades"), "D:\\itch\\Hades\\readme.txt", list)).toBeNull();
    expect(startPlanOf(game("Hades"), "C:\\Program Files\\WindowsApps\\H\\h.exe", list)).toBeNull();
  });

  it("does nothing for a game nobody knows", () => {
    expect(startPlanOf(game("Hades"), null, [])).toBeNull();
  });
});
