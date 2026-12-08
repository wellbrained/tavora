import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JsonValue } from "@tavora/sdk/protocol";
import { GAME_OVERLAY_ORIGIN, SAMPLE_CHECK_MS, sampledSource, serveGameOverlay, type GameOverlaySource } from "./game-overlay-page";
import { OVERLAY_CSP } from "./overlays";
import { setOverlayFont } from "./overlay-font";

let dir: string;
let root: string;

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "tavora-game-overlay-page-"));
  root = path.join(dir, "module");
  await mkdir(path.join(root, "dist", "assets"), { recursive: true });
  await writeFile(path.join(root, "dist", "overlay.html"), "<!doctype html><script src=./assets/overlay.js></script>");
  await writeFile(path.join(root, "dist", "assets", "overlay.js"), "console.log('hi')");
  await writeFile(path.join(root, "secret.txt"), "not for the overlay");
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** A source whose state the test can change. */
function source(initial: JsonValue | null = null) {
  const watchers = new Set<(state: JsonValue | null | undefined) => void>();
  let state = initial;
  let page: { root: string; entry: string } | null = { root, entry: "dist/overlay.html" };
  return {
    value: {
      page: () => page,
      state: () => state,
      watch: (fn) => (watchers.add(fn), () => void watchers.delete(fn)),
      picture: () => null,
    } satisfies GameOverlaySource,
    watchers,
    publish(next: JsonValue | null | undefined) {
      if (next !== undefined) state = next;
      for (const fn of [...watchers]) fn(next);
    },
    goAway: () => (page = null),
  };
}

const get = (src: GameOverlaySource, pathname: string, init?: RequestInit) => serveGameOverlay(new Request(`${GAME_OVERLAY_ORIGIN}${pathname}`, init), src);

describe("serveGameOverlay", () => {
  it("serves the overlay page, and the files next to it, under the strict policy", async () => {
    const { value } = source();
    const page = await get(value, "/");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("overlay.js");
    expect(page.headers.get("content-security-policy")).toBe(OVERLAY_CSP);
    expect(page.headers.get("content-type")).toContain("text/html");
    const script = await get(value, "/assets/overlay.js");
    expect(script.status).toBe(200);
    expect(await script.text()).toBe("console.log('hi')");
  });

  it("serves only files inside the module package, and only as the page's neighbours", async () => {
    await symlink(path.join(root, "secret.txt"), path.join(root, "dist", "link.txt")).catch(() => undefined);
    const { value } = source();
    expect((await get(value, "/../secret.txt")).status).toBe(404);
    expect((await get(value, "/%2e%2e/secret.txt")).status).toBe(404);
    expect((await get(value, "/assets/%2e%2e/%2e%2e/secret.txt")).status).toBe(404);
    expect((await get(value, "/missing.js")).status).toBe(404);
    expect((await get(value, "/assets")).status).toBe(404);
  });

  it("refuses other hosts and methods, and everything once the module is gone", async () => {
    const src = source();
    expect((await serveGameOverlay(new Request("tavora-overlay://elsewhere/"), src.value)).status).toBe(404);
    expect((await get(src.value, "/", { method: "POST", body: "x" })).status).toBe(405);
    src.goAway();
    expect((await get(src.value, "/")).status).toBe(404);
    expect((await get(src.value, "/_state")).status).toBe(404);
  });

  it("sends the published state as server-sent events, the first one right away, as watchOverlay expects", async () => {
    const src = source({ value: 1 });
    const response = await get(src.value, "/_state");
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    const reader = response.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    const until = async (needle: string) => {
      while (!text.includes(needle)) text += decoder.decode((await reader.read()).value);
    };
    await until(`data: {"state":{"value":1},"font":"inter"}\n\n`);
    src.publish({ value: 2 });
    await until(`data: {"state":{"value":2},"font":"inter"}\n\n`);
    // Another font: the same state again, with it.
    try {
      setOverlayFont({ id: "saira", family: '"Tavora Saira", system-ui, sans-serif' });
      await until(`data: {"state":{"value":2},"font":"saira"}\n\n`);
    } finally {
      setOverlayFont(undefined);
    }
    await until(`data: {"state":{"value":2},"font":"inter"}\n\n`);
    src.publish(null);
    await until(`data: {"state":null,"font":"inter"}\n\n`);
    await reader.cancel();
    expect(src.watchers.size).toBe(0);
  });

  it("serves the interface font next to the page", async () => {
    const response = await get(source().value, "/_font.css");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("text/css");
    const css = await response.text();
    expect(css).toContain('font-family: "Inter Variable"');
    expect(css).toContain("--tavora-font-sans");
  });

  it("ends the stream at once when the overlay has no link, so the page asks again", async () => {
    const src = source(null);
    const reader = (await get({ ...src.value, watch: () => null }, "/_state")).body!.getReader();
    let done = false;
    for (let i = 0; i < 5 && !done; i++) done = (await reader.read()).done;
    expect(done).toBe(true);
  });

  it("ends the stream when the link goes away, so the page asks again", async () => {
    const src = source(null);
    const reader = (await get(src.value, "/_state")).body!.getReader();
    await reader.read();
    src.publish(undefined);
    let done = false;
    for (let i = 0; i < 5 && !done; i++) done = (await reader.read()).done;
    expect(done).toBe(true);
    expect(src.watchers.size).toBe(0);
  });

  it("stops watching when the request is cancelled", async () => {
    const src = source(null);
    const controller = new AbortController();
    const response = await get(src.value, "/_state", { signal: controller.signal });
    await response.body!.getReader().read();
    controller.abort();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(src.watchers.size).toBe(0);
  });
});

