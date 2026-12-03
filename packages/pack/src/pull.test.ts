import { createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import { commandOf } from "./command.ts";
import { PULL_STATEMENT, pullSignature, pullVersion, withdrawVersion } from "./index.ts";

// `tavora-pack pull` takes a listed version off the catalog (decided 2026-12-03); withdraw stays for waiting versions.

const sha256 = "b".repeat(64);
const API = "https://api.example.test";
const key = generateKeyPairSync("ed25519").privateKey;

/** A fake service that answers every request with `status` and `body`, and keeps what was sent. */
function service(status: number, body: unknown) {
  const sent: { url: string; method: string | undefined; headers: Headers; body: string | undefined }[] = [];
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    sent.push({ url: String(url), method: init?.method, headers: new Headers(init?.headers), body: typeof init?.body === "string" ? init.body : undefined });
    return typeof body === "string" ? new Response(body, { status }) : Response.json(body, { status });
  }) as typeof globalThis.fetch;
  return { sent, fetch };
}

describe("pullVersion", () => {
  it("signs the agreed statement, which nothing else starts with", () => {
    expect(PULL_STATEMENT).toBe("tavora-catalog-pull-1");
    const signature = Buffer.from(pullSignature(key, sha256), "base64");
    expect(verify(null, Buffer.from(`${PULL_STATEMENT}\n${sha256}`), createPublicKey(key), signature)).toBe(true);
  });

  it("sends the token, the key's signature over the hash and the reason, and says what the catalog serves now", async () => {
    const { sent, fetch } = service(200, { status: "pulled", id: "wellbrained.timer", version: "1.2.0", sha256, current: "1.1.0" });
    expect(await pullVersion({ key, token: "tvp_token", sha256, reason: "  Breaks saving  ", apiUrl: `${API}/`, fetch })).toEqual({ id: "wellbrained.timer", version: "1.2.0", current: "1.1.0" });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(`${API}/v1/catalog/versions/${sha256}/pull`);
    expect(sent[0]!.method).toBe("POST");
    expect(sent[0]!.headers.get("authorization")).toBe("Bearer tvp_token");
    expect(sent[0]!.headers.get("x-tavora-signature")).toBe(pullSignature(key, sha256));
    expect(sent[0]!.body).toBe(JSON.stringify({ reason: "Breaks saving" }));
  });

  it("sends no reason when none is given, and nothing without a token or with a bad hash", async () => {
    const { sent, fetch } = service(200, { status: "pulled", id: "wellbrained.timer", version: "1.2.0", sha256, current: "1.1.0" });
    await expect(pullVersion({ key, token: undefined, sha256, fetch })).rejects.toThrow(/TAVORA_PUBLISH_TOKEN/);
    await expect(pullVersion({ key, token: "tvp_token", sha256: "nope", fetch })).rejects.toThrow(/SHA-256/);
    expect(sent).toHaveLength(0);
    await pullVersion({ key, token: "tvp_token", sha256, apiUrl: API, fetch });
    expect(sent[0]!.body).toBe("{}");
  });

  it("says plainly why a pull was refused", async () => {
    const refused = (status: number, reason: string) => pullVersion({ key, token: "tvp_token", sha256, apiUrl: API, fetch: service(status, { error: "service text", reason }).fetch });
    await expect(refused(409, "last-version")).rejects.toThrow(/no version left to install/);
    await expect(refused(409, "already-pulled")).rejects.toThrow(/pulled already/);
    await expect(refused(409, "still-waiting")).rejects.toThrow(/tavora-pack withdraw/);
    await expect(refused(409, "taken-down")).rejects.toThrow(/taken down/);
    await expect(refused(403, "bad-signature")).rejects.toThrow(/--key/);
    await expect(refused(400, "reason-link")).rejects.toThrow(/links or email addresses/);
    await expect(refused(400, "reason-words")).rejects.toThrow(/words in the reason/);
    await expect(refused(400, "bad-reason")).rejects.toThrow(/at most 200 characters/);
    await expect(refused(404, "not-found")).rejects.toThrow(/None of your modules/);
    await expect(refused(401, "sign-in-needed")).rejects.toThrow(/publish token doesn.t work any more/);
    // Anything else gets the service's own sentence.
    await expect(refused(400, "reason-unclear")).rejects.toThrow(/service text/);
    await expect(refused(403, "suspended")).rejects.toThrow(/service text/);
  });

  it("says when the service can't pull yet", async () => {
    const { fetch } = service(404, "404 Not Found");
    await expect(pullVersion({ key, token: "tvp_token", sha256, apiUrl: API, fetch })).rejects.toThrow(/can't pull versions yet/);
  });
});

describe("withdrawVersion", () => {
  it("stays for waiting versions: no pull when the version isn't waiting", async () => {
    const { sent, fetch } = service(404, { error: "x", reason: "not-waiting" });
    await expect(withdrawVersion({ token: "tvp_token", sha256, apiUrl: API, fetch })).rejects.toThrow(/tavora-pack pull/);
    expect(sent.map((request) => [request.method, request.url])).toEqual([["DELETE", `${API}/v1/catalog/waiting/${sha256}`]]);
  });
});

describe("the pull command", () => {
  it("is a command, and a module folder named pull is still packed", () => {
    expect(commandOf(["pull", "a.zip"], () => false)).toBe("pull");
    expect(commandOf(["pull"], (folder) => folder === "pull")).toBeNull();
  });
});
