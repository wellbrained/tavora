// Import from Steam (Settings > Workspaces): the service names why a lookup failed with a reason code, and the app
// words it in the user's language. The wording of every code in both languages is a unit test (steam-import.test.ts);
// this one checks that the app's language reaches the import, in German (steam-import.spec.ts sees the English).
// The service here is a pretend one.
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";
import { launch } from "./harness";

test("the Steam import says why it failed in the app's language", async () => {
  let answer: { status: number; body: unknown } = { status: 404, body: { error: "Steam has no profile with that name.", reason: "no-such-profile" } };
  const server = createServer((request, response) => {
    request.resume();
    response.writeHead(answer.status, { "content-type": "application/json" });
    response.end(JSON.stringify(answer.body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const { app, page } = await launch(undefined, [], { locale: "de", env: { TAVORA_API_URL: url } });
  const lookUp = async () => {
    await page.getByTestId("steam-profile").fill("https://steamcommunity.com/id/someone");
    await page.getByTestId("steam-lookup").click();
  };
  try {
    await page.getByTestId("rail-settings").click();
    await page.getByTestId("settings-nav-games").click();
    await page.getByTestId("open-steam-import-settings").click();
    const error = page.getByTestId("steam-import-error");

    await lookUp();
    await expect(error).toHaveText("Steam findet dieses Profil nicht. Prüf den Link und versuch es noch mal.");

    // A reason this app does not know yet: the general line, never the service's English.
    answer = { status: 502, body: { error: "Something new went wrong.", reason: "made-up-later" } };
    await lookUp();
    await expect(error).toHaveText("Der Steam-Import klappt gerade nicht. Versuch es gleich noch mal.");
  } finally {
    await app.close();
    server.close();
  }
});
