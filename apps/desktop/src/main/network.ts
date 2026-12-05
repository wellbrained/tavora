// network.fetch: web requests the main process makes for a module, to hosts the user granted
// (the decision log, module grants row of 2026-10-16; N1–N7 in the threat model). The module's
// own page still has no network at all (G4); this is the only way out, and every hop is checked.
// A program on this PC (`localhost:<port>`, such as a game's local API) is read only: GET or HEAD, no redirects,
// never one of Tavora's own ports or a blocked one (N11).
// With `account`, a request carries the sign-in of one of the module's connected accounts (docs/features/
// connected-accounts.md, Q13, Q14): only to an API host of that account's service that the module may reach anyway, never
// redirected, with the sign-in hidden wherever it shows up in the answer (CA1, CA2).
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { ACCOUNT_ID, isLocalPort } from "@tavora/module-schema";
import http from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import type { Readable } from "node:stream";
import { LIMITS, type NetworkRequest, type NetworkResponse } from "@tavora/sdk/protocol";
import type { Authorization } from "./accounts";
import { isPrivateHost } from "./browser-url";
import { HostError } from "./errors";
import { isOwnPort } from "./own-ports";

/** The names a `localhost:<port>` grant answers to; both reach 127.0.0.1. */
const LOCAL_NAMES = new Set(["localhost", "127.0.0.1"]);
const LOCAL_METHODS = new Set(["GET", "HEAD"]);
const METHOD_OVERRIDES = new Set(["x-http-method-override", "x-http-method", "x-method-override"]);

/** Whether this address is a program on this PC (a `localhost:<port>` grant), not a site. */
export function isLocalTarget(url: URL): boolean {
  return LOCAL_NAMES.has(url.hostname.toLowerCase());
}

const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const MAX_URL = 8192;
const MAX_HEADERS = 50;
const MAX_HEADER_BYTES = 16 * 1024;
const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
/** Set by the host, or meaningless for a request it makes: refused rather than silently dropped. */
const FORBIDDEN_HEADERS = new Set([
  "accept-encoding",
  "connection",
  "content-length",
  "cookie",
  "cookie2",
  "expect",
  "host",
  "keep-alive",
  "origin",
  "referer",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "user-agent",
  "via",
]);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/** Checks what the module sent and gives it a fixed shape. Throws INVALID_PARAMS. */
export function parseNetworkRequest(params: unknown): Required<Omit<NetworkRequest, "body" | "account">> & { body: string | undefined; account: string | undefined } {
  if (typeof params !== "object" || params === null || Array.isArray(params)) throw new HostError("INVALID_PARAMS", "params must be an object");
  const { url, method = "GET", headers = {}, body, responseType = "text", account, ...rest } = params as Record<string, unknown>;
  const unknown = Object.keys(rest);
  if (unknown.length > 0) throw new HostError("INVALID_PARAMS", `unknown params: ${unknown.join(", ")}`);
  if (account !== undefined && (typeof account !== "string" || !ACCOUNT_ID.test(account))) throw new HostError("INVALID_PARAMS", "params.account must be the id of one of the module's accounts");
  if (typeof url !== "string" || url.length === 0 || url.length > MAX_URL) throw new HostError("INVALID_PARAMS", "params.url must be a web address");
  if (typeof method !== "string" || !METHODS.has(method)) throw new HostError("INVALID_PARAMS", "params.method must be GET, HEAD, POST, PUT, PATCH or DELETE");
  if (responseType !== "text" && responseType !== "base64") throw new HostError("INVALID_PARAMS", 'params.responseType must be "text" or "base64"');
  if (body !== undefined && typeof body !== "string") throw new HostError("INVALID_PARAMS", "params.body must be text");
  if (body !== undefined && (method === "GET" || method === "HEAD")) throw new HostError("INVALID_PARAMS", `a ${method} request has no body`);
  if (typeof headers !== "object" || headers === null || Array.isArray(headers)) throw new HostError("INVALID_PARAMS", "params.headers must be an object of text values");
  const entries = Object.entries(headers);
  if (entries.length > MAX_HEADERS) throw new HostError("INVALID_PARAMS", `at most ${MAX_HEADERS} headers`);
  let size = 0;
  const clean: Record<string, string> = {};
  for (const [name, value] of entries) {
    const lower = name.toLowerCase();
    if (!HEADER_NAME.test(name) || typeof value !== "string" || /[\r\n\0]/.test(value)) throw new HostError("INVALID_PARAMS", `header ${name} is not a valid header`);
    if (FORBIDDEN_HEADERS.has(lower) || lower.startsWith("proxy-") || lower.startsWith("sec-")) throw new HostError("INVALID_PARAMS", `header ${name} is set by Tavora`);
    if (lower in clean) throw new HostError("INVALID_PARAMS", `header ${name} is given twice`);
    size += name.length + value.length;
    clean[lower] = value;
  }
  if (size > MAX_HEADER_BYTES) throw new HostError("INVALID_PARAMS", "the headers are too long");
  return { url, method: method as NonNullable<NetworkRequest["method"]>, headers: clean, body, responseType, account };
}

