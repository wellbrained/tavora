import { describe, expect, it } from "vitest";
import { withdrawVersion } from "./index.ts";

// `tavora-pack withdraw` takes back a waiting version, or pulls a listed one (decided 2026-12-03).

const sha256 = "b".repeat(64);
const API = "https://api.example.test";

/** A fake service: the waiting route says the version isn't waiting, the pull route answers with `pull`. */
function service(pull: { status: number; body: unknown }) {
  const sent: { url: string; method: string | undefined; auth: string | null; type: string | null; body: string | undefined }[] = [];
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    sent.push({ url: String(url), method: init?.method, auth: headers.get("authorization"), type: headers.get("content-type"), body: typeof init?.body === "string" ? init.body : undefined });
    if (String(url).includes("/waiting/")) return Response.json({ error: "No version of yours with this hash is waiting for review.", reason: "not-waiting" }, { status: 404 });
    return Response.json(pull.body, { status: pull.status });
  }) as typeof globalThis.fetch;
  return { sent, fetch };
}

describe("withdrawVersion on a listed version", () => {
  it("pulls it with the reason when it isn't waiting, and says what the catalog serves now", async () => {
    const { sent, fetch } = service({ status: 200, body: { status: "pulled", id: "wellbrained.timer", version: "1.2.0", sha256, current: "1.1.0" } });
    expect(await withdrawVersion({ token: "tvp_token", sha256, reason: "  Breaks saving  ", apiUrl: API, fetch })).toEqual({ status: "pulled", id: "wellbrained.timer", version: "1.2.0", current: "1.1.0" });
    expect(sent).toEqual([
      { url: `${API}/v1/catalog/waiting/${sha256}`, method: "DELETE", auth: "Bearer tvp_token", type: null, body: undefined },
      { url: `${API}/v1/catalog/versions/${sha256}/pull`, method: "POST", auth: "Bearer tvp_token", type: "application/json", body: JSON.stringify({ reason: "Breaks saving" }) },
    ]);
  });

  it("sends no reason when none is given", async () => {
    const { sent, fetch } = service({ status: 200, body: { status: "pulled", id: "wellbrained.timer", version: "1.2.0", sha256, current: "1.1.0" } });
    await withdrawVersion({ token: "tvp_token", sha256, apiUrl: API, fetch });
    expect(sent[1]!.body).toBe("{}");
  });

  it("withdraws a waiting version as before, without asking to pull it", async () => {
    const sent: string[] = [];
    const fetch = (async (url: string | URL | Request) => {
      sent.push(String(url));
      return Response.json({ status: "withdrawn", id: "wellbrained.timer", version: "1.3.0", sha256 });
    }) as typeof globalThis.fetch;
    expect(await withdrawVersion({ token: "tvp_token", sha256, reason: "ignored", apiUrl: API, fetch })).toEqual({ status: "withdrawn", id: "wellbrained.timer", version: "1.3.0" });
    expect(sent).toEqual([`${API}/v1/catalog/waiting/${sha256}`]);
  });

  it("says plainly why a pull was refused", async () => {
    const refused = (status: number, reason: string) => withdrawVersion({ token: "tvp_token", sha256, apiUrl: API, fetch: service({ status, body: { error: "service text", reason } }).fetch });
    await expect(refused(409, "last-version")).rejects.toThrow(/no version left to install/);
    await expect(refused(409, "already-pulled")).rejects.toThrow(/pulled already/);
    await expect(refused(409, "taken-down")).rejects.toThrow(/taken down/);
    await expect(refused(400, "reason-link")).rejects.toThrow(/links or email addresses/);
    await expect(refused(400, "reason-words")).rejects.toThrow(/words in the reason/);
    await expect(refused(400, "bad-reason")).rejects.toThrow(/at most 200 characters/);
    await expect(refused(404, "not-found")).rejects.toThrow(/None of your versions/);
    await expect(refused(401, "sign-in-needed")).rejects.toThrow(/publish token doesn.t work any more/);
    // Anything else gets the service's own sentence.
    await expect(refused(403, "suspended")).rejects.toThrow(/service text/);
  });

  it("names the old answer when the service has no pull route yet", async () => {
    const fetch = service({ status: 404, body: "404 Not Found" }).fetch;
    await expect(withdrawVersion({ token: "tvp_token", sha256, apiUrl: API, fetch })).rejects.toThrow(/None of your versions with this hash is waiting for review or listed/);
  });
});
