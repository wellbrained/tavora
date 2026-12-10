import { describe, expect, it } from "vitest";
import { de } from "./locales/de";
import { en } from "./locales/en";
import { isServiceId, LOGO_GROUPS, SERVICE_LOGOS, serviceLogo, suggestLogo } from "./service-logos";

describe("service logos", () => {
  it("keeps every id a workspace may have saved", () => {
    // Workspaces save only the id: these may never change or go away.
    const first = ["obs", "twitch", "youtube", "kick", "streamlabs", "discord", "reddit", "x", "bluesky", "spotify", "steam", "epic", "github", "notion", "itch"];
    for (const id of first) expect(serviceLogo(id)?.id).toBe(id);
  });

  it("puts every logo in exactly one known group, group by group", () => {
    for (const logo of SERVICE_LOGOS) expect(LOGO_GROUPS).toContain(logo.group);
    const order = SERVICE_LOGOS.map((logo) => LOGO_GROUPS.indexOf(logo.group));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    const members = Object.fromEntries(LOGO_GROUPS.map((group) => [group, SERVICE_LOGOS.filter((logo) => logo.group === group).map((logo) => logo.id).join(" ")]));
    expect(members).toEqual({
      streaming: "obs twitch youtube kick streamlabs elgato",
      social: "discord reddit x bluesky instagram facebook tiktok threads mastodon pinterest snapchat",
      chat: "whatsapp telegram signal messenger teamspeak zoom",
      support: "patreon kofi paypal",
      media: "spotify netflix crunchyroll applemusic soundcloud deezer tidal",
      games: "steam epic playstation gog ubisoft ea riot rockstar itch curseforge modrinth",
      browsers: "chrome firefox brave opera operagx arc zen duckduckgo",
      tools: "github notion google",
    });
  });

  it("names every group in English and German", () => {
    for (const group of LOGO_GROUPS) {
      expect(en[`serviceLogo.group.${group}`]).toBeTruthy();
      expect(de[`serviceLogo.group.${group}`]).toBeTruthy();
    }
  });

  it("lets no name or alias point at two logos", () => {
    const owners = new Map<string, string>();
    for (const logo of SERVICE_LOGOS) {
      for (const key of new Set([logo.id, logo.name.toLowerCase().replace(/[^a-z0-9]/g, ""), ...logo.aliases])) {
        expect(key).toMatch(/^[a-z0-9]+$/);
        expect(owners.get(key) ?? logo.id).toBe(logo.id);
        owners.set(key, logo.id);
      }
    }
  });

  it("has a drawing and a colour for every service, and no id twice", () => {
    expect(new Set(SERVICE_LOGOS.map((logo) => logo.id)).size).toBe(SERVICE_LOGOS.length);
    for (const logo of SERVICE_LOGOS) {
      expect(logo.path).toMatch(/^[Mm]/);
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
    expect(suggestLogo("PS5")?.id).toBe("playstation");
    expect(suggestLogo("Google Chrome")?.id).toBe("chrome");
    expect(suggestLogo("Rockstar Games")?.id).toBe("rockstar");
    expect(suggestLogo("GOG.com")?.id).toBe("gog");
    expect(suggestLogo("Ko-fi")?.id).toBe("kofi");
    expect(suggestLogo("Twitch stream notes")).toBeNull();
    expect(suggestLogo("")).toBeNull();
    expect(suggestLogo("!!!")).toBeNull();
  });
});
