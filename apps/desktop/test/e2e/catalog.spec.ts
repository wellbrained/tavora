// The Browse tab of the module library: modules from Tavora's catalog, fetched and checked by the
// main process from a fake catalog server. A listed zip installs only when it is the zip the listing
// names and is signed by the listed publisher key (catalog threat model, C1); listing text is plain
// text (C10) and "by <name>" is only the service's developer name (C13). A report names only the
// module, its key and its zip (C12).
import { createHash, generateKeyPairSync, type KeyObject } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { fingerprint, packModule } from "@tavora/pack";
import { expectModuleText, hostToast, launch, newUserData, NOTES, openAddGame, openWorkspace, panels, seedLibrary, TODOS, showAllModules } from "./harness";

interface Listed {
  entry: Record<string, unknown>;
  /** What the server sends for the entry's zip hash. */
  body: Buffer;
  /** What GET /v1/catalog/modules/<id> lists as its versions. */
  versions?: { version: string; publishedAt: string; notes: string[] }[];
  /** What the server sends for each picture hash (screenshots and the icon). */
  pictures?: Record<string, Buffer>;
  /** The readme GET /v1/catalog/modules/<id> sends. */
  readme?: string;
  /** What GET /v1/catalog/modules/<id>/reviews sends. */
  reviews?: unknown;
}

async function packed(id: string, name: string, key: KeyObject, version = "1.0.0", network: string[] = []): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), "tavora-catalog-module-"));
  await mkdir(path.join(dir, "dist"));
  await writeFile(
    path.join(dir, "tavora.module.json"),
    JSON.stringify({ id, name, version, apiVersion: "1", entry: "dist/index.html", games: [], viewport: { minWidth: 100, minHeight: 100 }, permissions: { network } }),
  );
  await writeFile(path.join(dir, "dist", "index.html"), `<!doctype html><title>${name}</title><p data-testid="hello">${name}</p><p data-testid="version">${version}</p>`);
  return (await packModule(dir, key)).zip;
}

function listing(id: string, name: string, zip: Buffer, owner: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name,
    description: null,
    version: "1.0.0",
    minTavora: null,
    games: [],
    personalWorkspaces: true,
    permissions: { network: [], connectors: [] },
    owner,
    publisher: null,
    zip: { sha256: createHash("sha256").update(zip).digest("hex"), size: zip.length },
    // Published a week ago: within the two weeks a card says New.
    publishedAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    notes: [],
    ...fields,
  };
}

/** How long the fake catalog waits before it lists its modules (0 for most tests). */
let listDelay = 0;

/** A catalog server that answers like api.mytavora.app/v1/catalog, and records what was asked. */
async function catalogServer(modules: Listed[]): Promise<{ url: string; server: Server; asked: string[]; reports: unknown[]; moduleRequests: { status: number; bodies: unknown[] } }> {
  const asked: string[] = [];
  const reports: unknown[] = [];
  /** Ask for a module: what the server answers (404: the address does not exist yet) and the votes it got. */
  const moduleRequests = { status: 404, bodies: [] as unknown[] };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://catalog");
    asked.push(url.pathname + url.search);
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    // A pretend account service: any address and code signs in. A report needs the sign-in.
    if (url.pathname === "/v1/account/code") return send(204, {});
    if (url.pathname === "/v1/account/verify") return send(200, { token: "pretend_token_for_the_tests", account: { email: "user@example.com", createdAt: "2026-10-01T00:00:00.000Z" } });
    if (url.pathname === "/v1/account") return send(200, { account: { email: "user@example.com", createdAt: "2026-10-01T00:00:00.000Z" }, devices: [] });
    if (url.pathname === "/v1/catalog/report" && request.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      reports.push({ headers: { cookie: request.headers.cookie ?? null, referer: request.headers.referer ?? null }, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      return send(202, { status: "received" });
    }
    if (url.pathname === "/v1/module-requests" && request.method === "POST") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      moduleRequests.bodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      return moduleRequests.status === 204 ? (response.writeHead(204), response.end()) : send(moduleRequests.status, { error: "no" });
    }
    if (url.pathname === "/v1/catalog") {
      if (listDelay) await new Promise((resolve) => setTimeout(resolve, listDelay));
      const game = url.searchParams.get("game");
      const personal = url.searchParams.get("personal") === "1";
      const fits = (entry: Record<string, unknown>) => {
        const games = entry.games as string[];
        return personal ? games.length === 0 && entry.personalWorkspaces !== false : !game || games.length === 0 || games.includes(game);
      };
      return send(200, { modules: modules.map((item) => item.entry).filter(fits) });
    }
    const reviews = /^\/v1\/catalog\/modules\/([^/]+)\/reviews$/.exec(url.pathname);
    if (reviews) {
      const item = modules.find((candidate) => candidate.entry.id === decodeURIComponent(reviews[1]!));
      return item ? send(200, item.reviews ?? { summary: null, reviews: [] }) : send(404, { error: "not found" });
    }
    const detail = /^\/v1\/catalog\/modules\/([^/]+)$/.exec(url.pathname);
    if (detail) {
      const item = modules.find((candidate) => candidate.entry.id === decodeURIComponent(detail[1]!));
      return item ? send(200, { module: item.entry, versions: item.versions ?? [], readme: item.readme ?? null }) : send(404, { error: "not found" });
    }
    const shot = /^\/v1\/catalog\/pictures\/([0-9a-f]{64})\.(png|webp)$/.exec(url.pathname);
    const picture = shot && modules.map((item) => item.pictures?.[shot[1]!]).find((bytes) => bytes !== undefined);
    if (picture) {
      response.writeHead(200, { "content-type": `image/${shot[2]}` });
      return response.end(picture);
    }
    const zip = /^\/v1\/catalog\/zips\/([0-9a-f]{64})\.zip$/.exec(url.pathname);
    if (zip) {
      const item = modules.find((candidate) => (candidate.entry.zip as { sha256: string }).sha256 === zip[1]);
      if (!item) return send(404, { error: "not found" });
      response.writeHead(200, { "content-type": "application/zip" });
      return response.end(item.body);
    }
    return send(404, { error: "not found" });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  return { url: `http://127.0.0.1:${address.port}`, server, asked, reports, moduleRequests };
}

test("while the catalog loads, its placeholder cards can't be focused, clicked or read, and they give way to the real ones", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const owner = fingerprint(key);
  const tracker = await packed("wellbrained.tracker", "Tracker", key);
  const { url, server, asked } = await catalogServer([{ entry: listing("wellbrained.tracker", "Tracker", tracker, owner, { publisher: "wellbrained" }), body: tracker }]);
  listDelay = 2500;
  const { app, page } = await launch(undefined, [], { env: { TAVORA_API_URL: url } });
  try {
    await openWorkspace(page, "poe2");
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-tab-browse").click();
    const install = page.getByTestId("catalog-install-placeholder.0");
    await expect(install).toHaveCount(1);
    // Inside an inert, hidden wrapper: the browser won't focus it, and a screen reader doesn't see it. Real text for them stays outside.
    const outcome = await install.evaluate((button: HTMLElement) => {
      button.focus();
      return { focused: document.activeElement === button, inert: !!button.closest("[inert]"), hidden: button.closest("[aria-hidden=true]") !== null };
    });
    expect(outcome).toEqual({ focused: false, inert: true, hidden: true });
    await expect(page.getByTestId("catalog-loading")).toHaveCount(1);
    // Tab never lands on a placeholder.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => document.activeElement?.closest("[data-skeleton]") !== null)).toBe(false);
    }
    // The real card replaces them, and it can be used.
    await expect(page.getByTestId("catalog-install-wellbrained.tracker")).toBeEnabled({ timeout: 10000 });
    await expect(page.getByTestId("catalog-install-placeholder.0")).toHaveCount(0);
    await expect(page.getByTestId("catalog-loading")).toHaveCount(0);
    expect(asked).toContain("/v1/catalog");
  } finally {
    listDelay = 0;
    await app.close();
    server.close();
  }
});

