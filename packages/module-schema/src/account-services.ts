/**
 * Connected accounts in a manifest (`accounts`, docs/features/connected-accounts.md, decided 2026-12-05): the outside
 * services a module may sign in to. Tavora knows each OAuth service as a built-in preset (ACCOUNT_SERVICES): its hosts,
 * limits and the words the user reads for each permission. A module names the preset, gives its own client id, the
 * permissions it may ask for and what it keeps; it never describes a permission itself. An API key is declared by the
 * module (its name, hosts and where the key goes), since the user types the key and sees where it goes.
 */

/**
 * Words in the languages Tavora ships, written to go on in a sentence ("read chat messages", German nouns keep their
 * capital): Settings joins them in one line, and a list starts each with a capital.
 */
export interface AccountWords {
  en: string;
  de: string;
}

/** What a manifest, the validator and the host need of one built-in service. Sign-in addresses stay in Tavora. */
export interface AccountService {
  id: string;
  /** Shown to the user: "Sign in to Twitch". */
  name: string;
  /** What a client id of this service looks like. */
  clientId: RegExp;
  /** Hosts requests with the sign-in may go to; each must also be in the module's `permissions.network`. */
  apiHosts: readonly string[];
  /** Hosts a live connection may reach (`wss`). */
  liveHosts: readonly string[];
  /** Most live connections one account may hold at once. */
  liveLimit: number;
  /** The permissions a module may ask for, with the words the user reads. One not listed here is refused. */
  scopes: Readonly<Record<string, AccountWords>>;
}

/** Twitch: a public client (device code sign-in, no secret anywhere). */
const TWITCH: AccountService = {
  id: "twitch",
  name: "Twitch",
  clientId: /^[a-z0-9]{20,40}$/,
  apiHosts: ["api.twitch.tv"],
  liveHosts: ["eventsub.wss.twitch.tv"],
  liveLimit: 3,
  scopes: {
    "user:read:chat": { en: "read chat messages", de: "Chatnachrichten lesen" },
    "moderator:read:followers": { en: "see who follows you", de: "sehen, wer dir folgt" },
    "channel:read:subscriptions": { en: "see your subscribers", de: "deine Abonnenten sehen" },
    "bits:read": { en: "see Bits cheered in your channel", de: "Bits in deinem Kanal sehen" },
    "moderator:manage:chat_messages": { en: "delete chat messages", de: "Chatnachrichten löschen" },
    "moderator:manage:banned_users": { en: "time out and ban people", de: "Leute timeouten und bannen" },
    "user:write:chat": { en: "send chat messages as you", de: "in deinem Namen im Chat schreiben" },
  },
};

/** The services a manifest's `accounts[].service` may name. A new one is a Tavora pull request. */
export const ACCOUNT_SERVICES: Readonly<Record<string, AccountService>> = { twitch: TWITCH };

/** The built-in service with this id, never one Object.prototype lends (`constructor`). */
export function accountService(id: unknown): AccountService | null {
  return typeof id === "string" && Object.hasOwn(ACCOUNT_SERVICES, id) ? ACCOUNT_SERVICES[id]! : null;
}

/** Where an API key goes in each request: a header, with an optional prefix such as `Bearer `, or a query parameter. */
export type ApiKeyPlace = { header: string; prefix?: string } | { query: string };

/** An account of a built-in service (`accounts[]` without `kind`). */
export interface OAuthAccount {
  /** The account's id in the module: what `sdk.accounts` and `network.fetch(url, { account })` name. */
  id: string;
  /** One of ACCOUNT_SERVICES. */
  service: string;
  /** The module's own client id at the service, which the service shows on its sign-in page. */
  clientId: string;
  /** Every permission the module may ever ask for; a sign-in asks for some of them. */
  scopes: string[];
  /** What the module keeps for this account, deleted when the user signs out (MAX_ACCOUNT_KEEPS). */
  keeps?: string;
}

/** An API key the user types (`accounts[]` with `kind: "api-key"`). */
export interface ApiKeyAccount {
  id: string;
  kind: "api-key";
  /** The service's name, shown to the user (MAX_ACCOUNT_NAME). */
  name: string;
  /** Hosts the key is sent to (MAX_ACCOUNT_HOSTS); each must also be in `permissions.network`. */
  hosts: string[];
  key: ApiKeyPlace;
  /** An https page where the user gets a key. */
  getKey?: string;
  keeps?: string;
}

export type ModuleAccount = OAuthAccount | ApiKeyAccount;

export const isApiKeyAccount = (account: ModuleAccount): account is ApiKeyAccount => "kind" in account && account.kind === "api-key";

/** Most accounts one module may declare. */
export const MAX_ACCOUNTS = 4;
/** The longest `keeps`, in the manifest and in each translation. */
export const MAX_ACCOUNT_KEEPS = 120;
/** The longest name of an API-key service. */
export const MAX_ACCOUNT_NAME = 40;
/** Most hosts an API key may go to. */
export const MAX_ACCOUNT_HOSTS = 8;
/** The longest `getKey` address. */
export const MAX_ACCOUNT_LINK = 300;
/** An account's id: lowercase letters, digits and -, starting with a letter, at most 32 characters. */
export const ACCOUNT_ID = /^[a-z][a-z0-9-]{0,31}$/;
/** A header an API key may go in: a plain header name. */
export const ACCOUNT_KEY_HEADER = /^[A-Za-z0-9-]{1,64}$/;
/** Headers the browser or Tavora sets, which a key never goes in. */
export const REFUSED_KEY_HEADERS: readonly string[] = [
  "accept-charset",
  "accept-encoding",
  "access-control-request-headers",
  "access-control-request-method",
  "connection",
  "content-length",
  "content-type",
  "cookie",
  "cookie2",
  "date",
  "dnt",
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
  "x-http-method",
  "x-http-method-override",
  "x-method-override",
];
/** What goes before the key in its header (`Bearer `): plain printable characters. */
export const ACCOUNT_KEY_PREFIX = /^[\x20-\x7e]{1,32}$/;
/** A query parameter an API key may go in. */
export const ACCOUNT_KEY_QUERY = /^[A-Za-z0-9_.-]{1,64}$/;
/** `getKey`: an https address, no user name or password, backslash or control character in it. */
export const ACCOUNT_LINK = /^https:\/\/[^\s\u0000-\u001f\u007f/?#@\\]+(?:[/?#][^\s\u0000-\u001f\u007f\\]*)?$/;

/** Hosts a built-in service owns: an API key never goes there, so its permissions always come with Tavora's words. */
export function serviceHosts(): Set<string> {
  return new Set(Object.values(ACCOUNT_SERVICES).flatMap((service) => [...service.apiHosts, ...service.liveHosts]));
}

/** Whether an API key may go in this header (any case): a plain name, not one the browser or Tavora sets. */
export function isKeyHeader(value: unknown): value is string {
  if (typeof value !== "string" || !ACCOUNT_KEY_HEADER.test(value)) return false;
  const name = value.toLowerCase();
  return !REFUSED_KEY_HEADERS.includes(name) && !name.startsWith("proxy-") && !name.startsWith("sec-");
}
