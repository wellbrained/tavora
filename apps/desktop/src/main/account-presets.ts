// Service presets (docs/features/connected-accounts.md, Q2 and Q3, decided 2026-12-05): what Tavora knows about each
// service a module may sign in to with OAuth. A module names a preset and gives its own client id and the permissions it
// may ask for; everything that decides where the sign-in goes, and the words the user reads for each permission, comes
// from here, never from the module. A new service is a new entry here and in ACCOUNT_SERVICES, reviewed like any other
// change to Tavora.

import { ACCOUNT_SERVICES, type AccountService, type AccountWords } from "@tavora/module-schema";

/**
 * A service as the main process runs it: what the manifest and the validator know of it (ACCOUNT_SERVICES in
 * @tavora/module-schema: hosts, limits, permission words), and how Tavora signs in there.
 */
export interface ServicePreset extends AccountService {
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
  /** How often a token in use is checked again (Twitch asks for hourly); null for never. */
  validateEveryMs: number | null;
  /** The headers Tavora adds to a request to an API host. */
  headers(accessToken: string, clientId: string): Record<string, string>;
  /** The header that carries the token when it is checked. */
  validateHeader(accessToken: string): Record<string, string>;
  /** The user's name at the service, always readable once signed in. */
  nameWords: AccountWords;
  /**
   * Whether a refused refresh says the user's grant is gone (taken back, or run out): only then does the module delete
   * what it kept (Q11). Any other refusal, such as one about the client id, ends the sign-in without that.
   */
  grantGone(status: number, body: Record<string, unknown>): boolean;
}

const HOUR = 60 * 60_000;

/** Twitch (https://dev.twitch.tv/docs/authentication): a public client, device code flow, no secret anywhere. */
export const TWITCH: ServicePreset = {
  ...ACCOUNT_SERVICES.twitch!,
  signIn: {
    kind: "device-code",
    deviceUrl: "https://id.twitch.tv/oauth2/device",
    tokenUrl: "https://id.twitch.tv/oauth2/token",
    validateUrl: "https://id.twitch.tv/oauth2/validate",
    revokeUrl: "https://id.twitch.tv/oauth2/revoke",
    verifyHost: "www.twitch.tv",
  },
  validateEveryMs: HOUR,
  headers: (accessToken, clientId) => ({ authorization: `Bearer ${accessToken}`, "client-id": clientId }),
  validateHeader: (accessToken) => ({ authorization: `OAuth ${accessToken}` }),
  nameWords: { en: "see your Twitch name", de: "deinen Twitch-Namen sehen" },
  // Twitch answers a refresh token taken back or run out with 400 "Invalid refresh token".
  grantGone: (status, body) => status === 400 && typeof body.message === "string" && /invalid refresh token/i.test(body.message),
};

export const SERVICE_PRESETS: Readonly<Record<string, ServicePreset>> = { twitch: TWITCH };

export function presetOf(service: string): ServicePreset | null {
  return Object.hasOwn(SERVICE_PRESETS, service) ? SERVICE_PRESETS[service]! : null;
}
