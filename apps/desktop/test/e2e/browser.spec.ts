// Browser panel gate tests (the threat model, B1 to B10). Web pages are
// served by a local test server; host resolver rules give it "public" names,
// so a page can be public and still be served from this machine.

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test, type ElectronApplication, type Page } from "@playwright/test";
import { FILE_SYSTEM_PICKERS, type FoundPickers, hostToast, launch, openModule, openWorkspace } from "./harness";

const BROWSER = "tavora.browser";
/** A name EasyList blocks (`||doubleclick.net^`), resolved to the test server. */
const AD_HOST = "securepubads.g.doubleclick.net";

let server: Server;
let tls: Server;
let port: number;
let tlsPort: number;
const hits: string[] = [];
/** The Referer of each request, by host, path and query. */
const referers = new Map<string, string | undefined>();
/** The User-Agent of each request, by path. */
const userAgents = new Map<string, string | undefined>();

/** openssl from PATH, or else the one Git for Windows ships (Windows has none of its own). */
function openssl(): string {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return "openssl";
  } catch {
    const git = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
    // git --exec-path is <Git>/mingw64/libexec/git-core; the openssl is in <Git>/usr/bin.
    const bundled = path.join(git, "..", "..", "..", "usr", "bin", "openssl.exe");
    if (existsSync(bundled)) return bundled;
    throw new Error("No openssl found: install one or put it on PATH (Git for Windows ships one in usr\\bin).");
  }
}

/** A public page address: the name is mapped to 127.0.0.1 by the host resolver rules. */
const publicUrl = (pathname: string) => `http://public.test:${port}${pathname}`;
const localUrl = (pathname: string) => `http://127.0.0.1:${port}${pathname}`;
const ARGS = () => [`--host-resolver-rules=MAP public.test 127.0.0.1, MAP other.test 127.0.0.1, MAP ${AD_HOST} 127.0.0.1`];

const PAGES: Record<string, (request: IncomingMessage) => string> = {
  "/page": () => `<title>Test page</title><h1>Hello</h1>`,
  // The policy module pages have: it keeps frames from loading anything, but an empty one needs nothing loaded.
  "/no-frames": () => `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'; child-src 'none'"><title>No frames</title><body></body>`,
  "/ads": () => `<title>Ads</title><script src="http://${AD_HOST}:${port}/tag/js/gpt.js"></script><h1>Ads</h1>`,
  "/opener": () => `<title>Opener</title>
    <a id="blank" href="${publicUrl("/page")}" target="_blank" style="position:fixed;inset:0;display:block">open</a>
    <script>window.openNow = () => window.open(${JSON.stringify(publicUrl("/popup"))}) === null;</script>`,
  "/burst": () => `<title>Burst</title>
    <div id="burst" style="position:fixed;inset:0"></div>
    <script>document.getElementById("burst").addEventListener("click", () => { for (let i = 0; i < 5; i++) window.open(${JSON.stringify(publicUrl("/page"))} + "?n=" + i); });</script>`,
  "/video": () => `<title>Video</title>
    <div id="player" style="position:fixed;inset:0;background:#123"></div>
    <script>document.getElementById("player").addEventListener("click", () => document.getElementById("player").requestFullscreen());</script>`,
  "/download-page": () => `<title>Download</title>`,
  "/redirect-file": () => "",
  "/redirect-local": () => "",
  "/redirect-other": () => "",
  "/landing": () => `<title>Landing</title><h1>Landing</h1>`,
  "/to-shared": () => `<title>To shared</title>
    <a id="go" href="${publicUrl("/landing?via=click")}" style="position:fixed;inset:0;display:block">go</a>`,
  "/workers": () => `<title>Workers</title>
    <script>
      window.answered = {};
      const got = (event) => Object.assign(answered, event.data);
      new SharedWorker("/shared-worker.js").port.onmessage = got;
      navigator.serviceWorker.onmessage = got;
      navigator.serviceWorker.register("/service-worker.js").then(() => navigator.serviceWorker.ready).then((ready) => ready.active.postMessage(null));
    </script>`,
};

