import type { HostViewState } from "../../shared/host-api";
import { t } from "../i18n";

type ModuleState = HostViewState["modules"][number];

/** Who made a module, as Tavora's consent and sign-in dialogs say it: its publisher's name and key, or where it came from. */
export function moduleFrom(module: Pick<ModuleState, "publisher" | "publisherName" | "provenance">): string {
  if (module.publisher && module.publisherName) return t("grant.from.publisherName", { name: module.publisherName, key: module.publisher.slice(0, 8) });
  if (module.publisher) return t("grant.from.publisher", { key: module.publisher.slice(0, 8) });
  return module.provenance === "official" ? t("grant.from.official") : t("grant.from.local");
}
