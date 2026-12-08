import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GAME_OVERLAY_ORIGIN, sampledSource, serveGameOverlay, type GameOverlaySource } from "./game-overlay-page";
import { OVERLAY_PICTURE_LIMITS, OverlayPictures, pictureIdOf, serveOverlayPicturePut, type OverlayPictureLimits, type PictureScope } from "./overlay-pictures";

const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
/** A PNG's signature and IHDR, padded to `size` bytes; `seed` makes it another picture. */
function png(width = 28, height = 28, seed = 0, size = 40): Uint8Array {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), 0x49, 0x48, 0x44, 0x52, ...be32(width), ...be32(height), 8, 6, 0, 0, 0, ...be32(seed)];
  const bytes = new Uint8Array(Math.max(size, head.length));
  bytes.set(head);
  return bytes;
}

/** A request body in the given pieces. */
async function* pieces(...parts: Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield part;
}

const scope = (workspaceId = "elden", moduleId = "wellbrained.streamsuite", owner = "pub-a"): PictureScope => ({ owner, moduleId, workspaceId });
const limits = (more: Partial<OverlayPictureLimits> = {}): OverlayPictureLimits => ({ ...OVERLAY_PICTURE_LIMITS, ...more });
const failure = (promise: Promise<unknown>) => promise.then(() => undefined, (error: unknown) => error);

