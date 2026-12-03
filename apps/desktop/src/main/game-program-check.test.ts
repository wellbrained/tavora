import { describe, expect, it } from "vitest";
import { checkGameProgram, gameProgramProblem } from "./game-program-check";

describe("a program picked for a game", () => {
  it("takes an .exe on a drive", () => {
    expect(gameProgramProblem("D:\\itch\\Hades\\Hades.exe")).toBeNull();
    expect(gameProgramProblem("c:\\Games\\X\\GAME.EXE")).toBeNull();
    expect(checkGameProgram("D:/Games/X/x.exe")).toBe("D:\\Games\\X\\x.exe");
  });

  it("refuses what is not an .exe", () => {
    expect(gameProgramProblem("D:\\Games\\X\\readme.txt")).toBe("error.gameProgram.notProgram");
    expect(gameProgramProblem("D:\\Games\\X\\x.exe.lnk")).toBe("error.gameProgram.notProgram");
    expect(gameProgramProblem("D:\\Games\\X")).toBe("error.gameProgram.notProgram");
    expect(gameProgramProblem("x.exe")).toBe("error.gameProgram.notProgram");
    expect(gameProgramProblem("\\\\server\\share\\x.exe")).toBe("error.gameProgram.notProgram");
    expect(() => checkGameProgram("D:\\Games\\X\\readme.txt")).toThrow(expect.objectContaining({ key: "error.gameProgram.notProgram" }));
  });

  it("refuses a program in Windows' app folder, which Tavora can't look into", () => {
    expect(gameProgramProblem("C:\\Program Files\\WindowsApps\\Game_1.0_x64\\Game.exe")).toBe("error.gameProgram.windowsApps");
    expect(gameProgramProblem("C:\\Program Files\\WINDOWSAPPS\\Game.exe")).toBe("error.gameProgram.windowsApps");
    expect(() => checkGameProgram("C:\\Program Files\\WindowsApps\\Game.exe")).toThrow(expect.objectContaining({ key: "error.gameProgram.windowsApps" }));
  });

  it("does not mistake a folder that only contains the name", () => {
    expect(gameProgramProblem("D:\\MyWindowsApps\\Game.exe")).toBeNull();
  });
});
