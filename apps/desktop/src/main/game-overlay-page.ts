// What a game overlay's window loads (game-overlay-window.ts): the module's overlay page and the files next to it, and
// the state the module published for it, from `tavora-overlay://overlay/`. It answers the same requests as a Stream
// overlay's link does (overlays.ts), so the page, which uses `watchOverlay` from the SDK, can't tell them apart: the
// state comes as server-sent events from `_state`, the interface font from `_font.css` (overlay-font.ts), and the
// module's overlay pictures from `_pictures/<id>` (overlay-pictures.ts). Nothing here needs the Stream overlays server, a
// port or a grant.
import { readFile } from "node:fs/promises";
import { OVERLAY_FONT_PATH, OVERLAY_FRAME_PARAM, OVERLAY_STATE_PATH, type JsonValue } from "@tavora/sdk/protocol";
import { overlayFontCss, overlayMessage, watchOverlayFont } from "./overlay-font";
import { GAME_OVERLAY_SCHEME, contentTypeFor } from "./assets";
import { OVERLAY_CSP, resolveOverlayFile, type OverlayPage } from "./overlays";
import { pictureHeaders, pictureIdOf, type OverlayPicture } from "./overlay-pictures";
import type { OverlayReloaded } from "./overlay-reloads";

/** The only address the window may load anything from. */
export const GAME_OVERLAY_ORIGIN = `${GAME_OVERLAY_SCHEME}://overlay`;

/** What Tavora's own frames load (over the game, on the Overlay page): the page, told it is in a frame that follows a growing source (`inTavoraFrame` in the SDK). */
export const GAME_OVERLAY_FRAME_URL = `${GAME_OVERLAY_ORIGIN}/?${OVERLAY_FRAME_PARAM}=1`;

const HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

/** What the page may be given, looked up at every request so a module that went away or was replaced stops being served. */
export interface GameOverlaySource {
  /** The module's overlay page now, or null when the module is gone or is another publisher's now. */
  page(): OverlayPage | null;
  /** What the module published for the overlay, null for nothing. */
  state(): JsonValue | null;
  /**
   * Calls `fn` with each new state, or with undefined when the overlay's link goes away. Returns a function that stops it,
   * or null when the overlay has no link: the stream then ends, and the page asks again.
   */
  watch(fn: (state: JsonValue | null | undefined) => void): (() => void) | null;
  /** The overlay picture `id` of the page's module in the page's workspace (overlay.pictures.put), or null. */
  picture(id: string): OverlayPicture | null;
  /**
   * Calls `fn` when the module's pages must load its new build (a development folder was built again, a catalog update
   * replaced it); the window showing the page then loads it again. Returns a function that stops it. Left out, the page
   * is never loaded again by itself.
   */
  reloaded?: OverlayReloaded;
}

/** How often a page shown with a sample looks again: for its overlay's first publish (it has no link to watch yet) and a new sample. */
export const SAMPLE_CHECK_MS = 1000;

/**
 * What the Overlay page's canvas serves an overlay from: the same as `source`, but while nothing is published it gives the
 * sample its panel listed (overlay.setSources), so the user sees the frame's look while arranging it. Only the canvas
 * uses this; the windows over the game and OBS read `source` itself, so a sample never shows there. A published state
 * replaces the sample at once, and the sample comes back when the state goes back to null.
 */
