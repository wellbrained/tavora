// The game library on the rail: adding, arranging, Trash and the app
// preferences that go with it.
import { access, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { desktopDir, openAddGame, expectModuleText, launch, newUserData, NOTES, noteText, openWorkspace, openModule, panels, setContentSize, saveNote, seedLibrary, TODOS, VANILLA, answerPrompt, fromMenu, expectLayoutSaved, groupsIn, hostToast } from "./harness";
import { gameService } from "./fake-games";

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

/** Opens a game, adds the vanilla module and saves a note in it. */
async function noteIn(running: Awaited<ReturnType<typeof launch>>, gameId: string, text: string) {
  const { app, page } = running;
  await openWorkspace(page, gameId);
  await openModule(page, VANILLA);
  await expectModuleText(app, VANILLA, "status", "Connected");
  await saveNote(app, VANILLA, text);
  await expectModuleText(app, VANILLA, "note-revision", "1");
}

/** Walks the map (three parts) and picks what to try first. */
async function throughMap(page: Page, pick: "game" | "personal") {
  for (const part of ["workspace", "panel", "module"]) {
    await expect(page.getByTestId(`onboarding-map-${part}`)).toHaveAttribute("aria-current", "step");
    await page.getByTestId("onboarding-next").click();
  }
  await page.getByTestId(`onboarding-pick-${pick}`).click();
}

test("the first-run welcome starts a game with the keyboard, lands in it, and can be shown again", async () => {
  const { app, page, userData } = await launch(undefined, [], { seed: false });
  await expect(page.getByTestId("app-skeleton")).toHaveAttribute("data-lit", "workspace");
  await throughMap(page, "game");
  // Type, then Enter adds the top match.
  await page.getByTestId("onboarding-search").fill("hollow");
  await expect(page.getByTestId("onboarding-game-hollow-knight")).toBeVisible();
  await page.getByTestId("onboarding-search").press("Enter");
  await expect(page.getByTestId("onboarding-ready")).toContainText("Hollow Knight");
  await page.getByTestId("onboarding-next").click();
  // The account is optional: Not now ends the welcome in the new game, with its panels open.
  await expect(page.getByTestId("onboarding-publish")).toBeVisible();
  await page.getByTestId("onboarding-later").click();
  await expect(page.getByTestId("rail-workspace-hollow-knight")).toHaveAttribute("aria-current", "page");
  await expect(panels(page, NOTES)).toHaveCount(1);
  await expect(panels(page, TODOS)).toHaveCount(1);
  await app.close();

  const again = await launch(userData);
  await expect(again.page.getByTestId("onboarding")).toHaveCount(0);
  await again.page.getByTestId("rail-settings").click();
  await again.page.getByTestId("show-welcome-again").click();
  await expect(again.page.getByTestId("onboarding")).toBeVisible();
  await again.app.close();
});

test("the first-run welcome lists the games on this PC, newest first, and shows the popular chips only without any", async () => {
  const day = 24 * 60 * 60 * 1000;
  const installed = JSON.stringify([
    { name: "Hades II", installedAt: Date.now() - 40 * day },
    { name: "Mystery Game", installedAt: Date.now() - 2 * day },
  ]);
  const withGames = await launch(undefined, [], { seed: false, env: { TAVORA_TEST_INSTALLED: installed } });
  await throughMap(withGames.page, "game");
  const rows = withGames.page.getByTestId("onboarding-game").locator('[role="option"]');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText("Mystery Game");
  await expect(rows.first()).toContainText("Installed 2 days ago");
  await expect(rows.first()).toHaveAttribute("aria-selected", "true");
  await expect(withGames.page.getByTestId("onboarding-popular")).toHaveCount(0);
  // Typing searches as in the Add a game dialog, with the typed name as an own-game row.
  await withGames.page.getByTestId("onboarding-search").fill("Pixel Quest");
  await expect(withGames.page.getByTestId("onboarding-custom")).toBeVisible();
  await withGames.page.getByTestId("onboarding-search").press("Enter");
  await expect(withGames.page.getByTestId("onboarding-ready")).toContainText("Pixel Quest");
  await withGames.app.close();

  // Nothing found on this PC: the popular games are offered as before.
  const none = await launch(undefined, [], { seed: false });
  await throughMap(none.page, "game");
  await expect(none.page.getByTestId("onboarding-popular")).toBeVisible();
  await none.app.close();
});

test("the first-run welcome moves with the arrow keys, and makes a personal space with the ticked panels", async () => {
  const { app, page } = await launch(undefined, [], { seed: false });
  await throughMap(page, "game");
  await page.getByTestId("onboarding-search").fill("e");
  await expect(page.getByRole("option").nth(1)).toBeVisible();
  await expect(page.getByRole("option").first()).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("onboarding-search").press("ArrowDown");
  await expect(page.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
  await page.getByTestId("onboarding-back").click();
  await page.getByTestId("onboarding-pick-personal").click();
  // Notes and To-Dos are ticked at first; Whiteboard is added.
  await expect(page.getByTestId("onboarding-panel-tavora.notes")).toBeChecked();
  await expect(page.getByTestId("onboarding-panel-tavora.todos")).toBeChecked();
  await expect(page.getByTestId("onboarding-panel-tavora.whiteboard")).not.toBeChecked();
  await page.getByTestId("onboarding-panel-tavora.whiteboard").click();
  await page.getByTestId("onboarding-next").click();
  await page.getByTestId("onboarding-later").click();
  await expect(page.getByTestId("workspace")).toBeVisible();
  await expect(panels(page, NOTES)).toHaveCount(1);
  await expect(panels(page, TODOS)).toHaveCount(1);
  await app.close();
});


test("the Add a game list starts with this PC's games as covers, newest first, and searches this PC, then the built-in list, then online", async () => {
  const { url, server } = await gameService([
    { id: "eldoran", name: "Eldoran" },
    { id: "eldevin", name: "Eldevin" },
    { id: "eldgear", name: "Eldgear" },
  ]);
  const day = 24 * 60 * 60 * 1000;
  const installed = JSON.stringify([
    { name: "Hades II", installedAt: Date.now() - 40 * day },
    { name: "Mystery Game", installedAt: Date.now() - 2 * day },
    { name: "Rust", steamAppId: 252490, installedAt: Date.now() - 400 * day },
  ]);
  const { app, page } = await launch(undefined, [], { env: { TAVORA_API_URL: url, TAVORA_TEST_INSTALLED: installed } });
  await openAddGame(page);
  const rows = page.getByTestId("add-game-dialog").locator('[role="option"]');
  // Nothing typed: the games on this PC as covers (none added yet), the one installed last first.
  await expect(page.getByTestId("add-game-dialog").locator('[data-testid^="cover-"]')).toHaveCount(3);
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Mystery Game");
  await expect(rows.nth(0)).toContainText("Installed 2 days ago");
  await expect(rows.nth(1)).toContainText("Hades II");
  await expect(rows.nth(2)).toContainText("Installed in");

  await page.getByTestId("game-search").fill("eld");
  await expect(page.getByTestId("catalog-eldoran")).toBeVisible();
  const ids = await rows.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-testid")).filter((id) => id !== "add-custom"));
  // Each part ranked on its own, real name starts first; the online answers come last, so nothing above them moves.
  expect(ids).toEqual([
    "catalog-elden-ring",
    "catalog-skyrim",
    "catalog-battlefield-6",
    "catalog-starfield",
    "catalog-eldevin",
    "catalog-eldgear",
    "catalog-eldoran",
  ]);
  await app.close();
  server.close();
});

test("the Add a game picker works from the keyboard", async () => {
  const { url, server } = await gameService([
    { id: "eldoran", name: "Eldoran" },
    { id: "eldevin", name: "Eldevin" },
  ]);
  const { app, page } = await launch(undefined, [], { env: { TAVORA_API_URL: url } });
  await openAddGame(page);
  const search = page.getByTestId("game-search");
  const rows = page.getByTestId("add-game-dialog").locator('[role="option"]');
  await search.fill("eld");
  await expect(page.getByTestId("catalog-eldoran")).toBeVisible();
  // The top match is highlighted at once; focus stays in the field.
  await expect(rows.first()).toHaveAttribute("aria-selected", "true");
  await expect(search).toHaveAttribute("aria-activedescendant", (await rows.first().getAttribute("id"))!);
  await search.press("ArrowDown");
  await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(search).toHaveAttribute("aria-activedescendant", (await rows.nth(1).getAttribute("id"))!);
  await expect(search).toBeFocused();
  await search.press("ArrowUp");
  await expect(rows.first()).toHaveAttribute("aria-selected", "true");
  // Hovering moves the highlight.
  await rows.nth(2).hover();
  await expect(rows.nth(2)).toHaveAttribute("aria-selected", "true");
  await rows.first().hover();
  await search.press("Enter");
  await expect(page.getByTestId("rail-workspace-elden-ring")).toHaveAttribute("aria-current", "page");

  // Enter adds the highlighted match; the typed name is added through its own last row.
  await openAddGame(page);
  await page.getByTestId("game-search").fill("My Keyboard Game");
  await expect(page.getByTestId("add-custom")).toBeVisible();
  // The footer has no Your own game link: typing the name is the way, and Import from Steam stays.
  await expect(page.getByTestId("add-game-own")).toHaveCount(0);
  await expect(page.getByTestId("open-steam-import")).toBeVisible();
  // One column: no module panel and no Add game button beside the list.
  await expect(page.getByTestId("add-game-panel")).toHaveCount(0);
  await expect(page.getByTestId("panel-add")).toHaveCount(0);
  await page.getByTestId("game-search").press("Enter");
  await expect(page.getByTestId("rail-workspace-local-my-keyboard-game")).toHaveAttribute("aria-current", "page");

  // Esc in the search closes the picker.
  await openAddGame(page);
  await page.getByTestId("game-search").press("Escape");
  await expect(page.getByTestId("add-game-dialog")).toHaveCount(0);
  await app.close();
  server.close();
});

test("users add games from the built-in list or by name", async () => {
  const running = await launch(undefined, [], { seed: false });
  const { page, userData } = running;
  // A new install starts with the first-run welcome; skipping it leads Home.
  await page.getByTestId("onboarding-skip").click();
  await expect(page.getByTestId("welcome")).toContainText("Welcome to Tavora");

  await page.getByTestId("welcome-add-game").click();
  await page.getByTestId("game-search").fill("elden");
  await page.getByTestId("catalog-elden-ring").click();
  // A new game opens straight away, with Notes and To-Dos side by side.
  await expect(page.getByTestId("rail-workspace-elden-ring")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("workspace")).toContainText("Elden Ring");
  await expect(panels(page, NOTES)).toHaveCount(1);
  await expect(panels(page, TODOS)).toHaveCount(1);
  await expect(page.locator(".dv-groupview")).toHaveCount(2);
  await expect(page.getByTestId("empty-workspace")).toHaveCount(0);
  // Closing both leaves the empty card: Add module first, the layouts below it.
  await panels(page, NOTES).getByTestId("close").click();
  await panels(page, TODOS).getByTestId("close").click();
  await expect(page.getByTestId("empty-workspace")).toBeVisible();
  await expect(page.getByTestId("empty-add-module")).toBeVisible();

  await openAddGame(page);
  // Games already in the library are not offered again.
  await page.getByTestId("game-search").fill("elden");
  await expect(page.getByTestId("catalog-elden-ring")).toHaveCount(0);
  await page.getByTestId("game-search").fill("My Indie Game");
  await page.getByTestId("add-custom").click();
  await expect(page.getByTestId("rail-workspace-local-my-indie-game")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("rail-workspace-local-my-indie-game")).toContainText("MIG");
  // A game added by name gets the same starter.
  await expect(panels(page, NOTES)).toHaveCount(1);
  await expect(panels(page, TODOS)).toHaveCount(1);
  // Closing from the test skips the app's wait for pending saves: wait for the layout to be on disk first.
  await expectLayoutSaved(userData, (nodes) => groupsIn(nodes).flatMap((group) => group.panels).length === 2, "local-my-indie-game");
  await running.app.close();

  const again = await launch(userData);
  // Starts on the last game played.
  await expect(again.page.getByTestId("rail-workspace-local-my-indie-game")).toHaveAttribute("aria-current", "page");
  await expect(again.page.getByTestId("rail-workspace-elden-ring")).toBeVisible();
  await again.app.close();
});

test("workspaces are renamed, favorited and put in folders from their menu", async () => {
  const { app, page, userData } = await launch();

  await fromMenu(page, "satisfactory", "menu-rename");
  await answerPrompt(page, "Satisfactory 1.0");
  await expect(page.getByTestId("rail-workspace-satisfactory")).toHaveAttribute("aria-label", "Satisfactory 1.0");

  await fromMenu(page, "satisfactory", "menu-icon", "menu-icon-label");
  await answerPrompt(page, "SF");
  await expect(page.getByTestId("rail-workspace-satisfactory")).toContainText("SF");

  await fromMenu(page, "poe2", "menu-favorite");
  await expect(page.getByTestId("rail-favorite-poe2")).toBeVisible();
  // A favorite keeps its own menu items, the icon among them.
  await page.getByTestId("rail-favorite-poe2").click({ button: "right" });
  for (const item of ["menu-icon", "menu-icon-label"]) await page.locator(`[role="menu"][data-state="open"] [data-testid="${item}"]`).click();
  await answerPrompt(page, "P2");
  await expect(page.getByTestId("rail-favorite-poe2")).toContainText("P2");

  await fromMenu(page, "satisfactory", "menu-move-to-folder", "menu-new-folder");
  await answerPrompt(page, "Builders");
  const folder = page.locator('[data-testid^="rail-folder-"][data-testid$="-toggle"]');
  await expect(folder).toHaveAttribute("aria-label", "Folder Builders");
  // Folders start closed; their games show when opened.
  await expect(page.getByTestId("rail-workspace-satisfactory")).toHaveCount(0);
  await folder.click();
  await expect(page.getByTestId("rail-workspace-satisfactory")).toBeVisible();
  await app.close();

  // All of it is saved.
  const again = await launch(userData);
  await expect(again.page.getByTestId("rail-favorite-poe2")).toBeVisible();
  // The folder was left open, so it opens again on its own.
  await expect(again.page.locator('[data-testid^="rail-folder-"][data-testid$="-toggle"]')).toHaveAttribute("aria-expanded", "true");
  await expect(again.page.getByTestId("rail-workspace-satisfactory")).toHaveAttribute("aria-label", "Satisfactory 1.0");

  await fromMenu(again.page, "satisfactory", "menu-unfolder");
  // The folder stays, now empty.
  await expect(again.page.locator('[data-testid^="rail-folder-"][data-testid$="-toggle"]')).toHaveCount(1);
  await expect(again.page.getByTestId("rail-workspace-satisfactory")).toBeVisible();
  await again.app.close();
});

test("dropping a workspace on a folder leaves the folder open or closed as it was", async () => {
  const { app, page } = await launch();
  await fromMenu(page, "satisfactory", "menu-move-to-folder", "menu-new-folder");
  await answerPrompt(page, "Builders");
  const folder = page.locator('[data-testid^="rail-folder-"][data-testid$="-toggle"]');
  await expect(folder).toHaveAttribute("aria-expanded", "false");

  // Playwright's mouse drag does not drive HTML drag and drop in Electron, so the events are sent directly.
  const drop = async (gameId: string) => {
    const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
    // The folder's draggable row takes the drops, not the button inside it.
    const row = folder.locator("xpath=ancestor::div[@draggable='true'][1]");
    await page.getByTestId(`rail-workspace-${gameId}`).dispatchEvent("dragstart", { dataTransfer });
    // The rail shifts once a drag starts, so the folder is measured once it stands still.
    let last = "";
    await expect
      .poll(async () => {
        const now = JSON.stringify(await row.boundingBox());
        const same = now === last;
        last = now;
        return same;
      })
      .toBe(true);
    const box = (await row.boundingBox())!;
    const at = (fraction: number) => ({ dataTransfer, clientX: box.x + box.width / 2, clientY: box.y + box.height * fraction });
    // Pointing at the middle of the folder means "into": aim until the row shows that.
    let into = at(0.5);
    for (const fraction of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      into = at(fraction);
      await row.dispatchEvent("dragover", into);
      const shown = await expect(row).toHaveClass(/drop-into/, { timeout: 500 }).then(
        () => true,
        () => false,
      );
      if (shown) break;
    }
    await row.dispatchEvent("drop", into);
  };

  // Closed stays closed, with no games listed under it.
  await drop("poe2");
  await expect(folder).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("group", { name: "Builders" })).toHaveCount(0);

  // Opened by the user, the folder holds both games.
  await folder.click();
  await expect(folder).toHaveAttribute("aria-expanded", "true");
  const inside = page.getByRole("group", { name: "Builders" });
  await expect(inside.getByTestId("rail-workspace-poe2")).toBeVisible();
  await expect(inside.getByTestId("rail-workspace-satisfactory")).toBeVisible();
  await app.close();
});

test("workspaces can be reordered by dragging them on the rail", async () => {
  const { app, page } = await launch();
  const order = () =>
    page.locator('[data-testid="rail"] [data-testid^="rail-workspace-"]').evaluateAll((items) => items.map((item) => item.getAttribute("data-testid")));
  expect(await order()).toEqual(["rail-workspace-poe2", "rail-workspace-satisfactory"]);
  // Playwright's mouse drag does not drive HTML drag and drop in Electron,
  // so the drag events are sent directly, as the browser would.
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  const target = (await page.getByTestId("rail-workspace-poe2").boundingBox())!;
  const at = { dataTransfer, clientX: target.x + 24, clientY: target.y + 2 };
  await page.getByTestId("rail-workspace-satisfactory").dispatchEvent("dragstart", { dataTransfer });
  await page.getByTestId("rail-workspace-poe2").dispatchEvent("dragover", at);
  await page.getByTestId("rail-workspace-poe2").dispatchEvent("drop", at);
  await page.getByTestId("rail-workspace-satisfactory").dispatchEvent("dragend", { dataTransfer });
  await expect.poll(order).toEqual(["rail-workspace-satisfactory", "rail-workspace-poe2"]);
  await app.close();
});

test("a removed workspace keeps its data in Trash and comes back when restored", async () => {
  const running = await launch();
  const { app, page } = running;
  await noteIn(running, "satisfactory", "factory plans");

  await fromMenu(page, "satisfactory", "menu-remove");
  await expect(page.getByTestId("rail-workspace-satisfactory")).toHaveCount(0);
  await expect(page.getByTestId("welcome")).toBeVisible();
  await expect(panels(page)).toHaveCount(0);

  await page.getByTestId("rail-settings").click();
  await page.getByTestId("settings-nav-games").click();
  await page.getByTestId("games-open-trash").click();
  await expect(page.getByTestId("trash-satisfactory")).toContainText("Satisfactory");
  await page.getByTestId("restore-satisfactory").click();
  await expect(page.getByTestId("trash-empty")).toBeVisible();
  await page.getByTestId("settings-close").click();
  await expect(page.getByTestId("settings")).toHaveCount(0);

  // Its workspace and module data are back as they were.
  await openWorkspace(page, "satisfactory");
  await expect(panels(page, VANILLA)).toHaveCount(1);
  await expectModuleText(app, VANILLA, "status", "Connected");
  await expect.poll(() => noteText(app, VANILLA)).toBe("factory plans");
  await app.close();
});

test("many workspaces are moved to Trash, restored and deleted together from Settings", async () => {
  const { app, page } = await launch();
  await fromMenu(page, "poe2", "menu-manage-workspaces");
  await expect(page.getByTestId("settings-heading")).toHaveText("Workspaces");

  // A filter narrows what Select all ticks.
  await page.getByTestId("workspaces-filter").fill("path");
  await page.getByTestId("workspaces-select-all").check();
  await expect(page.getByTestId("workspaces-selected")).toHaveText("1 selected");
  await page.getByTestId("workspaces-filter").fill("");
  await page.getByTestId("workspaces-select-all").check();
  await expect(page.getByTestId("workspaces-selected")).toHaveText("2 selected");
  await page.getByTestId("workspaces-remove").click();
  await expect(hostToast(page, "undo-toast")).toContainText("Moved 2 workspaces to Trash.");
  await expect(page.getByTestId("workspaces-empty")).toBeVisible();
  await expect(page.getByTestId("rail-workspace-poe2")).toHaveCount(0);
  await expect(page.getByTestId("rail-workspace-satisfactory")).toHaveCount(0);

  await page.getByTestId("settings-nav-games").click();

  await page.getByTestId("games-open-trash").click();
  await page.getByTestId("trash-tick-poe2").check();
  await page.getByTestId("trash-restore-selected").click();
  await expect(page.getByTestId("trash-poe2")).toHaveCount(0);
  await expect(page.getByTestId("rail-workspace-poe2")).toHaveCount(1);

  await page.getByTestId("trash-select-all").check();
  await page.getByTestId("trash-delete-selected").click();
  await page.getByTestId("confirm-submit").click();
  await expect(page.getByTestId("trash-empty")).toBeVisible();
  await app.close();
});

test("a workspace in Trash is deleted for good after 7 days or when the user says so", async () => {
  const userData = await newUserData();
  const running = await launch(userData);
  const { page } = running;
  await noteIn(running, "satisfactory", "factory plans");
  await fromMenu(page, "satisfactory", "menu-remove");
  await fromMenu(page, "poe2", "menu-remove");

  // Delete now, from Settings.
  await page.getByTestId("rail-settings").click();
  await page.getByTestId("settings-nav-games").click();
  await page.getByTestId("games-open-trash").click();
  await page.getByTestId("delete-poe2").click();
  await page.getByTestId("confirm-submit").click();
  // The confirmation opened over Settings, which is still open.
  await expect(page.getByTestId("trash-poe2")).toHaveCount(0);
  await expect(page.getByTestId("trash-satisfactory")).toBeVisible();
  await running.app.close();

  const dataDir = path.join(userData, "module-data", "local", VANILLA, "satisfactory");
  expect(await exists(dataDir)).toBe(true);
  const gamePartitions = async () =>
    (await readdir(path.join(userData, "Partitions")).catch(() => [] as string[]))
      .map((name) => decodeURIComponent(name).toLowerCase())
      .filter((name) => name.endsWith("@satisfactory"));
  expect(await gamePartitions()).toEqual([`module:local:${VANILLA}@satisfactory`]);

  // Eight days later.
  const libraryFile = path.join(userData, "library.json");
  const library = JSON.parse(await readFile(libraryFile, "utf8"));
  library.workspaces.satisfactory.trashedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  await writeFile(libraryFile, JSON.stringify(library));

  const again = await launch(userData);
  await again.page.getByTestId("rail-settings").click();
  await again.page.getByTestId("settings-nav-games").click();
  await again.page.getByTestId("games-open-trash").click();
  await expect(again.page.getByTestId("trash-empty")).toBeVisible();
  expect(await exists(dataDir)).toBe(false);
  expect(await gamePartitions()).toEqual([]);
  await again.page.keyboard.press("Escape");

  // Added again, the game starts from nothing.
  await openAddGame(again.page);
  await again.page.getByTestId("game-search").fill("satisf");
  await again.page.getByTestId("catalog-satisfactory").click();
  await expect(panels(again.page, TODOS)).toHaveCount(1);
  await openModule(again.page, VANILLA);
  await expectModuleText(again.app, VANILLA, "status", "Connected");
  await expectModuleText(again.app, VANILLA, "note-revision", "0");
  await again.app.close();
});

test("adding a game that is in Trash brings that copy back with its panels instead of a second one", async () => {
  const { app, page } = await launch();
  await openWorkspace(page, "satisfactory");
  await openModule(page, VANILLA);
  await expect(panels(page, VANILLA)).toHaveCount(1);
  await page.getByTestId("rail-workspace-satisfactory").click({ button: "right" });
  await page.locator('[role="menu"][data-state="open"] [data-testid="menu-remove"]').click();
  await expect(page.getByTestId("rail-workspace-satisfactory")).toHaveCount(0);

  // The search still offers it; adding it brings the copy back, opened, with what it had.
  await openAddGame(page);
  await page.getByTestId("game-search").fill("satisf");
  await page.getByTestId("catalog-satisfactory").click();
  await expect(page.getByTestId("rail-workspace-satisfactory")).toHaveAttribute("aria-current", "page");
  await expect(panels(page, VANILLA)).toHaveCount(1);
  await expect(page.locator('[data-testid^="rail-workspace-satisfactory"]')).toHaveCount(1);
  await app.close();
});

test("the rail remembers whether it is expanded and how wide it is", async () => {
  const { app, page, userData } = await launch();
  const rail = page.getByTestId("rail");
  await expect(rail).toHaveAttribute("data-expanded", "false");
  expect((await rail.boundingBox())!.width).toBe(72);

  await page.getByTestId("rail-toggle").click();
  await expect(rail).toHaveAttribute("data-expanded", "true");
  await expect(page.getByTestId("rail-workspace-poe2")).toContainText("Path of Exile 2");
  await page.getByTestId("rail-resize").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await rail.boundingBox())!.width).toBe(312);
  await app.close();

  const again = await launch(userData);
  await expect(again.page.getByTestId("rail")).toHaveAttribute("data-expanded", "true");
  expect((await again.page.getByTestId("rail").boundingBox())!.width).toBe(312);
  await again.app.close();
});

