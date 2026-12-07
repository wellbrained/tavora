// Which modules of the Sources list are open. One the user opened or closed stays that way, per overlay and over a
// restart. Any other opens once something of it is in the overlay, and stays open as long as the page is up, so taking
// the last thing out doesn't close it under the pointer.
import { reactive, watch } from "vue";
import type { SourceSection } from "./source-list";

const KEY = "tavora.overlay.sourceFolds";

/** What the user chose: by overlay, then by a module of a workspace (the entry's key). */
type Choices = Record<string, Record<string, boolean>>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function savedChoices(): Choices {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (!isRecord(stored)) return {};
    const choices: Choices = {};
    for (const [setup, modules] of Object.entries(stored)) {
      if (isRecord(modules)) choices[setup] = Object.fromEntries(Object.entries(modules).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean"));
    }
    return choices;
  } catch {
    return {};
  }
}

/** `setup` is the overlay shown, `sections` what the list holds for it. */
export function useSourceFolds(setup: () => string, sections: () => readonly SourceSection[]) {
  const chosen = reactive(savedChoices());
  /** Opened by what is in the overlay, since the page came up. */
  const opened = reactive(new Set<string>());
  const openedKey = (key: string) => `${setup()}\n${key}`;

  watch(
    () => sections().flatMap((section) => section.entries.filter((entry) => entry.module !== null && entry.rows.some((row) => row.item)).map((entry) => openedKey(entry.key))),
    (used) => used.forEach((one) => opened.add(one)),
    { immediate: true },
  );

  return {
    isOpen: (key: string): boolean => chosen[setup()]?.[key] ?? opened.has(openedKey(key)),
    set(key: string, open: boolean): void {
      (chosen[setup()] ??= {})[key] = open;
      localStorage.setItem(KEY, JSON.stringify(chosen));
    },
  };
}
