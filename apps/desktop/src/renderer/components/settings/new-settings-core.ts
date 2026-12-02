// What says New in Settings, without the app around it (new-settings.ts wires it to this PC's storage and to the
// settings hidden on this run). A new setting says New on its row, and its menu entry says New, until the user has
// left the page with that row on it. A row that isn't shown (hiddenSettingIds: no module asks for it yet) is not new
// yet: it lights nothing, and leaving its page doesn't count it as seen, so it says New once it shows up.
import { computed, ref, type Ref } from "vue";
import { menuEntry, type SettingsSection } from "./settings-index";

export interface NewSettingsStore {
  load(): string[] | null;
  save(ids: string[]): void;
}

export interface NewSettingsLists {
  /** Settings that are new, with the version they came in (NEW_SETTINGS). */
  fresh: readonly (readonly [id: string, since: string])[];
  /** Every setting with its page (SETTING_SECTIONS). */
  pages: readonly (readonly [id: string, section: SettingsSection | "account"])[];
}

export function createNewSettings(lists: NewSettingsLists, store: NewSettingsStore, hidden: Readonly<Ref<ReadonlySet<string>>>) {
  // On the first run nothing is new: New is for what comes later.
  const stored = store.load();
  const seen = ref(new Set(stored ?? lists.fresh.map(([id]) => id)));
  if (!stored) store.save([...seen.value]);

  /** The new settings shown on this run and not seen yet, with their page and its menu entry. */
  const unseen = computed(() =>
    lists.fresh
      .filter(([id]) => !seen.value.has(id) && !hidden.value.has(id))
      .flatMap(([id]) => {
        const section = lists.pages.find(([setting]) => setting === id)?.[1];
        return section && section !== "account" ? [{ id, section, entry: menuEntry(section) }] : [];
      }),
  );

  return {
    isNewSetting: (id: string | undefined): boolean => id !== undefined && unseen.value.some((item) => item.id === id),
    /** Whether a menu entry leads to anything new. */
    hasNewSettings: (entry: SettingsSection): boolean => unseen.value.some((item) => item.entry === entry),
    /** The page was left: the new settings it showed stop saying New. */
    markSeen(section: SettingsSection): void {
      const ids = unseen.value.filter((item) => item.section === section).map((item) => item.id);
      if (!ids.length) return;
      const next = new Set([...seen.value, ...ids]);
      seen.value = next;
      store.save([...next]);
    },
  };
}