test("the rail's edge: Escape takes a drag back, the keys and a double-click size it", async () => {
  const { app, page } = await launch();
  try {
    const rail = page.getByTestId("rail");
    const width = async () => (await rail.boundingBox())!.width;
    await page.getByTestId("rail-toggle").click();
    await expect(rail).toHaveAttribute("data-expanded", "true");
    const before = await width();

    // Drag wider, then Escape before letting go: the rail goes back and nothing is saved.
    const handle = (await page.getByTestId("rail-resize").boundingBox())!;
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 60, y, { steps: 5 });
    await expect.poll(width).toBe(before + 60);
    await page.keyboard.press("Escape");
    await expect.poll(width).toBe(before);
    await page.mouse.up();
    await expect.poll(width).toBe(before);

    await page.getByTestId("rail-resize").focus();
    await page.keyboard.press("End");
    await expect.poll(width).toBe(420);
    await page.keyboard.press("Home");
    await expect.poll(width).toBe(200);
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(width).toBe(264);

    await page.getByTestId("rail-resize").dblclick();
    await expect.poll(width).toBe(280);
  } finally {
    await app.close();
  }
});

test("nothing in the rail moves up or down when it opens or closes", async () => {
  const { app, page } = await launch();
  try {
    // A favorite, a folder left open with a game in it, and the items at the bottom: every kind of row.
    await fromMenu(page, "poe2", "menu-favorite");
    await fromMenu(page, "satisfactory", "menu-move-to-folder", "menu-new-folder");
    await answerPrompt(page, "Builders");
    await page.locator('[data-testid^="rail-folder-"][data-testid$="-toggle"]').click();
    await expect(page.getByTestId("rail-workspace-satisfactory")).toBeVisible();

    const tops = () =>
      page.evaluate(() =>
        Object.fromEntries(
          Array.from(document.querySelectorAll<HTMLElement>('[data-testid="rail"] [data-rail-item]'))
            .map((item) => [item.dataset.testid, Math.round(item.getBoundingClientRect().top)]),
        ),
      );
    const rail = page.getByTestId("rail");
    const compact = await tops();
    await page.getByTestId("rail-toggle").click();
    await expect(rail).toHaveAttribute("data-expanded", "true");
    expect(await tops()).toEqual(compact);
    await page.getByTestId("rail-toggle").click();
    await expect(rail).toHaveAttribute("data-expanded", "false");
    expect(await tops()).toEqual(compact);
  } finally {
    await app.close();
  }
});

