import { describe, expect, it, vi } from "vitest";
import type { ModuleLinks } from "./library";
import { checkedLink, LINK_MAX, linkPlace, openModuleLink } from "./module-links";
import { opensOtherWay } from "../preload/press";

vi.mock("electron", () => {
  // Host's module graph reads Electron's API at load; nothing here runs it.
  const stub: object = new Proxy(function () {}, { get: (_target, key) => (key === "then" ? undefined : stub), apply: () => stub, construct: () => stub });
  return { default: stub, app: stub, BrowserWindow: stub, ipcMain: stub, nativeTheme: stub, screen: stub, session: stub, shell: stub, dialog: stub, Menu: stub, protocol: stub, net: stub, WebContentsView: stub, clipboard: stub, ClipboardItem: stub, globalShortcut: stub, MessageChannelMain: stub, nativeImage: stub, powerMonitor: stub, safeStorage: stub, desktopCapturer: stub, Notification: stub, Tray: stub, utilityProcess: stub, webContents: stub };
});

const { Host } = await import("./host");
const { emptyLibrary, setModuleLinks } = await import("./library");

function host(setting: ModuleLinks, shownWorkspace: string | null = "poe2") {
  return { setting, shownWorkspace, openInTavora: vi.fn(), openInBrowser: vi.fn() };
}
const link = (url: string, otherWay = false) => ({ url, workspaceId: "poe2", otherWay });

/** Addresses links.open opens nowhere, with the code of the refusal. */
const REFUSED: [url: string, code: string][] = [
  ["javascript:alert(1)", "INVALID_PARAMS"],
  ["file:///C:/Windows/System32/calc.exe", "INVALID_PARAMS"],
  ["mailto:a@example.com", "INVALID_PARAMS"],
  ["steam://run/1", "INVALID_PARAMS"],
  ["ms-settings:privacy", "INVALID_PARAMS"],
  ["C:\\Windows\\System32\\calc.exe", "INVALID_PARAMS"],
  ["\\\\server\\share\\run.exe", "INVALID_PARAMS"],
  ["not a link", "INVALID_PARAMS"],
  ["", "INVALID_PARAMS"],
  ['https://ex"ample.com/', "INVALID_PARAMS"],
  ["https://ex'ample.com/", "INVALID_PARAMS"],
  ["https://ex`ample.com/", "INVALID_PARAMS"],
  ["https://ex{am}ple.com/", "INVALID_PARAMS"],
  ["https://ex&ample.com/", "INVALID_PARAMS"],
  ["https://ex$ample.com/", "INVALID_PARAMS"],
  ["https://ex_ample.com/", "INVALID_PARAMS"],
  ["https://example.com../", "INVALID_PARAMS"],
  ["https://a..example.com/", "INVALID_PARAMS"],
  ["http://localhost../", "INVALID_PARAMS"],
  ["http://127.0.0.1../", "INVALID_PARAMS"],
  ["http://[fec0::1]/", "PERMISSION_DENIED"],
  ["http://[2002:7f00:1::]/", "PERMISSION_DENIED"],
  ["http://[::ffff:0:127.0.0.1]/", "PERMISSION_DENIED"],
  ["http://[64:ff9b:1::1]/", "PERMISSION_DENIED"],
  ["https://user:pw@example.com/", "PERMISSION_DENIED"],
  ["https://user@example.com/", "PERMISSION_DENIED"],
  ["https://:pw@example.com/", "PERMISSION_DENIED"],
  ["https://paypal.com@evil.com/", "PERMISSION_DENIED"],
  ["http://localhost:3000/", "PERMISSION_DENIED"],
  ["http://127.0.0.1/", "PERMISSION_DENIED"],
  ["http://2130706433/", "PERMISSION_DENIED"],
  ["http://192.168.1.1/admin", "PERMISSION_DENIED"],
  ["http://[::1]/", "PERMISSION_DENIED"],
  ["http://router/", "PERMISSION_DENIED"],
  ["http://fritz.box/", "PERMISSION_DENIED"],
];

