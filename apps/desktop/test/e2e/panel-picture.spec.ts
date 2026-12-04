// While a menu or hint lies over a panel, a still picture of it stands in its slot (main/panel-views.ts freeze). With
// display scaling the slot has fractions; the panel's view sits on whole pixels rounded inwards (clampRect), and Chromium
// puts that edge on the nearest screen pixel. The picture has to land on the same screen pixels, or the panel's content
// jumps a pixel as the picture comes (hovering a tab shows its hint over the panel) and back as it goes.
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { launch, panels, waitForShown } from "./harness";

const MODULE = "local.example.vanilla-module";

/** The module's view: where it is, whether it shows, and what it draws (a PNG) while it does. */
function view(app: ElectronApplication) {
  return app.evaluate(async ({ BrowserWindow, WebContentsView }, id) => {
    const host = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("/index.html"))!;
    const found = host.contentView.children.find((item) => item instanceof WebContentsView && item.webContents.getURL().startsWith(`tavora-module://${id}/`)) as Electron.WebContentsView;
    const visible = found.getVisible();
    return { bounds: found.getBounds(), visible, png: visible ? (await found.webContents.capturePage()).toPNG().toString("base64") : null };
  }, MODULE);
}

/** What Tavora's own page draws (the picture stands in it while the view is hidden). */
function hostPage(app: ElectronApplication) {
  return app.evaluate(async ({ BrowserWindow }) => {
    const host = BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("/index.html"))!;
    return (await host.webContents.capturePage()).toPNG().toString("base64");
  });
}

/**
 * How far, in screen pixels, the picture in the host page lies from the live page: the offset (within 3 pixels each way)
 * at which the two match best.
 */
function offset(page: Page, live: string, host: string, bounds: { x: number; y: number; width: number; height: number }) {
  return page.evaluate(
    async ({ live, host, bounds }) => {
      const pixels = async (png: string) => {
        const image = await createImageBitmap(new Blob([Uint8Array.from(atob(png), (char) => char.charCodeAt(0))], { type: "image/png" }));
        const canvas = new OffscreenCanvas(image.width, image.height);
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        return { width: image.width, data: context.getImageData(0, 0, image.width, image.height).data };
      };
      const [a, b] = [await pixels(live), await pixels(host)];
      // The view's corner on the screen: its whole-pixel edge, rounded to the nearest screen pixel.
      const left = Math.round(bounds.x * devicePixelRatio), top = Math.round(bounds.y * devicePixelRatio);
      const width = Math.floor(bounds.width * devicePixelRatio), height = Math.floor(bounds.height * devicePixelRatio);
      let best = { dx: 0, dy: 0, error: Infinity };
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++) {
          let error = 0;
          for (let y = 10; y < height - 10; y += 2)
            for (let x = 10; x < width - 10; x += 2) {
              const i = (y * a.width + x) * 4, j = ((top + y + dy) * b.width + left + x + dx) * 4;
              error += Math.abs(a.data[i]! - b.data[j]!) + Math.abs(a.data[i + 1]! - b.data[j + 1]!) + Math.abs(a.data[i + 2]! - b.data[j + 2]!);
            }
          if (error < best.error) best = { dx, dy, error };
        }
      return { dx: best.dx, dy: best.dy };
    },
    { live, host, bounds },
  );
}

test("a panel's picture lands on the screen pixels its view drew on, also with display scaling", async () => {
  // 150 %: the dock's slots land on thirds of a pixel, and the view's whole-pixel edge on half a screen pixel.
  const { app, page } = await launch(undefined, [], { args: ["--force-device-scale-factor=1.5"] });
  try {
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-category-all").click();
    await page.getByTestId(`open-${MODULE}`).click();
    await expect(page.getByTestId("add-module-dialog")).toHaveCount(0);
    await waitForShown(app, MODULE);
    await page.waitForTimeout(500);
    const before = await view(app);
    const slot = await page.locator("[data-testid^='panel-content-']").evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect);
    // The case this is about: a slot on a fraction, its view rounded inwards, its edge between two screen pixels.
    expect(slot.left % 1).not.toBe(0);
    expect(before.bounds.x).toBe(Math.ceil(slot.left));
    expect((before.bounds.x * 1.5) % 1).not.toBe(0);

    // The tab's hint lies over the panel: its picture takes its place.
    const tab = (await panels(page, MODULE).boundingBox())!;
    await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2);
    await expect(page.locator("[role=tooltip]")).toBeVisible();
    await expect.poll(async () => (await view(app)).visible).toBe(false);
    const picture = page.locator("[data-testid^='panel-content-'] img");
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await page.waitForTimeout(200);
    expect(await offset(page, before.png!, await hostPage(app), before.bounds)).toEqual({ dx: 0, dy: 0 });
  } finally {
    await app.close();
  }
});
