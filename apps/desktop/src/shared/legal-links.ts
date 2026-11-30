import type { LegalPage } from "./host-api";
import type { Language } from "./i18n";

/** Where people can support Tavora: its Ko-fi page (Settings > Updates & About). */
export const SUPPORT_URL = "https://ko-fi.com/wellbrained";

/** Tavora's legal pages on its website: the English one, and the German one under /de/. */
export function legalPageUrl(page: LegalPage, language: Language): string {
  return `https://mytavora.app/${page}/${language === "de" ? "de/" : ""}`;
}
