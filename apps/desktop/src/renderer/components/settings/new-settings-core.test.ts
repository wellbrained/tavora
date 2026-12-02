import { describe, expect, it } from "vitest";
import { ref } from "vue";
import { createNewSettings, type NewSettingsStore } from "./new-settings-core";

const lists = {
  fresh: [
    ["saved-files", "1.0.13"],
    ["community-email", "1.0.3"],
  ],
  pages: [
    ["saved-files", "connections"],
    ["community-email", "about"],
    ["module-grants", "connections"],
  ],
} as const;

function memory(kept: string[] | null): NewSettingsStore & { kept: string[] | null } {
  return {
    kept,
    load() {
      return this.kept;
    },
    save(ids) {
      this.kept = ids;
    },
  };
}

describe("new settings", () => {
  it("shows nothing new on the first run, and remembers that", () => {
    const store = memory(null);
    const marks = createNewSettings(lists, store, ref(new Set()));
    expect(marks.isNewSetting("saved-files")).toBe(false);
    expect(marks.hasNewSettings("connections")).toBe(false);
    expect(store.kept).toEqual(["saved-files", "community-email"]);
  });

  it("marks the row and its menu entry until the page is left", () => {
    const store = memory([]);
    const marks = createNewSettings(lists, store, ref(new Set()));
    expect(marks.isNewSetting("saved-files")).toBe(true);
    expect(marks.isNewSetting("module-grants")).toBe(false);
    expect(marks.hasNewSettings("connections")).toBe(true);

    marks.markSeen("general");
    expect(marks.hasNewSettings("connections")).toBe(true);

    marks.markSeen("connections");
    expect(marks.isNewSetting("saved-files")).toBe(false);
    expect(marks.hasNewSettings("connections")).toBe(false);
    expect(store.kept).toEqual(["saved-files"]);
  });

  it("leaves a hidden row out, and counts it as new once it shows", () => {
    const store = memory([]);
    const hidden = ref<ReadonlySet<string>>(new Set(["saved-files"]));
    const marks = createNewSettings(lists, store, hidden);
    expect(marks.isNewSetting("saved-files")).toBe(false);
    expect(marks.hasNewSettings("connections")).toBe(false);

    // Leaving the page while the row was hidden doesn't count it as seen.
    marks.markSeen("connections");
    expect(store.kept).toEqual([]);

    hidden.value = new Set();
    expect(marks.isNewSetting("saved-files")).toBe(true);
    expect(marks.hasNewSettings("connections")).toBe(true);
  });

  it("lights the menu entry of a sub-page's parent", () => {
    const marks = createNewSettings(lists, memory([]), ref(new Set()));
    expect(marks.hasNewSettings("about")).toBe(true);
    marks.markSeen("about");
    expect(marks.hasNewSettings("about")).toBe(false);
  });
});