describe("sampledSource", () => {
  afterEach(() => vi.useRealTimers());

  it("gives the sample while nothing is published, and the published state at once when it comes", () => {
    const src = source(null);
    let sample: JsonValue | undefined = { mode: "build" };
    const sampled = sampledSource(src.value, () => sample);
    expect(sampled.state()).toEqual({ mode: "build" });
    const heard: (JsonValue | null | undefined)[] = [];
    const stop = sampled.watch((state) => heard.push(state))!;
    src.publish({ live: 1 });
    expect(sampled.state()).toEqual({ live: 1 });
    // Back to nothing: the sample again; without one, nothing.
    src.publish(null);
    sample = undefined;
    src.publish(null);
    expect(heard).toEqual([{ live: 1 }, { mode: "build" }, null]);
    stop();
    expect(src.watchers.size).toBe(0);
  });

  it("keeps the stream open without a link, hears the first publish once there is one, and sends a new sample", () => {
    vi.useFakeTimers();
    const src = source(null);
    let linked = false;
    const unlinked = { ...src.value, watch: (fn: Parameters<GameOverlaySource["watch"]>[0]) => (linked ? src.value.watch(fn) : null) };
    let sample: JsonValue = { n: 1 };
    const heard: (JsonValue | null | undefined)[] = [];
    const stop = sampledSource(unlinked, () => sample).watch((state) => heard.push(state));
    expect(stop).not.toBeNull();
    sample = { n: 2 };
    vi.advanceTimersByTime(SAMPLE_CHECK_MS);
    expect(heard).toEqual([{ n: 2 }]);
    // The same sample again, as a new copy (the panel listed its things again): nothing new to send.
    sample = { n: 2 };
    vi.advanceTimersByTime(SAMPLE_CHECK_MS);
    expect(heard).toEqual([{ n: 2 }]);
    // The first publish makes the link; the next look hears what it has, and later changes come at once.
    linked = true;
    src.publish({ live: 1 });
    vi.advanceTimersByTime(SAMPLE_CHECK_MS);
    src.publish({ live: 2 });
    expect(heard).toEqual([{ n: 2 }, { live: 1 }, { live: 2 }]);
    stop!();
    expect(src.watchers.size).toBe(0);
    vi.advanceTimersByTime(SAMPLE_CHECK_MS * 3);
    expect(heard).toHaveLength(3);
  });

  it("ends the stream when the link goes away, as the source does", () => {
    const src = source({ live: 1 });
    const heard: (JsonValue | null | undefined)[] = [];
    sampledSource(src.value, () => ({ n: 1 })).watch((state) => heard.push(state));
    src.publish(undefined);
    expect(heard).toEqual([undefined]);
  });
});