test("a user browses the catalog for a game, sees who publishes a module and installs it", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const owner = fingerprint(key);
  const tracker = await packed("wellbrained.tracker", "Tracker", key);
  const other = await packed("wellbrained.factory", "Factory", key);
  const { url, server, asked } = await catalogServer([
    { entry: listing("wellbrained.tracker", "Tracker", tracker, owner, { publisher: "wellbrained", description: "<b>Tracks</b> your runs" }), body: tracker },
    // Made for another game: listed, but it says which game and Install stays greyed out.
    { entry: listing("wellbrained.factory", "Factory", other, owner, { games: ["satisfactory"], personalWorkspaces: false }), body: other },
  ]);
  const { app, page, userData } = await launch(undefined, [], { env: { TAVORA_API_URL: url } });
  try {
    await openWorkspace(page, "poe2");
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-tab-browse").click();
    const row = page.getByTestId("catalog-wellbrained.tracker");
    await expect(row).toBeVisible();
    await expect(page.getByTestId("catalog-wellbrained.factory").getByTestId("module-games")).toHaveText("Satisfactory");
    await expect(page.getByTestId("catalog-fits-wellbrained.factory")).toHaveCount(0);
    await expect(page.getByTestId("catalog-install-wellbrained.factory")).toBeDisabled();
    await expect(row.getByTestId("catalog-fits-wellbrained.tracker")).toHaveText("Works here");
    await expect(row.getByTestId("catalog-publisher")).toHaveText("by wellbrained");
    // Markup in a listing is text, never HTML.
    await expect(row.getByTestId("catalog-description")).toHaveText("<b>Tracks</b> your runs");
    await expect(row.locator("b")).toHaveCount(0);
    expect(asked).toContain("/v1/catalog");

    await page.getByTestId("catalog-install-wellbrained.tracker").click();
    await expect(page.getByTestId("catalog-add-wellbrained.tracker")).toBeVisible();
    expect(await readdir(path.join(userData, "modules"))).toEqual(["wellbrained.tracker"]);
    await page.getByTestId("catalog-add-wellbrained.tracker").click();
    await expect(page.getByTestId("add-module-dialog")).toHaveCount(0);
    await expect(panels(page, "wellbrained.tracker")).toHaveCount(1);

    // The installed module is listed among the installed ones, from its publisher, tagged as from the catalog.
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-category-all").click();
    await expect(page.getByTestId("module-wellbrained.tracker")).toBeVisible();
    await expect(page.getByTestId("provenance-wellbrained.tracker")).toHaveText("Community");
  } finally {
    await app.close();
    server.close();
  }
});

