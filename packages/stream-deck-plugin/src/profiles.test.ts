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
});
