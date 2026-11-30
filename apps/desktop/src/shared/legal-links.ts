import type { LegalPage } from "./host-api";
import type { Language } from "./i18n";

/** Where people can support Tavora: its Ko-fi page (Settings > Updates & About). */
export const SUPPORT_URL = "https://ko-fi.com/wellbrained";

/** Where people ask for a module or share an idea: Tavora's Discord, and its email address. */
export const COMMUNITY_LINKS = { discord: "https://discord.mytavora.app/", email: "mailto:tavora.app@gmail.com" } as const;
export type CommunityLink = keyof typeof COMMUNITY_LINKS;
/** The email address as the app shows it. */
export const CONTACT_EMAIL = "tavora.app@gmail.com";

/** Tavora's legal pages on its website: the English one, and the German one under /de/. */
export function legalPageUrl(page: LegalPage, language: Language): string {
  return `https://mytavora.app/${page}/${language === "de" ? "de/" : ""}`;
}