function ipv4Parts(address: string): number[] {
  return address.split(".").map(Number);
}

/** An IPv6 address in the short form the URL parser writes (64:ff9b:0:0:0:0:808:808 -> 64:ff9b::808:808). */
function compressIpv6(address: string): string {
  try {
    return new URL(`http://[${address}]`).hostname.slice(1, -1);
  } catch {
    return address;
  }
}

/**
 * Whether an IP address is on the public internet: not this PC, the local network, link-local,
 * shared (CGNAT), multicast, documentation, benchmarking or otherwise reserved ranges.
 */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    if (isPrivateHost(address)) return false;
    const [a, b, c] = ipv4Parts(address) as [number, number, number];
    if (a >= 224) return false; // multicast, reserved, broadcast
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF protocol assignments, TEST-NET-1
    if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
    if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return false; // TEST-NET-2, -3
    return true;
  }
  if (family === 6) {
    const lower = address.toLowerCase();
    if (isPrivateHost(`[${lower}]`)) return false;
    const first = parseInt(lower.split(":")[0] || "0", 16);
    const second = parseInt(lower.split(":")[1] || "0", 16);
    // The ranges first (audit run 7), so an IPv4 address written into one (ff02::1.2.3.4, 2002::8.8.8.8) doesn't make it public.
    if ((first & 0xff00) === 0xff00) return false; // multicast
    if ((first & 0xffc0) === 0xfec0) return false; // site-local (deprecated, still routed on some networks)
    if (first === 0x2001 && (second === 0x0db8 || second === 0)) return false; // documentation, Teredo
    if (first === 0x0100 || first === 0x2002) return false; // discard, 6to4
    // IPv4 written inside IPv6 (::ffff:a.b.c.d, ::a.b.c.d, 64:ff9b::a.b.c.d) is judged as the IPv4 address.
    const embedded = /(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (embedded) return isPublicAddress(embedded[1]!);
    // NAT64 well-known prefix in hex (64:ff9b::808:808, as DNS lookups return it): judged by the IPv4 address in it. The
    // local-use prefix (64:ff9b:1::/48) stays refused, it is not the internet.
    const nat64 = /^64:ff9b::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(compressIpv6(lower));
    if (nat64) {
      const high = parseInt(nat64[1]!, 16);
      const low = parseInt(nat64[2]!, 16);
      return isPublicAddress(`${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`);
    }
    if (first === 0 || first === 0x64) return false; // unspecified/mapped forms, NAT64
    return true;
  }
  return false;
}

/** Test runs only: hosts mapped to a local server, reachable over plain http (TAVORA_TEST_NETWORK_HOSTS). */
export type TestHosts = ReadonlyMap<string, string>;

