// Start game: a button in the header and an entry in the rail menu for a game Tavora knows how to start. Test runs open
// nothing; the host keeps what it would have opened in `globalThis.tavoraTestOpened`, which these tests read.
import type { ElectronApplication } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { fromMenu, hostToast, launch } from "./harness";

/** Path of Exile 2 is a Steam game (started through Steam); Satisfactory is a GOG game (its file is opened). */
const INSTALLED = JSON.stringify([
  { name: "Path of Exile 2", source: "steam", steamAppId: 2694490 },
  { name: "Satisfactory", source: "gog", file: "D:\\GOG\\Satisfactory\\FactoryGame.exe", folder: "D:\\GOG\\Satisfactory" },
]);

async function recordOpened(app: ElectronApplication) {
  await app.evaluate(() => ((globalThis as { tavoraTestOpened?: string[] }).tavoraTestOpened = []));
}

const opened = (app: ElectronApplication) => app.evaluate(() => (globalThis as { tavoraTestOpened?: string[] }).tavoraTestOpened ?? []);

test("a game Tavora can start has a button in its header and an entry in its menu", async () => {
  const { app, page } = await launch(undefined, [], { env: { TAVORA_TEST_INSTALLED: INSTALLED } });
  try {
    await recordOpened(app);
    const button = page.getByTestId("start-game");
    await expect(button).toHaveText("Start game");

    await button.click();
    await expect.poll(() => opened(app)).toEqual(["steam://rungameid/2694490"]);

    // The other game starts from the rail's menu, which opens its file as a double click does.
    await fromMenu(page, "satisfactory", "menu-start-game");
    await expect.poll(() => opened(app)).toEqual(["steam://rungameid/2694490", "D:\\GOG\\Satisfactory\\FactoryGame.exe"]);
    await expect(hostToast(page)).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("a game nobody knows how to start has no button", async () => {
  const { app, page } = await launch();
  try {
    await expect(page.getByTestId("workspace")).toBeVisible();
    await expect(page.getByTestId("start-game")).toHaveCount(0);
    await page.getByTestId("rail-workspace-poe2").click({ button: "right" });
    await expect(page.locator('[role="menu"][data-state="open"] [data-testid="menu-rename"]')).toBeVisible();
    await expect(page.locator('[data-testid="menu-start-game"]')).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("the button goes away while the game runs, and the running mark shows instead", async () => {
  const { app, page } = await launch(undefined, [], { env: { TAVORA_TEST_INSTALLED: INSTALLED, TAVORA_TEST_STEAM_APP: "2694490" } });
  try {
    await expect(page.getByTestId("workspace-running")).toBeVisible();
    await expect(page.getByTestId("start-game")).toHaveCount(0);
  } finally {
    await app.close();
  }
});