test("a user opens a module's page with its readme, screenshots, access and homepage before installing", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const owner = fingerprint(key);
  const tracker = await packed("wellbrained.tracker", "Tracker", key);
  const picture = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
  const fake = Buffer.from("<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'/>");
  const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
  const { url, server, asked } = await catalogServer([
    {
      entry: listing("wellbrained.tracker", "Tracker", tracker, owner, {
        homepage: "https://example.com/tracker",
        support: "https://example.com/tracker/feedback",
        permissions: { network: ["api.example.com"], connectors: [] },
        icon: { sha256: hash(picture), type: "png", size: picture.length },
        screenshots: [
          { sha256: hash(picture), type: "png", size: picture.length },
          // Listed as a PNG but is not one: left out.
          { sha256: hash(fake), type: "png", size: fake.length },
        ],
      }),
      body: tracker,
      pictures: { [hash(picture)]: picture, [hash(fake)]: fake },
      readme: "# Tracker\n\nTracks your **runs**. See [the wiki](https://example.com/wiki).\n\n- Splits by act\n- <img src=x onerror=alert(1)>",
      versions: [{ version: "1.0.0", publishedAt: "2026-10-18T10:00:00.000Z", notes: ["First version."] }],
    },
  ]);
  const { app, page, userData } = await launch(undefined, [], { env: { TAVORA_API_URL: url } });
  try {
    await openWorkspace(page, "poe2");
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-tab-browse").click();
    await page.getByTestId("catalog-wellbrained.tracker").getByTestId("catalog-name").click();
    const info = page.getByTestId("catalog-info-wellbrained.tracker");
    await expect(info).toBeVisible();
    await expect(info.getByTestId("catalog-info-screenshot")).toHaveAttribute("src", `data:image/png;base64,${picture.toString("base64")}`);
    await expect(info.getByRole("button", { name: /Screenshot \d of/ })).toHaveCount(0);
    // The readme is plain text: links are buttons that ask the host, never anchors; no pictures or HTML.
    // The title heading is left out, and the text before the first heading is the Overview.
    const readme = info.getByTestId("catalog-info-readme");
    await expect(readme.locator("h4")).toHaveCount(0);
    await expect(readme.locator("p")).toHaveText("Tracks your runs. See the wiki.");
    await expect(readme.locator("strong")).toHaveText("runs");
    await expect(readme.getByRole("button", { name: "the wiki" })).toHaveAttribute("title", "https://example.com/wiki");
    await expect(readme.locator("li")).toHaveText(["Splits by act", "<img src=x onerror=alert(1)>"]);
    await expect(readme.locator("a, img")).toHaveCount(0);
    await expect(info.getByTestId("catalog-info-notes")).toContainText("First version.");
    await expect(info.getByTestId("catalog-info-access")).toContainText("Loads data from api.example.com");
    await expect(info.getByTestId("catalog-icon")).toHaveAttribute("src", /^data:image\/png;base64,/);
    expect(asked).toContain(`/v1/catalog/pictures/${hash(picture)}.png`);
    expect(await readdir(path.join(userData, "modules")).catch(() => [])).toEqual([]);

    // The game has no Browser panel yet, so the user picks where the homepage opens.
    await expect(info.getByTestId("catalog-info-homepage")).toHaveText("example.com/tracker");
    await info.getByTestId("catalog-info-homepage").click();
    await expect(page.getByTestId("link-choice-url")).toHaveText("https://example.com/tracker");
    await page.getByTestId("link-choice-cancel").click();
    const reopen = async () => {
      await page.getByTestId("add-module").click();
      await page.getByTestId("module-tab-browse").click();
      await page.getByTestId("catalog-wellbrained.tracker").getByTestId("catalog-name").click();
    };
    await reopen();

    // One Send feedback button with its hint; the address comes from the listing again, so the page can't pick it.
    const support = info.getByTestId("catalog-info-support");
    await expect(support.getByRole("button")).toHaveText("Send feedback");
    await expect(support).toContainText("Bugs, ideas or questions go to the developer.");
    await support.getByRole("button").click();
    await expect(page.getByTestId("link-choice-url")).toHaveText("https://example.com/tracker/feedback");
    await page.getByTestId("link-choice-cancel").click();
    await reopen();
    await page.getByTestId("catalog-info-install").click();
    await expect(page.getByTestId("catalog-info-add")).toBeVisible();
    expect(await readdir(path.join(userData, "modules"))).toEqual(["wellbrained.tracker"]);
  } finally {
    await app.close();
    server.close();
  }
});

test("a user sees a module's rating on its card, how many gave each star, and its reviews on its page", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const owner = fingerprint(key);
  const tracker = await packed("wellbrained.tracker", "Tracker", key);
  const factory = await packed("wellbrained.factory", "Factory", key);
  const rating = { average: 4.7, count: 23, stars: [0, 1, 1, 3, 18] };
  const { url, server } = await catalogServer([
    {
      // Published months ago: no longer New, however it is rated.
      entry: listing("wellbrained.tracker", "Tracker", tracker, owner, { publisher: "wellbrained", description: "Tracks your runs.", rating, publishedAt: "2026-06-01T10:00:00.000Z" }),
      body: tracker,
      reviews: {
        summary: rating,
        reviews: [
          {
            id: "AbCdEfGhIjKlMnOp",
            stars: 2,
            text: "Crashed on act 3.\n<b>Please fix</b>",
            version: "1.0.0",
            createdAt: "2026-10-20T10:00:00.000Z",
            updatedAt: "2026-10-20T10:00:00.000Z",
            author: { name: "Mara", initials: "MA", picture: null },
            reply: { text: "Fixed in 1.0.1, thanks!", updatedAt: "2026-10-21T10:00:00.000Z" },
          },
          { id: "bad", stars: 9, text: "dropped", version: "1.0.0", author: {} },
        ],
      },
    },
    // Two ratings are too few for an average.
    { entry: listing("wellbrained.factory", "Factory", factory, owner, { rating: { average: 5, count: 2, stars: [0, 0, 0, 0, 2] } }), body: factory },
  ]);
  const { app, page } = await launch(undefined, [], { env: { TAVORA_API_URL: url } });
  try {
    await openWorkspace(page, "poe2");
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-tab-browse").click();
    const card = page.getByTestId("catalog-wellbrained.tracker");
    await expect(card.getByTestId("catalog-rating")).toContainText("4.7");
    await expect(card.getByTestId("catalog-rating")).toContainText("(23)");
    await expect(card.locator("[data-slot=star-rating] [data-fill]")).toHaveCount(5);
    await expect(card.locator("[data-slot=star-rating] [data-fill=half]")).toHaveCount(1);
    await expect(page.getByTestId("catalog-wellbrained.factory").getByTestId("catalog-rating-new")).toHaveText("2 ratings");
    // New says "published lately", not "unrated": the week-old Factory has it, the months-old Tracker does not.
    await expect(page.getByTestId("catalog-new-wellbrained.factory")).toHaveText("New");
    await expect(page.getByTestId("catalog-new-wellbrained.tracker")).toHaveCount(0);

    // Sorted by rating, the rated module comes first.
    await page.getByTestId("catalog-sort").click();
    await page.getByRole("option", { name: "Rating" }).click();
    await expect(page.getByTestId("catalog-name")).toHaveText(["Tracker", "Factory"]);
    await page.screenshot({ path: path.join(process.env.TAVORA_SHOTS ?? tmpdir(), "catalog-ratings.png") });

    await card.getByTestId("catalog-rating").click();
    const breakdown = page.getByTestId("catalog-rating-breakdown");
    await expect(breakdown).toContainText("4.7 out of 5 stars");
    await expect(breakdown.locator("li")).toHaveText([/5 stars\s*78%/, /4 stars\s*13%/, /3 stars\s*4%/, /2 stars\s*4%/, /1 star\s*0%/]);
    await page.screenshot({ path: path.join(process.env.TAVORA_SHOTS ?? tmpdir(), "catalog-rating-breakdown.png") });
    await page.getByTestId("catalog-rating-reviews").click();

    const info = page.getByTestId("catalog-info-wellbrained.tracker");
    const reviews = info.getByTestId("catalog-reviews");
    await expect(reviews.getByTestId("catalog-reviews-summary")).toContainText("23 ratings");
    // Signed out: no stars to pick, a way to sign in instead.
    await expect(reviews.getByTestId("catalog-reviews-sign-in")).toBeVisible();
    await expect(reviews.getByTestId("catalog-reviews-stars")).toHaveCount(0);
    // Only the well-formed review shows, as plain text, with the publisher's reply.
    const review = reviews.getByTestId("catalog-review-AbCdEfGhIjKlMnOp");
    await expect(reviews.locator("[data-testid^=catalog-review-]").filter({ has: page.getByTestId("catalog-review-reply") })).toHaveCount(1);
    await expect(review).toContainText("Mara");
    await expect(review).toContainText("<b>Please fix</b>");
    await expect(review.locator("b")).toHaveCount(0);
    await expect(review.getByTestId("catalog-review-reply")).toContainText("Reply from wellbrained");
    await reviews.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(process.env.TAVORA_SHOTS ?? tmpdir(), "catalog-reviews.png") });
  } finally {
    await app.close();
    server.close();
  }
});