describe("OverlayPictures", () => {
  it("keeps a picture under an id from its bytes, with its size, and gives it back to its own module and workspace only", async () => {
    const store = new OverlayPictures();
    const info = await store.put(scope(), pieces(png(28, 20)));
    expect(info).toEqual({ id: expect.stringMatching(/^[0-9a-f]{32}$/), width: 28, height: 20 });
    expect(store.get(scope(), info.id)).toMatchObject({ id: info.id, type: "image/png", width: 28, height: 20, bytes: png(28, 20) });
    // Another workspace, another module, the same module of another publisher: nothing.
    expect(store.get(scope("poe2"), info.id)).toBeNull();
    expect(store.get(scope("elden", "wellbrained.other"), info.id)).toBeNull();
    expect(store.get(scope("elden", "wellbrained.streamsuite", "pub-b"), info.id)).toBeNull();
    expect(store.get(scope(), "f".repeat(32))).toBeNull();
    expect(store.get(scope(), "../x")).toBeNull();
  });

  it("gives the same bytes the same id and keeps them once", async () => {
    const store = new OverlayPictures();
    const a = await store.put(scope(), pieces(png().subarray(0, 10), png().subarray(10)));
    const b = await store.put(scope(), pieces(png()));
    expect(b).toEqual(a);
    expect(store.usage(scope())).toEqual({ count: 1, bytes: 40 });
    // The id is the same in another workspace, but it is that workspace's own copy.
    expect((await store.put(scope("poe2"), pieces(png()))).id).toBe(a.id);
    expect(store.usage()).toEqual({ count: 2, bytes: 80 });
    expect((await store.put(scope(), pieces(png(28, 28, 1)))).id).not.toBe(a.id);
  });

  it("reads real pictures", async () => {
    const store = new OverlayPictures();
    const root = path.join(import.meta.dirname, "..", "..", "..", "..");
    const jpeg = await readFile(path.join(root, "brand", "app-icons", "tavora-flame-dark-1024.jpg"));
    const icon = await readFile(path.join(root, "apps", "desktop", "assets", "icon-256.png"));
    // A real 1024 × 1024 JPEG is at the limit but under 1 MB.
    const photo = await store.put(scope(), pieces(jpeg));
    expect(photo).toMatchObject({ width: 1024, height: 1024 });
    expect(store.get(scope(), photo.id)?.type).toBe("image/jpeg");
    const { id } = await store.put(scope(), pieces(icon));
    expect(store.get(scope(), id)).toMatchObject({ type: "image/png", width: 256, height: 256 });
  });

  it("refuses what is no picture of the kinds it knows, empty, or larger than the limit in pixels", async () => {
    const store = new OverlayPictures();
    for (const body of [new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), new TextEncoder().encode("<!doctype html><script>alert(1)</script>"), new Uint8Array(), png().subarray(0, 20), png(1025, 1), png(1, 1025), png(0, 5)]) {
      expect(await failure(store.put(scope(), pieces(body)))).toMatchObject({ code: "INVALID_PARAMS" });
    }
    expect(await store.put(scope(), pieces(png(1024, 1024)))).toMatchObject({ width: 1024, height: 1024 });
    expect(store.usage()).toEqual({ count: 1, bytes: 40 });
  });

  it("refuses a picture past the limit in bytes as it comes, reading no further", async () => {
    const store = new OverlayPictures(limits({ maxPictureBytes: 100 }));
    let read = 0;
    async function* endless(): AsyncGenerator<Uint8Array> {
      yield png(1, 1, 0, 60);
      for (;;) {
        read++;
        if (read > 3) throw new Error("read past the limit");
        yield new Uint8Array(60);
      }
    }
    expect(await failure(store.put(scope(), endless()))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    expect(read).toBe(1);
    // Said too large up front: refused before anything is read.
    let touched = false;
    async function* never(): AsyncGenerator<Uint8Array> {
      touched = true;
      yield png();
    }
    expect(await failure(store.put(scope(), never(), 101))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    expect(touched).toBe(false);
    expect(await store.put(scope(), pieces(png(1, 1, 0, 100)))).toMatchObject({ width: 1 });
  });

  it("drops the picture used longest ago when a module's pictures in a workspace are too many", async () => {
    const store = new OverlayPictures(limits({ maxPictures: 3 }));
    const ids: string[] = [];
    for (let seed = 0; seed < 3; seed++) ids.push((await store.put(scope(), pieces(png(1, 1, seed)))).id);
    // Shown: the first is used now, so the second goes first.
    expect(store.get(scope(), ids[0]!)).not.toBeNull();
    const fourth = await store.put(scope(), pieces(png(1, 1, 3)));
    expect(store.get(scope(), ids[1]!)).toBeNull();
    // Handed over again: the third is used now, so the first goes next.
    await store.put(scope(), pieces(png(1, 1, 2)));
    await store.put(scope(), pieces(png(1, 1, 4)));
    expect(store.get(scope(), ids[0]!)).toBeNull();
    expect(store.get(scope(), ids[2]!)).not.toBeNull();
    expect(store.get(scope(), fourth.id)).not.toBeNull();
    expect(store.usage(scope()).count).toBe(3);
    // Other workspaces are not touched.
    await store.put(scope("poe2"), pieces(png(1, 1, 9)));
    expect(store.usage(scope("poe2")).count).toBe(1);
  });

  it("drops the oldest when a module's pictures in a workspace are too large, and every module's together", async () => {
    const store = new OverlayPictures(limits({ maxScopeBytes: 100, maxTotalBytes: 150 }));
    const a = await store.put(scope(), pieces(png(1, 1, 1)));
    const b = await store.put(scope(), pieces(png(1, 1, 2)));
    await store.put(scope(), pieces(png(1, 1, 3)));
    expect(store.get(scope(), a.id)).toBeNull();
    expect(store.usage(scope())).toEqual({ count: 2, bytes: 80 });
    // Another module's picture goes over all modules' 150 bytes: the one used longest ago of any module goes.
    await store.put(scope("elden", "wellbrained.other"), pieces(png(1, 1, 4)));
    await store.put(scope("elden", "wellbrained.other"), pieces(png(1, 1, 5)));
    expect(store.get(scope(), b.id)).toBeNull();
    expect(store.usage()).toEqual({ count: 3, bytes: 120 });
  });

  it("limits what one module hands over a minute, in every workspace together", async () => {
    let now = 1_000_000;
    const store = new OverlayPictures(limits({ maxBytesPerMinute: 100 }), () => now);
    await store.put(scope(), pieces(png(1, 1, 1)));
    await store.put(scope("poe2"), pieces(png(1, 1, 2)));
    expect(await failure(store.put(scope(), pieces(png(1, 1, 3))))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    // Past it now, so the next is refused before it is read; another module has its own.
    expect(await failure(store.put(scope(), pieces(png(1, 1, 4))))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    expect(await store.put(scope("elden", "wellbrained.other"), pieces(png(1, 1, 5)))).toMatchObject({ width: 1 });
    now += 60_001;
    expect(await store.put(scope(), pieces(png(1, 1, 6)))).toMatchObject({ width: 1 });
  });

  it("refuses a fifth picture of a module while four are on their way", async () => {
    const store = new OverlayPictures(limits({ maxUploads: 4 }));
    const gates: (() => void)[] = [];
    const slow = (seed: number) =>
      (async function* () {
        await new Promise<void>((resolve) => gates.push(resolve));
        yield png(1, 1, seed);
      })();
    const running = [0, 1, 2, 3].map((seed) => store.put(scope(seed % 2 ? "poe2" : "elden"), slow(seed)));
    expect(await failure(store.put(scope(), pieces(png(1, 1, 9))))).toMatchObject({ code: "QUOTA_EXCEEDED" });
    // Another module isn't held up.
    expect(await store.put(scope("elden", "wellbrained.other"), pieces(png()))).toMatchObject({ width: 28 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    gates.forEach((open) => open());
    await Promise.all(running);
    expect(await store.put(scope(), pieces(png(1, 1, 9)))).toMatchObject({ width: 1 });
  });

  it("gives a picture up when it stops coming", async () => {
    const store = new OverlayPictures(limits({ idleMs: 20 }));
    async function* stalls(): AsyncGenerator<Uint8Array> {
      yield png().subarray(0, 10);
      await new Promise(() => undefined);
    }
    expect(await failure(store.put(scope(), stalls()))).toMatchObject({ code: "INTERNAL" });
    expect(store.usage()).toEqual({ count: 0, bytes: 0 });
  });

  it("deletes one, clears a scope, and forgets a module, a workspace or a module no longer installed under its publisher", async () => {
    const store = new OverlayPictures();
    const one = await store.put(scope(), pieces(png(1, 1, 1)));
    const two = await store.put(scope(), pieces(png(1, 1, 2)));
    store.delete(scope(), one.id);
    store.delete(scope(), "0".repeat(32));
    expect(store.get(scope(), one.id)).toBeNull();
    expect(store.get(scope(), two.id)).not.toBeNull();
    store.clear(scope("poe2"));
    expect(store.usage(scope()).count).toBe(1);
    store.clear(scope());
    expect(store.usage()).toEqual({ count: 0, bytes: 0 });

    await store.put(scope("elden"), pieces(png()));
    await store.put(scope("poe2"), pieces(png()));
    await store.put(scope("elden", "wellbrained.other"), pieces(png()));
    store.forgetWorkspace("elden");
    expect([store.usage(scope("elden")).count, store.usage(scope("poe2")).count, store.usage(scope("elden", "wellbrained.other")).count]).toEqual([0, 1, 0]);
    store.forgetModule("pub-a", "wellbrained.streamsuite");
    expect(store.usage()).toEqual({ count: 0, bytes: 0 });

    await store.put(scope(), pieces(png()));
    await store.put(scope("elden", "wellbrained.other"), pieces(png()));
    // The module is another publisher's now; the other one is gone.
    store.keepInstalled((moduleId) => (moduleId === "wellbrained.streamsuite" ? "pub-b" : undefined));
    expect(store.usage()).toEqual({ count: 0, bytes: 0 });
    await store.put(scope(), pieces(png()));
    store.keepInstalled((moduleId) => (moduleId === "wellbrained.streamsuite" ? "pub-a" : undefined));
    expect(store.usage().count).toBe(1);
  });

  it("doesn't keep a picture that was on its way when its module or workspace went", async () => {
    const store = new OverlayPictures();
    let open!: () => void;
    async function* slow(): AsyncGenerator<Uint8Array> {
      await new Promise<void>((resolve) => (open = resolve));
      yield png();
    }
    const put = store.put(scope(), slow());
    await new Promise((resolve) => setTimeout(resolve, 0));
    store.forgetWorkspace("elden");
    open();
    expect(await failure(put)).toMatchObject({ code: "INTERNAL" });
    expect(store.usage()).toEqual({ count: 0, bytes: 0 });
  });
});

describe("serveOverlayPicturePut", () => {
  const post = (body: Uint8Array, headers: Record<string, string> = {}) =>
    new Request("tavora-module://wellbrained.streamsuite/_overlay-pictures/", { method: "POST", body: body as unknown as BodyInit, headers: { "content-length": String(body.length), ...headers } });

  it("answers with the id and size, never trusting the type it is sent as", async () => {
    const store = new OverlayPictures();
    const answer = await serveOverlayPicturePut(store, scope(), post(png(28, 20), { "content-type": "image/svg+xml" }));
    expect(answer.status).toBe(201);
    const info = (await answer.json()) as { id: string; width: number; height: number };
    expect(info).toEqual({ id: expect.stringMatching(/^[0-9a-f]{32}$/), width: 28, height: 20 });
    expect(store.get(scope(), info.id)?.type).toBe("image/png");
  });

  it("refuses with the reason in the body", async () => {
    const store = new OverlayPictures(limits({ maxPictureBytes: 50 }));
    const svg = await serveOverlayPicturePut(store, scope(), post(new TextEncoder().encode("<svg/>"), { "content-type": "image/png" }));
    expect(svg.status).toBe(415);
    expect(await svg.json()).toMatchObject({ error: { code: "INVALID_PARAMS" } });
    const big = await serveOverlayPicturePut(store, scope(), post(png(1, 1, 0, 51)));
    expect(big.status).toBe(413);
    expect(await big.json()).toMatchObject({ error: { code: "QUOTA_EXCEEDED" } });
    expect((await serveOverlayPicturePut(store, scope(), new Request("tavora-module://wellbrained.streamsuite/_overlay-pictures/"))).status).toBe(405);
    expect((await serveOverlayPicturePut(store, scope(), new Request("tavora-module://wellbrained.streamsuite/_overlay-pictures/", { method: "POST" }))).status).toBe(415);
  });
});

describe("pictureIdOf", () => {
  it("names the picture of a picture address, and nothing else", () => {
    const id = "0123456789abcdef0123456789abcdef";
    expect(pictureIdOf(`/_pictures/${id}`)).toBe(id);
    expect(pictureIdOf("/_pictures/")).toBeNull();
    expect(pictureIdOf(`/_pictures/${id}/x`)).toBeNull();
    expect(pictureIdOf(`/_pictures/${id.toUpperCase()}`)).toBeNull();
    expect(pictureIdOf(`/_pictures/..%2f${id}`)).toBeNull();
    expect(pictureIdOf("/_state")).toBeUndefined();
    expect(pictureIdOf(`/dist/_pictures/${id}`)).toBeUndefined();
  });
});

describe("serving overlay pictures over the game", () => {
  async function setup() {
    const store = new OverlayPictures();
    const { id } = await store.put(scope(), pieces(png(28, 20)));
    let page: { root: string; entry: string } | null = { root: "/nowhere", entry: "dist/overlay.html" };
    const source: GameOverlaySource = {
      page: () => page,
      state: () => null,
      watch: () => () => undefined,
      picture: (pictureId) => (page ? store.get(scope(), pictureId) : null),
    };
    return { store, id, source, goAway: () => (page = null) };
  }
  const get = (source: GameOverlaySource, pathname: string, init?: RequestInit) => serveGameOverlay(new Request(`${GAME_OVERLAY_ORIGIN}${pathname}`, init), source);

  it("serves the module's picture as the kind Tavora read, never kept or sniffed, and not as a page", async () => {
    const { id, source } = await setup();
    const answer = await get(source, `/_pictures/${id}`);
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe("image/png");
    expect(answer.headers.get("x-content-type-options")).toBe("nosniff");
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(answer.headers.get("referrer-policy")).toBe("no-referrer");
    expect(answer.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(new Uint8Array(await answer.arrayBuffer())).toEqual(png(28, 20));
    const head = await get(source, `/_pictures/${id}`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-length")).toBe("40");
  });

  it("answers 404 for an unknown, dropped or malformed id, 405 for anything but GET and HEAD, and nothing once the module is gone", async () => {
    const { store, id, source, goAway } = await setup();
    expect((await get(source, `/_pictures/${"0".repeat(32)}`)).status).toBe(404);
    expect((await get(source, "/_pictures/nope")).status).toBe(404);
    expect((await get(source, "/_pictures/")).status).toBe(404);
    expect((await get(source, `/_pictures/${id}`, { method: "POST", body: "x" })).status).toBe(405);
    // A source that can't give pictures gives none.
    const { page, state, watch } = source;
    expect((await get({ page, state, watch }, `/_pictures/${id}`)).status).toBe(404);
    store.delete(scope(), id);
    expect((await get(source, `/_pictures/${id}`)).status).toBe(404);
    const again = await store.put(scope(), pieces(png(28, 20)));
    goAway();
    expect((await get(source, `/_pictures/${again.id}`)).status).toBe(404);
  });

  it("serves pictures on the Overlay page's canvas, sample shown or not", async () => {
    const { id, source } = await setup();
    const sampled = sampledSource(source, () => ({ sample: true }));
    expect((await get(sampled, `/_pictures/${id}`)).status).toBe(200);
  });
});