/** Parses `name=ip,name=ip`. Unpackaged runs only; see index.ts. */
export function parseTestHosts(value: string | undefined): TestHosts {
  const hosts = new Map<string, string>();
  for (const pair of (value ?? "").split(",")) {
    const [name, address] = pair.split("=").map((part) => part.trim());
    if (name && address && isIP(address)) hosts.set(name.toLowerCase(), address);
  }
  return hosts;
}

/**
 * What network.fetch needs of one of the module's accounts (module-accounts.ts): where its sign-in may go, and the
 * sign-in itself, which never goes anywhere else.
 */
export interface AccountSigner {
  /** The API hosts of the account's service (the preset's, or an API key's declared `hosts`), lowercase. */
  hosts: ReadonlySet<string>;
  /** Headers Tavora sets for the account, lowercase: a request that sets one itself is refused. */
  headers: readonly string[];
  /** The query parameter an API key goes in, if it goes in the address: a request that sets it itself is refused. */
  query: string | null;
  /** A 401 may mean the token ran out: refreshed once and sent again (an OAuth sign-in; an API key can't be refreshed). */
  refreshes: boolean;
  /** What to add to the request now, refreshed first after a refusal. Throws a HostError (signed out, offline). */
  authorize(afterRefused: boolean): Promise<Authorization>;
}

export interface FetchPolicy {
  /** Hosts the module may reach now; asked again for every redirect. */
  allowedHosts(): ReadonlySet<string>;
  /** The module's account by its id in the manifest, for a request with `account`; throws INVALID_PARAMS for one it doesn't declare. */
  account?(id: string): AccountSigner;
  userAgent: string;
  testHosts?: TestHosts;
  /** Tests only: another name resolver. */
  resolve?: typeof dnsLookup;
  /** Tests only: a shorter limit than LIMITS.networkTimeoutMs. */
  timeoutMs?: number;
  /** Ends the request early: the page that asked went away (its port closed). */
  signal?: AbortSignal;
}

/**
 * Checks one address of a request or redirect against the grant. Throws PERMISSION_DENIED. Only network.fetch's first
 * hop passes `local`: a program on this PC is never reached by a redirect or a page import.
 */
export function checkTarget(raw: string, policy: FetchPolicy, options: { local?: boolean } = {}): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HostError("INVALID_PARAMS", "params.url must be a web address");
  }
  const host = url.hostname.toLowerCase();
  const test = policy.testHosts?.has(host) === true;
  const deny = (why: string) => new HostError("PERMISSION_DENIED", why, { capability: "network" });
  if (isLocalTarget(url) && !test) {
    if (url.protocol !== "http:" && url.protocol !== "https:") throw deny("network.fetch only uses http or https addresses");
    if (url.username || url.password) throw deny("network.fetch addresses cannot carry a user name or password");
    const port = Number(url.port || (url.protocol === "https:" ? 443 : 80));
    const entry = `localhost:${port}`;
    if (!options.local) throw deny(`${entry} can only be read by network.fetch directly`);
    if (!isLocalPort(entry) || isOwnPort(port)) throw deny(`modules cannot reach port ${port} on this PC`);
    if (!policy.allowedHosts().has(entry)) throw deny(`${entry} has not been granted to this module`);
    return url;
  }
  if (url.protocol !== "https:" && !(test && url.protocol === "http:")) throw deny("network.fetch only uses https addresses");
  if (url.username || url.password) throw deny("network.fetch addresses cannot carry a user name or password");
  if (!policy.allowedHosts().has(host)) throw deny(`${host} has not been granted to this module`);
  if (url.port && !test) throw deny("network.fetch only uses the standard https port");
  return url;
}

/**
 * Resolves a name and refuses one that points at this PC or the local network (DNS rebinding included). Given to the
 * connection as its `lookup`, so it connects to the very addresses checked here (live connections use it too, live.ts).
 */