/** Workers that make a request and then tell the page. */
const SCRIPTS: Record<string, string> = {
  "/shared-worker.js": `onconnect = (event) => fetch("/from-shared-worker").then(() => event.ports[0].postMessage({ shared: true }));`,
  "/service-worker.js": `onmessage = (event) => event.waitUntil(fetch("/from-service-worker").then(() => event.source.postMessage({ service: true })));`,
};

function handle(request: IncomingMessage, response: ServerResponse) {
  const url = new URL(request.url ?? "/", "http://x");
  hits.push(`${request.headers.host?.split(":")[0]}${url.pathname}`);
  userAgents.set(url.pathname, request.headers["user-agent"]);
  referers.set(`${request.headers.host?.split(":")[0]}${url.pathname}${url.search}`, request.headers.referer);
  if (url.pathname === "/redirect-file") return response.writeHead(302, { Location: "file:///etc/passwd" }).end();
  if (url.pathname === "/redirect-local") return response.writeHead(302, { Location: localUrl("/redirected") }).end();
  if (url.pathname === "/redirect-other") return response.writeHead(302, { Location: `http://other.test:${port}/page?via=redirect` }).end();
  if (url.pathname === "/download") {
    response.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": 'attachment; filename="tavora-e2e.bin"' });
    return response.end("payload");
  }
  const script = SCRIPTS[url.pathname];
  if (script) return response.writeHead(200, { "Content-Type": "text/javascript" }).end(script);
  const page = PAGES[url.pathname];
  response.writeHead(200, { "Content-Type": page ? "text/html" : "text/plain" });
  response.end(page ? page(request) : "reached");
}

test.beforeAll(async () => {
  server = createServer(handle);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
  // A self-signed certificate, which a page must never be opened with.
  const dir = mkdtempSync(path.join(tmpdir(), "tavora-tls-"));
  execFileSync(openssl(), ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-subj", "/CN=public.test", "-days", "1", "-keyout", path.join(dir, "key.pem"), "-out", path.join(dir, "cert.pem")], { stdio: "ignore" });
  tls = createHttpsServer({ key: readFileSync(path.join(dir, "key.pem")), cert: readFileSync(path.join(dir, "cert.pem")) }, handle);
  await new Promise<void>((resolve) => tls.listen(0, "127.0.0.1", resolve));
  tlsPort = (tls.address() as AddressInfo).port;
});

test.afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => tls.close(resolve));
});

test.beforeEach(() => {
  hits.length = 0;
});

function address(page: Page) {
  return page.locator('[data-testid^="browser-address-"]').first();
}

async function go(page: Page, url: string) {
  await address(page).click();
  await address(page).fill(url);
  await address(page).press("Enter");
}

/** The contents of the Browser panel's page, found by its address. */
async function pageUrls(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .map((contents) => contents.getURL())
      .filter((url) => url.startsWith("http")),
  );
}

/** Runs JavaScript in the Browser page whose address starts with `prefix`. */
async function inPage<T>(app: ElectronApplication, prefix: string, script: string): Promise<T> {
  return app.evaluate(
    async ({ webContents }, { prefix, script }) => {
      const contents = webContents.getAllWebContents().find((item) => item.getURL().startsWith(prefix));
      if (!contents) throw new Error(`no page at ${prefix}`);
      return contents.executeJavaScript(script, true);
    },
    { prefix, script },
  ) as Promise<T>;
}

/** A real click (a trusted input event) in the middle of the page at `prefix`. */
async function clickPage(app: ElectronApplication, prefix: string) {
  await app.evaluate(({ webContents }, prefix) => {
    const contents = webContents.getAllWebContents().find((item) => item.getURL().startsWith(prefix))!;
    for (const type of ["mouseDown", "mouseUp"] as const) contents.sendInputEvent({ type, x: 100, y: 100, button: "left", clickCount: 1 });
  }, prefix);
}

async function pressInPage(app: ElectronApplication, prefix: string, keyCode: string) {
  await app.evaluate(({ webContents }, { prefix, keyCode }) => {
    const contents = webContents.getAllWebContents().find((item) => item.getURL().startsWith(prefix))!;
    contents.focus();
    contents.sendInputEvent({ type: "keyDown", keyCode });
    contents.sendInputEvent({ type: "keyUp", keyCode });
  }, { prefix, keyCode });
}