export function sampledSource(source: GameOverlaySource, sample: () => JsonValue | undefined, changes?: (look: () => void) => () => void): GameOverlaySource {
  const sampleNow = () => sample() ?? null;
  return {
    page: () => source.page(),
    picture: (id) => source.picture(id),
    // The sample changes nothing about when the page's build changes.
    ...(source.reloaded ? { reloaded: source.reloaded } : {}),
    state: () => source.state() ?? sampleNow(),
    // Never null, unlike a source without a link: the stream stays open, so the sample shows and the first publish comes.
    watch: (fn) => {
      // The sample the page was sent last, as JSON (a panel's new list is a new copy even when nothing changed); undefined
      // while it shows a published state.
      let shown: string | undefined = source.state() === null ? JSON.stringify(sampleNow()) : undefined;
      const showSample = () => {
        const sample = sampleNow();
        shown = JSON.stringify(sample);
        fn(sample);
      };
      const hear = (state: JsonValue | null | undefined) => {
        if (state === undefined) return fn(undefined);
        if (state === null) return showSample();
        shown = undefined;
        fn(state);
      };
      let stop = source.watch(hear);
      const lookAgain = () => {
        if (source.state() === null && JSON.stringify(sampleNow()) !== shown) showSample();
      };
      // The Samples switch is heard at once; a panel's new sample at the next look.
      const stopChanges = changes?.(lookAgain);
      const timer = setInterval(() => {
        // The overlay's first publish makes its link: from then on its changes come as they happen.
        if (!stop) {
          stop = source.watch(hear);
          if (stop && source.state() !== null) return hear(source.state());
        }
        lookAgain();
      }, SAMPLE_CHECK_MS);
      timer.unref?.();
      return () => {
        clearInterval(timer);
        stopChanges?.();
        stop?.();
      };
    },
  };
}

const plain = (status: number, text: string) => new Response(text, { status, headers: { ...HEADERS, "Content-Type": "text/plain; charset=utf-8" } });

export async function serveGameOverlay(request: Request, source: GameOverlaySource): Promise<Response> {
  try {
    const url = new URL(request.url);
    if (url.host !== "overlay") return plain(404, "Not found");
    if (request.method !== "GET" && request.method !== "HEAD") return plain(405, "Method not allowed");
    const page = source.page();
    if (!page) return plain(404, "Not found");
    if (url.pathname === `/${OVERLAY_STATE_PATH}`) return eventStream(request, source);
    if (url.pathname === `/${OVERLAY_FONT_PATH}`) {
      return new Response(request.method === "HEAD" ? null : overlayFontCss(), { headers: { ...HEADERS, "Content-Type": "text/css; charset=utf-8" } });
    }
    const pictureId = pictureIdOf(url.pathname);
    if (pictureId !== undefined) {
      const picture = pictureId === null ? null : (source.picture(pictureId));
      if (!picture) return plain(404, "Not found");
      return new Response(request.method === "HEAD" ? null : new Uint8Array(picture.bytes), { headers: { ...HEADERS, ...pictureHeaders(picture) } });
    }
    const file = await resolveOverlayFile(page, url.pathname);
    if (!file) return plain(404, "Not found");
    const body = await readFile(file);
    return new Response(request.method === "HEAD" ? null : new Uint8Array(body), {
      headers: { ...HEADERS, "Content-Type": contentTypeFor(file), "Content-Security-Policy": OVERLAY_CSP },
    });
  } catch (error) {
    console.error("[tavora] game overlay request failed", error);
    return plain(500, "Something went wrong");
  }
}

function eventStream(request: Request, source: GameOverlaySource): Response {
  const headers = { ...HEADERS, "Content-Type": "text/event-stream; charset=utf-8" };
  if (request.method === "HEAD") return new Response(null, { headers });
  const text = new TextEncoder();
  let stop = () => {};
  let closed = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const end = () => {
        if (closed) return;
        closed = true;
        stop();
        controller.close();
      };
      let current: JsonValue | null = null;
      const send = (state: JsonValue | null) => {
        current = state;
        if (!closed) controller.enqueue(text.encode(overlayMessage(state)));
      };
      controller.enqueue(text.encode("retry: 2000\n\n"));
      send(source.state());
      const watching = source.watch((next) => (next === undefined ? end() : send(next)));
      if (!watching) return end();
      const stopFont = watchOverlayFont(() => send(current));
      stop = () => {
        watching();
        stopFont();
      };
      request.signal.addEventListener("abort", end, { once: true });
    },
    cancel() {
      closed = true;
      stop();
    },
  });
  return new Response(body, { headers });
}
