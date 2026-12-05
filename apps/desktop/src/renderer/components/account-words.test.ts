import { describe, expect, it } from "vitest";
import { afterColon, capitalized, sentence } from "./account-words";

// As ACCOUNT_SERVICES in @tavora/module-schema words them (the host UI doesn't load that package).
const words: Record<string, { en: string; de: string }> = {
  "user:read:chat": { en: "read chat messages", de: "Chatnachrichten lesen" },
  "moderator:read:followers": { en: "see who follows you", de: "sehen, wer dir folgt" },
  "channel:read:subscriptions": { en: "see your subscribers", de: "deine Abonnenten sehen" },
  "bits:read": { en: "see Bits cheered in your channel", de: "Bits in deinem Kanal sehen" },
};

describe("account words", () => {
  it("lists Tavora's words with a capital, and joins them in one line", () => {
    expect(capitalized(words["moderator:read:followers"]!.de)).toBe("Sehen, wer dir folgt");
    expect(capitalized(words["channel:read:subscriptions"]!.de)).toBe("Deine Abonnenten sehen");
    expect(sentence([words["user:read:chat"]!.en, words["moderator:read:followers"]!.en], "en")).toBe("Read chat messages and see who follows you");
    expect(sentence([words["bits:read"]!.de, words["moderator:read:followers"]!.de, words["channel:read:subscriptions"]!.de], "de")).toBe(
      "Bits in deinem Kanal sehen, sehen, wer dir folgt und deine Abonnenten sehen",
    );
  });

  it("writes a module's keeps small after a colon, but never a name", () => {
    expect(afterColon("Your chat history, alerts and stream numbers", "en")).toBe("your chat history, alerts and stream numbers");
    expect(afterColon("Deinen Chatverlauf, Alerts und Stream-Zahlen", "de")).toBe("deinen Chatverlauf, Alerts und Stream-Zahlen");
    expect(afterColon("Chatverlauf und Alerts", "de")).toBe("Chatverlauf und Alerts");
    expect(afterColon("Twitch clips you saved", "en")).toBe("Twitch clips you saved");
  });
});
