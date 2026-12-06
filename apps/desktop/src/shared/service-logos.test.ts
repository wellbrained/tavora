import { describe, expect, it } from "vitest";
import { isServiceId, SERVICE_LOGOS, serviceLogo, suggestLogo } from "./service-logos";

describe("service logos", () => {
  it("has a drawing and a colour for every service, and no id twice", () => {
    expect(new Set(SERVICE_LOGOS.map((logo) => logo.id)).size).toBe(SERVICE_LOGOS.length);
    for (const logo of SERVICE_LOGOS) {
      expect(logo.path.startsWith("M")).toBe(true);
      expect(logo.color).toMatch(/^#[0-9A-F]{6}$/i);
      expect(["#fff", "#000"]).toContain(logo.glyph);
    }
  });

  it("knows its ids and treats any other as none", () => {
    expect(isServiceId("twitch")).toBe(true);
    expect(serviceLogo("future-service")).toBeNull();
    expect(serviceLogo(null)).toBeNull();
    expect(serviceLogo(42)).toBeNull();
  });

  it("suggests a logo only when the whole name is a service's", () => {
    expect(suggestLogo("Twitch")?.id).toBe("twitch");
    expect(suggestLogo("  twitch ")?.id).toBe("twitch");
    expect(suggestLogo("OBS")?.id).toBe("obs");
    expect(suggestLogo("OBS Studio")?.id).toBe("obs");
    expect(suggestLogo("Epic Games")?.id).toBe("epic");
    expect(suggestLogo("itch.io")?.id).toBe("itch");
    expect(suggestLogo("Twitter")?.id).toBe("x");
    expect(suggestLogo("Twitch stream notes")).toBeNull();
    expect(suggestLogo("")).toBeNull();
    expect(suggestLogo("!!!")).toBeNull();
  });
});
