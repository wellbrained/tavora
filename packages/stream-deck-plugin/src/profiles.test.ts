import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEVICE_GRACE_MS, ProfileSwitch } from "./profiles";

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

  it("switches one device when the user asks, and never puts the profile before back by itself", async () => {
    const calls: string[] = [];
    const profiles = new ProfileSwitch({
      devices: () => [{ id: "mk2", type: 0 }, { id: "pedal", type: 5 }],
      switchTo: async (device, profile) => void calls.push(`${device} ${profile ?? "back"}`),
    });
    await profiles.use("pedal");
    await profiles.use("gone");
    await profiles.use("mk2");
    await profiles.show(false);
    expect(calls).toEqual(["mk2 profiles/Tavora 15"]);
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

  describe("devices coming and going", () => {
    beforeEach(() => void vi.useFakeTimers());
    afterEach(() => void vi.useRealTimers());

    it("gives a device that comes during a game the profile, and forgets one that left for good", async () => {
      const calls: string[] = [];
      let devices = [{ id: "mk2", type: 0 }];
      const profiles = new ProfileSwitch({ devices: () => devices, switchTo: async (device, profile) => void calls.push(`${device} ${profile ?? "back"}`) });
      await profiles.show(true);
      devices = [{ id: "xl", type: 2 }];
      await profiles.devicesChanged();
      vi.advanceTimersByTime(DEVICE_GRACE_MS);
      // mk2 is forgotten now, so it isn't sent back when the game ends; xl is.
      await profiles.show(false);
      expect(calls).toEqual(["mk2 profiles/Tavora 15", "xl profiles/Tavora 32", "xl back"]);
      await profiles.devicesChanged();
      expect(calls).toHaveLength(3);
    });

    it("doesn't switch a device again that drops and comes back in time", async () => {
      const calls: string[] = [];
      let devices = [{ id: "mk2", type: 0 }];
      const profiles = new ProfileSwitch({ devices: () => devices, switchTo: async (device, profile) => void calls.push(`${device} ${profile ?? "back"}`) });
      await profiles.show(true);
      devices = [];
      await profiles.devicesChanged();
      vi.advanceTimersByTime(DEVICE_GRACE_MS - 1);
      devices = [{ id: "mk2", type: 0 }];
      await profiles.devicesChanged();
      // The old timer is gone: a later drop gets its own wait.
      vi.advanceTimersByTime(DEVICE_GRACE_MS);
      await profiles.devicesChanged();
      expect(calls).toEqual(["mk2 profiles/Tavora 15"]);
      await profiles.show(false);
      expect(calls).toEqual(["mk2 profiles/Tavora 15", "mk2 back"]);
    });

    it("switches a device that was gone for longer again when it comes back", async () => {
      const calls: string[] = [];
      let devices = [{ id: "mk2", type: 0 }];
      const profiles = new ProfileSwitch({ devices: () => devices, switchTo: async (device, profile) => void calls.push(`${device} ${profile ?? "back"}`) });
      await profiles.show(true);
      devices = [];
      await profiles.devicesChanged();
      vi.advanceTimersByTime(DEVICE_GRACE_MS);
      devices = [{ id: "mk2", type: 0 }];
      await profiles.devicesChanged();
      expect(calls).toEqual(["mk2 profiles/Tavora 15", "mk2 profiles/Tavora 15"]);
    });
  });
});
