// @vitest-environment jsdom
// The workspace menu on the rail: what it lists, what sits in Move and Change icon, and the way to a game's overlay.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceView } from "../shared/host-api";

const host = vi.hoisted(() => ({ act: vi.fn(), state: { value: null as unknown } }));
vi.mock("./host", () => ({
  act: host.act,
  state: host.state,
  dialog: { value: null },
  deleteWithUndo: vi.fn(),
  openSettings: vi.fn(),
  prompt: vi.fn(),
  submitAction: vi.fn(),
  startGameText: () => "Open Battle.net",
}));

import { workspaceMenu } from "./rail-actions";

const game = { id: "sc2", name: "StarCraft II", kind: "game", iconChoice: "original", icon: { kind: "monogram", text: "SC" }, shareIcon: "tavora-host://app/icon.png" } as unknown as WorkspaceView;
const personal = { id: "obs", name: "OBS", kind: "personal", iconChoice: "letters", icon: { kind: "monogram", text: "OB" }, shareIcon: null } as unknown as WorkspaceView;

type Fields = { sort?: string; favorites?: string[]; folders?: Record<string, { id: string; name: string; workspaces: string[] }>; setups?: string[]; enabled?: boolean };
const seed = ({ sort = "manual", favorites = [], folders = {}, setups = [], enabled = true }: Fields = {}) => {
  host.state.value = {
    library: { sort, favorites, folders, root: [{ kind: "workspace", id: "sc2" }, { kind: "workspace", id: "obs" }] },
    startable: { sc2: "battlenet" },
    gameOverlays: { supported: true, enabled, gameSetups: setups },
  };
};

/** The labels as the menu draws them, with a line where a new section starts. */
const labels = (items: ReturnType<typeof workspaceMenu>) => items.flatMap((item, index) => [...((item.separator || item.danger) && index > 0 ? ["-"] : []), item.label]);
const entry = (items: ReturnType<typeof workspaceMenu>, testid: string) => items.find((item) => item.testid === testid)!;

beforeEach(() => {
  host.act.mockReset();
  host.act.mockResolvedValue({ ok: true });
  seed();
});

describe("the workspace menu", () => {
  it("groups a game's entries", () => {
    seed({ setups: ["sc2"] });
    expect(labels(workspaceMenu(game))).toEqual(["Open Battle.net", "Edit overlay", "-", "Add to Favorites", "Rename", "Change icon", "Move", "-", "Game on this PC", "Manage workspaces", "-", "Remove workspace"]);
  });

  it("has nothing about games in a personal workspace", () => {
    expect(labels(workspaceMenu(personal))).toEqual(["Add to Favorites", "Rename", "Change icon", "Move", "-", "Manage workspaces", "-", "Remove workspace"]);
  });

  it("keeps every way to move in Move", () => {
    seed({ folders: { f1: { id: "f1", name: "Strategy", workspaces: [] } } });
    expect(labels(entry(workspaceMenu(game), "menu-move").submenu!())).toEqual(["Move up", "Move down", "-", "To folder", "Strategy", "New folder"]);
    seed({ folders: { f1: { id: "f1", name: "Strategy", workspaces: ["sc2"] } }, sort: "name" });
    expect(labels(entry(workspaceMenu(game), "menu-move").submenu!())).toEqual(["Move up", "Move down", "-", "To folder", "New folder", "Take out of folder"]);
    // A sorted list has no order of your own: the folders only, with no line above them.
    seed({ sort: "name" });
    expect(labels(entry(workspaceMenu(game), "menu-move").submenu!())).toEqual(["To folder", "New folder"]);
    seed({ favorites: ["sc2"] });
    const favorite = workspaceMenu(game, { inFavorites: true });
    expect(favorite.map((item) => item.label)).toContain("Remove from Favorites");
    expect(labels(entry(favorite, "menu-move").submenu!())).toEqual(["Move up in Favorites", "Move down in Favorites"]);
  });

  it("offers to share a game's icon among the icon choices, only while Tavora lacks it", () => {
    expect(entry(workspaceMenu(game), "menu-icon").submenu!().map((item) => item.testid)).toEqual(["menu-icon-original", "menu-icon-label", "menu-icon-image", "menu-share-icon"]);
    expect(entry(workspaceMenu({ ...game, shareIcon: null }), "menu-icon").submenu!().map((item) => item.testid)).not.toContain("menu-share-icon");
  });

  it("adds a game's overlay and opens it", async () => {
    await entry(workspaceMenu(game), "menu-add-overlay").run!();
    await vi.waitFor(() => expect(host.act.mock.calls).toEqual([[{ type: "add-game-overlay", workspaceId: "sc2" }], [{ type: "open-overlay-page", setup: "sc2" }]]));
  });

  it("only opens an overlay the game has", async () => {
    seed({ setups: ["sc2"] });
    await entry(workspaceMenu(game), "menu-edit-overlay").run!();
    expect(host.act.mock.calls).toEqual([[{ type: "open-overlay-page", setup: "sc2" }]]);
  });

  it("stays where it is when the overlay can't be added", async () => {
    host.act.mockResolvedValue({ ok: false, error: "gone" });
    await entry(workspaceMenu(game), "menu-add-overlay").run!();
    await new Promise((resolve) => setTimeout(resolve));
    expect(host.act.mock.calls).toEqual([[{ type: "add-game-overlay", workspaceId: "sc2" }]]);
  });

  it("has no overlay entry while overlays are off", () => {
    seed({ enabled: false, setups: ["sc2"] });
    expect(workspaceMenu(game).map((item) => item.label)).not.toContain("Edit overlay");
  });
});
