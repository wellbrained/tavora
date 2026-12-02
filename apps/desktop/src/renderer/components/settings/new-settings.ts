// New settings (NEW_SETTINGS in settings-index.ts), as new-settings-core.ts tells them, for this app: what was seen
// is kept on this PC, and a row hidden on this run (hiddenSettingIds) waits until it shows.
import { hiddenSettingIds } from "../../host";
import { createNewSettings } from "./new-settings-core";
import { NEW_SETTINGS, SETTING_SECTIONS } from "./settings-index";

const KEY = "tavora.settings.seen";

export const { isNewSetting, hasNewSettings, markSeen } = createNewSettings(
  { fresh: NEW_SETTINGS, pages: SETTING_SECTIONS },
  {
    load() {
      try {
        const raw = localStorage.getItem(KEY);
        return raw ? (JSON.parse(raw) as string[]) : null;
      } catch {
        // Unreadable: start over, as on a first run.
        return null;
      }
    },
    save(ids) {
      try {
        localStorage.setItem(KEY, JSON.stringify(ids));
      } catch {
        // No local storage: New shows again next time, which does no harm.
      }
    },
  },
  hiddenSettingIds,
);
