// While a menu or hint lies over a panel, a still picture of it stands in its slot (main/panel-views.ts freeze). With
// display scaling the slot has fractions, and the panel's view sits on whole pixels rounded inwards (clampRect): the
// picture has to sit there too, or the panel's content jumps a pixel left and up as the picture comes and back as it goes.
import { expect, test } from "@playwright/test";
import { launch, panels, waitForShown } from "./harness";

const MODULE = "local.example.vanilla-module";

test("a panel's picture sits exactly where its view was, also with display scaling", async () => {
  // 150 %: the dock's slots land on thirds of a pixel.
  const { app, page } = await launch(undefined, [], { args: ["--force-device-scale-factor=1.5"] });
  await page.getByTestId("add-module").click();
  await page.getByTestId("module-category-all").click();
  await page.getByTestId(`open-${MODULE}`).click();
  await expect(page.getByTestId("add-module-dialog")).toHaveCount(0);
  await waitForShown(app, MODULE);

  const viewBounds = () =>
    app.evaluate(({ BrowserWindow, WebContentsView }, id) => {
      const host = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("/index.html"))!;
      const view = host.contentView.children.find((item) => item instanceof WebContentsView && item.webContents.getURL().startsWith(`tavora-module://${id}/`)) as Electron.WebContentsView;
      return { ...view.getBounds(), visible: view.getVisible() };
    }, MODULE);
  const view = await viewBounds();
  const slot = await page.locator("[data-testid^='panel-content-']").evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect);
  // The case this is about: a slot on a fraction, its view rounded inwards.
  expect(slot.left % 1).not.toBe(0);
  expect(view.x).toBe(Math.ceil(slot.left));

  // The tab's hint lies over the panel: its picture takes its place.
  const tab = (await panels(page, MODULE).boundingBox())!;
  await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2);
  await expect(page.locator("[role=tooltip]")).toBeVisible();
  await expect.poll(async () => (await viewBounds()).visible).toBe(false);
  const picture = page.locator("[data-testid^='panel-content-'] img");
  await expect(picture).toBeVisible();
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
    .toBe(true);
  const box = await picture.evaluate((img) => img.getBoundingClientRect().toJSON() as DOMRect);
  // Within the page's layout precision (1/64 px), well under one of the screen's pixels.
  for (const [side, at, want] of [["left", box.left, view.x], ["top", box.top, view.y], ["width", box.width, view.width], ["height", box.height, view.height]] as const)
    expect(Math.abs(at - want), `${side}: picture ${at}, view ${want}`).toBeLessThan(0.05);
  await app.close();
});