test("a game without modules can ask for one from its empty page, with one anonymous vote that never blocks the game", async () => {
  const { url, server, moduleRequests } = await catalogServer([]);
  const installed = JSON.stringify([{ name: "Valheim", steamAppId: 892970, installedAt: Date.now() - 24 * 60 * 60 * 1000 }]);
  const { app, page, userData } = await launch(undefined, [], { env: { TAVORA_API_URL: url, TAVORA_TEST_INSTALLED: installed } });
  try {
    // The dialog asks nothing (the empty poe2 page behind it has its own Ask): a click on the cover adds the game and opens it.
    await openAddGame(page);
    await expect(page.getByTestId("add-game-dialog").getByTestId("ask-module")).toHaveCount(0);
    await page.getByTestId("cover-valheim").click();
    await expect(page.getByTestId("rail-workspace-valheim")).toHaveAttribute("aria-current", "page");
    // Its empty page offers no module for it, only Tavora's own, and Ask for a module.
    await emptyTheWorkspace(page);
    await expect(page.getByTestId("start-modules").locator('[data-testid^="made-for-add-"]')).toHaveCount(0);
    const ask = page.getByTestId("ask-module");
    await expect(ask).toHaveText("Ask for a module");
    // The address does not exist yet (404): it says so and stays clickable.
    await ask.click();
    await expect(page.getByTestId("ask-module-error")).toHaveText("Couldn't send. Try again later.");
    await expect(ask).toBeEnabled();
    expect(moduleRequests.bodies).toHaveLength(1);
    // The service answers: the button becomes a thanks.
    moduleRequests.status = 204;
    await ask.click();
    await expect(page.getByTestId("ask-module-thanks")).toHaveText("Thanks, we'll count it ✓");
    await expect(ask).toHaveCount(0);
    // Only the game and a code are sent; the code is not the install's number.
    expect(moduleRequests.bodies).toHaveLength(2);
    const body = moduleRequests.bodies[1] as { game: unknown; voter: string };
    expect(body.game).toEqual({ name: "Valheim", steamAppId: 892970, gameId: "valheim" });
    expect(body.voter).toMatch(/^[0-9a-f]{64}$/);
    // Saving is queued behind other writes, so wait for it to land.
    const readSaved = async () => JSON.parse(await readFile(path.join(userData, "library.json"), "utf8")) as { installId: string; askedModules: string[] };
    await expect.poll(async () => (await readSaved()).askedModules).toEqual(["steam:892970"]);
    const saved = await readSaved();
    expect(saved.installId).toMatch(/^[0-9a-f]{64}$/);
    expect(saved.installId).not.toBe(body.voter);
  } finally {
    await app.close();
    server.close();
  }
});

test("with online features off, an empty game page offers no modules and asks for none", async () => {
  const { url, server, moduleRequests } = await catalogServer([]);
  const installed = JSON.stringify([{ name: "Valheim", steamAppId: 892970, installedAt: Date.now() }]);
  const userData = await newUserData();
  await writeFile(path.join(userData, "library.json"), JSON.stringify({ ...seedLibrary(), onlineSearch: false }));
  const { app, page } = await launch(userData, [], { seed: false, env: { TAVORA_API_URL: url, TAVORA_TEST_INSTALLED: installed } });
  try {
    await openAddGame(page);
    await page.getByTestId("cover-valheim").click();
    await expect(page.getByTestId("rail-workspace-valheim")).toHaveAttribute("aria-current", "page");
    await emptyTheWorkspace(page);
    await expect(page.getByTestId("empty-add-module")).toBeVisible();
    await expect(page.getByTestId("start-add-tavora.notes")).toBeVisible();
    await expect(page.getByTestId("ask-module")).toHaveCount(0);
    expect(moduleRequests.bodies).toHaveLength(0);
  } finally {
    await app.close();
    server.close();
  }
});

