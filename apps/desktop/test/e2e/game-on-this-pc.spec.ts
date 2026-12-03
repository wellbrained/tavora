// Game on this PC: right-click a game in the rail to see where Tavora thinks it is, and to show it where a game is that no
// launcher knows. The system's file dialog is stood in for, as in the other specs.
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { ElectronApplication } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { fromMenu, hostToast, launch } from "./harness";

/** Satisfactory is found by a launcher (GOG); Path of Exile 2 is in the library but on no launcher's list. */
const INSTALLED = JSON.stringify([{ name: "Satisfactory", source: "gog", file: "D:\\GOG\\Satisfactory\\FactoryGame.exe", folder: "D:\\GOG\\Satisfactory" }]);

/** Makes the next file dialog answer with this file, as if the user picked it (null: closed), and keeps the options it was opened with. */
async function pickFile(app: ElectronApplication, file: string | null) {
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async (_window: unknown, options: unknown) => {
      (globalThis as { openedWith?: unknown }).openedWith = options;
      return picked === null ? { canceled: true, filePaths: [] } : { canceled: false, filePaths: [picked] };
    }) as unknown as typeof dialog.showOpenDialog;
  }, file);
}

const openedWith = (app: ElectronApplication) =>
  app.evaluate(() => (globalThis as { openedWith?: { defaultPath?: string; filters?: { extensions: string[] }[] } }).openedWith);

/** What the library file says is picked, read once the save has landed. */
async function savedPrograms(userData: string): Promise<unknown> {
  const saved = JSON.parse(await readFile(path.join(userData, "library.json"), "utf8")) as { pc?: { gamePrograms?: unknown } };
  return saved.pc?.gamePrograms;
}

test("a game no launcher knows is shown to Tavora from its menu, and forgotten again", async () => {
  const { app, page, userData } = await launch(undefined, [], { env: { TAVORA_TEST_INSTALLED: INSTALLED } });
  try {
    await fromMenu(page, "poe2", "menu-game-program");
    const dialog = page.getByTestId("game-program-dialog");
    await expect(dialog).toContainText("Where's Path of Exile 2?");
    await expect(dialog).toHaveAttribute("data-status", "idle");
    await expect(dialog).toContainText("Tavora can't find this game on your PC.");
    await expect(page.getByTestId("game-program-missing")).toContainText("Not found yet");
    await expect(page.getByTestId("game-program-pick")).toHaveText("Pick the game");
    await expect(page.getByTestId("game-program-remove")).toHaveCount(0);

    // Closing the system's dialog says nothing and changes nothing.
    await pickFile(app, null);
    await page.getByTestId("game-program-pick").click();
    await expect.poll(() => openedWith(app)).toBeTruthy();
    expect((await openedWith(app))?.filters?.[0]?.extensions).toEqual(["exe"]);
    await expect(page.getByTestId("game-program-missing")).toBeVisible();
    await expect(hostToast(page)).toHaveCount(0);

    // Something that is not a program is refused with a friendly toast, and the dialog stays as it was.
    await pickFile(app, "D:\\itch\\PathOfExile\\readme.txt");
    await page.getByTestId("game-program-pick").click();
    await expect(hostToast(page)).toContainText("Pick the file that starts the game.");
    await expect(page.getByTestId("game-program-missing")).toBeVisible();
    // So is a program in Windows' app folder.
    await pickFile(app, "C:\\Program Files\\WindowsApps\\Game_1.0_x64\\Game.exe");
    await page.getByTestId("game-program-pick").click();
    await expect(hostToast(page)).toContainText("Pick the game in its XboxGames folder instead.");
    await expect(page.getByTestId("game-program-missing")).toBeVisible();

    // A program is picked: the dialog shows it, and it is saved for this PC.
    await pickFile(app, "D:\\itch\\PathOfExile\\PathOfExile.exe");
    await page.getByTestId("game-program-pick").click();
    await expect(page.getByTestId("game-program-file")).toHaveText("PathOfExile.exe");
    await expect(page.getByTestId("game-program-folder")).toHaveText("D:\\itch\\PathOfExile");
    await expect(page.getByTestId("game-program-source")).toHaveText("Picked by you");
    await expect(dialog).toContainText("Tavora sees when you play it.");
    await expect(page.getByTestId("game-program-pick")).toHaveText("Pick another");
    await expect.poll(() => savedPrograms(userData)).toEqual({ poe2: "D:\\itch\\PathOfExile\\PathOfExile.exe" });

    // Picking another opens the dialog where the last one is.
    await pickFile(app, "D:\\itch\\PathOfExile\\PathOfExile64.exe");
    await page.getByTestId("game-program-pick").click();
    await expect(page.getByTestId("game-program-file")).toHaveText("PathOfExile64.exe");
    expect((await openedWith(app))?.defaultPath).toBe("D:\\itch\\PathOfExile");

    // Removing it leaves nothing saved.
    await page.getByTestId("game-program-remove").click();
    await expect(page.getByTestId("game-program-missing")).toBeVisible();
    await expect.poll(() => savedPrograms(userData)).toBeUndefined();

    await page.getByTestId("game-program-done").click();
    await expect(dialog).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("a game a launcher found shows where, and the user's pick takes its place", async () => {
  const { app, page } = await launch(undefined, [], { env: { TAVORA_TEST_INSTALLED: INSTALLED } });
  try {
    await fromMenu(page, "satisfactory", "menu-game-program");
    const dialog = page.getByTestId("game-program-dialog");
    await expect(dialog).toContainText("Where's Satisfactory?");
    await expect(page.getByTestId("game-program-file")).toHaveText("FactoryGame.exe");
    await expect(page.getByTestId("game-program-folder")).toHaveText("D:\\GOG\\Satisfactory");
    await expect(page.getByTestId("game-program-source")).toHaveText("Found in GOG");
    await expect(page.getByTestId("game-program-missing")).toHaveCount(0);
    await expect(page.getByTestId("game-program-pick")).toHaveText("Pick another");
    await expect(page.getByTestId("game-program-remove")).toHaveCount(0);

    // The system's dialog opens in the folder the launcher named.
    await pickFile(app, "E:\\Portable\\Satisfactory\\Satisfactory.exe");
    await page.getByTestId("game-program-pick").click();
    await expect(page.getByTestId("game-program-source")).toHaveText("Picked by you");
    expect((await openedWith(app))?.defaultPath).toBe("D:\\GOG\\Satisfactory");

    // Removing the pick brings the launcher's find back.
    await page.getByTestId("game-program-remove").click();
    await expect(page.getByTestId("game-program-source")).toHaveText("Found in GOG");
  } finally {
    await app.close();
  }
});
