import { BUILT_IN_FILE_RULES, KEY_EXTENSIONS, NAME_ONLY_EXTENSIONS, ORGANIZE_ROOTS, REFUSED_SAVE_TYPES, SECRET_KEY_ENDINGS, SECRET_KEY_WORDS } from "@tavora/module-schema";
import { catalogListChanges, ruleEntries, ruleEntriesProblem, type RuleEntry, type RulesList } from "@tavora/pack";
import { Hono } from "hono";
import type { CatalogStore } from "./catalog.ts";
import type { CatalogTrust } from "./catalog-trust.ts";

/**
 * File rules from the panel (decided 2026-12-01, "rules as catalog data"): the maintainer edits a draft of which file
 * types modules may save and have Tavora organize, sees what it changes against the rules in force, and downloads it as
 * the file for `pnpm tavora-catalog-sign rules`. The catalogue key never comes to the server: the maintainer signs on
 * their PC and uploads with `tavora-api-catalog set-list rules`. Nothing here changes what users' Tavora does; only the
 * signed list does, and the app and the service read one only within the hard limits in code.
 */

const DRAFT = "rules_draft";

/** The rules in force as entries: the served signed list's, as signed (kinds this service doesn't know kept), else the built-in copy's. */
function inForce(trust: CatalogTrust | null): { list: RulesList | null; entries: RuleEntry[] } {
  const list = trust?.signed("rules") ?? null;
  if (list && list.sequence >= BUILT_IN_FILE_RULES.sequence) return { list, entries: list.rules };
  return { list: null, entries: ruleEntries(BUILT_IN_FILE_RULES) };
}

/** A list of entries to compare, as catalogListChanges takes it. */
const asList = (entries: RuleEntry[]): RulesList => ({ kind: "rules", sequence: 1, issued: "2026-01-01T00:00:00Z", rules: entries });

/**
 * The saved draft, or null. One that can't be read, or no longer keeps to the hard limits (tightened since), is dropped
 * and logged once, so the routes still work.
 */
function draftOf(catalog: CatalogStore): RuleEntry[] | null {
  const saved = catalog.getState(DRAFT);
  if (saved === null || saved === "") return null;
  try {
    const value = JSON.parse(saved) as unknown;
    if (ruleEntriesProblem(value) !== null) throw new Error("not rules");
    return value as RuleEntry[];
  } catch {
    console.warn("[tavora-api] The draft file rules can't be read or go past the hard limits now; dropped it.");
    catalog.setState(DRAFT, "");
    return null;
  }
}

export function ruleRoutes({ catalog, trust }: { catalog: CatalogStore; trust: () => CatalogTrust | null }) {
  const app = new Hono();
  const changesOf = (from: RuleEntry[], to: RuleEntry[]) => catalogListChanges("rules", asList(from), asList(to));
  /** The draft while it changes something; one the signed list caught up with is dropped. */
  const pending = () => {
    const force = inForce(trust());
    const draft = draftOf(catalog);
    if (draft && changesOf(force.entries, draft).length === 0) {
      catalog.setState(DRAFT, "");
      return { force, draft: null };
    }
    return { force, draft };
  };

  app.get("/", (context) => {
    const { force, draft } = pending();
    const changes = draft ? changesOf(force.entries, draft) : [];
    return context.json({
      signed: force.list ? { sequence: force.list.sequence, issued: force.list.issued } : null,
      builtIn: { sequence: BUILT_IN_FILE_RULES.sequence },
      rules: force.entries,
      draft,
      changes,
      // What the signing tool asks to be named: every entry in force the draft drops or changes.
      allowChange: changes.filter((change) => change.change !== "added").map((change) => change.id),
      limits: {
        refusedTypes: [...new Set([...REFUSED_SAVE_TYPES, ...NAME_ONLY_EXTENSIONS, ...KEY_EXTENSIONS])],
        roots: [...ORGANIZE_ROOTS],
        secretWords: [...SECRET_KEY_WORDS],
        secretEndings: [...SECRET_KEY_ENDINGS],
      },
    });
  });

  // The whole draft each time: { rules: [entries] }. Refused with the reason when a hard limit or the format says no.
  // POST, like every other change on the panel, so the activity log has it.
  app.post("/draft", async (context) => {
    let body: unknown;
    try {
      body = JSON.parse(await context.req.raw.text());
    } catch {
      body = null;
    }
    const entries = typeof body === "object" && body !== null && !Array.isArray(body) ? (body as { rules?: unknown }).rules : undefined;
    const problem = ruleEntriesProblem(entries);
    if (problem !== null) return context.json({ error: `${problem.charAt(0).toUpperCase()}${problem.slice(1).replace(/\.$/, "")}.` }, 400);
    const force = inForce(trust());
    const changes = changesOf(force.entries, entries as RuleEntry[]).length;
    catalog.setState(DRAFT, changes === 0 ? "" : JSON.stringify(entries));
    // How many entries it changes against the rules in force: the activity log keeps the number.
    return context.json({ ok: true, changes });
  });

  app.post("/draft/discard", (context) => {
    catalog.setState(DRAFT, "");
    return context.json({ ok: true });
  });

  // As a file for `pnpm tavora-catalog-sign rules <file> --key … --out …`: the draft, else the rules in force.
  app.get("/rules.json", () => {
    const { force, draft } = pending();
    return new Response(`${JSON.stringify(draft ?? force.entries, null, 2)}\n`, { headers: { "Content-Type": "application/json; charset=utf-8" } });
  });

  return app;
}
