import { BUILT_IN_FILE_RULES } from "@tavora/module-schema";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { OrganizeService } from "./organize-service";
import { findMoved } from "./organize-host";
import { OrganizeStore } from "./organize-store";
import { PendingQuestions } from "./pending-questions";
import type { InstalledModule } from "./registry";

const KEY = "Documents/StarCraft II|sc2replay";
const MODULE = { owner: "local", root: "/nowhere", manifest: { id: "local.replays", permissions: { network: [] } } } as unknown as InstalledModule;

let dir: string;
let granted: number | null;
let changes: number;
const service = () =>
  new OrganizeService({
    userData: dir,
    modules: () => new Map([[MODULE.manifest.id, MODULE]]),
    grants: () => ({ allowed: () => ({ network: [], connectors: [], folders: [] }), revoke: async () => undefined, organizeSince: () => granted }),
    questions: new PendingQuestions({ installedOwner: () => "local" }),
    find: async () => null,
    changed: () => void changes++,
    grantChanged: () => undefined,
    rules: () => BUILT_IN_FILE_RULES,
  });
const store = () => new OrganizeStore(dir, "local", "local.replays", findMoved);

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "tavora-organize-service-"));
  granted = 0;
  changes = 0;
  await store().setAutomatic(KEY, true);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

test("keeps automatic on while the module may use its key", async () => {
  await service().settle();
  expect(await store().automatic()).toEqual([KEY]);
  expect(changes).toBe(0);
});

test("turns automatic off once the module may not use its key: a version that stopped asking, or its folder taken back", async () => {
  granted = null;
  await service().settle();
  // On the disk, so a later yes (the key counting again) doesn't bring it back.
  expect(await store().automatic()).toEqual([]);
  granted = Date.now() + 60_000;
  expect(await store().since(KEY)).toBeNull();
});
