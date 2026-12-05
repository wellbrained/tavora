// Service presets (docs/features/connected-accounts.md, Q2 and Q3, decided 2026-12-05): what Tavora knows about each
// service a module may sign in to with OAuth. A module names a preset and gives its own client id and the permissions it
// may ask for; everything that decides where the sign-in goes, and the words the user reads for each permission, comes
// from here, never from the module. A new service is a new entry, reviewed like any other change to Tavora.

/** Words in both languages Tavora ships. */
export interface Words {
  en: string;
  de: string;
}

export interface ServicePreset {
  /** What a manifest names in `accounts[].service`. */
  id: string;
  /** Shown to the user: "Sign in to Twitch". */
  name: string;
  signIn: {
    kind: "device-code";
    /** Where the code is asked for. */
    deviceUrl: string;
    /** Where codes and refresh tokens are turned into tokens. Only Tavora reaches it. */
    tokenUrl: string;
    /** Where a token is checked; null when the service has no such check. */
    validateUrl: string | null;
    revokeUrl: string;
    /** The only host the user is sent to for typing the code (`verification_uri`). */
    verifyHost: string;
  };
  /** Hosts `network.fetch` may send the sign-in to. Each must also be in the module's `permissions.network`. */
  apiHosts: readonly string[];
  /** Hosts a live connection may reach (`wss`). */
  liveHosts: readonly string[];
  /** Most live connections at once for one account. */
  liveLimit: number;
  /** How often a token in use is checked again (Twitch asks for hourly); null for never. */
  validateEveryMs: number | null;
  /** The headers Tavora adds to a request to an API host. */
  headers(accessToken: string, clientId: string): Record<string, string>;
  /** The header that carries the token when it is checked. */
  validateHeader(accessToken: string): Record<string, string>;
  /** What a client id of this service looks like; a manifest's must match. */
  clientId: RegExp;
  /** The user's name at the service, always readable once signed in. */
  nameWords: Words;
  /** The permissions a module may ask for, with the words the user reads. A permission not listed here is refused. */
  scopes: Readonly<Record<string, Words>>;
}

const HOUR = 60 * 60_000;

/** Twitch (https://dev.twitch.tv/docs/authentication): a public client, device code flow, no secret anywhere. */
export const TWITCH: ServicePreset = {
  id: "twitch",
  name: "Twitch",
  signIn: {
    kind: "device-code",
    deviceUrl: "https://id.twitch.tv/oauth2/device",
    tokenUrl: "https://id.twitch.tv/oauth2/token",
    validateUrl: "https://id.twitch.tv/oauth2/validate",
    revokeUrl: "https://id.twitch.tv/oauth2/revoke",
    verifyHost: "www.twitch.tv",
  },
  apiHosts: ["api.twitch.tv"],
  liveHosts: ["eventsub.wss.twitch.tv"],
  liveLimit: 3,
  validateEveryMs: HOUR,
  headers: (accessToken, clientId) => ({ authorization: `Bearer ${accessToken}`, "client-id": clientId }),
  validateHeader: (accessToken) => ({ authorization: `OAuth ${accessToken}` }),
  clientId: /^[a-z0-9]{20,40}$/,
  nameWords: { en: "See your Twitch name", de: "Deinen Twitch-Namen sehen" },
  scopes: {
    "user:read:chat": { en: "Read chat messages", de: "Chatnachrichten lesen" },
    "moderator:read:followers": { en: "See who follows you", de: "Sehen, wer dir folgt" },
    "channel:read:subscriptions": { en: "See your subscribers", de: "Deine Abonnenten sehen" },
    "bits:read": { en: "See Bits cheered in your channel", de: "Bits in deinem Kanal sehen" },
    "moderator:manage:chat_messages": { en: "Delete chat messages", de: "Chatnachrichten löschen" },
    "moderator:manage:banned_users": { en: "Time out and ban people", de: "Leute timeouten und bannen" },
    "user:write:chat": { en: "Send chat messages as you", de: "In deinem Namen im Chat schreiben" },
  },
};

export const SERVICE_PRESETS: Readonly<Record<string, ServicePreset>> = { twitch: TWITCH };

export function presetOf(service: string): ServicePreset | null {
  return Object.hasOwn(SERVICE_PRESETS, service) ? SERVICE_PRESETS[service]! : null;
}
