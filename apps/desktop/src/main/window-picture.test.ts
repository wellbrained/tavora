import { Script } from "node:vm";
import { describe, expect, it, vi } from "vitest";

// The hidden page needs a little of Electron: a session whose handlers are kept, and a window that runs a script.
const world = vi.hoisted(() => ({
  session: null as null | {
    permissionRequest?: (contents: unknown, permission: string, callback: (allowed: boolean) => void) => void;
    permissionCheck?: (contents: unknown, permission: string) => boolean;
    displayMedia?: ((request: unknown, callback: (streams: { video?: unknown }) => void) => void) | null;
    protocolHandler?: (request: unknown) => Response;
  },
  windows: [] as { options: { webPreferences: Record<string, unknown>; show: boolean }; loaded: string[]; scripts: string[]; destroyed: boolean; answers: unknown[]; window: unknown }[],
  loadFails: false,
}));

vi.mock("electron", () => {
  const ses = {
    protocol: {
      isProtocolHandled: () => false,
      unhandle: () => undefined,
      handle: (_scheme: string, handler: (request: unknown) => Response) => void (world.session!.protocolHandler = handler),
    },
    webRequest: { onBeforeRequest: () => undefined },
    setProxy: async () => undefined,
    setPermissionRequestHandler: (handler: never) => void (world.session!.permissionRequest = handler),
    setPermissionCheckHandler: (handler: never) => void (world.session!.permissionCheck = handler),
    setDevicePermissionHandler: () => undefined,
    setDisplayMediaRequestHandler: (handler: never) => void (world.session!.displayMedia = handler),
    setSpellCheckerEnabled: () => undefined,
    on: () => undefined,
  };
  class BrowserWindow {
    record: (typeof world.windows)[number];
    webContents = {
      setWindowOpenHandler: () => undefined,
      setWebRTCIPHandlingPolicy: () => undefined,
      on: () => undefined,
      loadURL: async (url: string) => {
        if (world.loadFails) throw new Error("no page");
        this.record.loaded.push(url);
      },
      executeJavaScript: async (script: string, gesture: boolean) => {
        expect(gesture).toBe(true);
        this.record.scripts.push(script);
        return this.record.answers.shift();
      },
    };
    constructor(options: (typeof world.windows)[number]["options"]) {
      this.record = { options, loaded: [], scripts: [], destroyed: false, answers: [], window: this };
      world.windows.push(this.record);
    }
    removeMenu() {}
    isDestroyed() {
      return this.record.destroyed;
    }
    /** The window's own events (`closed`), heard until they fire or are removed. */
    heard = new Map<string, (() => void)[]>();
    destroy() {
      this.record.destroyed = true;
      this.emit("closed");
    }
    emit(name: string) {
      const fns = this.heard.get(name) ?? [];
      this.heard.delete(name);
      for (const fn of fns) fn();
    }
    once(name: string, fn: () => void) {
      this.heard.set(name, [...(this.heard.get(name) ?? []), fn]);
    }
    removeListener(name: string, fn: () => void) {
      this.heard.set(name, (this.heard.get(name) ?? []).filter((one) => one !== fn));
    }
    loadURL(url: string) {
      return this.webContents.loadURL(url);
    }
  }
  return { BrowserWindow, WebContentsView: class {}, app: {}, screen: {}, session: { fromPartition: () => (world.session = {}, Object.assign(world.session, ses)) } };
});

const { clientArea } = await import("./layout-pictures");
const { encodeScript, grabScript, openPictureFrame, pictureWithFallback, takeWindowPicture, WindowStreamUnavailable } = await import("./window-picture");

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("pixels")]);

function frameOf(answers: unknown[]) {
  const scripts: string[] = [];
  let closed = 0;
  return {
    scripts,
    get closed() {
      return closed;
    },
    frame: {
      run: async (script: string) => {
        scripts.push(script);
        const answer = answers.shift();
        if (answer instanceof Error) throw answer;
        return answer;
      },
      close: () => void closed++,
    },
  };
}

describe("the scripts of the hidden page", () => {
  it("are valid scripts", () => {
    expect(() => new Script(grabScript(4000))).not.toThrow();
    expect(() => new Script(encodeScript({ x: 0, y: 31, width: 1920, height: 1080 }, 3840))).not.toThrow();
  });

  it("ask for the window capture once and end the stream, and take their numbers from the caller", () => {
    const grab = grabScript(2500);
    expect(grab).toContain("getDisplayMedia");
    expect(grab).toContain("2500");
    expect(grab).toContain("t.stop()");
    const encode = encodeScript({ x: 3, y: 31, width: 1920, height: 1080 }, 3840);
    expect(encode).toContain('{"x":3,"y":31,"width":1920,"height":1080}');
    expect(encode).toContain("3840");
  });
});