test("an expanded rail turns compact in a narrow window and comes back when it widens", async () => {
  const { app, page, userData } = await launch();
  const rail = page.getByTestId("rail");
  await page.getByTestId("rail-toggle").click();
  await expect(rail).toHaveAttribute("data-expanded", "true");

  await setContentSize(app, 960, 600);
  await expect(rail).toHaveAttribute("data-expanded", "false");
  await expect(page.getByTestId("rail-toggle")).toBeInViewport();

  // Expanding in a narrow window is only for now; the saved setting stays.
  await page.getByTestId("rail-toggle").click();
  await expect(rail).toHaveAttribute("data-expanded", "true");
  await page.getByTestId("rail-toggle").click();
  await expect(rail).toHaveAttribute("data-expanded", "false");

  await setContentSize(app, 1400, 900);
  await expect(rail).toHaveAttribute("data-expanded", "true");
  await app.close();
  const saved = JSON.parse(await readFile(path.join(userData, "library.json"), "utf8"));
  expect(saved.rail.expanded).toBe(true);
});

test("Tavora starts on Home or on the last workspace, as chosen in Settings", async () => {
  const { app, page, userData } = await launch();
  await expect(page.getByTestId("rail-workspace-poe2")).toHaveAttribute("aria-current", "page");

  // Settings opens over the game, which stays where it was.
  await page.getByTestId("rail-settings").click();
  await page.getByTestId("startup-welcome").click();
  await expect(page.getByTestId("startup-welcome")).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("settings")).toHaveCount(0);
  await expect(page.getByTestId("rail-workspace-poe2")).toHaveAttribute("aria-current", "page");
  await app.close();

  const again = await launch(userData);
  await expect(again.page.getByTestId("welcome")).toContainText("Welcome back");
  // The game opened last waits in the Continue bar, not among the other recent games.
  await again.page.getByTestId("welcome-continue-button").click();
  await expect(again.page.getByTestId("rail-workspace-poe2")).toHaveAttribute("aria-current", "page");
  await again.app.close();
});

