import { describe, expect, it } from "vitest";
import { folderPlace, folderView } from "./folder-keys";

describe("folderView", () => {
  it("lists readable types and names-only types", () => {
    const view = folderView("Documents/Game|sav,txt|log");
    expect(view?.read).toEqual(["sav", "txt"]);
    expect(view?.nameOnly).toEqual(["log"]);
  });

  it("shows key files asked for in read as names only", () => {
    const view = folderView("Documents/Game|sav,pem,key,p12,pfx,ppk|");
    expect(view?.read).toEqual(["sav"]);
    expect(view?.nameOnly).toEqual(["pem", "key", "p12", "pfx", "ppk"]);
  });

  it("lists the file names it may read, and none for a key without them", () => {
    expect(folderView("Documents/Game|sav|lnk|cacheMap,map 1")).toMatchObject({ read: ["sav"], nameOnly: ["lnk"], files: ["cacheMap", "map 1"] });
    expect(folderView("Documents/Game|||cacheMap")).toMatchObject({ read: [], nameOnly: [], files: ["cacheMap"] });
    expect(folderView("Documents/Game|sav|")?.files).toEqual([]);
    expect(folderView("Documents/Game|sav||a|b|c")).toBeNull();
    expect(folderView("Documents/Game|sav,ini|||Config/*.ini")).toMatchObject({ read: ["sav", "ini"], files: [], save: ["Config/*.ini"] });
    expect(folderView("Documents/Game|sav|")?.save).toEqual([]);
  });

  it("tells names, patterns and every file without a type apart", () => {
    expect(folderView("Documents/Game|sav||Farm_*,map,map.dat")).toMatchObject({ read: ["sav"], files: ["map", "map.dat"], patterns: ["Farm_*"], anyFile: false });
    // `*` alone covers the other patterns, but not exact names, which may have an extension.
    expect(folderView("Documents/Game|||*,Farm_*,map.dat")).toMatchObject({ files: ["map.dat"], patterns: [], anyFile: true });
  });

  it("says which folders the user confirms", () => {
    expect(folderView("AppData/Roaming/StardewValley|xml|")).toMatchObject({ root: "AppData/Roaming", names: ["StardewValley"], confirmed: true });
    expect(folderView("AppData/Local/Pal/Saved|sav|")).toMatchObject({ root: "AppData/Local", names: ["Pal", "Saved"], confirmed: true });
    expect(folderView("Steam cloud/892970/worlds|fwl|")).toMatchObject({ root: "Steam cloud", names: ["892970", "worlds"], confirmed: true, steamAppId: 892970 });
    expect(folderView("Documents/892970|sav|")?.steamAppId).toBeNull();
    for (const key of ["AppData/LocalLow/A/B|sav|", "Documents/Game|sav|", "Saved Games/Game|sav|"]) expect(folderView(key)?.confirmed, key).toBe(false);
  });

  it("names where the folder dialog finds a Steam cloud folder, never the account", () => {
    expect(folderPlace("Steam cloud/892970")).toBe("Steam/userdata/…/892970/remote");
    expect(folderPlace("Steam cloud/892970/worlds/a")).toBe("Steam/userdata/…/892970/remote/worlds/a");
    for (const path of ["Documents/Steam cloud/1", "AppData/Roaming/Game"]) expect(folderPlace(path)).toBe(path);
  });

  it("splits a two-part root such as AppData/LocalLow from the folders below it", () => {
    const view = folderView("AppData/LocalLow/SadSocket/9Kings|json|");
    expect(view?.root).toBe("AppData/LocalLow");
    expect(view?.names).toEqual(["SadSocket", "9Kings"]);
    expect(folderView("Saved Games/Game/Saves|sav|")?.names).toEqual(["Game", "Saves"]);
    // A root this Tavora doesn't know still shows, as its manifest path.
    expect(folderView("AppData/Other/Game|json|")).toMatchObject({ path: "AppData/Other/Game", root: "", names: [] });
  });

  it("shows no read types when only key files are asked for", () => {
    const view = folderView("Documents/Game|pem,ppk|log");
    expect(view?.read).toEqual([]);
    expect(view?.nameOnly).toEqual(["log", "pem", "ppk"]);
  });
});
