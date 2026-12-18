import { describe, expect, it } from "vitest";
import { canUseProfile, deckContent, deviceNames, gameRowIds, sameAsEverywhere, withPendingGame, type DeckAction, type DeckKeyView } from "./stream-deck-view";

const timer: DeckAction = { type: "overlay", owner: "o", moduleId: "m", workspaceId: "poe2", target: "timer" };
const key = (everywhere: DeckAction | null, games: Record<string, DeckAction> = {}): Pick<DeckKeyView, "everywhere" | "games"> => ({ everywhere, games });

describe("the Stream Deck page's choices", () => {
  it("shows the guide until the device has a Tavora key, then the grid or the pedals", () => {
    expect(deckContent(0, false)).toBe("guide");
    expect(deckContent(0, true)).toBe("guide");
    expect(deckContent(1, false)).toBe("grid");
    expect(deckContent(3, true)).toBe("pedals");
  });

  it("offers the ready-made profile only on a connected device that has one", () => {
    for (const type of [0, 1, 2, 9]) expect(canUseProfile({ type, connected: true })).toBe(true);
    expect(canUseProfile({ type: 5, connected: true })).toBe(false);
    expect(canUseProfile({ type: 7, connected: true })).toBe(false);
    expect(canUseProfile({ type: 0, connected: false })).toBe(false);
    expect(canUseProfile(null)).toBe(false);
  });

  it("says Same as Everywhere only for a row with the action it does everywhere", () => {
    expect(sameAsEverywhere(key(timer, { poe2: timer }), "poe2")).toBe(true);
    expect(sameAsEverywhere(key(timer, { poe2: { type: "open" } }), "poe2")).toBe(false);
    // Nothing everywhere and an empty row: not the same.
    expect(sameAsEverywhere(key(null), "poe2")).toBe(false);
    expect(sameAsEverywhere(key(timer), "poe2")).toBe(false);
    expect(sameAsEverywhere(key(null, { poe2: timer }), "poe2")).toBe(false);
  });

  it("starts a new game row empty and saves nothing until an action is picked", () => {
    const saved = key(timer, { poe2: timer });
    const before = JSON.stringify(saved);
    const pending = withPendingGame([], "ens");
    expect(pending).toEqual(["ens"]);
    expect(withPendingGame(pending, "ens")).toEqual(["ens"]);
    // The row is there, its key is untouched and has no action for it.
    expect(gameRowIds(saved, pending)).toEqual(["poe2", "ens"]);
    expect(JSON.stringify(saved)).toBe(before);
    expect(saved.games.ens).toBeUndefined();
    expect(sameAsEverywhere(saved, "ens")).toBe(false);
    // Once an action is saved, the game shows once.
    expect(gameRowIds(key(timer, { poe2: timer, ens: timer }), pending)).toEqual(["poe2", "ens"]);
    expect(gameRowIds(null, [])).toEqual([]);
  });

  it("numbers devices of one model in the order given", () => {
    const decks = [{ id: "a", name: "x", type: 0 }, { id: "b", name: "y", type: 0 }, { id: "c", name: "Z", type: 99 }];
    expect([...deviceNames(decks).values()]).toEqual(["Stream Deck MK.2", "Stream Deck MK.2 (2)", "Z"]);
  });
});
