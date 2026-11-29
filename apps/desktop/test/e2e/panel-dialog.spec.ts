// A panel's dialog: centred over the workspace area, and the welcome a panel just added may open on its own (the Add
// click carries over), which a click beside it doesn't close.

import path from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { desktopDir, expectModuleText, inModule, launch, panels, gesture } from "./harness";

const PROBES = path.join(desktopDir, "test/dialog-fixtures");
const PROBE = "local.test.welcome-probe";

type Answer = { ok: boolean; error?: { code: string } };
const openDialog = (app: ElectronApplication) => inModule<Answer>(app, PROBE, `window.probe.call("panel.setDialog", { open: true, width: 480, height: 320 })`);

/** Adds one panel of the probe from the module library, which stays open for the next one. */
async function addProbe(page: Page) {
  await page.getByTestId("add-module").click();
  await page.getByTestId("module-category-all").click();
  await page.getByTestId(`panel-menu-toggle-${PROBE}`).click();
  await page.getByTestId(`open-${PROBE}-welcome`).click();
}

/** A click on the dimmed rail, beside the dialog. */
async function clickBeside(page: Page) {
  await page.mouse.click(30, 450);
}

test("a panel just added opens its welcome over the workspace, and a click beside it doesn't close it", async () => {
  const { app, page, userData } = await launch(undefined, [PROBES]);
  try {
    await addProbe(page);
    await expectModuleText(app, PROBE, "probe-auto", "opened");
    const frame = page.getByTestId("panel-dialog");
    await expect(frame).toBeVisible();
    await expect(frame).not.toHaveAttribute("data-closes-on-click-beside");
    // The welcome is the next step after Add: the library steps aside.
    await expect(page.getByTestId("add-module-dialog")).toHaveCount(0);

    // Centred across the workspace area, hanging from the top edge a usual (960 × 680) dialog has, and inside the area: the rail and the header stay in sight around it.
    const area = (await page.locator("[data-workspace-area]").boundingBox())!;
    const usualTop = area.y + (area.height - Math.min(680 + 49, area.height - 32)) / 2;
    await expect.poll(async () => {
      const box = (await frame.boundingBox())!;
      return Math.abs(box.x + box.width / 2 - (area.x + area.width / 2)) < 2 && Math.abs(box.y - usualTop) < 2;
    }).toBe(true);
    const box = (await frame.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(area.x);
    expect(box.y).toBeGreaterThanOrEqual(area.y);
    expect(box.x + box.width).toBeLessThanOrEqual(area.x + area.width);
    expect(box.y + box.height).toBeLessThanOrEqual(area.y + area.height);

    await clickBeside(page);
    // Nothing may happen, so there is no state to wait for: give a wrong close time to show.
    await page.waitForTimeout(300);
    await expect(frame).toBeVisible();

    await page.getByTestId("panel-dialog-close").click();
    await expect(frame).toHaveCount(0);

    // Once only: without a press the next one is refused.
    expect((await openDialog(app)).error?.code).toBe("PERMISSION_DENIED");
    await expect(frame).toHaveCount(0);

    // Opened by a press, a click beside it closes it as before.
    await gesture(app, PROBE);
    expect((await openDialog(app)).ok).toBe(true);
    await expect(frame).toBeVisible();
    await expect(frame).toHaveAttribute("data-closes-on-click-beside", "");
    await clickBeside(page);
    await expect(frame).toHaveCount(0);
  } finally {
    await app.close();
  }

  // Restored after a restart, the panel gets no welcome.
  const again = await launch(userData, [PROBES]);
  try {
    await expectModuleText(again.app, PROBE, "probe-launch", "restore");
    await expectModuleText(again.app, PROBE, "probe-status", "ready");
    await expect(again.page.getByTestId("panel-dialog")).toHaveCount(0);
    expect((await openDialog(again.app)).error?.code).toBe("PERMISSION_DENIED");
  } finally {
    await again.app.close();
  }
});

test("a panel can name its dialog, and the next dialog starts with the module's name again", async () => {
  const { app, page } = await launch(undefined, [PROBES]);
  try {
    await addProbe(page);
    await expectModuleText(app, PROBE, "probe-auto", "opened");
    const title = page.getByTestId("panel-dialog").getByRole("heading");
    const moduleName = (await title.textContent())!;
    const setTitle = (value: string) => inModule<Answer>(app, PROBE, `window.probe.call("panel.setDialogTitle", { title: ${value} })`);

    expect((await setTitle('"Countdown"')).ok).toBe(true);
    await expect(title).toHaveText("Countdown");
    expect((await setTitle("null")).ok).toBe(true);
    await expect(title).toHaveText(moduleName);
    expect((await setTitle('""')).error?.code).toBe("INVALID_PARAMS");

    await setTitle('"Boss"');
    await expect(title).toHaveText("Boss");
    await page.getByTestId("panel-dialog-close").click();
    await expect(page.getByTestId("panel-dialog")).toHaveCount(0);
    // Nothing happens while there is no dialog, and the next one starts with the module's name.
    expect((await setTitle('"Late"')).ok).toBe(true);
    await gesture(app, PROBE);
    expect((await openDialog(app)).ok).toBe(true);
    await expect(page.getByTestId("panel-dialog").getByRole("heading")).toHaveText(moduleName);
  } finally {
    await app.close();
  }
});

test("opening several panels from the dialog puts the panel back in its slot first", async () => {
  const { app, page } = await launch(undefined, [PROBES]);
  try {
    await addProbe(page);
    await expectModuleText(app, PROBE, "probe-auto", "opened");
    await expect(page.getByTestId("panel-dialog")).toBeVisible();

    await gesture(app, PROBE);
    const answer = await inModule<{ ok: boolean; result?: Record<string, string> }>(app, PROBE, `window.probe.call("panels.openMany", { types: ["welcome", "other"] })`);
    expect(answer.result).toEqual({ welcome: "shown", other: "opened" });
    await expect(page.getByTestId("panel-dialog")).toHaveCount(0);
    await expect(panels(page, PROBE)).toHaveCount(2);
  } finally {
    await app.close();
  }
});

test("Add all gives one welcome, from the last panel only, the one in front", async () => {
  const { app, page } = await launch(undefined, [PROBES]);
  try {
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-category-all").click();
    await page.getByTestId(`open-all-${PROBE}`).click();
    await expectModuleText(app, PROBE, "probe-auto", "PERMISSION_DENIED", 0);
    await expectModuleText(app, PROBE, "probe-auto", "opened", 1);
    await expect(page.getByTestId("panel-dialog")).toHaveCount(1);
    await expect(panels(page, PROBE)).toHaveCount(2);
  } finally {
    await app.close();
  }
});

test("the picture behind a dialog shows the panel as it was, not the page the dialog switched it to", async () => {
  const { app, page } = await launch(undefined, [PROBES]);
  try {
    await addProbe(page);
    await expectModuleText(app, PROBE, "probe-auto", "opened");
    await page.getByTestId("panel-dialog-close").click();
    await expect(page.getByTestId("panel-dialog")).toHaveCount(0);
    // The page is green until its module is told a dialog is open, then red, and green again once it closes (probe.js).
    await expectModuleText(app, PROBE, "probe-status", "ready");
    await expect.poll(() => inModule<string>(app, PROBE, "document.body.style.background")).toBe("rgb(0, 200, 0)");
    // The picture behind the dialog is taken from what is drawn, so wait until a capture of the panel shows the green page.
    await expect
      .poll(() =>
        app.evaluate(async ({ webContents }, moduleId) => {
          const target = webContents.getAllWebContents().find((contents) => contents.getURL().startsWith(`tavora-module://${moduleId}/`));
          if (!target) return false;
          const shot = await target.capturePage();
          const bitmap = shot.toBitmap();
          // BGRA: count the pixels of the page's green (the red page has none).
          let green = 0;
          for (let i = 0; i < bitmap.length; i += 4) if (bitmap[i + 1]! > 150 && bitmap[i + 2]! < 60) green++;
          return green > 1000;
        }, PROBE),
      )
      .toBe(true);

    await gesture(app, PROBE);
    expect((await openDialog(app)).ok).toBe(true);
    await expect(page.getByTestId("panel-dialog")).toBeVisible();
    const still = page.locator('img[elementtiming^="frozen:"]');
    await expect(still).toHaveCount(1);
    await page.screenshot({ path: process.env.DIALOG_STILL_SHOT ?? test.info().outputPath("dialog-still.png") });
    const [red, green] = await still.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const context = canvas.getContext("2d")!;
      context.drawImage(img, 0, 0);
      const [r = 0, g = 0] = context.getImageData(Math.floor(canvas.width / 2), 20, 1, 1).data;
      return [r, g];
    });
    expect(green).toBeGreaterThan(red);
  } finally {
    await app.close();
  }
});