async function waitForPage(app: ElectronApplication, prefix: string) {
  await expect.poll(async () => (await pageUrls(app)).some((url) => url.startsWith(prefix))).toBe(true);
  await expect.poll(() => inPage(app, prefix, "document.readyState").catch(() => null)).toBe("complete");
}

test("a page cannot reach Tavora, modules, other schemes or the local network (B1–B3, B7)", async () => {
  const { app, page } = await launch(undefined, [], { args: ARGS() });
  await openModule(page, BROWSER);
  await go(page, publicUrl("/page"));
  await waitForPage(app, publicUrl("/page"));
  await expect(page.locator('[data-panel-tab][data-module-id="tavora.browser"]')).toContainText("Test page");
  await expect(page.getByTestId("browser-not-secure")).toBeVisible();

  // B1: nothing of Node, Electron or the host in the page.
  const globals = await inPage<Record<string, string>>(
    app,
    publicUrl("/"),
    `({ require: typeof require, process: typeof process, ipcRenderer: typeof ipcRenderer, electron: typeof electron, tavoraHost: typeof tavoraHost, tavora: typeof tavora })`,
  );
  for (const [name, type] of Object.entries(globals)) expect(type, `${name} must not exist`).toBe("undefined");

  // B2 and B7: module files and this PC are out of reach from a public page.
  const probes = await inPage<Record<string, boolean>>(
    app,
    publicUrl("/"),
    `(async () => {
      const ok = (promise) => promise.then(() => true, () => false);
      const image = (src) => new Promise((resolve) => { const img = new Image(); img.onload = () => resolve(true); img.onerror = () => resolve(false); img.src = src; });
      const frame = document.createElement("iframe");
      frame.src = ${JSON.stringify(localUrl("/frame"))};
      document.body.append(frame);
      await new Promise((resolve) => setTimeout(resolve, 500));
      return {
        moduleFile: await ok(fetch("tavora-module://tavora.notes/tavora.module.json")),
        localFetch: await ok(fetch(${JSON.stringify(localUrl("/secret"))}, { mode: "no-cors" })),
        localImage: await image(${JSON.stringify(localUrl("/pixel"))}),
        loopbackName: await ok(fetch("http://localhost:${port}/secret2", { mode: "no-cors" })),
        fileFetch: await ok(fetch("file:///etc/hostname")),
      };
    })()`,
  );
  for (const [probe, reached] of Object.entries(probes)) expect(reached, `${probe} must fail`).toBe(false);
  expect(hits.filter((hit) => !hit.startsWith("public.test"))).toEqual([]);

  // B3 and B7: the page cannot take the panel to another scheme or to this PC.
  for (const target of ["file:///etc/passwd", "tavora-module://tavora.notes/dist/index.html", "steam://run/730", localUrl("/local-nav")]) {
    await inPage(app, publicUrl("/"), `location.href = ${JSON.stringify(target)}; null`);
    // A refused navigation changes nothing to wait for: give a wrong one time to show.
    await page.waitForTimeout(400);
    expect(await pageUrls(app)).toEqual([publicUrl("/page")]);
  }
  // Nor can a redirect.
  for (const target of ["/redirect-file", "/redirect-local"]) {
    await inPage(app, publicUrl("/"), `location.href = ${JSON.stringify(target)}; null`);
    // As above: a refused redirect leaves nothing to wait for.
    await page.waitForTimeout(400);
    expect((await pageUrls(app)).some((url) => url.startsWith("file:") || url.startsWith(localUrl("/")))).toBe(false);
  }
  expect(hits).not.toContain("127.0.0.1/local-nav");
  expect(hits).not.toContain("127.0.0.1/redirected");

  // What the user types may be local, and a local page may use local addresses.
  await go(page, localUrl("/page"));
  await waitForPage(app, localUrl("/page"));
  expect(await inPage(app, localUrl("/"), `fetch("/secret").then((r) => r.text())`)).toBe("reached");

  // B6: permissions are denied.
  const permissions = await inPage<Record<string, string>>(
    app,
    localUrl("/"),
    `(async () => ({
      notifications: await Notification.requestPermission(),
      geolocation: await new Promise((resolve) => navigator.geolocation.getCurrentPosition(() => resolve("granted"), (error) => resolve("denied " + error.code))),
      camera: await navigator.mediaDevices.getUserMedia({ video: true }).then(() => "granted", (error) => "denied " + error.name),
    }))()`,
  );
  expect(permissions.notifications).toBe("denied");
  expect(permissions.geolocation).toBe("denied 1");
  expect(permissions.camera).not.toBe("granted");

  await app.close();
});

