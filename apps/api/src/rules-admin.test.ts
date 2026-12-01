import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { catalogPublicKey, nextCatalogList, signCatalogList, type RuleEntry } from "@tavora/pack";
import { describe, expect, it } from "vitest";
import { createAdminApp } from "./admin-app.ts";
import { CatalogStore } from "./catalog.ts";
import { createHostedStore } from "./hosted-store.ts";
import { IconState } from "./icon-state.ts";
import { createSubmissions } from "./submissions.ts";

const TOKEN = "admin-token";

function setup() {
  const catalog = new CatalogStore(mkdtempSync(path.join(tmpdir(), "tavora-rules-")));
  const catalogue = generateKeyPairSync("ed25519").privateKey;
  const state = new IconState(":memory:");
  const store = createHostedStore({ list: () => [], file: () => null }, state);
  const admin = createAdminApp({ token: TOKEN, submissions: createSubmissions({ state, store, gameName: () => null, gamesNamed: () => [] }), state, store, catalog, catalogueKey: catalogPublicKey(catalogue) });
  const headers = { "X-Admin-Token": TOKEN, "Content-Type": "application/json" };
  const get = async (route: string) => (await admin.request(`http://admin.test/api/rules${route}`, { headers })).json() as Promise<any>;
  const put = (rules: unknown) => admin.request("http://admin.test/api/rules/draft", { method: "POST", headers, body: JSON.stringify({ rules }) });
  let sequence = 0;
  /** What the maintainer does on their PC: sign the downloaded file and upload it with set-list rules. */
  const signAndUpload = async () => {
    const entries = (await get("/rules.json")) as RuleEntry[];
    catalog.setList("rules", Buffer.from(signCatalogList({ ...nextCatalogList("rules", entries, null, new Date()), sequence: ++sequence }, catalogue)));
  };
  /** Serves a signed list with exactly these entries. */
  const serve = (entries: unknown[]) => catalog.setList("rules", Buffer.from(signCatalogList({ ...nextCatalogList("rules", entries, null, new Date()), sequence: ++sequence }, catalogue)));
  return { get, put, signAndUpload, serve, admin };
}

describe("file rules from the panel", () => {
  it("starts from the built-in copy, drafts a change, and shows it in force once the signed list is served", async () => {
    const { get, put, signAndUpload } = setup();
    const first = await get("");
    expect(first.signed).toBeNull();
    expect(first.draft).toBeNull();
    expect(first.rules).toContainEqual({ rule: "save", type: "txt" });
    expect(first.limits.refusedTypes).toContain("exe");

    const next = [...first.rules.filter((entry: RuleEntry) => !(entry.rule === "save" && entry.type === "txt")), { rule: "save", type: "png" }];
    expect((await put(next)).status).toBe(200);
    const drafted = await get("");
    expect(drafted.changes.map((change: { change: string; id: string }) => `${change.change} ${change.id}`).sort()).toEqual(["added save:png", "removed save:txt"]);
    expect(drafted.allowChange).toEqual(["save:txt"]);
    expect(await get("/rules.json")).toEqual(next);

    await signAndUpload();
    const signed = await get("");
    expect(signed.signed).toMatchObject({ sequence: 1 });
    expect(signed.rules).toEqual(next);
    // The draft the signed list caught up with is gone.
    expect(signed.draft).toBeNull();
    expect(signed.changes).toEqual([]);
  });

  it("refuses a draft past the hard limits, or not in the format, and keeps the one before", async () => {
    const { get, put } = setup();
    const { rules } = await get("");
    expect((await put([...rules, { rule: "save", type: "png" }])).status).toBe(200);
    for (const bad of [[...rules, { rule: "save", type: "exe" }], [...rules, { rule: "organize", type: "png", home: ["Shots"], roots: ["AppData/Roaming"] }], [...rules, rules[0]], "nope", null]) {
      const answer = await put(bad);
      expect(answer.status, JSON.stringify(bad)).toBe(400);
      expect(((await answer.json()) as { error: string }).error).toMatch(/\.$/);
    }
    expect((await get("")).draft).toContainEqual({ rule: "save", type: "png" });
  });

  it("drops a draft that changes nothing, and discards one on request", async () => {
    const { get, put, admin } = setup();
    const { rules } = await get("");
    expect((await put(rules)).status).toBe(200);
    expect((await get("")).draft).toBeNull();
    await put([...rules, { rule: "secret-word", word: "steamguard" }]);
    expect((await get("")).draft).not.toBeNull();
    expect((await admin.request("http://admin.test/api/rules/draft/discard", { method: "POST", headers: { "X-Admin-Token": TOKEN, "Content-Type": "application/json" }, body: "{}" })).status).toBe(200);
    expect((await get("")).draft).toBeNull();
  });

  it("keeps what a newer Tavora's signed list says that this service doesn't know, in the draft and the file", async () => {
    const { get, put, serve } = setup();
    const newer = [{ rule: "save", type: "ini" }, { rule: "local-only", type: "ini" }, { rule: "save", type: "dat", onlyIn: ["Saves"] }];
    serve(newer);
    const now = await get("");
    expect(now.signed).toMatchObject({ sequence: 1 });
    expect(now.rules).toEqual(newer);
    expect((await put([...now.rules, { rule: "save", type: "png" }])).status).toBe(200);
    expect(await get("/rules.json")).toEqual([...newer, { rule: "save", type: "png" }]);
    expect((await get("")).changes.map((change: { id: string }) => change.id)).toEqual(["save:png"]);
  });

  it("needs the admin token", async () => {
    const { admin } = setup();
    expect((await admin.request("http://admin.test/api/rules")).status).toBe(401);
  });
});
