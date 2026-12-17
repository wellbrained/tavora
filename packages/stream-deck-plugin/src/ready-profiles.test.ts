import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { READY_KEYS, READY_PROFILE_TYPES } from "../../../apps/desktop/src/shared/stream-deck-protocol";
import { DEVICES, READY, folderOf, makeProfiles } from "../scripts/make-profiles.mjs";
import { PROFILES } from "./profiles";

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url));

describe("the ready-made profiles", () => {
  it("are what make-profiles.mjs makes now (run scripts/make-art.mjs after a change)", () => {
    for (const [file, bytes] of Object.entries(makeProfiles(read("art/folder-clock.png")))) {
      expect(read(file).equals(bytes), file).toBe(true);
    }
  });

  it("name their pages as Elgato does (pages of Elgato's own default profile)", () => {
    expect(folderOf("9c43c0a0-1617-44f3-8552-6f67b5c20506")).toBe("JH1S180M2T2F71AIDTJRBGG50OZ");
    expect(folderOf("c6304706-e5b5-44da-8df3-39be98654989")).toBe("OOO4E1N5ML2DL3FJ76W9GPA9H4Z");
  });

  it("are the ones the manifest lists and the profile switch asks for, with Tavora's ready-made key ids", () => {
    const manifest = JSON.parse(read("static/manifest.json").toString("utf8")) as { Profiles: { Name: string; DeviceType: number }[] };
    const byType = Object.fromEntries(DEVICES.map((device) => [device.type, device.name]));
    expect(byType).toEqual(PROFILES);
    expect(Object.fromEntries(manifest.Profiles.map((profile) => [profile.DeviceType, profile.Name]))).toEqual(PROFILES);
    expect(READY).toEqual(READY_KEYS);
    // Settings offers "Use the Tavora profile" for exactly these device types.
    expect([...READY_PROFILE_TYPES].sort()).toEqual(Object.keys(PROFILES).map(Number).sort());
  });
});