describe("checkedLink", () => {
  it("gives the address as it will be opened, not the module's own text", () => {
    expect(checkedLink("http://example.com")).toBe("http://example.com/");
    expect(checkedLink(" HTTPS:\\\\Example.com\\a b\"&calc ")).toBe("https://example.com/a%20b%22&calc");
  });

  it.each(REFUSED)("refuses %s", (url, code) => {
    expect(() => checkedLink(url)).toThrowError(expect.objectContaining({ code }));
  });

  it("takes domain names, punycode and IPv6 addresses", () => {
    for (const url of ["https://a-b.example.com./", "https://xn--mnchen-3ya.de/", "https://8.8.8.8/", "https://[2606:4700:4700::1111]/", "https://example.com:8443/"]) expect(checkedLink(url), url).toBe(url);
    expect(checkedLink("https://München.de/")).toBe("https://xn--mnchen-3ya.de/");
  });

  it("counts what the system still escapes as three characters, and lets such links through when they fit", () => {
    const start = "https://example.com/?a=";
    const at = (length: number, tail: string) => start + "a".repeat(length - start.length - tail.length) + tail;
    // As they stay in a parsed address: after ?, after #, and a % that starts no escape.
    for (const tail of ["|", "^", "`", "{", "}", "#{", "#^", "#|", "%", "%zz"]) {
      const fits = at(LINK_MAX - 2, tail);
      expect(checkedLink(fits), tail).toBe(fits);
      expect(() => checkedLink(at(LINK_MAX - 1, tail)), tail).toThrowError(expect.objectContaining({ code: "INVALID_PARAMS" }));
    }
    // What it keeps, an escape among them, counts as it is.
    for (const tail of ["%7C", "~!$&()*+,;=:@[]"]) expect(checkedLink(at(LINK_MAX, tail)), tail).toHaveLength(LINK_MAX);
  });

  it("counts the percent-encoded address: one that only grows over the limit is refused", () => {
    const start = "https://example.com/";
    // Each ü is one character in the module's text and six in the address.
    const fits = start + "a".repeat(LINK_MAX - start.length - 6) + "ü";
    expect(checkedLink(fits)).toHaveLength(LINK_MAX);
    const over = start + "a".repeat(LINK_MAX - start.length - 5) + "ü";
    expect(over.length).toBeLessThan(LINK_MAX);
    expect(new URL(over).href).toHaveLength(LINK_MAX + 1);
    expect(() => checkedLink(over)).toThrowError(expect.objectContaining({ code: "INVALID_PARAMS" }));
    expect(() => checkedLink(start + "a".repeat(LINK_MAX))).toThrowError(expect.objectContaining({ code: "INVALID_PARAMS" }));
  });
});

describe("linkPlace", () => {
  it("follows the setting, or goes the other way", () => {
    expect(linkPlace("tavora", false)).toBe("tavora");
    expect(linkPlace("tavora", true)).toBe("browser");
    expect(linkPlace("browser", false)).toBe("browser");
    expect(linkPlace("browser", true)).toBe("tavora");
  });
});

