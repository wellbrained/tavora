import { Ajv } from "ajv";
import { describe, expect, it } from "vitest";
import schema from "../schema/tavora.module.schema.json" with { type: "json" };
import { ACCOUNT_SERVICES, accountService, isKeyHeader, LAST_TAVORA_WITHOUT_ACCOUNTS, translateManifest, validateManifest, type ModuleManifest } from "./index";

const CLIENT = "abcdefghij0123456789abcdef";
const twitch = { id: "twitch", service: "twitch", clientId: CLIENT, scopes: ["user:read:chat", "moderator:read:followers", "channel:read:subscriptions", "bits:read"], keeps: "Your chat history, alerts and stream numbers" };
const faceit = { id: "faceit", kind: "api-key", name: "FACEIT", hosts: ["open.faceit.com"], key: { header: "Authorization", prefix: "Bearer " }, getKey: "https://developers.faceit.com/", keeps: "Your match history" };
const suite = {
  id: "wellbrained.streamsuite",
  name: "Stream Suite",
  version: "0.1.0",
  apiVersion: "1",
  minTavora: "1.0.46",
  entry: "dist/index.html",
  games: [],
  viewport: { minWidth: 320, minHeight: 240 },
  accounts: [twitch, faceit],
  permissions: { network: ["api.twitch.tv", "open.faceit.com"] },
};
const withAccount = (account: Record<string, unknown>) => ({ ...suite, accounts: [account] });

// Checked by the validator and the JSON Schema alike, so an editor flags what Tavora refuses.
const cases: [string, unknown, boolean][] = [
  ["Twitch and an API key", suite, true],
  ["German texts for what an account keeps", { ...suite, translations: { de: { accounts: { twitch: { keeps: "Deinen Chatverlauf, Alerts und Stream-Zahlen" } } } } }, true],
  ["a key in a query parameter", { ...withAccount({ id: "steam", kind: "api-key", name: "Steam", hosts: ["api.steampowered.com"], key: { query: "key" } }), permissions: { network: ["api.steampowered.com"] } }, true],
  ["a key in a header without a prefix", withAccount({ ...faceit, key: { header: "X-Api-Key" } }), true],
  ["no accounts", { ...suite, accounts: [] }, false],
  ["five accounts", { ...suite, accounts: [1, 2, 3, 4, 5].map((n) => ({ ...twitch, id: `t${n}` })) }, false],
  ["a service Tavora doesn't know", withAccount({ ...twitch, service: "kick" }), false],
  ["a client id of the wrong shape", withAccount({ ...twitch, clientId: "Not A Client" }), false],
  ["a permission Tavora has no words for", withAccount({ ...twitch, scopes: ["chat:edit"] }), false],
  ["no permissions", withAccount({ ...twitch, scopes: [] }), false],
  ["a permission twice", withAccount({ ...twitch, scopes: ["bits:read", "bits:read"] }), false],
  ["an id with capitals", withAccount({ ...twitch, id: "Twitch" }), false],
  ["keeps on two lines", withAccount({ ...twitch, keeps: "Your chat\nhistory" }), false],
  ["keeps too long", withAccount({ ...twitch, keeps: "x".repeat(121) }), false],
  ["keeps of 120 characters", withAccount({ ...twitch, keeps: "x".repeat(120) }), true],
  ["a service with an API key's fields", withAccount({ ...twitch, hosts: ["api.twitch.tv"] }), false],
  ["a kind Tavora doesn't know", withAccount({ ...faceit, kind: "oauth" }), false],
  ["an API key without hosts", withAccount({ ...faceit, hosts: [] }), false],
  ["an API key to localhost", withAccount({ ...faceit, hosts: ["localhost:8080"] }), false],
  ["an API key with a header and a query", withAccount({ ...faceit, key: { header: "Authorization", query: "key" } }), false],
  ["an API key header with a space", withAccount({ ...faceit, key: { header: "Api Key" } }), false],
  ["an API key prefix with a line break", withAccount({ ...faceit, key: { header: "Authorization", prefix: "Bearer\n" } }), false],
  ["a getKey over http", withAccount({ ...faceit, getKey: "http://developers.faceit.com/" }), false],
  ["a getKey with a password in it", withAccount({ ...faceit, getKey: "https://user:pass@developers.faceit.com/" }), false],
  ["a getKey with a backslash", withAccount({ ...faceit, getKey: "https://evil.example\\developers.faceit.com/" }), false],
  ["a getKey with a control character", withAccount({ ...faceit, getKey: "https://developers.faceit.com/\u0007" }), false],
  ["an API key name on two lines", withAccount({ ...faceit, name: "FACE\nIT" }), false],
  ["an API key with a service", withAccount({ ...faceit, service: "twitch" }), false],
  ["a translation with more than keeps", { ...suite, translations: { de: { accounts: { twitch: { keeps: "x", name: "y" } } } } }, false],
];