test("the Add a game picker badges games that have modules, and the empty game page adds them with one click", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const owner = fingerprint(key);
  const map = await packed("wellbrained.sat-map", "Sat Map", key);
  const calc = await packed("wellbrained.sat-calc", "Sat Calculator", key);
  const { url, server } = await catalogServer([
    { entry: listing("wellbrained.sat-map", "Sat Map", map, owner, { games: ["factorio"], description: "Map and Pings" }), body: map },
    { entry: listing("wellbrained.sat-calc", "Sat Calculator", calc, owner, { games: ["factorio"], description: "Planner" }), body: calc },
  ]);
  const installed = JSON.stringify([{ name: "Factorio", installedAt: Date.now() - 24 * 60 * 60 * 1000 }, { name: "Mystery Game", installedAt: Date.now() - 48 * 60 * 60 * 1000 }]);
  const { app, page } = await launch(undefined, [], { env: { TAVORA_API_URL: url, TAVORA_TEST_INSTALLED: installed } });
  try {
    await openAddGame(page);
    // Nothing typed: both games are covers, the one installed last first, highlighted.
    const covers = page.getByTestId("add-game-dialog").locator('[data-testid^="cover-"]');
    await expect(covers).toHaveCount(2);
    await expect(page.getByTestId("cover-factorio")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("game-search").press("ArrowRight");
    await expect(page.getByTestId("cover-n:mysterygame")).toHaveAttribute("aria-selected", "true");
    await page.getByTestId("game-search").press("ArrowLeft");
    await expect(page.getByTestId("cover-factorio")).toHaveAttribute("aria-selected", "true");
    // Typed: one list; the badge counts the modules made for the game, a game without any has none.
    await page.getByTestId("game-search").fill("a");
    await expect(page.getByTestId("module-badge-factorio")).toHaveText("2 modules");
    await expect(page.getByTestId("add-game-dialog").locator('[data-testid^="module-badge-"]')).toHaveCount(1);

    // Enter adds the game and opens it. Community modules are not added with it (only Tavora's own are).
    await page.getByTestId("game-search").fill("factorio");
    await page.getByTestId("game-search").press("Enter");
    await expect(page.getByTestId("rail-workspace-factorio")).toHaveAttribute("aria-current", "page");
    await expect(panels(page, "wellbrained.sat-map")).toHaveCount(0);

    // Its empty page offers the modules made for it first; a tile installs one and opens its panel.
    await emptyTheWorkspace(page);
    await expect(page.getByTestId("made-for-add-wellbrained.sat-map")).toContainText("Sat Map");
    await expect(page.getByTestId("made-for-add-wellbrained.sat-map")).toHaveAttribute("title", "Map and Pings");
    await page.getByTestId("made-for-add-wellbrained.sat-calc").click();
    // The tile downloads, checks and unpacks the module before its panel opens: on a slow runner that takes longer than 5 s.
    await expect(panels(page, "wellbrained.sat-calc")).toHaveCount(1, { timeout: 30_000 });
    await expectModuleText(app, "wellbrained.sat-calc", "version", "1.0.0");
    await expect(panels(page, "wellbrained.sat-map")).toHaveCount(0);
  } finally {
    await app.close();
    server.close();
  }
});

/** Closes the starter panels a new game opens with, so its empty page shows. */
async function emptyTheWorkspace(page: Page): Promise<void> {
  for (const moduleId of [NOTES, TODOS]) {
    await expect(panels(page, moduleId)).toHaveCount(1);
    await panels(page, moduleId).getByTestId("close").click();
  }
  await expect(page.getByTestId("empty-workspace")).toBeVisible();
}

test("a zip that is not the listed one, or not from the listed key, writes nothing", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const stranger = generateKeyPairSync("ed25519").privateKey;
  const good = await packed("wellbrained.swapped", "Swapped", key);
  const foreign = await packed("wellbrained.foreign", "Foreign", stranger);
  // The listing names the good zip's hash, but the server sends other bytes for it.
  const tampered = Buffer.from(good);
  tampered[tampered.length - 30] = (tampered[tampered.length - 30]! + 1) % 256;
  const { url, server } = await catalogServer([
    { entry: listing("wellbrained.swapped", "Swapped", good, fingerprint(key)), body: tampered },
    // Its hash matches, but another key signed it than the listing names.
    { entry: listing("wellbrained.foreign", "Foreign", foreign, fingerprint(key), { publisher: "wellbrained" }), body: foreign },
  ]);
  const { app, page, userData } = await launch(undefined, [], { env: { TAVORA_API_URL: url } });
  try {
    await openWorkspace(page, "poe2");
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-tab-browse").click();
    await page.getByTestId("catalog-install-wellbrained.swapped").click();
    await expect(page.getByTestId("catalog-error-wellbrained.swapped")).toHaveText("The download doesn't match what was published, so nothing was installed.");
    await page.getByTestId("catalog-install-wellbrained.foreign").click();
    await expect(page.getByTestId("catalog-error-wellbrained.foreign")).toContainText("not signed by the publisher key that was listed");
    expect(await readdir(path.join(userData, "modules")).catch(() => [])).toEqual([]);
    await expect(page.getByTestId("catalog-add-wellbrained.swapped")).toHaveCount(0);
  } finally {
    await app.close();
    server.close();
  }
});