describe("openModuleLink", () => {
  it.each([
    ["tavora", false, "openInTavora"],
    ["tavora", true, "openInBrowser"],
    ["browser", false, "openInBrowser"],
    ["browser", true, "openInTavora"],
  ] as const)("setting %s, the other way %s: only %s, with the checked address", (setting, otherWay, used) => {
    const h = host(setting);
    openModuleLink(link("https://Example.com/a b", otherWay), h);
    const other = used === "openInTavora" ? "openInBrowser" : "openInTavora";
    expect(h[used].mock.calls).toEqual([["https://example.com/a%20b"]]);
    expect(h[other]).not.toHaveBeenCalled();
  });

  it.each(["tavora", "browser"] as const)("with the setting on %s, checks the address again and opens none it refuses, in either place", (setting) => {
    const long: [string, string] = [`https://example.com/${"ü".repeat(LINK_MAX / 4)}`, "INVALID_PARAMS"];
    for (const [url, code] of [...REFUSED, long]) {
      for (const otherWay of [false, true]) {
        const h = host(setting);
        expect(() => openModuleLink(link(url, otherWay), h), url).toThrowError(expect.objectContaining({ code }));
        expect(h.openInTavora, url).not.toHaveBeenCalled();
        expect(h.openInBrowser, url).not.toHaveBeenCalled();
      }
    }
  });

  it.each(["tavora", "browser"] as const)("with the setting on %s, opens nothing for a panel whose workspace isn't shown", (setting) => {
    for (const shown of ["satisfactory", null]) {
      for (const otherWay of [false, true]) {
        const h = host(setting, shown);
        expect(() => openModuleLink(link("https://example.com/", otherWay), h)).toThrowError(expect.objectContaining({ code: "PERMISSION_DENIED" }));
        expect(h.openInTavora).not.toHaveBeenCalled();
        expect(h.openInBrowser).not.toHaveBeenCalled();
      }
    }
  });
});

// The real host code, with the system's opener and the question about a missing Browser panel recorded.
describe("a panel's link in the host", () => {
  function subject(setting: ModuleLinks, openExternal = vi.fn(async (_url: string) => undefined)) {
    const library = emptyLibrary();
    library.workspaces.poe2 = { id: "poe2", name: "Path of Exile 2", kind: "game" } as (typeof library.workspaces)[string];
    library.lastWorkspaceId = "poe2";
    library.language = "en";
    setModuleLinks(library, setting);
    const made = Object.create(Host.prototype) as Record<string, unknown>;
    const ask = vi.fn();
    const openTab = vi.fn();
    const pushState = vi.fn();
    Object.assign(made, { library, options: { systemLocale: "en" }, screen: "workspace", openExternal, records: () => [], questions: { ask }, openBrowserTab: openTab, pushState });
    const open = (otherWay: boolean, url = "https://example.com/guide") => (made.openPanelLink as (url: string, workspaceId: string, otherWay: boolean) => void).call(made, url, "poe2", otherWay);
    return { made, open, openExternal, ask, openTab, pushState };
  }

  const press = (fields: Record<string, unknown>) => ({ isTrusted: true, repeat: false, shiftKey: false, ...fields }) as unknown as Event;
  const click = { type: "pointerdown", button: 0, isPrimary: true };

  it.each([
    ["a plain click", "browser", press(click)],
    ["Shift + click", "tavora", press({ ...click, shiftKey: true })],
    ["Shift + Enter", "tavora", press({ type: "keydown", key: "Enter", shiftKey: true })],
  ] as const)("%s with the setting on %s opens once in the user's browser, with no Tavora tab or question", (_name, setting, event) => {
    const h = subject(setting);
    expect(h.open(opensOtherWay(event))).toBeUndefined();
    expect(h.openExternal.mock.calls).toEqual([["https://example.com/guide"]]);
    expect(h.ask).not.toHaveBeenCalled();
    expect(h.openTab).not.toHaveBeenCalled();
  });

  it.each([
    ["tavora", false],
    ["browser", true],
  ] as const)("setting %s, the other way %s: stays in Tavora, which asks with no Browser panel open", (setting, otherWay) => {
    const h = subject(setting);
    h.open(otherWay);
    expect(h.ask.mock.calls).toEqual([["link", { workspace: "poe2" }, { url: "https://example.com/guide" }]]);
    expect(h.openExternal).not.toHaveBeenCalled();
  });

  it("tells the user, not the module, when their browser can't be opened", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const h = subject("browser", vi.fn(async () => Promise.reject(new Error("no browser"))));
      expect(h.open(false)).toBeUndefined();
      await vi.waitFor(() => expect(h.pushState).toHaveBeenCalledTimes(1));
      expect(h.made.notice).toBe("Couldn't open the link in your browser.");
    } finally {
      logged.mockRestore();
    }
  });
});
