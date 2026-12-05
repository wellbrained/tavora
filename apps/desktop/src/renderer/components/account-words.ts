// Tavora's words for what a module may do with an account come written to go on in a sentence ("read chat messages",
// ACCOUNT_SERVICES in @tavora/module-schema). These put them where the host UI shows them.

/** The first letter in capitals: a list item, or the start of a line. */
export const capitalized = (text: string): string => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** The words in one line, for Settings: "Read chat messages, see who follows you and see your subscribers". */
export function sentence(words: readonly string[], language: string): string {
  return capitalized(new Intl.ListFormat(language, { type: "conjunction" }).format(words));
}

/** Words that start a module's `keeps` and are written small after a colon. A name (Twitch, Chatverlauf) keeps its capital. */
const SMALL_AFTER_COLON: Record<string, RegExp> = {
  en: /^(Your|The|All|Any|Every|Each)\b/,
  de: /^(Dein|Deine|Deinen|Deinem|Deiner|Deines|Die|Der|Das|Den|Dem|Alle|Alles)\b/,
};

/** The account a sign-out question is about (a Settings line, or the question a module asked for). */
export interface SignOutAbout {
  moduleName: string;
  service: string;
  name: string | null;
  keeps: string | null;
  running: boolean;
}

/**
 * Tavora's sign-out question (picture 3), the same from Settings and from a module's accounts.signOut: what the module
 * deletes, in its own words, and that it does so the next time it opens when it isn't open now.
 */
export function signOutQuestion(about: SignOutAbout, t: (key: SignOutKey, params?: Record<string, string>) => string, language: string): { title: string; message: string; note?: string; confirm: string } {
  const name = about.name ?? about.service;
  return {
    title: t("connectedAccounts.signOutTitle", { service: about.service }),
    message: about.keeps
      ? t("connectedAccounts.signOutKeeps", { module: about.moduleName, name, keeps: afterColon(about.keeps, language) })
      : t("connectedAccounts.signOutNoKeeps", { module: about.moduleName }),
    ...(about.keeps && !about.running ? { note: t("connectedAccounts.signOutLater", { module: about.moduleName }) } : {}),
    confirm: about.keeps ? t("connectedAccounts.signOutAndDelete") : t("connectedAccounts.signOut"),
  };
}

type SignOutKey = "connectedAccounts.signOutTitle" | "connectedAccounts.signOutKeeps" | "connectedAccounts.signOutNoKeeps" | "connectedAccounts.signOutLater" | "connectedAccounts.signOutAndDelete" | "connectedAccounts.signOut";

/** A module's `keeps` ("Your chat history, alerts and stream numbers") after "… deletes what it kept for nik_streams:". */
export function afterColon(text: string, language: string): string {
  const small = SMALL_AFTER_COLON[language.toLowerCase().startsWith("de") ? "de" : "en"]!;
  return small.test(text) ? text.charAt(0).toLocaleLowerCase() + text.slice(1) : text;
}