export function guardedLookup(testHosts: TestHosts | undefined, resolve: typeof dnsLookup = dnsLookup): LookupFunction {
  return (hostname, options, callback) => {
    const mapped = testHosts?.get(hostname.toLowerCase());
    const finish = (addresses: LookupAddress[]) => {
      if (options.all) (callback as (error: null, addresses: LookupAddress[]) => void)(null, addresses);
      else callback(null, addresses[0]!.address, addresses[0]!.family);
    };
    if (mapped) return finish([{ address: mapped, family: isIP(mapped) }]);
    resolve(hostname, { all: true, family: options.family, hints: options.hints }, (error, addresses) => {
      if (error) return callback(error, "", 0);
      if (addresses.length === 0 || !addresses.every((entry) => isPublicAddress(entry.address))) {
        const refused = Object.assign(new Error(`${hostname} points to an address on this PC or the local network`), { code: "TAVORA_PRIVATE" });
        return callback(refused, "", 0);
      }
      finish(addresses);
    });
  };
}

function decoded(response: http.IncomingMessage): Readable {
  switch ((response.headers["content-encoding"] ?? "").toLowerCase().trim()) {
    case "gzip":
    case "x-gzip":
      return response.pipe(createGunzip());
    case "deflate":
      return response.pipe(createInflate());
    case "br":
      return response.pipe(createBrotliDecompress());
    default:
      return response;
  }
}

function responseHeaders(response: http.IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(response.headers)) {
    if (value === undefined || name === "set-cookie" || name === "set-cookie2") continue;
    headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  return headers;
}

interface Hop {
  status: number;
  location: string | undefined;
  headers: Record<string, string>;
  body: Buffer;
}

/** A program on this PC is always 127.0.0.1, never what a name server or the hosts file says. */
const loopbackLookup: LookupFunction = (_hostname, options, callback) => {
  if (options.all) (callback as (error: null, addresses: LookupAddress[]) => void)(null, [{ address: "127.0.0.1", family: 4 }]);
  else callback(null, "127.0.0.1", 4);
};

function send(url: URL, method: string, headers: Record<string, string>, body: string | undefined, policy: FetchPolicy, signal: AbortSignal, local: boolean): Promise<Hop> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const request = client.request(
      url,
      {
        method,
        headers: { ...headers, "user-agent": policy.userAgent, "accept-encoding": "gzip, deflate, br", ...(body !== undefined ? { "content-length": Buffer.byteLength(body) } : {}) },
        lookup: local ? loopbackLookup : guardedLookup(policy.testHosts, policy.resolve),
        // Local game APIs serve https with a certificate they made themselves; nothing leaves this PC.
        ...(local && url.protocol === "https:" ? { rejectUnauthorized: false } : {}),
        agent: false,
        signal,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = REDIRECTS.has(status) ? response.headers.location : undefined;
        if (location !== undefined || method === "HEAD") {
          response.resume();
          return resolve({ status, location, headers: responseHeaders(response), body: Buffer.alloc(0) });
        }
        const declared = Number(response.headers["content-length"]);
        if (Number.isFinite(declared) && declared > LIMITS.maxNetworkResponseBytes) {
          response.destroy();
          return reject(new HostError("QUOTA_EXCEEDED", "the answer is larger than 5 MB"));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const stream = decoded(response);
        stream.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > LIMITS.maxNetworkResponseBytes) {
            stream.destroy();
            response.destroy();
            reject(new HostError("QUOTA_EXCEEDED", "the answer is larger than 5 MB"));
            return;
          }
          chunks.push(chunk);
        });
        stream.on("end", () => resolve({ status, location: undefined, headers: responseHeaders(response), body: Buffer.concat(chunks) }));
        stream.on("error", (error) => reject(error));
      },
    );
    request.on("error", reject);
    request.end(body);
  });
}