test("a page in the Browser panel has none of Chromium's file system pickers, nor has a frame of its own", async () => {
  const { app, page } = await launch(undefined, [], { args: ARGS() });
  await openModule(page, BROWSER);
  // Pages on this PC are a secure context, like https pages: Chromium has the pickers only there.
  await go(page, localUrl("/no-frames"));
  await waitForPage(app, localUrl("/no-frames"));
  expect(await inPage<FoundPickers>(app, localUrl("/"), FILE_SYSTEM_PICKERS)).toEqual({ secure: true, page: [], frame: [] });

  // The control: the same page in a window without the app's switch, its own pickers taken away as the module preload
  // does. An empty frame still has them, so the check above can fail, and it is the switch that closes them.
  const control = await app.evaluate(
    async ({ app, BrowserWindow }, { url, script }) => {
      app.commandLine.removeSwitch("disable-blink-features");
      // With a feature list of its own a window never takes a spare process, which still has the app's switch.
      const window = new BrowserWindow({ show: false, webPreferences: { partition: "picker-control", sandbox: true, disableBlinkFeatures: "FileSystemObserver" } });
      await window.loadURL(url);
      const found: unknown = await window.webContents.executeJavaScript(script);
      window.destroy();
      return found;
    },
    { url: localUrl("/no-frames"), script: `for (const name of ["showOpenFilePicker", "showSaveFilePicker", "showDirectoryPicker"]) delete window[name]; ${FILE_SYSTEM_PICKERS}` },
  );
  expect(control).toEqual({ secure: true, page: [], frame: ["showOpenFilePicker", "showSaveFilePicker", "showDirectoryPicker"] });

  await app.close();
});

test("requests of a page and its workers carry one user agent, without Tavora's name", async () => {
  // Service workers need https; the test's public name counts as that here.
  const { app, page } = await launch(undefined, [], { args: [...ARGS(), `--unsafely-treat-insecure-origin-as-secure=${publicUrl("")}`] });
  await openModule(page, BROWSER);
  await go(page, publicUrl("/workers"));
  await waitForPage(app, publicUrl("/workers"));
  await expect.poll(async () => Object.keys(await inPage<Record<string, unknown>>(app, publicUrl("/"), "answered")).sort()).toEqual(["service", "shared"]);

  const agent = await inPage<string>(app, publicUrl("/"), "navigator.userAgent");
  expect(agent).toMatch(/ Chrome\/\d+\.0\.0\.0 Safari\/537\.36 Electron\/[\d.]+$/);
  expect(agent).not.toMatch(/tavora/i);
  for (const request of ["/workers", "/shared-worker.js", "/from-shared-worker", "/service-worker.js", "/from-service-worker"]) {
    expect(userAgents.get(request), request).toBe(agent);
  }
  await app.close();
});

