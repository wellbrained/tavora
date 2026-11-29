import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ModuleLinks } from "./library";
import { linkPlace, openModuleLink } from "./module-links";

function host(setting: ModuleLinks, shownWorkspace: string | null = "poe2") {
  return { setting, shownWorkspace, openInTavora: vi.fn(), openInBrowser: vi.fn() };
}
const link = (url: string, shift = false) => ({ url, workspaceId: "poe2", shift });

describe("linkPlace", () => {
  it("follows the setting, and goes the other way with Shift", () => {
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
  ] as const)("setting %s, Shift %s: only %s", (setting, shift, used) => {
    const h = host(setting);
    openModuleLink(link("https://example.com/guide", shift), h);
    const other = used === "openInTavora" ? "openInBrowser" : "openInTavora";
    expect(h[used].mock.calls).toEqual([["https://example.com/guide"]]);
    expect(h[other]).not.toHaveBeenCalled();
  });

  it.each(["tavora", "browser"] as const)("with the setting on %s, opens only public http and https addresses, with Shift or without", (setting) => {
    const refused = [
      "javascript:alert(1)",
      "file:///C:/Windows/System32/calc.exe",
      "mailto:a@example.com",
      "steam://run/1",
      "ms-settings:privacy",
      "C:\\Windows\\System32\\calc.exe",
      "\\\\server\\share\\run.exe",
      "not a link",
      "",
      "http://localhost:3000/",
      "http://127.0.0.1/",
      "http://192.168.1.1/admin",
      "http://[::1]/",
      "http://router/",
      "http://fritz.box/",
    ];
    for (const url of refused) {
      for (const shift of [false, true]) {
        const h = host(setting);
        expect(() => openModuleLink(link(url, shift), h), url).toThrowError(expect.objectContaining({ code: "PERMISSION_DENIED" }));
        expect(h.openInTavora, url).not.toHaveBeenCalled();
        expect(h.openInBrowser, url).not.toHaveBeenCalled();
      }
    }
    const plain = host("browser");
    openModuleLink(link("http://example.com/"), plain);
    expect(plain.openInBrowser).toHaveBeenCalledExactlyOnceWith("http://example.com/");
  });

  it("hands the user's browser the address as it was checked, not the module's own text", () => {
    const h = host("browser");
    openModuleLink(link(" HTTPS:\\\\Example.com\\a b\"&calc "), h);
    expect(h.openInBrowser).toHaveBeenCalledExactlyOnceWith("https://example.com/a%20b%22&calc");
  });

  it.each(["tavora", "browser"] as const)("with the setting on %s, opens nothing for a panel whose workspace isn't shown", (setting) => {
    for (const shown of ["satisfactory", null]) {
      for (const shift of [false, true]) {
        const h = host(setting, shown);
        expect(() => openModuleLink(link("https://example.com/", shift), h)).toThrowError(expect.objectContaining({ code: "PERMISSION_DENIED" }));
        expect(h.openInTavora).not.toHaveBeenCalled();
        expect(h.openInBrowser).not.toHaveBeenCalled();
      }
    }
  });
});

// host.ts does the opening. A link from a panel goes through openModuleLink and nothing else.
describe("host.ts", () => {
  const source = readFileSync(path.join(import.meta.dirname, "host.ts"), "utf8").replace(/\r\n/g, "\n");

  it("opens a panel's links only through openModuleLink", () => {
    expect(source.match(/onOpenLink:/g)).toHaveLength(1);
    expect(source).toMatch(/onOpenLink: \(url, shift\) =>\s+openModuleLink\(\s+\{ url, workspaceId: workspace\.id, shift \},/);
  });
});
