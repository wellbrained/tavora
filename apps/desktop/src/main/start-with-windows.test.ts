import { describe, expect, it } from "vitest";
import { ENTRY_NAME, memoryStartEntry, modeOf, START_IN_TRAY, windowsStartEntry, type LaunchItem, type LoginItemApp } from "./start-with-windows";

const EXE = "C:\\Users\\me\\AppData\\Local\\Programs\\tavora\\Tavora.exe";
const item = (over: Partial<LaunchItem> = {}): LaunchItem => ({ name: ENTRY_NAME, path: EXE, args: [], enabled: true, ...over });

describe("modeOf", () => {
  it("is off without an entry", () => expect(modeOf([], EXE)).toBe("off"));
  it("reads the tray switch", () => expect(modeOf([item({ args: [START_IN_TRAY] })], EXE)).toBe("tray"));
  it("is the window without it", () => expect(modeOf([item()], EXE)).toBe("window"));
  it("is off when Task Manager switched it off", () => expect(modeOf([item({ enabled: false })], EXE)).toBe("off"));
  it("ignores another program's entry", () => expect(modeOf([item({ path: "C:\\Other\\Tavora.exe" })], EXE)).toBe("off"));
  it("compares paths without case", () => expect(modeOf([item({ path: EXE.toUpperCase() })], EXE)).toBe("window"));
});

describe("windowsStartEntry", () => {
  function fakeApp() {
    const calls: unknown[] = [];
    let items: LaunchItem[] = [];
    const app: LoginItemApp = {
      getLoginItemSettings: () => ({ launchItems: items }),
      setLoginItemSettings: (settings) => {
        calls.push(settings);
        items = settings.openAtLogin ? [item({ args: settings.args ?? [] })] : [];
      },
    };
    return { app, calls };
  }

  it("writes the tray switch, and takes it off again", () => {
    const { app, calls } = fakeApp();
    const entry = windowsStartEntry(app, EXE);
    entry.set("tray");
    expect(entry.get()).toBe("tray");
    expect(calls[0]).toEqual({ openAtLogin: true, path: EXE, args: [START_IN_TRAY], enabled: true, name: ENTRY_NAME });
    entry.set("window");
    expect(entry.get()).toBe("window");
    entry.set("off");
    expect(entry.get()).toBe("off");
    expect(calls.at(-1)).toEqual({ openAtLogin: false, path: EXE, name: ENTRY_NAME });
  });

  it("reads off when Windows can't say", () => {
    const entry = windowsStartEntry({ getLoginItemSettings: () => { throw new Error("no"); }, setLoginItemSettings: () => {} }, EXE);
    expect(entry.get()).toBe("off");
  });
});

it("a run from source keeps the choice in memory", () => {
  const entry = memoryStartEntry();
  expect(entry.get()).toBe("off");
  entry.set("tray");
  expect(entry.get()).toBe("tray");
});
