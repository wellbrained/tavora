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

/** A module's `keeps` ("Your chat history, alerts and stream numbers") after "… deletes what it kept for nik_streams:". */
export function afterColon(text: string, language: string): string {
  const small = SMALL_AFTER_COLON[language.toLowerCase().startsWith("de") ? "de" : "en"]!;
  return small.test(text) ? text.charAt(0).toLocaleLowerCase() + text.slice(1) : text;
}