describe("a picture of a window", () => {
  it("is the client area of the frame the window gave, as PNG bytes, and the page is closed after", async () => {
    // A window with a title bar: 1920 x 1111 for a 1920 x 1080 client.
    const run = frameOf([{ width: 1920, height: 1111 }, new Uint8Array(PNG)]);
    const png = await takeWindowPicture(async () => run.frame, { width: 1920, height: 1080 });
    expect(png?.equals(PNG)).toBe(true);
    expect(run.scripts).toHaveLength(2);
    const crop = clientArea({ width: 1920, height: 1111 }, { width: 1920, height: 1080 });
    expect(crop).toEqual({ x: 0, y: 31, width: 1920, height: 1080 });
    expect(run.scripts[1]).toContain(JSON.stringify(crop));
    expect(run.closed).toBe(1);
  });

  it("is nothing when the window gave no frame (a minimized one), without a second step", async () => {
    const run = frameOf([null]);
    expect(await takeWindowPicture(async () => run.frame, { width: 1920, height: 1080 })).toBeNull();
    expect(run.scripts).toHaveLength(1);
    expect(run.closed).toBe(1);
  });

  it("throws, and closes the page, when the stream could not be had or what came back is not a picture", async () => {
    const refused = frameOf([new Error("NotAllowedError")]);
    await expect(takeWindowPicture(async () => refused.frame, { width: 1920, height: 1080 })).rejects.toThrow("NotAllowedError");
    expect(refused.closed).toBe(1);
    for (const answers of [[{ width: 0, height: 10 }], [{ width: 1920, height: 1080 }, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])], [{ width: 1920, height: 1080 }, "png"]]) {
      const run = frameOf(answers);
      await expect(takeWindowPicture(async () => run.frame, { width: 1920, height: 1080 })).rejects.toThrow();
      expect(run.closed).toBe(1);
    }
  });

  it("reads a picture that arrives as an ArrayBuffer too", async () => {
    const run = frameOf([{ width: 1920, height: 1080 }, PNG.buffer.slice(PNG.byteOffset, PNG.byteOffset + PNG.byteLength)]);
    expect((await takeWindowPicture(async () => run.frame, { width: 1920, height: 1080 }))?.equals(PNG)).toBe(true);
  });
});

describe("the hidden page", () => {
  const source = { id: "window:131416:0", name: "Path of Exile 2" } as never;

  it("is a locked window that is never shown, serves an empty page and runs the scripts with a user gesture", async () => {
    world.windows.length = 0;
    const frame = await openPictureFrame(source);
    const [window] = world.windows;
    expect(window!.options.show).toBe(false);
    expect(window!.options.webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true });
    expect(window!.loaded).toEqual(["tavora-overlay://overlay/"]);
    const page = world.session!.protocolHandler!({});
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain("default-src 'none'");
    window!.answers.push({ width: 10, height: 10 });
    expect(await frame.run("1")).toEqual({ width: 10, height: 10 });
    frame.close();
    expect(window!.destroyed).toBe(true);
    // Closing again is harmless.
    expect(() => frame.close()).not.toThrow();
  });

  it("allows only the window capture, and hands over the one window once", async () => {
    await openPictureFrame(source);
    const ses = world.session!;
    const asked: boolean[] = [];
    for (const permission of ["display-capture", "media", "notifications", "clipboard-read"]) ses.permissionRequest!(null, permission, (allowed) => asked.push(allowed));
    expect(asked).toEqual([true, false, false, false]);
    expect(ses.permissionCheck!(null, "display-capture")).toBe(true);
    expect(ses.permissionCheck!(null, "media")).toBe(false);
    const given: { video?: unknown }[] = [];
    ses.displayMedia!({}, (streams) => given.push(streams));
    ses.displayMedia!({}, (streams) => given.push(streams));
    expect(given).toEqual([{ video: source }, {}]);
  });

  it("gives up, and closes its window, when the page does not load", async () => {
    world.windows.length = 0;
    world.loadFails = true;
    try {
      await expect(openPictureFrame(source)).rejects.toThrow("no page");
      expect(world.windows[0]!.destroyed).toBe(true);
    } finally {
      world.loadFails = false;
    }
  });

  it("takes the display-media handler away when its window ends, however it ends", async () => {
    // Closed by the caller.
    const frame = await openPictureFrame(source);
    expect(world.session!.displayMedia).toEqual(expect.any(Function));
    frame.close();
    expect(world.session!.displayMedia).toBeNull();

    // Closed by anything else (the window's own `closed`).
    world.windows.length = 0;
    await openPictureFrame(source);
    expect(world.session!.displayMedia).toEqual(expect.any(Function));
    (world.windows[0]!.window as { emit(name: string): void }).emit("closed");
    expect(world.session!.displayMedia).toBeNull();

    // The page never loaded.
    world.windows.length = 0;
    world.loadFails = true;
    try {
      await expect(openPictureFrame(source)).rejects.toThrow("no page");
      expect(world.session!.displayMedia).toBeNull();
    } finally {
      world.loadFails = false;
    }
  });
});