describe("accounts in a manifest", () => {
  const validate = new Ajv({ allErrors: true, strict: true }).compile(schema);

  it.each(cases)("validator and JSON Schema agree: %s", (_name, manifest, expected) => {
    const input = JSON.parse(JSON.stringify(manifest)) as unknown;
    expect(validateManifest(input).ok).toBe(expected);
    expect(validate(input)).toBe(expected);
  });

  it("needs a minTavora newer than the last Tavora without accounts, except Tavora's own modules", () => {
    expect(validateManifest({ ...suite, minTavora: LAST_TAVORA_WITHOUT_ACCOUNTS })).toEqual({ ok: false, errors: [`accounts need a minTavora newer than ${LAST_TAVORA_WITHOUT_ACCOUNTS}, because older Tavoras refuse them`] });
    expect(validateManifest({ ...suite, minTavora: undefined }).ok).toBe(false);
    expect(validateManifest({ ...suite, id: "tavora.streamsuite", minTavora: undefined }).ok).toBe(true);
  });

  it("needs the service's API hosts, or the key's hosts, in permissions.network", () => {
    expect(validateManifest({ ...suite, permissions: { network: ["open.faceit.com"] } })).toEqual({ ok: false, errors: ["accounts[0] needs api.twitch.tv in permissions.network"] });
    expect(validateManifest({ ...suite, permissions: { network: ["api.twitch.tv"] } })).toEqual({ ok: false, errors: ["accounts[1] needs open.faceit.com in permissions.network"] });
  });

  it("refuses an id twice, a header the browser or Tavora sets, and a translation for an account it doesn't list", () => {
    expect(validateManifest({ ...suite, accounts: [twitch, { ...faceit, id: "twitch" }] }).ok).toBe(false);
    for (const header of ["Cookie", "host", "Content-Length", "Proxy-Authorization", "Sec-Fetch-Site", "Origin", "X-HTTP-Method-Override", "Accept-Encoding"]) {
      expect(validateManifest(withAccount({ ...faceit, key: { header } })).ok, header).toBe(false);
    }
    expect(validateManifest({ ...suite, translations: { de: { accounts: { youtube: { keeps: "x" } } } } })).toEqual({ ok: false, errors: ["translations.de.accounts names youtube, which accounts does not list"] });
  });

  it("never sends an API key to a host of a service Tavora knows, so its permissions always come with Tavora's words", () => {
    const twitchKey = { ...faceit, hosts: ["api.twitch.tv"], key: { header: "Client-Id" } };
    expect(validateManifest({ ...withAccount(twitchKey), permissions: { network: ["api.twitch.tv"] } })).toEqual({ ok: false, errors: ["accounts[0].hosts may not name api.twitch.tv: use the service Tavora knows instead"] });
  });

  it("never takes Object.prototype members for a service or an account", () => {
    expect(accountService("constructor")).toBeNull();
    expect(accountService("__proto__")).toBeNull();
    expect(validateManifest(withAccount({ ...twitch, service: "toString" })).ok).toBe(false);
    expect(validateManifest(withAccount({ ...twitch, scopes: ["constructor"] })).ok).toBe(false);
  });

  it("says a key may go in Authorization or a header of the service's own", () => {
    expect(isKeyHeader("Authorization")).toBe(true);
    expect(isKeyHeader("x-api-key")).toBe(true);
    expect(isKeyHeader("set-cookie")).toBe(true); // a response header: a request carrying it does nothing
    expect(isKeyHeader("cookie")).toBe(false);
  });

  it("translates what an account keeps, and leaves the rest as it is", () => {
    const manifest = { ...suite, translations: { de: { accounts: { twitch: { keeps: "Deinen Chatverlauf" } } } } } as unknown as ModuleManifest;
    const german = translateManifest(manifest, "de-at");
    expect(german.accounts).toEqual([{ ...twitch, keeps: "Deinen Chatverlauf" }, faceit]);
    expect(translateManifest(manifest, "fr").accounts).toEqual([twitch, faceit]);
  });

  it("knows Twitch with the permissions of the plan, each with words in English and German", () => {
    const service = ACCOUNT_SERVICES.twitch!;
    expect(service.apiHosts).toEqual(["api.twitch.tv"]);
    expect(Object.keys(service.scopes)).toEqual(["user:read:chat", "moderator:read:followers", "channel:read:subscriptions", "bits:read", "moderator:manage:chat_messages", "moderator:manage:banned_users", "user:write:chat"]);
    for (const words of Object.values(service.scopes)) expect(words.en && words.de).toBeTruthy();
    // The JSON Schema lists the same permissions.
    const listed = (schema as { properties: { accounts: { items: { else: { allOf: { then: { properties: { scopes: { items: { enum: string[] } } } } }[] } } } } }).properties.accounts.items.else.allOf[0]!.then.properties.scopes.items.enum;
    expect(listed).toEqual(Object.keys(service.scopes));
  });
});
