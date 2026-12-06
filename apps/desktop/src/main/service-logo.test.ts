import { describe, expect, it } from "vitest";
import { addWorkspace, emptyLibrary, logoLookOf, monogram, sanitizeLibrary, setLogoLook, setWorkspaceImage, setWorkspaceLabel, setWorkspaceService, LibraryError } from "./library";

const NOW = new Date("2026-12-06T10:00:00.000Z");
function personal(name = "Twitch") {
  const library = emptyLibrary();
  const id = addWorkspace(library, { personal: name }, NOW);
  return { library, id, workspace: () => library.workspaces[id]! };
}
const reload = (library: unknown) => sanitizeLibrary(JSON.parse(JSON.stringify(library)));

describe("service logos on a personal workspace", () => {
  it("puts a logo on it and leaves the letters, which an older Tavora shows", () => {
    const { library, id, workspace } = personal();
    setWorkspaceService(library, id, "twitch");
    expect(workspace().service).toBe("twitch");
    expect(workspace().icon).toEqual({ kind: "monogram", text: monogram("Twitch") });
  });

  it("keeps a workspace without a logo written as before", () => {
    const { library, id } = personal();
    expect("service" in library.workspaces[id]!).toBe(false);
    setWorkspaceService(library, id, "twitch");
    setWorkspaceService(library, id, null);
    expect("service" in library.workspaces[id]!).toBe(false);
  });

  it("refuses an unknown service and a game workspace", () => {
    const { library, id } = personal();
    expect(() => setWorkspaceService(library, id, "nope")).toThrow(LibraryError);
    const gameId = addWorkspace(library, { name: "Some Game" }, NOW);
    expect(() => setWorkspaceService(library, gameId, "twitch")).toThrow(LibraryError);
  });

  it("is replaced by letters or an image, as the other icon choices replace each other", () => {
    const { library, id, workspace } = personal();
    setWorkspaceService(library, id, "twitch");
    setWorkspaceLabel(library, id, "TW");
    expect(workspace().service).toBeUndefined();
    setWorkspaceService(library, id, "twitch");
    setWorkspaceImage(library, id, "local-twitch-1a2b3c4d.png");
    expect(workspace().service).toBeUndefined();
  });

  it("takes the logo off without dropping a picked image that stayed", () => {
    const { library, id } = personal();
    setWorkspaceImage(library, id, "local-twitch-1a2b3c4d.png");
    library.workspaces[id]!.service = "twitch";
    expect(setWorkspaceService(library, id, null).kind).toBe("monogram");
    expect(library.workspaces[id]!.icon).toEqual({ kind: "image", file: "local-twitch-1a2b3c4d.png" });
  });

  it("replaces a picked image and reports it so its file goes", () => {
    const { library, id, workspace } = personal();
    setWorkspaceImage(library, id, "local-twitch-1a2b3c4d.png");
    const previous = setWorkspaceService(library, id, "obs");
    expect(previous).toEqual({ kind: "image", file: "local-twitch-1a2b3c4d.png" });
    expect(workspace().icon.kind).toBe("monogram");
  });

  it("survives saving and loading, and an id a newer Tavora added is kept and shows letters", () => {
    const { library, id } = personal();
    setWorkspaceService(library, id, "obs");
    expect(reload(library).workspaces[id]!.service).toBe("obs");
    const newer = JSON.parse(JSON.stringify(library));
    newer.workspaces[id].service = "some-future-service";
    expect(sanitizeLibrary(newer).workspaces[id]!.service).toBe("some-future-service");
  });
});

describe("the look of service logos", () => {
  it("is plain unless chosen, and plain is not written", () => {
    const library = emptyLibrary();
    expect(logoLookOf(library)).toBe("plain");
    setLogoLook(library, "brand");
    expect(reload(library).logoLook).toBe("brand");
    setLogoLook(library, "theme");
    expect(logoLookOf(reload(library))).toBe("theme");
    setLogoLook(library, "plain");
    expect("logoLook" in library).toBe(false);
  });

  it("ignores a look it does not know", () => {
    const library = reload({ ...emptyLibrary(), logoLook: "neon" });
    expect(logoLookOf(library)).toBe("plain");
  });
});