function networkError(error: unknown, host: string, signal: AbortSignal, timeoutMs: number): HostError {
  if (error instanceof HostError) return error;
  if ((error as { code?: string }).code === "TAVORA_PRIVATE") return new HostError("PERMISSION_DENIED", (error as Error).message, { capability: "network" });
  if (signal.aborted) return new HostError("NETWORK_ERROR", `${host} did not answer within ${timeoutMs / 1000} seconds`);
  return new HostError("NETWORK_ERROR", `could not reach ${host}`);
}

/** Every way a sign-in's text can show up in an answer: as it is, in an address, and inside JSON text. */
function hiddenForms(secrets: readonly string[]): Buffer[] {
  const forms = new Set<string>();
  for (const secret of secrets) {
    if (secret.length === 0) continue;
    forms.add(secret);
    forms.add(encodeURIComponent(secret));
    forms.add(new URLSearchParams({ k: secret }).toString().slice(2));
    forms.add(JSON.stringify(secret).slice(1, -1));
    forms.add(JSON.stringify(secret).slice(1, -1).replaceAll("/", "\\/"));
  }
  // The longest first, so a longer form is never left half hidden by a shorter one inside it.
  return [...forms].sort((a, b) => b.length - a.length).map((form) => Buffer.from(form, "utf8"));
}

const HIDDEN = Buffer.from("[hidden]", "utf8");

/** `data` with every form of a sign-in in it replaced by `[hidden]` (CA2). */
export function hideIn(data: Buffer, forms: readonly Buffer[]): Buffer {
  let out = data;
  for (const form of forms) {
    if (out.indexOf(form) === -1) continue;
    const parts: Buffer[] = [];
    let from = 0;
    for (let at = out.indexOf(form); at !== -1; at = out.indexOf(form, from)) {
      parts.push(out.subarray(from, at), HIDDEN);
      from = at + form.length;
    }
    parts.push(out.subarray(from));
    out = Buffer.concat(parts);
  }
  return out;
}

const hideText = (text: string, forms: readonly Buffer[]): string => hideIn(Buffer.from(text, "utf8"), forms).toString("utf8");

/**
 * A request with one of the module's accounts (CA1): only to an API host of the account's service that the module may
 * reach anyway, with headers Tavora sets for it left to Tavora, and no redirect followed (a 3xx comes back as it is). A
 * 401 is refreshed once and sent again (Q10). The sign-in is hidden in what comes back (CA2).
 */
async function accountFetch(request: ReturnType<typeof parseNetworkRequest>, account: string, policy: FetchPolicy): Promise<NetworkResponse> {
  if (!policy.account) throw new HostError("INVALID_PARAMS", `this module has no account "${account}" in its manifest`);
  const signer = policy.account(account);
  const target = checkTarget(request.url, policy);
  const host = target.hostname.toLowerCase();
  if (!signer.hosts.has(host)) throw new HostError("PERMISSION_DENIED", `the ${account} account's sign-in only goes to ${[...signer.hosts].join(", ")}, not ${host}`, { capability: "network" });
  const own = Object.keys(request.headers).find((name) => name === "authorization" || signer.headers.includes(name));
  if (own) throw new HostError("INVALID_PARAMS", `header ${own} is set by Tavora for the ${account} account`);
  if (signer.query !== null && target.searchParams.has(signer.query)) throw new HostError("INVALID_PARAMS", `the address's ${signer.query} is set by Tavora for the ${account} account`);
  const timeoutMs = policy.timeoutMs ?? LIMITS.networkTimeoutMs;
  const hide: string[] = [];
  const attempt = async (afterRefused: boolean): Promise<{ hop: Hop; url: URL }> => {
    const authorization = await signer.authorize(afterRefused);
    hide.push(...authorization.hide);
    if (policy.signal?.aborted) throw new HostError("NETWORK_ERROR", "the page that asked went away");
    const url = new URL(target.href);
    if (authorization.query) url.searchParams.set(...authorization.query);
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = policy.signal ? AbortSignal.any([timeout, policy.signal]) : timeout;
    try {
      return { hop: await send(url, request.method, { ...request.headers, ...authorization.headers }, request.body, policy, signal, false), url };
    } catch (error) {
      if (policy.signal?.aborted) throw new HostError("NETWORK_ERROR", "the page that asked went away");
      throw networkError(error, host, signal, timeoutMs);
    }
  };
  let answer = await attempt(false);
  if (answer.hop.status === 401 && signer.refreshes) answer = await attempt(true);
  const { hop, url } = answer;
  const forms = hiddenForms(hide);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(hop.headers)) headers[name] = hideText(value, forms);
  const body = hideIn(hop.body, forms);
  return { status: hop.status, url: hideText(url.href, forms), headers, body: request.responseType === "base64" ? body.toString("base64") : body.toString("utf8") };
}

