// Where a web address a module's panel opens (links.open) goes: Tavora's Browser panel or the user's own browser
// (Settings > Browser). No Electron here, so every rule is unit tested; host.ts does the opening.
import { isPrivateUrl, isWebUrl, parseUrl } from "./browser-url";
import { HostError } from "./errors";
import type { ModuleLinks } from "./library";

/** Longest address links.open takes, as the module sent it and as it is opened (percent-encoded, see openedLength). */
export const LINK_MAX = 2048;

/**
 * A domain name (letters, digits, hyphens and dots, other scripts as punycode, no empty label) or an IPv6 address in
 * brackets. The URL parser lets more through, such as quotes.
 */
const LINK_HOST = /^(?:[a-z0-9-]+(?:\.[a-z0-9-]+)*\.?|\[[0-9a-f:]+\])$/;

/**
 * What shell.openExternal still escapes on Windows (Chromium's EscapeExternalHandlerValue): each becomes three
 * characters. The URL parser leaves some of these as they are, such as | { } and, after #, ^.
 */
// eslint-disable-next-line no-control-regex
const ESCAPED_OUTSIDE = /[\x00-\x20"<>\\^`{|}\x7f-\uffff]|%(?![0-9a-f]{2})/gi;

/** How long `address` (a parsed one, all ASCII) is once the system gets it. */
const openedLength = (address: string): number => address.length + 2 * (address.match(ESCAPED_OUTSIDE)?.length ?? 0);

/**
 * The address as it will be opened, in either place: parsed and percent-encoded, so nothing later can read the module's
 * own text another way. Every check is made on that form; throws a HostError for an address links.open doesn't open.
 */
export function checkedLink(raw: string): string {
  const url = parseUrl(raw);
  if (!url || !isWebUrl(url.href)) throw new HostError("INVALID_PARAMS", "params.url must be an http or https address");
  if (!LINK_HOST.test(url.hostname)) throw new HostError("INVALID_PARAMS", "params.url must have a plain domain name or IP address");
  if (openedLength(url.href) > LINK_MAX) throw new HostError("INVALID_PARAMS", `params.url must be at most ${LINK_MAX} characters, percent-encoded`);
  if (url.username || url.password) throw new HostError("PERMISSION_DENIED", "links.open addresses cannot carry a user name or password");
  if (isPrivateUrl(url.href)) throw new HostError("PERMISSION_DENIED", "links.open opens only public addresses, not this PC or the local network");
  return url.href;
}

/** Where this link opens: where the setting says, or the other way when its click or key press asked for that (Shift). */
export function linkPlace(setting: ModuleLinks, otherWay: boolean): ModuleLinks {
  if (!otherWay) return setting;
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
 * Opens the address a panel of `workspaceId` asked for, after its press was taken (module-view.ts). It was checked
 * before that, and is checked again here, right before it opens. The same rules hold for both places.
 */
export function openModuleLink(link: { url: string; workspaceId: string; otherWay: boolean }, host: ModuleLinkHost): void {
  const address = checkedLink(link.url);
  // The panel that asked belongs to a workspace that isn't the one shown (it is over its game): its link is not for this one.
  if (host.shownWorkspace !== link.workspaceId) throw new HostError("PERMISSION_DENIED", "links.open works only in the workspace shown now");
  if (linkPlace(host.setting, link.otherWay) === "tavora") host.openInTavora(address);
  else host.openInBrowser(address);
}