describe("a stream that can't be had at all", () => {
  it("is told apart from every other failure, and closes the page", async () => {
    for (const reason of ["NotAllowedError", "unsupported"]) {
      const run = frameOf([{ unavailable: reason }]);
      const failure = await takeWindowPicture(async () => run.frame, { width: 1920, height: 1080 }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(WindowStreamUnavailable);
      expect((failure as InstanceType<typeof WindowStreamUnavailable>).reason).toBe(reason);
      expect(run.scripts).toHaveLength(1);
      expect(run.closed).toBe(1);
    }
    // A page that took too long, an unexpected frame, a picture that isn't one and a missing window are ordinary outcomes.
    for (const answers of [[new Error("The picture took too long")], [{ width: 0, height: 0 }], [{ width: 1920, height: 1080 }, new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9])]]) {
      const run = frameOf(answers);
      const failure = await takeWindowPicture(async () => run.frame, { width: 1920, height: 1080 }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      expect(failure).not.toBeInstanceOf(WindowStreamUnavailable);
    }
  });

  it("is asked for by the page's script, which tells a refused or unsupported capture from the rest", () => {
    const script = grabScript(4000);
    expect(script).toContain("unavailable");
    expect(script).toContain("getDisplayMedia");
  });
});

describe("the way Take picture goes", () => {
  const log = () => {
    const lines: { message: string; error: unknown }[] = [];
    return { lines, write: (message: string, error: unknown) => void lines.push({ message, error }) };
  };
  /** A clock that moves on by `step` ms each time it is read. */
  const clock = (step: number) => {
    let at = 1000;
    return () => (at += step);
  };

  it("keeps the window's picture and does not touch the older way or the log", async () => {
    const fallback = vi.fn(async () => PNG);
    const lines = log();
    expect(await pictureWithFallback(async () => PNG, fallback, lines.write)).toBe(PNG);
    expect(fallback).not.toHaveBeenCalled();
    expect(lines.lines).toEqual([]);
  });

  it("answers no picture, with no fallback, when the window gave none", async () => {
    const fallback = vi.fn(async () => PNG);
    expect(await pictureWithFallback(async () => null, fallback, log().write)).toBeNull();
    expect(fallback).not.toHaveBeenCalled();
  });

  it("falls back to the older way only when the stream can't be had at all, and logs it with the time", async () => {
    const fallback = vi.fn(async () => PNG);
    const lines = log();
    const unavailable = new WindowStreamUnavailable("NotAllowedError");
    const answer = await pictureWithFallback(
      async () => {
        throw unavailable;
      },
      fallback,
      lines.write,
      clock(250),
    );
    expect(answer).toBe(PNG);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(lines.lines).toHaveLength(1);
    expect(lines.lines[0]!.message).toContain("unavailable after 250 ms");
    expect(lines.lines[0]!.error).toBe(unavailable);
  });

  it("ends with no picture, never the older way, after the time limit, a picture that is too big or any other failure, and logs it with the time", async () => {
    for (const reason of ["The picture took too long", "The window gave no picture", "The picture window closed"]) {
      const fallback = vi.fn(async () => PNG);
      const lines = log();
      const answer = await pictureWithFallback(
        async () => {
          throw new Error(reason);
        },
        fallback,
        lines.write,
        clock(10000),
      );
      expect(answer).toBeNull();
      expect(fallback).not.toHaveBeenCalled();
      expect(lines.lines).toHaveLength(1);
      expect(lines.lines[0]!.message).toContain("failed after 10000 ms");
      expect(lines.lines[0]!.message).toContain("no picture");
    }
  });
});