test("closing the window and starting with Windows are chosen in Settings > General", async () => {
  const { app, page, userData } = await launch();
  await page.getByTestId("rail-settings").click();
  // Keep in tray by default, and not started with Windows (a run from source never writes Windows' list).
  await expect(page.getByTestId("close-action-tray")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("start-with-windows-off")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("close-action-quit").click();
  await expect(page.getByTestId("close-action-quit")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("start-with-windows-tray").click();
  await expect(page.getByTestId("start-with-windows-tray")).toHaveAttribute("aria-checked", "true");
  await app.close();

  // Quit is this PC's own setting.
  const saved = JSON.parse(await readFile(path.join(userData, "library.json"), "utf8")) as { pc: Record<string, unknown> };
  expect(saved.pc.closeAction).toBe("quit");
  const again = await launch(userData);
  await again.page.getByTestId("rail-settings").click();
  await expect(again.page.getByTestId("close-action-quit")).toHaveAttribute("aria-checked", "true");
  await again.app.close();
});

test("grayscale text is chosen in Settings and applies on the next start", async () => {
  const { app, page, userData } = await launch();
  const hasSwitch = (running: typeof app) => running.evaluate(({ app }) => app.commandLine.hasSwitch("disable-lcd-text"));
  expect(await hasSwitch(app)).toBe(false);

  await page.getByTestId("rail-settings").click();
  await page.getByTestId("settings-nav-appearance").click();
  const toggle = page.getByTestId("grayscale-text");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  // One bar offers the restart; switching back means none is needed.
  await expect(page.getByTestId("restart-bar")).toBeVisible();
  await toggle.click();
  await expect(page.getByTestId("restart-bar")).toHaveCount(0);
  await toggle.click();
  await expect(page.getByTestId("restart-bar")).toBeVisible();
  await app.close();

  const again = await launch(userData);
  expect(await hasSwitch(again.app)).toBe(true);
  await again.page.getByTestId("rail-settings").click();
  await again.page.getByTestId("settings-nav-appearance").click();
  await expect(again.page.getByTestId("grayscale-text")).toHaveAttribute("aria-checked", "true");
  await expect(again.page.getByTestId("restart-bar")).toHaveCount(0);
  await again.app.close();
});

test("Home names a new Tavora version once, and its patch notes are one click away", async () => {
  const version = (JSON.parse(await readFile(path.join(desktopDir, "package.json"), "utf8")) as { version: string }).version;
  const libraryVersion = async (dir: string) => (JSON.parse(await readFile(path.join(dir, "library.json"), "utf8")) as { seenVersion?: string }).seenVersion;

  // A first start counts the running version as seen: no card.
  const fresh = await launch();
  try {
    await fresh.page.getByTestId("rail-home").click();
    await expect(fresh.page.getByTestId("welcome-away")).toBeVisible();
    await expect(fresh.page.getByTestId("welcome-away-news")).toHaveCount(0);
    await expect.poll(() => libraryVersion(fresh.userData)).toBe(version);
  } finally {
    await fresh.app.close();
  }

  // After an update: the card, and See what's new opens the patch notes and puts it away.
  const userData = await newUserData();
  await mkdir(userData, { recursive: true });
  await writeFile(path.join(userData, "library.json"), JSON.stringify({ ...seedLibrary(), seenVersion: "0.0.1" }));
  const { app, page } = await launch(userData, [], { seed: false });
  try {
    await page.getByTestId("rail-home").click();
    const card = page.getByTestId("welcome-away-news");
    await expect(card).toContainText(`Tavora ${version} is here`);
    await card.getByRole("button", { name: "See what's new" }).click();
    await expect(page.getByTestId("settings-heading")).toHaveText("Patch notes");
    await expect.poll(() => libraryVersion(userData)).toBe(version);
    await page.getByTestId("settings-close").click();
    await expect(card).toHaveCount(0);
  } finally {
    await app.close();
  }
});

test("trying the welcome from Settings (dev build) writes nothing", async () => {
  const { app, page, userData } = await launch();
  const library = path.join(userData, "library.json");
  // A first start saves the running version as seen just after the window loads: wait for it, so it isn't counted as the welcome's write.
  await expect.poll(async () => (JSON.parse(await readFile(library, "utf8")) as { seenVersion?: string | null }).seenVersion ?? null).not.toBeNull();
  const before = await readFile(library, "utf8");
  await page.getByTestId("rail-settings").click();
  await page.getByTestId("try-welcome").click();
  await expect(page.getByTestId("onboarding-dry")).toBeVisible();
  await throughMap(page, "game");
  await page.getByTestId("onboarding-search").fill("hollow");
  await page.getByTestId("onboarding-search").press("Enter");
  await expect(page.getByTestId("onboarding-ready")).toContainText("Hollow Knight");
  await page.getByTestId("onboarding-next").click();
  await page.getByTestId("onboarding-later").click();
  // Closed: back at Home, nothing added, still done, the library file as it was.
  await expect(page.getByTestId("onboarding")).toHaveCount(0);
  await expect(page.getByTestId("rail-workspace-hollow-knight")).toHaveCount(0);
  await expect(page.getByTestId("welcome")).toBeVisible();
  expect(await readFile(library, "utf8")).toBe(before);
  await app.close();
});

test("the rail's Add opens the Add dialog on Game, which says it is looking while the games load, with Personal beside it", async () => {
  const { app, page } = await launch();
  try {
    // The search for games on this PC never ends here, so the loading state stays.
    await app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler("host:installed-games");
      ipcMain.handle("host:installed-games", () => new Promise(() => undefined));
    });
    await expect(page.getByTestId("rail-add-game")).toHaveAttribute("aria-label", "Add a game or a personal workspace");
    await page.getByTestId("rail-add-game").click();
    await expect(page.getByTestId("add-game-dialog")).toBeVisible();
    await expect(page.getByTestId("add-game-loading")).toContainText("Looking for games on this PC");
    await expect(page.getByTestId("add-game-skeleton")).toBeVisible();
    // Typing still works while it looks.
    await page.getByTestId("game-search").fill("My own game");
    await expect(page.getByTestId("add-custom")).toBeVisible();
    await expect(page.getByTestId("add-game-skeleton")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("add-game-dialog")).toHaveCount(0);

    await page.getByTestId("rail-add-game").click();
    await page.getByTestId("add-mode-personal").click();
    await expect(page.getByTestId("personal-name")).toBeVisible();
  } finally {
    await app.close();
  }
});

