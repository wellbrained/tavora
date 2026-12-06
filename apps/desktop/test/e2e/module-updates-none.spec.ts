// Check for updates with no community module installed: its button says up to date, and no toast comes.
import { expect, test } from "@playwright/test";
import { hostToast, launch } from "./harness";

test("checking for updates without community modules says up to date on the button", async () => {
  // Nothing listens here; with no community module the check never needs the catalog.
  const { app, page } = await launch(undefined, [], { env: { TAVORA_API_URL: "http://127.0.0.1:9" } });
  try {
    await page.getByTestId("rail-settings").click();
    await page.getByTestId("settings-nav-modules").click();
    const button = page.getByTestId("check-module-updates");
    await button.click();
    await expect(button).toHaveAttribute("data-status", "current");
    await expect(button).toHaveText("Up to date");
    await expect(hostToast(page)).toHaveCount(0);
  } finally {
    await app.close();
  }
});
