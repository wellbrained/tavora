// Address rules of the Browser panel (the Browser security notes). Pure
// functions only, so every rule is unit tested without Electron.
import { domainToUnicode } from "node:url";
import { getDomain } from "tldts";

/** Where a typed search goes. Only the typed text is sent. */
export const SEARCH_URL = "https://duckduckgo.com/?q=";
/** Longest address the toolbar may send, in characters. */
export const MAX_ADDRESS = 2048;

/** Parses a URL, or null. */
export function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** Only http and https pages are ever shown at the top level of a panel. */
export function isWebUrl(raw: string): boolean {
  const url = parseUrl(raw);
  return url !== null && (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
}

const HOST_LIKE = /^(?:\[[0-9a-f:.]+\]|[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.?)(?::\d{1,5})?(?:[/?#]\S*)?$/iu;

/**
 * What the address bar opens for what the user typed: the address itself
 * when it is http or https, `https://` plus the text when it looks like a
 * host name (http for a local address, which rarely has a certificate), and a
 * search otherwise. Never anything but an http or https address.
 */
export function addressToUrl(input: string): string | null {
  const text = input.trim();
  if (!text || text.length > MAX_ADDRESS) return null;
  if (/^https?:\/\//i.test(text)) return isWebUrl(text) ? parseUrl(text)!.href : null;
  if (!/\s/.test(text) && HOST_LIKE.test(text)) {
    const host = text.split(/[/?#]/)[0]!;
    const looksLikeHost = host.includes(".") || /^localhost(?::\d+)?$/i.test(host) || host.startsWith("[");
    // "foo:bar" is a scheme, not a host and port: search it.
    if (looksLikeHost && !/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) {
      const probe = parseUrl(`http://${text}`);
      if (probe && probe.hostname) {
        const scheme = isPrivateHost(probe.hostname) ? "http" : "https";
        const url = parseUrl(`${scheme}://${text}`);
        if (url && isWebUrl(url.href)) return url.href;
      }
    }
  }
  return SEARCH_URL + encodeURIComponent(text);
}

function ipv4(host: string): number[] | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;
  const numbers = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : NaN));
  return numbers.every((n) => n >= 0 && n <= 255) ? numbers : null;
}

function privateIpv4([a, b, c]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b! >= 64 && b! <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b! >= 16 && b! <= 31) ||
    (a === 192 && b === 168) ||
    // IETF protocol assignments (DS-Lite, NAT64 discovery), benchmarking, and multicast, reserved and broadcast: no
    // public site lives there, and some home gear answers in them (audit 2026-11-28).
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a! >= 224
  );
}

/**
 * Endings that only a home or office network's own DNS answers (RFC 6762, RFC 8375, ICANN's
 * reserved `.internal`, and names routers use by habit), so a name with one is on the local network.
 */
const LOCAL_SUFFIXES = [".localhost", ".local", ".lan", ".home", ".home.arpa", ".internal", ".intranet", ".localdomain", ".corp", ".private"];
/** Router and NAS names that are full domains but answered by the device itself on its network. */
const LOCAL_NAMES = new Set(["fritz.box", "speedport.ip", "myfritz.box", "router.asus.com", "routerlogin.net", "routerlogin.com", "tplinkwifi.net", "tplinklogin.net"]);

/**
 * Whether a host name (as `URL.hostname` gives it) points at this PC or the
 * local network: loopback, private and link-local ranges (and the reserved and
 * multicast ones, where no public site lives), `localhost`, a name
 * without a dot (`http://router/`, which only the local network's DNS knows),
 * a name with an empty label (`localhost..`, which some resolvers read as `localhost`),
 * local endings such as `.local`, `.lan` and `.home.arpa`, and common router
 * names. Other names that resolve to such an address are not caught (see DNS
 * rebinding in the Browser security notes).
 */
export function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (host !== "" && host.split(".").includes("")) return true;
  if (host === "localhost" || LOCAL_NAMES.has(host) || LOCAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  const v4 = ipv4(host);
  if (v4) return privateIpv4(v4);
  if (!host.startsWith("[")) return host !== "" && !host.includes(".");
  const v6 = ipv6(host.replace(/^\[|\]$/g, ""));
  // Nothing the URL parser or DNS gives; never taken for a public address.
  if (!v6) return true;
  const [a, b, c, d, e, f, high, low] = v6 as [number, number, number, number, number, number, number, number];
  const v4In = (first: number, second: number) => privateIpv4([first >> 8, first & 255, second >> 8, second & 255]);
  if (a === 0 && b === 0 && c === 0 && d === 0) {
    // IPv4-compatible (::7f00:1, also :: and ::1) and IPv4-mapped (::ffff:7f00:1, as the URL parser writes
    // ::ffff:127.0.0.1) addresses are judged by the IPv4 address in them (audit run 7).
    if (e === 0 && (f === 0 || f === 0xffff)) return v4In(high, low);
    // IPv4-translated (::ffff:0:0:0/96): only used inside a network's own translation.
    if (e === 0xffff && f === 0) return true;
  }
  if (a === 0x64 && b === 0xff9b) {
    // NAT64: by the IPv4 address in it (audit run 7), and the local-use prefix (64:ff9b:1::/48) as a whole.
    if (c === 0 && d === 0 && e === 0 && f === 0) return v4In(high, low);
    if (c === 1) return true;
  }
  // 6to4 (2002::/16) goes to the IPv4 address in it.
  if (a === 0x2002) return v4In(b, c);
  // fc00::/7 unique local, fe80::/10 link-local, fec0::/10 site-local (deprecated), ff00::/8 multicast.
  return (a & 0xfe00) === 0xfc00 || (a & 0xff80) === 0xfe80 || (a & 0xff00) === 0xff00;
}

/** The eight groups of an IPv6 address (no brackets; a zone such as `%eth0` left out), or null when it isn't one. */
function ipv6(address: string): number[] | null {
  const text = address.replace(/%.*$/, "").replace(/(\d+\.\d+\.\d+\.\d+)$/, (tail) => {
    const v4 = ipv4(tail);
    return v4 ? `${((v4[0]! << 8) | v4[1]!).toString(16)}:${((v4[2]! << 8) | v4[3]!).toString(16)}` : tail;
  });
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const [start, end] = halves.map((half) => (half === "" ? [] : half.split(":")));
  const missing = 8 - start!.length - (end?.length ?? 0);
  if (end ? missing < 1 : missing !== 0) return null;
  const groups = end ? [...start!, ...Array<string>(missing).fill("0"), ...end] : start!;
  return groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group)) ? groups.map((group) => parseInt(group, 16)) : null;
}