test("the catalog asks for a personal workspace's modules, and stays offline with online features off", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const notes = await packed("wellbrained.notes", "Pocket notes", key);
  const { url, server, asked } = await catalogServer([{ entry: listing("wellbrained.notes", "Pocket notes", notes, fingerprint(key)), body: notes }]);
  const userData = await newUserData();
  const { app, page } = await launch(userData, [], { env: { TAVORA_API_URL: url } });
  try {
    await page.getByTestId("rail-add-game").click();
    await page.getByTestId("add-mode-personal").click();
    await page.getByTestId("personal-name").fill("Personal");
    await page.getByTestId("personal-name").press("Enter");
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-tab-browse").click();
    await expect(page.getByTestId("catalog-wellbrained.notes")).toBeVisible();
    expect(asked).toContain("/v1/catalog");
  } finally {
    await app.close();
  }

  const before = asked.length;
  await writeFile(path.join(userData, "library.json"), JSON.stringify({ ...seedLibrary(), onlineSearch: false }));
  const offline = await launch(userData, [], { env: { TAVORA_API_URL: url } });
  try {
    await openWorkspace(offline.page, "poe2");
    await offline.page.getByTestId("add-module").click();
    await offline.page.getByTestId("module-tab-browse").click();
    await expect(offline.page.getByTestId("catalog-off")).toBeVisible();
    expect(asked.slice(before).filter((request) => request.startsWith("/v1/catalog"))).toEqual([]);
  } finally {
    await offline.app.close();
    server.close();
  }
});

test("catalog module updates wait for the user, install from the Updates view without a restart, and one adding a network host waits for consent while the old version keeps working", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const owner = fingerprint(key);
  const id = "wellbrained.tracker";
  const release = async (version: string, network: string[], notes: string[]): Promise<Listed> => {
    const zip = await packed(id, "Tracker", key, version, network);
    return { entry: listing(id, "Tracker", zip, owner, { version, permissions: { network, connectors: [] }, notes }), body: zip };
  };
  const modules = [await release("1.0.0", [], ["First version."])];
  const { url, server, asked } = await catalogServer(modules);
  const { app, page, userData } = await launch(undefined, [], { env: { TAVORA_API_URL: url } });
  const settings = async () => {
    await page.getByTestId("rail-settings").click();
    await page.getByTestId("settings-nav-modules").click();
  };
  /** Check for updates says what it found on its button. */
  const checkForUpdates = async (status: string, text: string) => {
    await settings();
    const button = page.getByTestId("check-module-updates");
    await button.click();
    await expect(button).toHaveAttribute("data-status", status);
    await expect(button).toHaveText(text);
  };
  try {
    await openWorkspace(page, "poe2");
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-tab-browse").click();
    await page.getByTestId(`catalog-install-${id}`).click();
    await page.getByTestId(`catalog-add-${id}`).click();
    await expect(panels(page, id)).toHaveCount(1);
    await expectModuleText(app, id, "version", "1.0.0");

    // Modules do not update by themselves unless the user turns that on: an update that asks for
    // nothing new is only found, and the old version keeps running.
    modules[0] = await release("1.1.0", [], ["Faster."]);
    await checkForUpdates("found", "1 update found");
    await page.getByTestId("settings-close").click();
    await expectModuleText(app, id, "version", "1.0.0");
    await expect(page.getByTestId("module-news-button")).toHaveAttribute("aria-label", "1 update");

    // The module's page says the version installed, and the newest one beside it.
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-category-all").click();
    await page.getByTestId(`module-name-${id}`).click();
    const info = page.getByTestId(`catalog-info-${id}`);
    await expect(info.getByTestId("catalog-info-version")).toHaveText("1.0.0");
    await expect(info.getByTestId("catalog-info-newest")).toHaveText("1.1.0");
    await page.keyboard.press("Escape");
    await expect(info).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("add-module-dialog")).toHaveCount(0);

    // The rail's button lists the update; choosing it opens the library on Updates: versions, what is new, and Update.
    await page.getByTestId("module-news-button").click();
    await page.getByTestId(`module-news-update-${id}`).click();
    await expect(page.getByTestId("module-view-title")).toHaveText("Updates");
    await expect(page.getByTestId(`update-versions-${id}`)).toHaveText("1.0.0 → 1.1.0");
    await expect(page.getByTestId(`update-notes-${id}`)).toContainText("Faster.");
    await page.getByTestId(`update-module-${id}`).click();
    await expect(page.getByTestId("module-updates-empty")).toBeVisible();
    await expectModuleText(app, id, "version", "1.1.0");
    await expect(page.getByTestId("module-news-button")).toHaveCount(0);
    await page.keyboard.press("Escape");
    // The update check asked for the whole catalog, never for the modules this user has (C11).
    expect(asked.filter((request) => request.startsWith("/v1/catalog?") || request === "/v1/catalog")).toContain("/v1/catalog");
    expect(asked.some((request) => request.startsWith("/v1/catalog?") && request.includes(id))).toBe(false);

    // An update that asks for a new network host waits; the panel keeps running 1.1.0 (C4).
    modules[0] = {
      ...(await release("1.2.0", ["api.example.com"], ["Reads your runs from api.example.com."])),
      versions: [
        { version: "1.2.0", publishedAt: "2026-10-18T12:00:00.000Z", notes: ["Reads your runs from api.example.com."] },
        { version: "1.1.0", publishedAt: "2026-10-18T11:00:00.000Z", notes: ["Faster."] },
      ],
    };
    await checkForUpdates("found", "1 update found");
    await expect(page.getByTestId(`module-update-${id}`)).toHaveText("Update to 1.2.0");
    await page.getByTestId("settings-close").click();
    const review = page.locator('[data-testid^="update-review-open-"]');
    await expect(review).toHaveCount(1);
    await expectModuleText(app, id, "version", "1.1.0");
    expect(JSON.parse(await readFile(path.join(userData, "modules", id, "tavora.module.json"), "utf8")).version).toBe("1.1.0");

    // Not now keeps it waiting and the old version running.
    await review.click();
    await expect(page.getByTestId("grant-hosts")).toHaveText("api.example.com");
    await expect(page.getByTestId(`module-notes-${id}-1.2.0`)).toContainText("Reads your runs from api.example.com.");
    await expect(page.getByTestId(`module-notes-${id}-1.1.0`)).toHaveCount(0);
    await page.getByTestId("grant-cancel").click();
    await expectModuleText(app, id, "version", "1.1.0");

    // Allowed: 1.2.0 installs, gets the host it asked for, and the panel reloads with it.
    await review.click();
    await page.getByTestId("grant-allow").click();
    await expect(page.getByTestId("grant-dialog")).toHaveCount(0);
    await expectModuleText(app, id, "version", "1.2.0");
    await expect(review).toHaveCount(0);
    await expect(page.locator('[data-testid^="grant-review-open-"]')).toHaveCount(0);
    const grants = JSON.parse(await readFile(path.join(userData, "grants.json"), "utf8"));
    expect(grants.owners[owner][id].network).toEqual(["api.example.com"]);

    // An update that asks for more also goes through the consent dialog from the Updates view,
    // which it returns to; not now leaves it waiting.
    modules[0] = await release("1.3.0", ["api.example.com", "api.other.example.com"], ["More sites."]);
    await checkForUpdates("found", "1 update found");
    await page.getByTestId("settings-close").click();
    await page.getByTestId("module-news-button").click();
    await page.getByTestId(`module-news-update-${id}`).click();
    await expect(page.getByTestId(`update-${id}`)).toContainText("Asks for new access first.");
    await page.getByTestId("update-all-modules").click();
    await expect(page.getByTestId("grant-hosts")).toHaveText("api.other.example.com");
    await page.getByTestId("grant-cancel").click();
    await expect(page.getByTestId("module-view-title")).toHaveText("Updates");
    await expectModuleText(app, id, "version", "1.2.0");
    await page.getByTestId(`update-module-${id}`).click();
    await page.getByTestId("grant-allow").click();
    await expect(page.getByTestId("module-updates-empty")).toBeVisible();
    await expectModuleText(app, id, "version", "1.3.0");
    await page.keyboard.press("Escape");

    // With "Update modules automatically" on, an update that asks for nothing new installs by itself.
    modules[0] = await release("1.4.0", ["api.example.com", "api.other.example.com"], ["Quicker."]);
    await settings();
    await page.getByTestId("auto-update-modules").click();
    await expectModuleText(app, id, "version", "1.4.0");
    await page.getByTestId("settings-close").click();
    await expect(page.getByTestId("notice")).toHaveText("Tracker was updated to 1.4.0. What's new is in Settings > Modules.");
  } finally {
    await app.close();
    server.close();
  }
});

