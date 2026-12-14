// One picture of one window, for the Overlay page's Take picture. The game's window is captured as a stream of its own
// (the OS's window capture, what OBS's Window Capture uses) in a small hidden page of Tavora's, which keeps a single frame
// and encodes it there. Nothing runs on the main process but the hand-over, so no window of Tavora waits for it (the
// older way asked Electron's desktopCapturer for a picture of EVERY open window at the game's size and encoded one on
// the main process). Nothing is injected into, hooked or read from the game, and the stream ends with the frame.
import { BrowserWindow, type DesktopCapturerSource } from "electron";
import { GAME_OVERLAY_SCHEME } from "./assets";
import { GAME_OVERLAY_ORIGIN } from "./game-overlay-page";
import { lockContents, lockedSession } from "./game-overlay-window";
import { clientArea, isPng, MAX_PICTURE_BYTES, MAX_PICTURE_WIDTH } from "./layout-pictures";

/** How long the window gets to give a frame; a minimized window gives none. */
export const FRAME_TIMEOUT_MS = 4000;

/** The hidden page: nothing in it, the pictures are made by the two scripts below. */
const PAGE = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><title>Picture</title>`;

/**
 * Asks for the window (the one source the host handed over), reads one frame into a canvas the page keeps and ends the
 * stream. Answers the frame's size, null when no frame came in time (a window that is minimized, say), or
 * { unavailable } when the stream could not be had at all (not supported, or the capture was refused).
 */
export function grabScript(timeoutMs: number): string {
  return `(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia || typeof MediaStreamTrackProcessor === "undefined") return { unavailable: "unsupported" };
    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    } catch (error) {
      return { unavailable: String((error && error.name) || "refused") };
    }
    const [track] = stream.getVideoTracks();
    try {
      const reader = new MediaStreamTrackProcessor({ track }).readable.getReader();
      let timer;
      const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), ${Math.round(timeoutMs)}); });
      const first = await Promise.race([reader.read(), late]);
      clearTimeout(timer);
      if (!first || !first.value) return null;
      const frame = first.value;
      try {
        const canvas = document.createElement("canvas");
        canvas.width = frame.displayWidth;
        canvas.height = frame.displayHeight;
        canvas.getContext("2d").drawImage(frame, 0, 0);
        window.__still = canvas;
        return { width: canvas.width, height: canvas.height };
      } finally {
        frame.close();
      }
    } finally {
      for (const t of stream.getTracks()) t.stop();
    }
  })()`;
}

/** Cuts the part (`crop`, in the frame's pixels) out of the kept frame, no wider than a picture may be, and answers it as PNG bytes. */
export function encodeScript(crop: { x: number; y: number; width: number; height: number }, maxWidth: number): string {
  const part = { x: crop.x, y: crop.y, width: crop.width, height: crop.height };
  return `((part) => (async () => {
    const still = window.__still;
    window.__still = null;
    if (!still) throw new Error("no frame");
    const scale = Math.min(1, ${Math.round(maxWidth)} / part.width);
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(part.width * scale));
    out.height = Math.max(1, Math.round(part.height * scale));
    out.getContext("2d").drawImage(still, part.x, part.y, part.width, part.height, 0, 0, out.width, out.height);
    const blob = await new Promise((resolve) => out.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("no picture");
    return new Uint8Array(await blob.arrayBuffer());
  })())(${JSON.stringify(part)})`;
}

/** The page the pictures are taken in: runs a script there, and ends. */
export interface PictureFrame {
  run(script: string): Promise<unknown>;
  close(): void;
}

const whole = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 32768;

/** The window stream could not be had at all: the capture is not supported or the OS/Electron refused it. Only this lets the caller try the older way. */
export class WindowStreamUnavailable extends Error {
  constructor(readonly reason: string) {
    super(`The window stream is unavailable (${reason})`);
    this.name = "WindowStreamUnavailable";
  }
}

/**
 * Takes a picture of the window the frame was opened for: its client area, in the shape of `client` (the window's title
 * bar is cut off). Answers PNG bytes, or null when the window gave no frame. Throws `WindowStreamUnavailable` when the
 * stream could not be had at all, and an ordinary error for anything else that went wrong (too slow, a picture that is
 * not one, too big): those must not lead to the older, slower way. The frame is closed at the end, whichever way it goes.
 */
export async function takeWindowPicture(open: () => Promise<PictureFrame>, client: { width: number; height: number }, timeoutMs = FRAME_TIMEOUT_MS): Promise<Buffer | null> {
  const frame = await open();
  try {
    const grabbed = (await frame.run(grabScript(timeoutMs))) as { width?: unknown; height?: unknown; unavailable?: unknown } | null;
    if (grabbed === null) return null;
    if (grabbed && typeof grabbed.unavailable === "string") throw new WindowStreamUnavailable(grabbed.unavailable.slice(0, 80));
    if (!grabbed || !whole(grabbed.width) || !whole(grabbed.height)) throw new Error("The window gave an unexpected frame");
    const bytes = await frame.run(encodeScript(clientArea({ width: grabbed.width, height: grabbed.height }, client), MAX_PICTURE_WIDTH));
    const png = bytes instanceof Uint8Array ? Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength) : bytes instanceof ArrayBuffer ? Buffer.from(bytes) : null;
    if (!png || !isPng(png) || png.length > MAX_PICTURE_BYTES) throw new Error("The window gave no picture");
    return png;
  } finally {
    frame.close();
  }
}

/**
 * The way Take picture goes: the window's own stream first. Only when that stream can't be had at all (`WindowStreamUnavailable`:
 * not supported, or refused) does the older way run, which makes every open window's picture and so is slow. Anything else that
 * goes wrong (a window that gives no frame, the time limit, a picture that is not one or too big) ends with no picture, so a slow
 * capture can never bring the old freeze back. Both are logged with how long they took.
 */
export async function pictureWithFallback(
  take: () => Promise<Buffer | null>,
  fallback: () => Promise<Buffer | null>,
  log: (message: string, error: unknown) => void,
  now: () => number = Date.now,
): Promise<Buffer | null> {
  const started = now();
  try {
    return await take();
  } catch (error) {
    const took = now() - started;
    if (error instanceof WindowStreamUnavailable) {
      log(`the window stream is unavailable after ${took} ms, using thumbnails:`, error);
      return fallback();
    }
    log(`the window stream failed after ${took} ms, no picture:`, error);
    return null;
  }
}

/**
 * The hidden page for one window: its own session that reaches nothing (Tavora's overlay scheme serves the empty page, no
 * other address loads, no proxy exists), and a display-media handler that hands over the one window, once.
 */
export async function openPictureFrame(source: DesktopCapturerSource, timeoutMs = FRAME_TIMEOUT_MS): Promise<PictureFrame> {
  const ses = lockedSession("window-picture", (url) => url.startsWith(`${GAME_OVERLAY_ORIGIN}/`));
  ses.protocol.handle(GAME_OVERLAY_SCHEME, () => new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } }));
  ses.setPermissionRequestHandler((_contents, permission, callback) => callback(permission === "display-capture"));
  ses.setPermissionCheckHandler((_contents, permission) => permission === "display-capture");
  const win = new BrowserWindow({
    show: false,
    width: 320,
    height: 200,
    skipTaskbar: true,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, devTools: false, backgroundThrottling: false, disableDialogs: true },
  });
  // Only the window capture the page asks for, and only the window the user's click named, once. The handler goes with the
  // window, however it ends (closed here, closed by anything else, or the page never loaded): nothing hands the window out later.
  let given = false;
  ses.setDisplayMediaRequestHandler((_request, callback) => {
    if (given) return callback({});
    given = true;
    callback({ video: source });
  });
  const release = () => ses.setDisplayMediaRequestHandler(null);
  win.once("closed", release);
  win.removeMenu();
  lockContents(win.webContents);
  const close = () => {
    release();
    if (!win.isDestroyed()) win.destroy();
  };
  try {
    await win.loadURL(`${GAME_OVERLAY_ORIGIN}/`);
  } catch (error) {
    close();
    throw error;
  }
  return {
    // `true`: the user's click made this, and the OS capture asks for a user gesture.
    run: async (script) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let onClosed: (() => void) | undefined;
      const ended = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("The picture took too long")), timeoutMs + 6000);
        onClosed = () => reject(new Error("The picture window closed"));
        win.once("closed", onClosed);
      });
      try {
        return await Promise.race([win.webContents.executeJavaScript(script, true), ended]);
      } finally {
        clearTimeout(timer);
        if (onClosed && !win.isDestroyed()) win.removeListener("closed", onClosed);
      }
    },
    close,
  };
}