/** Whether a page address is on this PC or the local network. */
export function isPrivateUrl(raw: string): boolean {
  const url = parseUrl(raw);
  return url !== null && isPrivateHost(url.hostname);
}

/**
 * The site a host belongs to, as the user marks it for shared sign-in or
 * ad blocking: its registrable domain (`wiki.example.co.uk` is
 * `example.co.uk`), or the host itself for addresses and local names.
 */
export function siteOf(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  if (isPrivateHost(host) || ipv4(host) || host.startsWith("[")) return host;
  return getDomain(host, { allowPrivateDomains: true }) ?? host;
}

/** The site of a page address, or null for anything but http and https. */
export function siteOfUrl(raw: string): string | null {
  return isWebUrl(raw) ? siteOf(parseUrl(raw)!.hostname) : null;
}

/** A site as stored in the library: what siteOf returns, nothing longer than a host name can be. */
export function isSite(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 253 && siteOf(value) === value && parseUrl(`https://${value}/`)?.hostname === value;
}

/**
 * The host as the toolbar shows it. A label with letters from any script
 * but Latin is shown as punycode, so `аpple.com` (Cyrillic а) cannot pass
 * for `apple.com`; `müller.de` stays readable.
 */
export function displayHost(hostname: string): string {
  return hostname
    .split(".")
    .map((label) => {
      if (!label.startsWith("xn--")) return label;
      const unicode = domainToUnicode(label);
      if (!unicode || unicode === label) return label;
      return [...unicode].every((char) => /[\p{Script=Latin}\p{N}-]/u.test(char)) ? unicode : label;
    })
    .join(".");
}
