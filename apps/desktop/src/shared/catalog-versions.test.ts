import { describe, expect, it } from "vitest";
import { takenBackNotice, versionAfterTakeBack, versionRows } from "./catalog-versions";
import type { CatalogVersionView } from "./host-api";

const version = (number: string, more: Partial<CatalogVersionView> = {}): CatalogVersionView => ({ version: number, publishedAt: "", notes: [], ...more });

describe("versionRows", () => {
  const versions = [version("1.3.0", { installable: true }), version("1.2.1", { installable: true }), version("1.2.0", { takenBack: { reason: "Broken saves" } }), version("1.1.0")];

  it("offers Install this version on older versions the catalog still hands out, never on one taken back", () => {
    const rows = versionRows(versions, "1.3.0", true);
    expect(rows.map((row) => [row.version, row.installed, row.canInstall])).toEqual([
      ["1.3.0", true, false],
      ["1.2.1", false, true],
      ["1.2.0", false, false],
      ["1.1.0", false, false],
    ]);
  });

  it("offers nothing for a copy that can't go back, or a module not installed", () => {
    expect(versionRows(versions, "1.3.0", false).some((row) => row.canInstall)).toBe(false);
    expect(versionRows(versions, null, true).some((row) => row.canInstall || row.installed)).toBe(false);
  });

  it("offers a newer version only as an update, never as Install this version", () => {
    expect(versionRows(versions, "1.2.0", true).filter((row) => row.canInstall)).toEqual([]);
  });
});

describe("takenBackNotice", () => {
  it("says so when the installed version was taken back and the catalog serves another, with the reason", () => {
    const versions = [version("1.3.0", { takenBack: { reason: "Crashes on start" } }), version("1.2.1", { installable: true })];
    expect(takenBackNotice(versions, "1.3.0", "1.2.1")).toEqual({ reason: "Crashes on start" });
    expect(takenBackNotice([version("1.3.0", { takenBack: { reason: null } }), version("1.2.1")], "1.3.0", "1.2.1")).toEqual({ reason: null });
    expect(takenBackNotice(versions, "1.2.1", "1.2.1")).toBeNull();
    expect(takenBackNotice(versions, null, "1.2.1")).toBeNull();
    // An older service marks nothing.
    expect(takenBackNotice([version("1.3.0"), version("1.2.1")], "1.3.0", "1.2.1")).toBeNull();
  });
});

describe("versionAfterTakeBack", () => {
  it("is the newest other version not taken back, while its zip is handed out", () => {
    expect(versionAfterTakeBack([version("1.3.0", { installable: true }), version("1.2.1", { installable: true }), version("1.2.0", { installable: true })], "1.3.0")).toBe("1.2.1");
    expect(versionAfterTakeBack([version("1.3.0", { installable: true }), version("1.2.1", { takenBack: { reason: null } }), version("1.2.0", { installable: true })], "1.3.0")).toBe("1.2.0");
    // Its zip is gone, or an older service doesn't say: the dialog words it without a number.
    expect(versionAfterTakeBack([version("1.3.0"), version("1.2.1")], "1.3.0")).toBeNull();
    expect(versionAfterTakeBack([version("1.3.0", { installable: true })], "1.3.0")).toBeNull();
  });
});