test("a user reports a module from Browse and from Settings, and only its id, key and zip are sent", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const owner = fingerprint(key);
  const tracker = await packed("wellbrained.tracker", "Tracker", key);
  const sha256 = createHash("sha256").update(tracker).digest("hex");
  const { url, server, reports } = await catalogServer([{ entry: listing("wellbrained.tracker", "Tracker", tracker, owner, { publisher: "wellbrained" }), body: tracker }]);
  const { app, page } = await launch(undefined, [], { env: { TAVORA_API_URL: url } });
  const sent = { headers: { cookie: null, referer: null }, body: { id: "wellbrained.tracker", owner, sha256, reason: "unsafe" } };
  try {
    // Reporting needs a sign-in.
    await page.getByTestId("rail-profile").click();
    await page.getByTestId("profile-nav-account").click();
    await page.getByTestId("account-email").fill("user@example.com");
    await page.getByTestId("account-send-code").click();
    await page.getByTestId("account-code").fill("123456");
    await page.getByTestId("account-verify").click();
    await expect(page.getByTestId("account")).toContainText("user@example.com");
    await page.getByTestId("profile-close").click();

    await openWorkspace(page, "poe2");
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-tab-browse").click();
    // Nothing is sent until the user says yes.
    // Report is only on the module's page, not on its card.
    await expect(page.getByTestId("catalog-wellbrained.tracker").getByTestId("catalog-report-wellbrained.tracker")).toHaveCount(0);
    await page.getByTestId("catalog-wellbrained.tracker").getByTestId("catalog-name").click();
    // No support link in this listing, so no Send feedback button.
    await expect(page.getByTestId("catalog-info-support")).toHaveCount(0);
    await expect(page.getByTestId("catalog-report-wellbrained.tracker")).toHaveText("Report to Tavora");
    await expect(page.getByTestId("catalog-info-report")).toContainText("Harmful, or breaks the rules.");
    await page.getByTestId("catalog-report-wellbrained.tracker").click();
    // A dialog asks for the reason first; the first one is picked.
    await expect(page.getByTestId("report-module-dialog")).toBeVisible();
    expect(reports).toEqual([]);
    await page.getByTestId("report-send").click();
    await expect(page.getByTestId("catalog-reported-wellbrained.tracker")).toBeVisible();
    expect(reports).toEqual([sent]);
    await page.keyboard.press("Escape");

    // Installed from the catalog, it can be reported from Settings > Modules too.
    await page.getByTestId("catalog-install-wellbrained.tracker").click();
    await expect(page.getByTestId("catalog-add-wellbrained.tracker")).toBeVisible();
    await page.keyboard.press("Escape");
    await page.getByTestId("rail-settings").click();
    await page.getByTestId("settings-nav-modules").click();
    await showAllModules(page);
    await page.getByTestId("module-more-wellbrained.tracker").click();
    await expect(page.getByTestId("report-module-wellbrained.tracker")).toHaveText("Report to Tavora");
    await page.getByTestId("report-module-wellbrained.tracker").click();
    await page.getByTestId("report-send").click();
    await expect(hostToast(page)).toHaveText("Reported Tracker. Thanks!");
    expect(reports).toEqual([sent, sent]);
  } finally {
    await app.close();
    server.close();
  }
});

