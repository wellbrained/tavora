// Docking: splits and tabs, the layout saved per game, and named layouts.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { expectModuleText, inModule, launch, layOutColumns, openModule, panels, RAIL_WIDTH, REACT, NOTES, setContentSize, TODOS, typeInModule, VANILLA, VUE, waitForShown, answerPrompt, layoutMenu, expectLayoutSaved, groupsIn, hostToast, openWorkspace } from "./harness";

const groups = (page: Page) => page.locator(".dv-groupview");

/** Waits until the tabs of a group stop sliding (their places are the same twice in a row). */
async function tabsSettled(group: Locator): Promise<void> {
  let last = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await group.locator(".dv-tab").evaluateAll((tabs) => tabs.map((tab) => Math.round(tab.getBoundingClientRect().x * 2))));
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
}

/** The tabs of a group (by module id) that can be seen: the one at the middle of each tab's box is that tab itself, not clipped away or covered. */
async function seenTabs(group: Locator): Promise<string[]> {
  return group.locator(".dv-tab").evaluateAll((tabs) =>
    tabs
      .filter((tab) => {
        const r = tab.getBoundingClientRect();
        const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return !!hit && tab.contains(hit);
      })
      .map((tab) => tab.querySelector("[data-module-id]")?.getAttribute("data-module-id") ?? ""),
  );
}


test("outer columns fold together, suspend their panels, and survive a restart", async ({}, testInfo) => {
  const { app, page, userData } = await launch();
  await page.getByTestId("empty-template-main-stacked").click();
  for (const moduleId of [VANILLA, REACT, VUE]) await openModule(page, moduleId);
  await expect(groups(page)).toHaveCount(3);
  const before = (await panels(page, REACT).boundingBox())!;
  await page.screenshot({ path: testInfo.outputPath("stacked-headers.png") });
  await page.getByTestId("hide-right-column").first().click();
  await expect(page.getByTestId("show-right-column")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("collapsed-column.png") });
  await expect(panels(page, REACT)).toBeHidden();
  await expect(panels(page, VUE)).toBeHidden();
  await expectModuleText(app, REACT, "lifecycle", "suspended");
  await expectModuleText(app, VUE, "lifecycle", "suspended");
  await expect(page.getByTestId("hide-left-column")).toHaveCount(0);
  await expectLayoutSaved(userData, (nodes) => nodes.some((node) => node.hidden));
  await app.close();

  const again = await launch(userData);
  await expect(again.page.getByTestId("show-right-column")).toBeVisible();
  await expect(panels(again.page, REACT)).toBeHidden();
  await again.page.getByTestId("show-right-column").focus();
  await again.page.keyboard.press("Enter");
  await expect(panels(again.page, REACT)).toBeVisible();
  await expect(panels(again.page, VUE)).toBeVisible();
  await expectModuleText(again.app, REACT, "lifecycle", "active");
  const after = (await panels(again.page, REACT).boundingBox())!;
  expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(2);
  await again.page.getByTestId("hide-left-column").click();
  await expect(again.page.getByTestId("show-left-column")).toBeVisible();
  await expect(panels(again.page, VANILLA)).toBeHidden();
  await again.page.getByTestId("show-left-column").click();
  await expect(panels(again.page, VANILLA)).toBeVisible();
  await again.app.close();
});

test("both outer columns can fold while the middle stays open", async () => {
  const { app, page } = await launch();
  await page.getByTestId("empty-template-main-stacked").click();
  await page.getByTestId("layouts").click();
  await page.getByTestId("layout-grid-3x1").click();
  for (const moduleId of [VANILLA, REACT, VUE]) await openModule(page, moduleId);
  await page.getByTestId("hide-left-column").click();
  await page.getByTestId("hide-right-column").click();
  await expect(page.getByTestId("show-left-column")).toBeVisible();
  await expect(page.getByTestId("show-right-column")).toBeVisible();
  await expect(panels(page, REACT)).toBeVisible();
  await page.getByTestId("show-left-column").click();
  await page.getByTestId("show-right-column").click();
  for (const moduleId of [VANILLA, REACT, VUE]) await expect(panels(page, moduleId)).toBeVisible();
  await page.getByTestId("hide-right-column").click();
  await panelMenu(page, VANILLA, "panel-close");
  await panelMenu(page, REACT, "panel-close");
  await expect(panels(page, VUE)).toBeVisible();
  await expect(page.getByTestId("show-right-column")).toHaveCount(0);
  await app.close();
});

/** Opens the ⋯ menu of the group showing a module's panel and picks an item. */
async function panelMenu(page: Page, moduleId: string, item: string) {
  await panels(page, moduleId).click({ button: "right" });
  await page.locator(`[role="menu"][data-state="open"] [data-testid="${item}"]`).click();
}

test("a module added goes in as a tab where you work, nothing else moves, and that is kept", async () => {
  const { app, page, userData } = await launch();
  await setContentSize(app, RAIL_WIDTH + 1000, 500);
  await layOutColumns(page, 3);
  for (let i = 0; i < 3; i++) await openModule(page, VANILLA);
  await expect(page.locator("[data-testid^='empty-slot-']")).toHaveCount(0);
  const before = await Promise.all([0, 1, 2].map(async (index) => (await groups(page).nth(index).boundingBox())!));
  // The fourth becomes a tab in the focused group: the first one, once its tab is clicked.
  await panels(page).nth(0).click();
  await openModule(page, VANILLA);
  await expect(panels(page)).toHaveCount(4);
  await expect(groups(page)).toHaveCount(3);
  await expect(groups(page).nth(0).locator("[data-panel-tab]")).toHaveCount(2);
  const after = await Promise.all([0, 1, 2].map(async (index) => (await groups(page).nth(index).boundingBox())!));
  after.forEach((box, index) => expect(box).toEqual(before[index]));
  for (const index of [0, 1, 2, 3]) await expectModuleText(app, VANILLA, "status", "Connected", index);

  // The newest panel is the selected tab; the one behind it is hidden and paused.
  await expectModuleText(app, VANILLA, "lifecycle", "suspended", 0);
  await expectModuleText(app, VANILLA, "lifecycle", "active", 3);
  await panels(page, VANILLA).nth(0).click();
  await expectModuleText(app, VANILLA, "lifecycle", "active", 0);
  await expectModuleText(app, VANILLA, "lifecycle", "suspended", 3);

  // The group last worked in is kept: after a restart a new module still goes there.
  await panels(page).nth(3).click();
  await expectLayoutSaved(userData, (nodes) => groupsIn(nodes).at(-1)?.focused === true);
  await app.close();
  const again = await launch(userData);
  await expect(groups(again.page)).toHaveCount(3);
  await openModule(again.page, REACT);
  await expect(groups(again.page)).toHaveCount(3);
  await expect(groups(again.page).nth(2).locator("[data-panel-tab]")).toHaveCount(2);
  await again.app.close();
});