test("new windows open as a Browser tab only after a click, and downloads are refused (B4, B5)", async () => {
  const { app, page } = await launch(undefined, [], { args: ARGS() });
  await openModule(page, BROWSER);
  await go(page, publicUrl("/opener"));
  await waitForPage(app, publicUrl("/opener"));

  // B4: a popup nobody asked for is dropped; no window ever opens.
  expect(await inPage(app, publicUrl("/"), "window.openNow()")).toBe(true);
  // A dropped popup leaves nothing to wait for: give a wrong one time to show.
  await page.waitForTimeout(500);
  expect(hits).not.toContain("public.test/popup");
  // A clicked target=_blank link opens as a new Browser tab, not a window.
  await clickPage(app, publicUrl("/opener"));
  await waitForPage(app, publicUrl("/page"));
  // Both are tabs of one group; only the shown tab draws its toolbar.
  await expect(page.locator('[data-panel-tab][data-module-id="tavora.browser"]')).toHaveCount(2);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  // One click opens one tab, however many windows the page asks for.
  await go(page, publicUrl("/burst"));
  await waitForPage(app, publicUrl("/burst"));
  await clickPage(app, publicUrl("/burst"));
  await waitForPage(app, publicUrl("/page?n=0"));
  // One click opens one tab: the others the page asked for must not show up late, so a count right now proves nothing.
  await page.waitForTimeout(500);
  await expect(page.locator('[data-panel-tab][data-module-id="tavora.browser"]')).toHaveCount(3);

  // B5: a download is refused and the user is told.
  const downloads = await app.evaluate(({ app }) => app.getPath("downloads"));
  await inPage(app, publicUrl("/"), `location.href = "/download"; null`);
  await expect(hostToast(page).getByText("Tavora doesn't download files.")).toBeVisible();
  expect(() => readFileSync(path.join(downloads, "tavora-e2e.bin"))).toThrow();

  await app.close();
});

test("certificate errors are never clicked through (B8)", async () => {
  const { app, page } = await launch(undefined, [], { args: ARGS() });
  await openModule(page, BROWSER);
  await go(page, `https://public.test:${tlsPort}/page`);
  await expect(page.locator('[data-testid^="browser-error-"]')).toContainText("certificate");
  expect(hits).toEqual([]);
  await app.close();
});

test("ads are blocked unless allowed for the site", async () => {
  const { app, page } = await launch(undefined, [], { args: ARGS() });
  await openModule(page, BROWSER);
  await go(page, publicUrl("/ads"));
  await waitForPage(app, publicUrl("/ads"));
  await expect(page.getByTestId("browser-adblock")).not.toHaveAttribute("data-blocked", "0");
  expect(hits).not.toContain(`${AD_HOST}/tag/js/gpt.js`);

  // Allowing ads reloads nothing by itself; the next load lets them through.
  await page.getByTestId("browser-adblock").click();
  await expect(page.getByTestId("browser-adblock")).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("browser-reload").click();
  await expect.poll(() => hits).toContain(`${AD_HOST}/tag/js/gpt.js`);
  await app.close();
});

