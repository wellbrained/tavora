import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ Menu: {}, Tray: class {} }));
const { trayMenu } = await import("./app-tray");

const labels = { tooltip: "Tavora", open: "Open Tavora", switchTo: (game: string) => `Switch to ${game}`, checkUpdates: "Check for updates", quit: "Quit Tavora" };

function actions(over: Partial<Parameters<typeof trayMenu>[1]> = {}) {
  return { open: vi.fn(), runningGame: () => null, switchTo: vi.fn(), checkUpdates: vi.fn(), quit: vi.fn(), ...over };
}

describe("trayMenu", () => {
  it("opens, checks for updates and quits", () => {
    const run = actions();
    const items = trayMenu(labels, run);
    expect(items.map((item) => item.label ?? item.type)).toEqual(["Open Tavora", "separator", "Check for updates", "separator", "Quit Tavora"]);
    items.at(-1)!.click!({} as never, undefined, {} as never);
    expect(run.quit).toHaveBeenCalled();
  });

  it("names the game running now", () => {
    const run = actions({ runningGame: () => ({ id: "poe2", name: "Path of Exile 2" }) });
    const items = trayMenu(labels, run);
    expect(items[1]!.label).toBe("Switch to Path of Exile 2");
    items[1]!.click!({} as never, undefined, {} as never);
    expect(run.switchTo).toHaveBeenCalledWith("poe2");
  });

  it("has no update check in a run from source", () => {
    const items = trayMenu(labels, actions({ checkUpdates: null }));
    expect(items.map((item) => item.label ?? item.type)).toEqual(["Open Tavora", "separator", "Quit Tavora"]);
  });
});