test("offline, the catalog says what happened and how to go on, and an update check never says up to date", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const owner = fingerprint(key);
  const tracker = await packed("wellbrained.tracker", "Tracker", key);
  const other = await packed("wellbrained.other", "Other", key);
  const { url, server } = await catalogServer([
    { entry: listing("wellbrained.tracker", "Tracker", tracker, owner, { publisher: "wellbrained" }), body: tracker },
    { entry: listing("wellbrained.other", "Other", other, owner, { publisher: "wellbrained" }), body: other },
  ]);
  const port = Number(new URL(url).port);
  // The service goes away and comes back on the same address.
  const stop = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  const start = () => new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  const { app, page } = await launch(undefined, [], { env: { TAVORA_API_URL: url } });
  try {
    await openWorkspace(page, "poe2");
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-tab-browse").click();
    await page.getByTestId("catalog-install-wellbrained.tracker").click();
    await expect(page.getByTestId("catalog-add-wellbrained.tracker")).toBeVisible();
    await page.keyboard.press("Escape");

    // Offline, checking for updates says it could not check, never "up to date".
    await stop();
    await page.getByTestId("rail-settings").click();
    await page.getByTestId("settings-nav-modules").click();
    await page.getByTestId("check-module-updates").click();
    await expect(hostToast(page)).toHaveText("Can't check for updates. Check your connection and try again.");
    await expect(page.getByTestId("check-module-updates")).toHaveText("Couldn't check");
    await page.getByTestId("settings-close").click();

    // The list says what happened and offers Try again, which works once the service is back.
    await page.getByTestId("add-module").click();
    await page.getByTestId("module-tab-browse").click();
    const unreachable = page.getByTestId("catalog-unreachable");
    await expect(unreachable).toContainText("Can't reach community modules");
    await expect(unreachable).toContainText("Check your connection, then try again.");
    await start();
    await page.getByTestId("catalog-retry").click();
    await expect(page.getByTestId("catalog-wellbrained.other")).toBeVisible();

    // A module's page keeps what it has and offers Try again for the rest.
    await stop();
    await page.getByTestId("catalog-name").first().click(); // Other, by name
    const info = page.getByTestId("catalog-info-wellbrained.other");
    await expect(info.getByTestId("catalog-info-missing")).toBeVisible();
    await expect(info.getByTestId("catalog-reviews-missing")).toBeVisible();
    await start();
    await info.getByTestId("catalog-info-retry").click();
    await expect(info.getByTestId("catalog-info-missing")).toHaveCount(0);
    await info.getByTestId("catalog-reviews-retry").click();
    await expect(info.getByTestId("catalog-reviews-missing")).toHaveCount(0);
    await page.keyboard.press("Escape");

    // An install that can't reach the service says so on its card.
    await stop();
    await page.getByTestId("catalog-install-wellbrained.other").click();
    await expect(page.getByTestId("catalog-error-wellbrained.other")).toContainText("can't be reached");
  } finally {
    await app.close();
    server.close();
  }
});

test("the first-run welcome offers the catalog modules made for the game just added, and opens what is set up", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const owner = fingerprint(key);
  const tracker = await packed("wellbrained.tracker", "Tracker", key);
  const { url, server } = await catalogServer([
    { entry: listing("wellbrained.tracker", "Tracker", tracker, owner, { games: ["hollow-knight"], description: "Tracks your runs" }), body: tracker },
  ]);
  const { app, page, userData } = await launch(undefined, [], { seed: false, env: { TAVORA_API_URL: url } });
  try {
    for (let step = 0; step < 3; step++) await page.getByTestId("onboarding-next").click();
    await page.getByTestId("onboarding-pick-game").click();
    await page.getByTestId("onboarding-search").fill("hollow");
    await expect(page.getByTestId("onboarding-game-hollow-knight")).toBeVisible();
    await page.getByTestId("onboarding-search").press("Enter");
    // Optional and ticked: the module made for this game is offered, a game-free one is not.
    await expect(page.getByTestId("onboarding-offer")).toContainText("Tracker");
    await expect(page.getByTestId("onboarding-offer-sub")).toHaveText("Hollow Knight has Tracker made for it. Add them too?");
    await expect(page.getByTestId("onboarding-offer-wellbrained.tracker")).toBeChecked();
    await page.getByTestId("onboarding-setup").click();
    await expect(page.getByTestId("onboarding-ready")).toContainText("Hollow Knight");
    expect(await readdir(path.join(userData, "modules"))).toEqual(["wellbrained.tracker"]);
    await page.getByTestId("onboarding-next").click();
    await page.getByTestId("onboarding-later").click();
    await expect(panels(page, "wellbrained.tracker")).toHaveCount(1);
    await expect(panels(page, "tavora.notes")).toHaveCount(1);
  } finally {
    await app.close();
    server.close();
  }
});

test("the first-run welcome's Not now sets up nothing from the catalog", async () => {
  const key = generateKeyPairSync("ed25519").privateKey;
  const owner = fingerprint(key);
  const tracker = await packed("wellbrained.tracker", "Tracker", key);
  const { url, server } = await catalogServer([{ entry: listing("wellbrained.tracker", "Tracker", tracker, owner, { games: ["hollow-knight"] }), body: tracker }]);
  const { app, page, userData } = await launch(undefined, [], { seed: false, env: { TAVORA_API_URL: url } });
  try {
    for (let step = 0; step < 3; step++) await page.getByTestId("onboarding-next").click();
    await page.getByTestId("onboarding-pick-game").click();
    await page.getByTestId("onboarding-search").fill("hollow");
    await page.getByTestId("onboarding-search").press("Enter");
    await page.getByTestId("onboarding-not-now").click();
    await expect(page.getByTestId("onboarding-ready")).toBeVisible();
    await page.getByTestId("onboarding-next").click();
    await page.getByTestId("onboarding-later").click();
    await expect(page.getByTestId("workspace")).toBeVisible();
    await expect(panels(page, "wellbrained.tracker")).toHaveCount(0);
    expect(await readdir(path.join(userData, "modules")).catch(() => [])).toEqual([]);
  } finally {
    await app.close();
    server.close();
  }
});
