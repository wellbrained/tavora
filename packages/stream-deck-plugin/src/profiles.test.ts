import { describe, expect, it } from "vitest";
import { ProfileSwitch } from "./profiles";

describe("the Tavora profile while a game runs", () => {
  it("shows it on every device that has one, and puts back the one before only where it switched", async () => {
    const calls: string[] = [];
    const missing = new Set(["mini"]);
    const profiles = new ProfileSwitch({
      devices: () => [{ id: "mk2", type: 0 }, { id: "mini", type: 1 }, { id: "pedal", type: 5 }],
      switchTo: async (device, profile) => {
        calls.push(`${device} ${profile ?? "back"}`);
        if (profile && missing.has(device)) throw new Error("not installed");
      },
    });
    await profiles.show(true);
    await profiles.show(true);
    await profiles.show(false);
    await profiles.show(false);
    expect(calls).toEqual(["mk2 profiles/Tavora 15", "mini profiles/Tavora 6", "mini profiles/Tavora 6", "mk2 back"]);
  });

  it("doesn't leave a device behind on a quick on and off, or switch it twice", async () => {
    const calls: string[] = [];
    const profiles = new ProfileSwitch({
      devices: () => [{ id: "mk2", type: 0 }],
      switchTo: async (device, profile) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        calls.push(`${device} ${profile ?? "back"}`);
      },
    });
    void profiles.show(true);
    void profiles.show(true);
    void profiles.show(false);
    await profiles.show(true);
    expect(calls).toEqual(["mk2 profiles/Tavora 15"]);
    void profiles.show(true);
    await profiles.show(false);
    expect(calls).toEqual(["mk2 profiles/Tavora 15", "mk2 back"]);
  });

  it("gives a device that comes during a game the profile, and forgets one that left", async () => {
    const calls: string[] = [];
    let devices = [{ id: "mk2", type: 0 }];
    const profiles = new ProfileSwitch({ devices: () => devices, switchTo: async (device, profile) => void calls.push(`${device} ${profile ?? "back"}`) });
    await profiles.show(true);
    devices = [{ id: "xl", type: 2 }];
    await profiles.devicesChanged();
    await profiles.show(false);
    expect(calls).toEqual(["mk2 profiles/Tavora 15", "xl profiles/Tavora 32", "xl back"]);
    await profiles.devicesChanged();
    expect(calls).toHaveLength(3);
  });
});