/** Makes a module's request, following redirects only to granted hosts. */
export async function moduleFetch(params: unknown, policy: FetchPolicy): Promise<NetworkResponse> {
  const request = parseNetworkRequest(params);
  if (request.account !== undefined) return accountFetch(request, request.account, policy);
  let url = checkTarget(request.url, policy, { local: true });
  const local = isLocalTarget(url) && policy.testHosts?.has(url.hostname.toLowerCase()) !== true;
  if (local && !LOCAL_METHODS.has(request.method)) {
    throw new HostError("PERMISSION_DENIED", "a program on this PC can only be read (GET or HEAD)", { capability: "network" });
  }
  // Some servers take these on any method and act as if it were a DELETE or a POST.
  const override = Object.keys(request.headers).find((name) => METHOD_OVERRIDES.has(name));
  if (local && override) throw new HostError("PERMISSION_DENIED", `header ${override} cannot be sent to a program on this PC`, { capability: "network" });
  let { method, body } = request;
  let headers = request.headers;
  const timeoutMs = policy.timeoutMs ?? LIMITS.networkTimeoutMs;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = policy.signal ? AbortSignal.any([timeout, policy.signal]) : timeout;
  for (let redirects = 0; ; redirects++) {
    if (policy.signal?.aborted) throw new HostError("NETWORK_ERROR", "the page that asked went away");
    let hop: Hop;
    try {
      hop = await send(url, method, headers, body, policy, signal, local);
    } catch (error) {
      if (policy.signal?.aborted) throw new HostError("NETWORK_ERROR", "the page that asked went away");
      throw networkError(error, url.hostname, signal, timeoutMs);
    }
    if (local && hop.location !== undefined) throw new HostError("NETWORK_ERROR", "a program on this PC answered with a redirect, which is not followed");
    if (hop.location === undefined) {
      return { status: hop.status, url: url.href, headers: hop.headers, body: request.responseType === "base64" ? hop.body.toString("base64") : hop.body.toString("utf8") };
    }
    if (redirects >= LIMITS.maxNetworkRedirects) throw new HostError("NETWORK_ERROR", `more than ${LIMITS.maxNetworkRedirects} redirects`);
    let next: URL;
    try {
      next = new URL(hop.location, url);
    } catch {
      throw new HostError("NETWORK_ERROR", "the redirect address is not a web address");
    }
    next = checkTarget(next.href, policy);
    // As browsers do: 303 always, and 301/302 after a POST, continue as a GET without the body.
    if (hop.status === 303 || ((hop.status === 301 || hop.status === 302) && method === "POST")) {
      if (method !== "HEAD") method = "GET";
      body = undefined;
      const { "content-type": _type, ...rest } = headers;
      headers = rest;
    }
    // A sign-in header meant for one host is not handed to another.
    if (next.hostname !== url.hostname) {
      const { authorization: _authorization, ...rest } = headers;
      headers = rest;
    }
    url = next;
  }
}