test("a tab picked right before quitting is still the one picked after a restart", async () => {
  const { app, page, userData } = await launch();
  await layOutColumns(page, 1);
  await openModule(page, VANILLA);
  await openModule(page, VANILLA);
  await expect(panels(page, VANILLA)).toHaveCount(2);
  // The newest panel is the picked tab, and that is saved.
  await expectLayoutSaved(userData, (nodes) => groupsIn(nodes).some((group) => group.panels.length === 2 && group.active === group.panels[1]));
  // Go to the first tab and quit, with the page's timers stopped: the layout's own short wait to save never ends, so
  // only the save the host asks for on quit can keep the tab.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  // Ctrl+Tab: the next tab, round to the first. A click needs the page's timers; the shortcut doesn't.
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.webContents.send("host:shortcut", "next-tab"));
  await app.close();
  await expectLayoutSaved(userData, (nodes) => groupsIn(nodes).some((group) => group.panels.length === 2 && group.active === group.panels[0]));
  const again = await launch(userData);
  await expect(panels(again.page, VANILLA)).toHaveCount(2);
  await expectModuleText(again.app, VANILLA, "lifecycle", "active", 0);
  await again.app.close();
});

test("a tab picked with the pointer is still the one picked after going to another workspace and back", async () => {
  const { app, page, userData } = await launch();
  await layOutColumns(page, 2);
  await openModule(page, VANILLA);
  await openModule(page, REACT);
  // Vue goes in as a second tab next to React, the panel worked in last.
  await openModule(page, VUE);
  await expect(groups(page)).toHaveCount(2);
  const activeTab = (moduleId: string) => page.locator(`.dv-tab.dv-active-tab [data-panel-tab][data-module-id="${moduleId}"]`);
  await expect(activeTab(VUE)).toBeVisible();
  // Work in the other column, then pick React's tab with the pointer, as a player does.
  await panels(page, VANILLA).click();
  await panels(page, REACT).click();
  await expect(activeTab(REACT)).toBeVisible();
  const reactPicked = (nodes: Parameters<typeof groupsIn>[0]) => groupsIn(nodes).some((group) => group.panels.length === 2 && group.active === group.panels[0]);
  await expectLayoutSaved(userData, reactPicked);
  await expectModuleText(app, REACT, "lifecycle", "active");

  await openWorkspace(page, "satisfactory");
  await openWorkspace(page, "poe2");
  await expect(panels(page, REACT)).toBeVisible();
  await expect(activeTab(REACT)).toBeVisible();
  await expectModuleText(app, REACT, "lifecycle", "active");
  // Still saved that way a moment after coming back.
  await page.waitForTimeout(1000);
  await expectLayoutSaved(userData, reactPicked);
  await app.close();
});

test("a tab picked right before going to another workspace is still the one picked on coming back", async () => {
  const { app, page, userData } = await launch();
  await layOutColumns(page, 2);
  await openModule(page, VANILLA);
  await openModule(page, REACT);
  await openModule(page, VUE);
  await expect(groups(page)).toHaveCount(2);
  const activeTab = (moduleId: string) => page.locator(`.dv-tab.dv-active-tab [data-panel-tab][data-module-id="${moduleId}"]`);
  await expect(activeTab(VUE)).toBeVisible();
  await panels(page, VANILLA).click();
  // Vue's tab is the one saved before the quick switch below.
  await expectLayoutSaved(userData, (nodes) => groupsIn(nodes).some((group) => group.panels.length === 2 && group.active === group.panels[1]));
  // Pick React's tab and go to another workspace at once, before the layout's own short wait to save is over.
  await panels(page, REACT).click();
  await openWorkspace(page, "satisfactory");
  await openWorkspace(page, "poe2");
  await expect(panels(page, REACT)).toBeVisible();
  await expect(activeTab(REACT)).toBeVisible();
  await page.waitForTimeout(1000);
  await expectLayoutSaved(userData, (nodes) => groupsIn(nodes).some((group) => group.panels.length === 2 && group.active === group.panels[0]));
  await app.close();
});

test("a page behind another tab that takes the focus by itself stays behind", async () => {
  const { app, page, userData } = await launch();
  await layOutColumns(page, 2);
  await openModule(page, VANILLA);
  await openModule(page, REACT);
  await openModule(page, VUE);
  await expect(groups(page)).toHaveCount(2);
  const activeTab = (moduleId: string) => page.locator(`.dv-tab.dv-active-tab [data-panel-tab][data-module-id="${moduleId}"]`);
  await panels(page, REACT).click();
  await expect(activeTab(REACT)).toBeVisible();
  const reactPicked = (nodes: Parameters<typeof groupsIn>[0]) => groupsIn(nodes).some((group) => group.panels.length === 2 && group.active === group.panels[0]);
  await expectLayoutSaved(userData, reactPicked);

  // Vue's page, behind React's tab, takes the keyboard on its own, as a page that focuses a field or a map as it loads
  // does. Only a click shows a panel; this one is not in sight, so nobody clicked it.
  const focusOnItsOwn = () =>
    app.evaluate(({ webContents }, id) => {
      // The newest page: one from before a workspace switch may still be closing.
      const pages = webContents.getAllWebContents().filter((item) => !item.isDestroyed() && item.getURL().startsWith(`tavora-module://${id}/`));
      const contents = pages[pages.length - 1]!;
      contents.focus();
    }, VUE);
  await focusOnItsOwn();
  await page.waitForTimeout(500);
  await expect(activeTab(REACT)).toBeVisible();

  // The same as the workspace opens again.
  await openWorkspace(page, "satisfactory");
  await openWorkspace(page, "poe2");
  await expect(panels(page, REACT)).toBeVisible();
  await focusOnItsOwn();
  await page.waitForTimeout(1000);
  await expect(activeTab(REACT)).toBeVisible();
  await expectLayoutSaved(userData, reactPicked);
  await app.close();
});

