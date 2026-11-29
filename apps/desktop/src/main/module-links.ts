// Where a web address a module's panel opens (links.open) goes: Tavora's Browser panel or the user's own browser
// (Settings > Browser). No Electron here, so every rule is unit tested; host.ts does the opening.
import { isPrivateUrl, isWebUrl, parseUrl } from "./browser-url";
import { HostError } from "./errors";
import type { ModuleLinks } from "./library";

/** Where this link opens: where the setting says, or the other way when its click or key press was made with Shift. */
export function linkPlace(setting: ModuleLinks, shift: boolean): ModuleLinks {
  if (!shift) return setting;
  return setting === "tavora" ? "browser" : "tavora";
}

export interface ModuleLinkHost {
  setting: ModuleLinks;
  /** The workspace shown now, or null. */
  shownWorkspace: string | null;
  openInTavora(url: string): void;
  openInBrowser(url: string): void;
}

/**
 * Opens the address a panel of `workspaceId` asked for, after its press was taken (module-view.ts). The address was
 * checked there too; it is checked again here, as from here it can leave Tavora. The same rules hold for both places.
 */
export function openModuleLink(link: { url: string; workspaceId: string; shift: boolean }, host: ModuleLinkHost): void {
  if (!isWebUrl(link.url) || isPrivateUrl(link.url)) throw new HostError("PERMISSION_DENIED", "links.open opens only public web addresses");
  // The panel that asked belongs to a workspace that isn't the one shown (it is over its game): its link is not for this one.
  if (host.shownWorkspace !== link.workspaceId) throw new HostError("PERMISSION_DENIED", "links.open works only in the workspace shown now");
  if (linkPlace(host.setting, link.shift) === "tavora") return host.openInTavora(link.url);
  // As it was parsed for the checks, so the system can't read the text any other way.
  host.openInBrowser(parseUrl(link.url)!.href);
}