test("Personal in the Add dialog: a name and Enter add the workspace and open it; the ones there are open from the list", async () => {
  const { app, page } = await launch();
  try {
    await page.getByTestId("rail-add-game").click();
    await page.getByTestId("game-search").fill("Valheim");
    await page.getByTestId("add-mode-personal").click();
    // The name field starts empty and has the focus; Enter on nothing adds nothing.
    await expect(page.getByTestId("personal-name")).toBeFocused();
    await expect(page.getByTestId("personal-name")).toHaveValue("");
    await expect(page.getByTestId("personal-type-name")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("add-game-dialog")).toBeVisible();
    // Back on Game, the search kept what was typed. Tab switches too, and the focus stays in the field.
    await page.getByTestId("add-mode-game").click();
    await expect(page.getByTestId("game-search")).toHaveValue("Valheim");
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("add-mode-personal")).toHaveAttribute("data-state", "checked");
    await expect(page.getByTestId("personal-name")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("game-search")).toBeFocused();
    await page.keyboard.press("Tab");

    await page.keyboard.type("Stream");
    await expect(page.getByTestId("create-personal")).toContainText("Stream");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("add-game-dialog")).toHaveCount(0);
    const current = page.locator('[data-testid^="rail-workspace-"][aria-current="page"]');
    await expect(current).toHaveAttribute("aria-label", "Stream");

    // It is listed under the personal workspaces now, and opens from there.
    await page.locator('[data-testid^="rail-workspace-"]:not([aria-current])').first().click();
    await page.getByTestId("rail-add-game").click();
    await page.getByTestId("add-mode-personal").click();
    await page.locator('[data-testid^="open-personal-"]', { hasText: "Stream" }).click();
    await expect(page.getByTestId("add-game-dialog")).toHaveCount(0);
    await expect(current).toHaveAttribute("aria-label", "Stream");
  } finally {
    await app.close();
  }
});