test("panels are moved, split and maximized from their menu, and the layout is kept", async () => {
  const { app, page, userData } = await launch();
  await openModule(page, VANILLA);
  // React opens as a second tab in the vanilla panel's group.
  await openModule(page, REACT);
  await expect(groups(page)).toHaveCount(1);
  // With one group there is nowhere to move a panel or maximize it, so those items don't show.
  await panels(page, REACT).click({ button: "right" });
  const open = page.locator('[role="menu"][data-state="open"]');
  await expect(open.getByTestId("panel-split-down")).toBeVisible();
  for (const item of ["panel-move-next", "panel-move-previous", "panel-maximize"]) await expect(open.getByTestId(item)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expectModuleText(app, VANILLA, "lifecycle", "suspended");

  // Split down puts it below, in a group of its own.
  await panelMenu(page, REACT, "panel-split-down");
  await expect(groups(page)).toHaveCount(2);
  const top = (await panels(page, VANILLA).boundingBox())!;
  const bottom = (await panels(page, REACT).boundingBox())!;
  expect(bottom.y).toBeGreaterThan(top.y + 200);
  expect(bottom.x).toBe(top.x);
  await expectModuleText(app, VANILLA, "lifecycle", "active");
  // The module sees the size of its half: 900 high, minus the 56px header, the
  // 8px margin below the dock and the 8px gap, then its 36px tab bar, 1px card borders
  // and the 6px frame below it (the default panel style, Framed).
  const height = Number(await inModule<number>(app, REACT, "innerHeight"));
  expect(Math.abs(height - ((900 - 56 - 8 - 8) / 2 - 36 - 2 - 6))).toBeLessThanOrEqual(1);

  // Maximize hides the other group and pauses its module.
  await panelMenu(page, REACT, "panel-maximize");
  await expectModuleText(app, VANILLA, "lifecycle", "suspended");
  await panelMenu(page, REACT, "panel-restore");
  await expectModuleText(app, VANILLA, "lifecycle", "active");
  await expectLayoutSaved(userData, (nodes) => groupsIn(nodes).length === 2 && !nodes.some((node) => node.kind === "group" && node.maximized));
  await app.close();

  // The arrangement comes back after a restart.
  const again = await launch(userData);
  await expect(groups(again.page)).toHaveCount(2);
  const topAgain = (await panels(again.page, VANILLA).boundingBox())!;
  const bottomAgain = (await panels(again.page, REACT).boundingBox())!;
  expect(bottomAgain.y).toBeCloseTo(bottom.y, -1);
  expect(topAgain.x).toBe(bottomAgain.x);
  await again.app.close();
});

test("a module maximizes its own panel after a key press, and it stays maximized after a restart", async () => {
  const { app, page, userData } = await launch();
  await layOutColumns(page, 2);
  await openModule(page, VANILLA);
  await openModule(page, REACT);
  await expect(groups(page)).toHaveCount(2);
  await expectModuleText(app, VANILLA, "maximized", "no");

  // Without a real click or key press the panel stays where it is.
  await inModule(app, VANILLA, `document.querySelector('[data-testid="toggle-maximized"]').click()`);
  await expectModuleText(app, VANILLA, "maximized", "PERMISSION_DENIED");
  await expectModuleText(app, REACT, "lifecycle", "active");

  await inModule(app, VANILLA, `document.querySelector('[data-testid="toggle-maximized"]').focus()`);
  await typeInModule(app, VANILLA, "\n");
  await expectModuleText(app, VANILLA, "maximized", "yes");
  await expectModuleText(app, REACT, "lifecycle", "suspended");
  await expectLayoutSaved(userData, (nodes) => groupsIn(nodes).some((group) => group.maximized));
  await app.close();

  const again = await launch(userData);
  await expectModuleText(again.app, VANILLA, "maximized", "yes");
  await expectModuleText(again.app, REACT, "lifecycle", "suspended");
  // Restore in the panel's menu tells the module too.
  await panelMenu(again.page, VANILLA, "panel-restore");
  await expectModuleText(again.app, VANILLA, "maximized", "no");
  await expectModuleText(again.app, REACT, "lifecycle", "active");
  // Maximize from the menu, then put back by the module, which needs no key press.
  await panelMenu(again.page, VANILLA, "panel-maximize");
  await expectModuleText(again.app, VANILLA, "maximized", "yes");
  await inModule(again.app, VANILLA, `document.querySelector('[data-testid="toggle-maximized"]').click()`);
  await expectModuleText(again.app, VANILLA, "maximized", "no");
  await expectModuleText(again.app, REACT, "lifecycle", "active");
  await again.app.close();
});

test("a module is removed from one workspace from its panel menu, leaving empty slots", async () => {
  const { app, page } = await launch();
  await setContentSize(app, RAIL_WIDTH + 1000, 500);
  await layOutColumns(page, 3);
  await openModule(page, VANILLA);
  await openModule(page, REACT);
  await openModule(page, VANILLA);
  await expect(page.locator("[data-testid^='empty-slot-']")).toHaveCount(0);
  const react = (await panels(page, REACT).boundingBox())!;

  // Both vanilla panels go; their columns stay as empty slots, so React keeps its place.
  await panels(page, VANILLA).first().click({ button: "right" });
  await page.locator('[role="menu"][data-state="open"] [data-testid="panel-remove-module"]').click();
  // Removing asks first, and says the module's data stays.
  await expect(page.getByTestId("confirm")).toContainText("saved stays");
  await page.getByTestId("confirm-submit").click();
  await expect(panels(page, VANILLA)).toHaveCount(0);
  await expect(page.locator("[data-testid^='empty-slot-']")).toHaveCount(2);
  await expect(groups(page)).toHaveCount(3);
  expect((await panels(page, REACT).boundingBox())!.x).toBeCloseTo(react.x, -1);
  await app.close();
});

test("a tab dragged to the edge of the dock makes a column, and the preview shows it", async () => {
  const { app, page } = await launch();
  await openModule(page, VANILLA);
  await openModule(page, REACT);
  await expect(groups(page)).toHaveCount(1);

  // Playwright's mouse does not drive HTML drag and drop in Electron, so
  // the events are sent as the browser would send them.
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  const tab = page.locator(".dv-tab", { has: panels(page, REACT) });
  const content = page.locator(".dv-content-container").first();
  const box = (await content.boundingBox())!;
  const at = { dataTransfer, clientX: box.x + box.width - 10, clientY: box.y + box.height / 2 };
  await tab.dispatchEvent("dragstart", { dataTransfer });
  // Module views are hidden during the drag, so the preview can be seen and used.
  await expect(page.locator("[data-testid^='panel-content-'] img").first()).toBeAttached();
  const preview = page.getByTestId("dock-preview");
  // The middle of the group is a tab, 30 % in from the right a new column on that side.
  const centre = { dataTransfer, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 };
  await content.dispatchEvent("dragenter", centre);
  await content.dispatchEvent("dragover", centre);
  await expect(preview).toHaveAttribute("data-target", "tab");
  await content.dispatchEvent("dragover", { ...centre, clientX: box.x + box.width * 0.8 });
  await expect(preview).toHaveAttribute("data-target", "split-right");
  await expect(page.getByTestId("dock-landing")).toContainText("New column");
  // The edge strip of the whole dock lights up at the very edge.
  await content.dispatchEvent("dragover", at);
  await expect(preview).toHaveAttribute("data-target", "edge-right");
  await expect(page.getByTestId("dock-edge-right")).toHaveAttribute("data-lit", "true");
  await content.dispatchEvent("drop", at);
  await tab.dispatchEvent("dragend", { dataTransfer });
  await expect(preview).toHaveCount(0);
  await expect(groups(page)).toHaveCount(2);
  const left = (await panels(page, VANILLA).boundingBox())!;
  const right = (await panels(page, REACT).boundingBox())!;
  expect(right.x).toBeGreaterThan(left.x + 300);
  await app.close();
});

test("a panel moves with the keyboard: Ctrl+M on its tab, arrow keys aim with the same preview, Esc puts it back, Enter drops", async () => {
  const { app, page } = await launch();
  await openModule(page, VANILLA);
  await openModule(page, REACT);
  await expect(groups(page)).toHaveCount(1);
  const tab = page.locator(".dv-tab", { has: panels(page, REACT) });
  const preview = page.getByTestId("dock-preview");
  const status = page.getByTestId("dock-move-status");

  // Lifted, aimed at its own place; module views step aside as for a drag.
  await tab.focus();
  await page.keyboard.press("Control+m");
  await expect(preview).toHaveAttribute("data-target", "tab");
  await expect(page.getByTestId("dock-same-place")).toBeVisible();
  await expect(status).toContainText("Moving");
  await expect(page.locator("[data-testid^='panel-content-'] img").first()).toBeAttached();
  // Down from its tab is a new row at the top of its group, read out; Esc leaves everything as it was.
  await page.keyboard.press("ArrowDown");
  await expect(preview).toHaveAttribute("data-target", "split-top");
  await expect(status).toContainText("New row above");
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(status).toContainText("Move canceled");
  await expect(groups(page)).toHaveCount(1);
  await expect(tab).toBeFocused();

  // Right: a new column beside its group, then the dock's right edge; Enter drops it there and the tab keeps the focus.
  await page.keyboard.press("Control+m");
  await page.keyboard.press("ArrowRight");
  await expect(preview).toHaveAttribute("data-target", "split-right");
  await page.keyboard.press("ArrowRight");
  await expect(preview).toHaveAttribute("data-target", "edge-right");
  await expect(page.getByTestId("dock-edge-right")).toHaveAttribute("data-lit", "true");
  await page.keyboard.press("Enter");
  await expect(preview).toHaveCount(0);
  await expect(groups(page)).toHaveCount(2);
  await expect(status).toContainText("moved");
  const left = (await panels(page, VANILLA).boundingBox())!;
  const right = (await panels(page, REACT).boundingBox())!;
  expect(right.x).toBeGreaterThan(left.x + 300);
  await expect(page.locator(".dv-tab", { has: panels(page, REACT) })).toBeFocused();
  await app.close();
});

test("dragging a column beside another in its row moves it there, keeping widths", async () => {
  const { app, page } = await launch();
  await setContentSize(app, RAIL_WIDTH + 1500, 800);
  await layOutColumns(page, 3);
  await openModule(page, VANILLA);
  await openModule(page, REACT);
  await openModule(page, VUE);
  await expect(page.locator("[data-testid^='empty-slot-']")).toHaveCount(0);
  const column = (id: string) => groups(page).filter({ has: panels(page, id) });
  const width = (await column(VANILLA).boundingBox())!.width;

  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  const tab = page.locator(".dv-tab", { has: panels(page, VANILLA) });
  const content = column(VUE).locator(".dv-content-container");
  const box = (await content.boundingBox())!;
  // The right 30 % of the Vue column.
  const right = { dataTransfer, clientX: box.x + box.width * 0.85, clientY: box.y + box.height / 2 };
  await tab.dispatchEvent("dragstart", { dataTransfer });
  await content.dispatchEvent("dragenter", right);
  await content.dispatchEvent("dragover", right);
  await expect(page.getByTestId("dock-preview")).toHaveAttribute("data-target", "split-right");
  // The outline is the column's own size: the groups only swap places.
  const outline = (await page.getByTestId("dock-landing").boundingBox())!;
  expect(Math.abs(outline.width - width)).toBeLessThanOrEqual(10);
  await content.dispatchEvent("drop", right);
  await tab.dispatchEvent("dragend", { dataTransfer });
  await expect(page.getByTestId("dock-preview")).toHaveCount(0);

  // Vanilla is now the last column, and every column kept its width.
  await expect(groups(page)).toHaveCount(3);
  const after = await Promise.all([REACT, VUE, VANILLA].map(async (id) => (await column(id).boundingBox())!));
  expect(after[0]!.x).toBeLessThan(after[1]!.x);
  expect(after[1]!.x).toBeLessThan(after[2]!.x);
  expect(Math.abs(after[2]!.width - width)).toBeLessThanOrEqual(10);
  await app.close();
});

test("aiming at the first tab or the last slot of a strip makes room for the ghost tab; a panel can split its own group", async () => {
  const { app, page } = await launch();
  await openModule(page, VANILLA);
  await openModule(page, REACT);
  await expect(groups(page)).toHaveCount(1);
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  const tabs = page.locator(".dv-tab");
  const dragged = tabs.nth(1);
  const content = page.locator(".dv-content-container").first();
  await dragged.dispatchEvent("dragstart", { dataTransfer });
  await expect(page.locator("[data-testid^='panel-content-'] img").first()).toBeAttached();
  const first = (await tabs.first().boundingBox())!;
  const dock = (await page.locator(".dv-dockview").boundingBox())!;
  const over = (x: number, y: number) => content.dispatchEvent("dragover", { dataTransfer, clientX: x, clientY: y });
  // The left of the first tab sits at the dock's edge, yet it is a tab slot, not the dock's edge.
  await over(dock.x + 3, first.y + first.height / 2);
  await expect(page.getByTestId("dock-preview")).toHaveAttribute("data-target", "tab");
  const ghost = (await page.getByTestId("dock-ghost-tab").boundingBox())!;
  expect(Math.abs(ghost.x - first.x)).toBeLessThanOrEqual(8);
  // The first tab has slid right, out from under the ghost.
  await expect.poll(async () => (await tabs.first().boundingBox())!.x).toBeGreaterThan(ghost.x + ghost.width - 2);
  // Over its own group's body: splitting it off is allowed, never "not enough room".
  const box = (await content.boundingBox())!;
  await over(box.x + box.width * 0.9, box.y + box.height / 2);
  await expect(page.getByTestId("dock-preview")).toHaveAttribute("data-target", "split-right");
  await expect(page.getByTestId("dock-refused")).toHaveCount(0);
  await tabs.first().dispatchEvent("dragend", { dataTransfer });
  await app.close();
});

for (const width of [1400, 820]) {
  test(`a tab dropped into another group's tab row (${width} px wide): only our ghost at the slot, every tab stays, one drag label`, async () => {
    const { app, page } = await launch();
    await page.getByTestId("layouts").click();
    await page.locator('[role="menu"][data-state="open"] [data-testid="layout-grid-2x1"]').click();
    for (const id of [NOTES, TODOS, REACT, VANILLA]) await openModule(page, id);
    await setContentSize(app, width, 900);
    // The dock settles after the window changes size; wait until the Notes group fits the new width.
    await expect.poll(async () => ((await page.locator(".dv-dockview").boundingBox())!.width)).toBeLessThan(width);
    // Notes sits alone in the left group; To-Dos, React and Vanilla are the tabs of the right one. Notes is dragged in.
    const strip = (id: string) => page.locator(".dv-groupview", { has: page.locator(`[data-module-id="${id}"]`) }).first();
    const target = strip(TODOS);
    const names = async () => target.locator(".dv-tab").evaluateAll((tabs) => tabs.map((tab) => tab.querySelector("[data-module-id]")?.getAttribute("data-module-id") ?? ""));
    const before = await names();
    expect(before.length).toBeGreaterThanOrEqual(2);
    expect(before).not.toContain(NOTES);
    const dataTransfer = await page.evaluateHandle(() => {
      const transfer = new DataTransfer();
      const original = transfer.setDragImage.bind(transfer);
      (transfer as unknown as { images: string[] }).images = [];
      transfer.setDragImage = (image: Element, x: number, y: number) => {
        (transfer as unknown as { images: string[] }).images.push((image as HTMLImageElement).src ?? "");
        original(image, x, y);
      };
      return transfer;
    });
    const source = page.locator(`[data-panel-tab][data-module-id="${NOTES}"]`).first();
    await source.dispatchEvent("dragstart", { dataTransfer });
    await expect(page.locator("[data-testid^='panel-content-'] img").first()).toBeAttached();
    // The last drag image set is an empty one: the browser draws no second copy of the tab.
    const last = await dataTransfer.evaluate((transfer) => (transfer as unknown as { images: string[] }).images.at(-1) ?? "");
    expect(last).toMatch(/^data:image\/gif/);
    const content = target.locator(".dv-content-container");
    const tabs = target.locator(".dv-tab");
    const boxes = async () => tabs.evaluateAll((all) => all.map((tab) => { const r = tab.getBoundingClientRect(); return { x: r.x, right: r.right, y: r.y }; }));
    const row = await boxes();
    const seenBefore = await seenTabs(target);
    // A row that overflows scrolls: the slots to aim at are those of the tabs in sight.
    const group = (await target.boundingBox())!;
    const shown = row.filter((box) => box.x >= group.x - 1 && box.right <= group.x + group.width + 1);
    expect(shown.length).toBeGreaterThanOrEqual(1);
    const slots: [string, number][] = [
      ["first", shown[0]!.x + 3],
      ...(shown.length > 1 ? ([["middle", shown[1]!.x + 3]] as [string, number][]) : []),
      ["last", shown.at(-1)!.right - 3],
    ];
    for (const [name, x] of slots) {
      await content.dispatchEvent("dragover", { dataTransfer, clientX: x, clientY: row[0]!.y + 16 });
      await expect(page.getByTestId("dock-preview")).toHaveAttribute("data-target", "tab");
      // Nothing but our one ghost marks the slot: no dockview drop indicator anywhere.
      await expect(page.getByTestId("dock-ghost-tab"), `${name}: one ghost`).toHaveCount(1);
      await expect(page.locator("[class*='dv-drop-target']:visible")).toHaveCount(0);
      // Every tab is still there, in order, and none is pushed past the end of the tab row.
      // Nothing may happen here, so there is no state to wait for: give a wrong move time to show.
      await tabsSettled(target);
      expect(await names(), name).toEqual(before);
      // The tabs may slide into the empty header, up to the group's buttons.
      const edge = await target.locator(".dv-right-actions-container").evaluate((el) => el.getBoundingClientRect().left);
      for (const box of await boxes()) expect(box.right, `${name}: a tab is pushed out of the row`).toBeLessThanOrEqual(Math.max(edge, row.at(-1)!.right) + 1);
      // Nothing that could be seen before is clipped away or covered now.
      const seenNow = await seenTabs(target);
      for (const id of seenBefore) expect(seenNow, `${name}: a tab is clipped or covered`).toContain(id);
      // The ghost is not drawn on top of a tab.
      const ghost = (await page.getByTestId("dock-ghost-tab").boundingBox())!;
      for (const box of await boxes()) {
        const overlap = Math.min(ghost.x + ghost.width, box.right) - Math.max(ghost.x, box.x);
        expect(overlap, `${name}: the ghost covers a tab`).toBeLessThanOrEqual(6);
      }
    }
    await source.dispatchEvent("dragend", { dataTransfer });
    await expect(page.getByTestId("dock-preview")).toHaveCount(0);
    await app.close();
  });
}

test("a tab row with empty space shows the dashed ghost tab, not the bar, also within its own group", async () => {
  const { app, page } = await launch();
  await page.getByTestId("layouts").click();
  await page.locator('[role="menu"][data-state="open"] [data-testid="layout-grid-2x1"]').click();
  for (const id of [NOTES, TODOS, REACT]) await openModule(page, id);
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  const group = (id: string) => page.locator(".dv-groupview", { has: page.locator(`[data-module-id="${id}"]`) }).first();
  const target = group(TODOS);
  const tabs = target.locator(".dv-tab");
  const empty = async () => {
    const box = (await target.boundingBox())!;
    const last = (await tabs.last().boundingBox())!;
    const actions = (await target.locator(".dv-right-actions-container").boundingBox())!;
    return { room: actions.x - (last.x + last.width), y: last.y + 16, x: last.x + last.width + 4, group: box };
  };
  // From another group: the ghost tab is at the end, the same width as the dragged tab or a little narrower.
  expect((await empty()).room).toBeGreaterThan(130);
  const source = page.locator(`[data-panel-tab][data-module-id="${NOTES}"]`).first();
  await source.dispatchEvent("dragstart", { dataTransfer });
  await expect(page.locator("[data-testid^='panel-content-'] img").first()).toBeAttached();
  const content = target.locator(".dv-content-container");
  let at = await empty();
  await content.dispatchEvent("dragover", { dataTransfer, clientX: at.x, clientY: at.y });
  await expect(page.getByTestId("dock-preview")).toHaveAttribute("data-target", "tab");
  const ghost = page.getByTestId("dock-ghost-tab");
  await expect(ghost).toHaveCount(1);
  expect((await ghost.boundingBox())!.width).toBeGreaterThan(60);
  await expect(ghost).toContainText(/\S/);
  // The first and the second slot open a gap too, and no tab is clipped away or covered.
  const seenBefore = await seenTabs(target);
  expect(seenBefore).toHaveLength(2);
  const first = (await tabs.first().boundingBox())!;
  const second = (await tabs.nth(1).boundingBox())!;
  for (const x of [first.x + 3, second.x + 3]) {
    await content.dispatchEvent("dragover", { dataTransfer, clientX: x, clientY: first.y + 16 });
    await expect(ghost).toContainText(/\S/);
    await tabsSettled(target);
    expect(await seenTabs(target)).toEqual(seenBefore);
  }
  await source.dispatchEvent("dragend", { dataTransfer });
  await expect(page.getByTestId("dock-preview")).toHaveCount(0);

  // Within its own group: the last tab of two dragged to the first slot, with room to spare.
  const own = tabs.last();
  await own.dispatchEvent("dragstart", { dataTransfer });
  await expect(page.locator("[data-testid^='panel-content-'] img").first()).toBeAttached();
  const row = (await tabs.first().boundingBox())!;
  await content.dispatchEvent("dragover", { dataTransfer, clientX: row.x + 3, clientY: row.y + 16 });
  await expect(page.getByTestId("dock-preview")).toHaveAttribute("data-target", "tab");
  await expect(ghost).toHaveCount(1);
  await expect(ghost).toContainText(/\S/);
  await own.dispatchEvent("dragend", { dataTransfer });
  await app.close();
});

test("a group with one tab and a long empty header shows the dashed ghost tab after it", async () => {
  const { app, page } = await launch();
  await page.getByTestId("layouts").click();
  await page.locator('[role="menu"][data-state="open"] [data-testid="layout-grid-2x1"]').click();
  for (const id of [NOTES, TODOS]) await openModule(page, id);
  const target = page.locator(".dv-groupview", { has: page.locator(`[data-module-id="${TODOS}"]`) }).first();
  await expect(target.locator(".dv-tab")).toHaveCount(1);
  // A tab is wider while its panel says "Loading": measure once the panel is ready and the tab has settled. Two reads that agree
  // alone are not enough: both can still catch the loading tab, which then gets narrower under the ghost.
  await expect(target.locator(`[data-panel-tab][data-module-id="${TODOS}"]`)).toHaveAttribute("data-status", "ready", { timeout: 15_000 });
  let tab = (await target.locator(".dv-tab").boundingBox())!;
  await expect
    .poll(async () => {
      const now = (await target.locator(".dv-tab").boundingBox())!;
      const settled = now.width === tab.width;
      tab = now;
      return settled;
    })
    .toBe(true);
  const actions = (await target.locator(".dv-right-actions-container").boundingBox())!;
  expect(actions.x - (tab.x + tab.width)).toBeGreaterThan(200);
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  const source = page.locator(`[data-panel-tab][data-module-id="${NOTES}"]`).first();
  await source.dispatchEvent("dragstart", { dataTransfer });
  await expect(page.locator("[data-testid^='panel-content-'] img").first()).toBeAttached();
  const content = target.locator(".dv-content-container");
  // Over the empty header, and over the tab's right half: both end up as the last slot.
  for (const x of [tab.x + tab.width + 60, tab.x + tab.width - 10]) {
    await content.dispatchEvent("dragover", { dataTransfer, clientX: x, clientY: tab.y + 16 });
    await expect(page.getByTestId("dock-preview")).toHaveAttribute("data-target", "tab");
    const ghost = page.getByTestId("dock-ghost-tab");
    await expect(ghost).toContainText(/\S/);
    const box = (await ghost.boundingBox())!;
    expect(box.width).toBeGreaterThan(80);
    expect(box.x).toBeGreaterThanOrEqual(tab.x + tab.width - 1);
    expect(box.x + box.width).toBeLessThanOrEqual(actions.x + 1);
  }
  // The first slot: the one tab slides right into the empty header and stays in sight.
  const seen = await seenTabs(target);
  await content.dispatchEvent("dragover", { dataTransfer, clientX: tab.x + 3, clientY: tab.y + 16 });
  await expect(page.getByTestId("dock-ghost-tab")).toContainText(/\S/);
  await tabsSettled(target);
  expect(await seenTabs(target)).toEqual(seen);
  expect((await target.locator(".dv-tab").boundingBox())!.x).toBeGreaterThan(tab.x + 60);
  await source.dispatchEvent("dragend", { dataTransfer });
  await app.close();
});

test("dragging a tab within its own group keeps the move cursor, and says Same place where nothing would change", async () => {
  const { app, page } = await launch();
  await page.getByTestId("layouts").click();
  await page.locator('[role="menu"][data-state="open"] [data-testid="layout-grid-2x1"]').click();
  for (const id of [NOTES, TODOS, REACT]) await openModule(page, id);
  const target = page.locator(".dv-groupview", { has: page.locator(`[data-module-id="${TODOS}"]`) }).first();
  const tabs = target.locator(".dv-tab");
  await expect(tabs).toHaveCount(2);
  const dataTransfer = await page.evaluateHandle(() => {
    // A DataTransfer made by hand ignores dropEffect, so what the page sets is recorded instead.
    const transfer = new DataTransfer();
    let effect = "none";
    Object.defineProperty(transfer, "dropEffect", { get: () => effect, set: (value: string) => (effect = value) });
    return transfer;
  });
  const effect = () => dataTransfer.evaluate((transfer) => transfer.dropEffect);
  const own = tabs.last();
  await own.dispatchEvent("dragstart", { dataTransfer });
  await expect(page.locator("[data-testid^='panel-content-'] img").first()).toBeAttached();
  const content = target.locator(".dv-content-container");
  const row = (await tabs.first().boundingBox())!;
  const group = (await target.boundingBox())!;
  // Its own place (the end of its tab row): nothing would change, yet it is not a refused place.
  await content.dispatchEvent("dragover", { dataTransfer, clientX: group.x + group.width - 120, clientY: row.y + 16 });
  await expect(page.getByTestId("dock-same-place")).toContainText("Same place");
  await expect(page.getByTestId("dock-refused")).toHaveCount(0);
  expect(await effect()).toBe("move");
  // Another slot and a split of its own group are valid places.
  await content.dispatchEvent("dragover", { dataTransfer, clientX: row.x + 3, clientY: row.y + 16 });
  await expect(page.getByTestId("dock-same-place")).toHaveCount(0);
  expect(await effect()).toBe("move");
  await content.dispatchEvent("dragover", { dataTransfer, clientX: group.x + group.width * 0.9, clientY: group.y + group.height / 2 });
  await expect(page.getByTestId("dock-preview")).toHaveAttribute("data-target", "split-right");
  expect(await effect()).toBe("move");
  await own.dispatchEvent("dragend", { dataTransfer });
  await app.close();
});

test("module views are replaced by still images while a menu is open", async () => {
  const { app, page } = await launch();
  await openModule(page, VANILLA);
  await expectModuleText(app, VANILLA, "status", "Connected");
  // A page is only shown once it has settled; before that there is nothing to replace with an image.
  await waitForShown(app, VANILLA);
  const image = page.locator("[data-testid^='panel-content-'] img");
  await expect(image).toHaveCount(0);
  await page.getByTestId("layouts").click();
  await expect(image).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(image).toHaveCount(0);
  await app.close();
});

test("named layouts are saved, applied, renamed and deleted", async () => {
  const { app, page, userData } = await launch();
  await layOutColumns(page, 2);
  await openModule(page, VANILLA);
  await openModule(page, REACT);
  // Both panels are in the workspace before it is saved, or the layout would miss one.
  await expect(panels(page, VANILLA)).toHaveCount(1);
  await expect(panels(page, REACT)).toHaveCount(1);
  await expectModuleText(app, VANILLA, "status", "Connected");
  await inModule(app, VANILLA, `document.querySelector('[data-testid="increment"]').click()`);
  await expectModuleText(app, VANILLA, "count", "1");
  const vanillaId = await panels(page, VANILLA).getAttribute("data-testid");

  await page.getByTestId("layouts").click();
  await page.locator('[role="menu"][data-state="open"] [data-testid="layout-save"]').click();
  await answerPrompt(page, "Builds");

  // Change the workspace: React goes, Vue comes.
  await panels(page, REACT).getByTestId("close").click();
  await openModule(page, VUE);
  await expect(panels(page, VUE)).toHaveCount(1);

  await layoutMenu(page, "Builds", "layout-apply");
  await expect(panels(page, VUE)).toHaveCount(0);
  await expect(panels(page, REACT)).toHaveCount(1);
  await expect(groups(page)).toHaveCount(2);
  // The vanilla panel was kept as it was; module data is never touched.
  expect(await panels(page, VANILLA).getAttribute("data-testid")).toBe(vanillaId);
  await expectModuleText(app, VANILLA, "count", "1");

  await layoutMenu(page, "Builds", "layout-rename");
  await answerPrompt(page, "Mapping");
  await app.close();

  const again = await launch(userData);
  // Deleted at once, with Undo on a toast instead of a question (undo.spec.ts covers the Undo).
  await layoutMenu(again.page, "Mapping", "layout-delete");
  await expect(hostToast(again.page, "undo-toast")).toContainText("Layout deleted");
  await again.page.getByTestId("layouts").click();
  await expect(again.page.locator('[role="menu"][data-state="open"]').getByText("Mapping")).toHaveCount(0);
  await again.page.keyboard.press("Escape");
  // Deleting a layout leaves the open panels alone.
  await expect(panels(again.page)).toHaveCount(2);
  await again.app.close();
});

test("a template lays out empty slots that modules fill, and is kept", async () => {
  const { app, page, userData } = await launch();
  const slots = page.locator("[data-testid^='empty-slot-']");
  await page.getByTestId("layouts").click();
  await page.locator('[role="menu"][data-state="open"] [data-testid="layout-grid-3x1"]').click();
  await expect(groups(page)).toHaveCount(3);
  await expect(slots).toHaveCount(3);
  await expect(page.getByTestId("empty-workspace")).toHaveCount(0);

  // A slot's own button fills that slot.
  await slots.nth(1).getByTestId("slot-add-module").click();
  await page.getByTestId("module-category-all").click();
  await page.getByTestId(`open-${VANILLA}`).click();
  await expect(groups(page).nth(1).locator(`[data-panel-tab][data-module-id="${VANILLA}"]`)).toHaveCount(1);
  await expect(slots).toHaveCount(2);
  // Add module in the toolbar fills the next empty slot instead of splitting.
  await openModule(page, REACT);
  await expect(groups(page)).toHaveCount(3);
  await expect(slots).toHaveCount(1);
  await expectModuleText(app, VANILLA, "status", "Connected");

  await slots.first().getByTestId("slot-remove").click();
  await expect(slots).toHaveCount(0);
  await expect(groups(page)).toHaveCount(2);
  await expectLayoutSaved(userData, (nodes) => groupsIn(nodes).length === 2);
  await app.close();

  // Applying a template to open panels fills its first slots with them, and empty slots are kept.
  const again = await launch(userData);
  await expect(groups(again.page)).toHaveCount(2);
  await again.page.getByTestId("layouts").click();
  await again.page.locator('[role="menu"][data-state="open"] [data-testid="layout-grid-2x2"]').click();
  await expect(groups(again.page)).toHaveCount(4);
  await expect(panels(again.page)).toHaveCount(2);
  await expect(again.page.locator("[data-testid^='empty-slot-']")).toHaveCount(2);
  await expectLayoutSaved(userData, (nodes) => groupsIn(nodes).length === 4);
  await again.app.close();

  const third = await launch(userData);
  await expect(groups(third.page)).toHaveCount(4);
  await expect(third.page.locator("[data-testid^='empty-slot-']")).toHaveCount(2);
  await third.app.close();
});

test("the templates submenu opens level with its entry and stays open on the way to it", async () => {
  const { app, page } = await launch();
  await page.getByTestId("layouts").click();
  const entry = page.getByTestId("layout-templates");
  await entry.hover();
  const target = page.getByTestId("layout-template-two-bottom");
  await expect(target).toBeVisible();
  const from = (await entry.boundingBox())!;
  const submenu = (await page.locator('[role="group"][aria-label="Templates"]').boundingBox())!;
  expect(Math.abs(submenu.y - from.y)).toBeLessThanOrEqual(2);

  // An unhurried diagonal move from the entry to the farthest template, across the grid picker below the
  // entry, keeps the submenu open.
  const to = (await target.boundingBox())!;
  const start = { x: from.x + from.width * 0.8, y: from.y + from.height / 2 };
  const end = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
  await page.mouse.move(start.x, start.y);
  for (let step = 1; step <= 20; step++) {
    await page.mouse.move(start.x + ((end.x - start.x) * step) / 20, start.y + ((end.y - start.y) * step) / 20);
    // The pace is what is tested: an unhurried move must not close the submenu on the way.
    await page.waitForTimeout(50);
  }
  await expect(target).toBeVisible();
  await target.click();
  await expect(groups(page)).toHaveCount(3);
  await expect(page.locator("[data-testid^='empty-slot-']")).toHaveCount(3);
  await app.close();
});

test("focusing a panel's page makes its group the active one, and the page keeps the focus", async () => {
  const { app, page } = await launch();
  await layOutColumns(page, 2);
  await openModule(page, VANILLA);
  await openModule(page, VUE);
  await waitForShown(app, VANILLA);
  await waitForShown(app, VUE);
  await groups(page).first().locator(".dv-tab").first().click();
  await expect(groups(page).first()).toHaveClass(/dv-active-group/);

  // The page is a native view, so this stands in for a click into it.
  const focused = () =>
    app.evaluate(({ BrowserWindow, WebContentsView }, id) => {
      const view = BrowserWindow.getAllWindows()[0]!.contentView.children.find(
        (child): child is Electron.WebContentsView => child instanceof WebContentsView && child.webContents.getURL().startsWith(`tavora-module://${id}/`),
      )!;
      view.webContents.focus();
      return view.webContents.isFocused();
    }, VUE);
  await focused();
  await expect(groups(page).nth(1)).toHaveClass(/dv-active-group/);
  await expect(groups(page).first()).not.toHaveClass(/dv-active-group/);
  await expect
    .poll(() =>
      app.evaluate(({ BrowserWindow, WebContentsView }, id) =>
        BrowserWindow.getAllWindows()[0]!.contentView.children.some(
          (child) => child instanceof WebContentsView && child.webContents.getURL().startsWith(`tavora-module://${id}/`) && child.webContents.isFocused(),
        ), VUE),
    )
    .toBe(true);
  await app.close();
});