test("sign-ins are per workspace unless the site is shared, and the panel reopens where it was (B10)", async () => {
  const first = await launch(undefined, [], { args: ARGS() });
  let { app, page } = first;
  const cookie = (url: string) => inPage<string>(app, url, "document.cookie");

  await openModule(page, BROWSER);
  await go(page, publicUrl("/page"));
  await waitForPage(app, publicUrl("/page"));
  await inPage(app, publicUrl("/"), `document.cookie = "who=poe2; max-age=3600"; null`);

  // Another game's Browser has its own cookies.
  await openWorkspace(page, "satisfactory");
  await openModule(page, BROWSER);
  await go(page, publicUrl("/page"));
  await waitForPage(app, publicUrl("/page"));
  expect(await cookie(publicUrl("/"))).toBe("");

  // Signed in for all workspaces: the site moves to the shared session.
  await page.getByTestId("browser-shared").click();
  await expect(page.getByTestId("browser-shared")).toHaveAttribute("aria-pressed", "true");
  await waitForPage(app, publicUrl("/page"));
  await inPage(app, publicUrl("/"), `document.cookie = "shared=yes; max-age=3600"; null`);
  await openWorkspace(page, "poe2");
  await waitForPage(app, publicUrl("/page"));
  await expect(page.getByTestId("browser-shared")).toHaveAttribute("aria-pressed", "true");
  expect(await cookie(publicUrl("/"))).toBe("shared=yes");
  // Other sites stay per game.
  await go(page, `http://other.test:${port}/page`);
  await waitForPage(app, `http://other.test:${port}/page`);
  await expect(page.getByTestId("browser-shared")).toHaveAttribute("aria-pressed", "false");
  const inShared = (prefix: string) =>
    app.evaluate(({ session, webContents }, prefix) => webContents.getAllWebContents().find((item) => item.getURL().startsWith(prefix))!.session === session.fromPartition("persist:browser"), prefix);
  // A page that sends itself to a shared site without a click doesn't take its cookies along: the panel asks first.
  await inPage(app, `http://other.test:${port}/page`, `location.href = ${JSON.stringify(publicUrl("/landing?via=script"))}; null`);
  const asked = page.locator('[data-testid^="browser-error-"]');
  await expect(asked).toContainText("This page wants to open another site.");
  expect(hits).not.toContain("public.test/landing");
  // Stay on this page: the page shows again; asked again, Open goes there.
  await asked.getByRole("button", { name: "Stay on this page" }).click();
  await expect(asked).toBeHidden();
  await inPage(app, `http://other.test:${port}/page`, `location.href = ${JSON.stringify(publicUrl("/landing?via=script"))}; null`);
  await expect(asked).toContainText("This page wants to open another site.");
  await asked.getByRole("button", { name: "Open", exact: true }).click();
  await waitForPage(app, publicUrl("/landing?via=script"));
  expect(await inShared(publicUrl("/landing?via=script"))).toBe(true);
  expect(referers.get("public.test/landing?via=script")).toBeUndefined();
  // A link the user clicks takes the page there, with the page's origin as the referrer.
  await go(page, `http://other.test:${port}/to-shared`);
  await waitForPage(app, `http://other.test:${port}/to-shared`);
  await clickPage(app, `http://other.test:${port}/to-shared`);
  await waitForPage(app, publicUrl("/landing?via=click"));
  expect(await inShared(publicUrl("/landing?via=click"))).toBe(true);
  expect(referers.get("public.test/landing?via=click")).toBe(`http://other.test:${port}/`);
  // A redirect from a shared site to another one ends in the game's session too, as a link would.
  await go(page, publicUrl("/redirect-other"));
  const redirected = `http://other.test:${port}/page?via=redirect`;
  await waitForPage(app, redirected);
  expect(hits).toContain("public.test/redirect-other");
  const shared = await app.evaluate(({ session, webContents }, prefix) => webContents.getAllWebContents().find((item) => item.getURL().startsWith(prefix))!.session === session.fromPartition("persist:browser"), redirected);
  expect(shared).toBe(false);
  await expect(page.getByTestId("browser-shared")).toHaveAttribute("aria-pressed", "false");

  // The panel opens where it was after a restart.
  await app.close();
  ({ app, page } = await launch(first.userData, [], { args: ARGS() }));
  await waitForPage(app, `http://other.test:${port}/page`);
  await app.close();
});

test("fullscreen video fills the panel, never the window", async () => {
  const { app, page } = await launch(undefined, [], { args: ARGS() });
  await openModule(page, BROWSER);
  await go(page, publicUrl("/video"));
  await waitForPage(app, publicUrl("/video"));
  const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getContentBounds());

  await clickPage(app, publicUrl("/video"));
  await expect(page.getByTestId("browser-exit-fullscreen")).toBeVisible();
  expect(await inPage(app, publicUrl("/"), "document.fullscreenElement?.id ?? null")).toBe("player");
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.isFullScreen())).toBe(false);
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getContentBounds())).toEqual(before);
  // The page fills the panel's page area, not the screen.
  const size = await inPage<{ width: number; height: number }>(app, publicUrl("/"), "({ width: innerWidth, height: innerHeight })");
  const area = await page.locator('[data-testid^="panel-content-"]').first().boundingBox();
  expect(Math.abs(size.width - area!.width)).toBeLessThanOrEqual(2);
  expect(Math.abs(size.height - area!.height)).toBeLessThanOrEqual(2);

  await pressInPage(app, publicUrl("/video"), "Escape");
  await expect(page.getByTestId("browser-exit-fullscreen")).toHaveCount(0);
  expect(await inPage(app, publicUrl("/"), "document.fullscreenElement")).toBeNull();
  await app.close();
});
