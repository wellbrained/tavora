import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { modulePartition, partitionDirName, workspacesWithModuleData } from "./module-data";

// The workspaces a forget request waits for (connected accounts, Q16): where one owner's module keeps data now.

const OWNER = "official";
const MODULE = "wellbrained.streamsuite";

describe("workspacesWithModuleData", () => {
  it("finds settings and documents, files, read-only links and browser storage, per workspace, and nothing shared or another's", async () => {
    const userData = await mkdtemp(path.join(tmpdir(), "tavora-forget-ws-"));
    const files = path.join(userData, "files");
    const folder = (...parts: string[]) => mkdir(path.join(...parts), { recursive: true });
    await folder(userData, "module-data", OWNER, MODULE, "streaming", "documents");
    await folder(userData, "module-data", OWNER, MODULE, "_app");
    await folder(files, OWNER, MODULE, "local-chat");
    await folder(files, OWNER, MODULE, "_app");
    await folder(userData, "read-only-files", OWNER, MODULE, "enshrouded");
    await folder(userData, "Partitions", partitionDirName(modulePartition(OWNER, MODULE, "party")));
    // Another publisher's copy under the same id, and another module of this one: neither counts.
    await folder(userData, "module-data", "a1b2c3d4e5f60718a1b2c3d4e5f60718", MODULE, "elsewhere");
    await folder(userData, "Partitions", partitionDirName(modulePartition("local", MODULE, "elsewhere")));
    await folder(userData, "module-data", OWNER, "tavora.notes", "elsewhere");
    // A file where a workspace folder would be isn't one.
    await writeFile(path.join(userData, "module-data", OWNER, MODULE, "stray"), "");

    expect((await workspacesWithModuleData(userData, OWNER, MODULE, files)).sort()).toEqual(["enshrouded", "local-chat", "party", "streaming"]);
    expect(await workspacesWithModuleData(userData, OWNER, "wellbrained.other", files)).toEqual([]);
    expect(await workspacesWithModuleData(userData, "../x", MODULE, files)).toEqual([]);
  });

  it("finds none in a data folder with nothing in it", async () => {
    const userData = await mkdtemp(path.join(tmpdir(), "tavora-forget-ws-"));
    expect(await workspacesWithModuleData(userData, OWNER, MODULE)).toEqual([]);
  });
});
