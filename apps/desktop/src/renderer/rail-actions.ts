// Menus for workspaces and folders on the rail. Every drag-and-drop move has a
// menu equivalent here, so the rail works from the keyboard too.
import {
  ArrowDown,
  AppWindow,
  ArrowUp,
  ArrowUpDown,
  CaseSensitive,
  Folder,
  FolderOutput,
  FolderPlus,
  Image,
  Layers,
  LayoutGrid,
  Pencil,
  Play,
  Settings,
  Share2,
  Star,
  StarOff,
  Trash2,
} from "@lucide/vue";
import type { FolderView, WorkspaceView } from "../shared/host-api";
import { gameOverlay } from "./game-overlay";
import { act, deleteWithUndo, dialog, openSettings, prompt, startGameText, state, submitAction, type MenuItem } from "./host";
import { t } from "./i18n";

function lib() {
  return state.value!.library;
}

/** Where a workspace sits: the top level (folderId null) or a folder, and its index there. */
export function placement(workspaceId: string): { folderId: string | null; index: number; size: number } {
  const library = lib();
  for (const folder of Object.values(library.folders)) {
    const index = folder.workspaces.indexOf(workspaceId);
    if (index >= 0) return { folderId: folder.id, index, size: folder.workspaces.length };
  }
  const index = library.root.findIndex((item) => item.kind === "workspace" && item.id === workspaceId);
  return { folderId: null, index, size: library.root.length };
}

export function newFolderWith(workspaceId: string): void {
  prompt({
    title: t("rail.newFolder.title"),
    label: t("rail.folderName"),
    confirm: t("rail.newFolder.confirm"),
    submit: (name) => submitAction({ type: "create-folder", name, workspaceIds: [workspaceId] }),
  });
}

export function workspaceMenu(workspace: WorkspaceView, options: { inFavorites?: boolean } = {}): MenuItem[] {
  const game = workspace.kind === "game";
  const start = game ? state.value!.startable[workspace.id] : undefined;
  const overlay = gameOverlay(workspace);
  const isFavorite = lib().favorites.includes(workspace.id);
  return [
    // Only for a game Tavora knows how to start that isn't running.
    ...(start ? [{ label: startGameText(start), testid: "menu-start-game", glyph: Play, run: () => act({ type: "start-game", workspaceId: workspace.id }) } satisfies MenuItem] : []),
    // Adding and editing share one entry: both end on the Overlay page, where the overlay can be deleted too.
    ...(overlay
      ? [{ label: t(overlay.added ? "menu.editOverlay" : "menu.addOverlay"), testid: overlay.added ? "menu-edit-overlay" : "menu-add-overlay", glyph: Layers, run: () => void overlay.open() } satisfies MenuItem]
      : []),
    // No "Open": a click on the workspace does that.
    isFavorite
      ? { label: t("menu.favorite.remove"), testid: "menu-unfavorite", glyph: StarOff, separator: true, run: () => act({ type: "unfavorite", workspaceId: workspace.id }) }
      : { label: t("menu.favorite.add"), testid: "menu-favorite", glyph: Star, separator: true, run: () => act({ type: "favorite", workspaceId: workspace.id }) },
    renameItem(workspace),
    iconItem(workspace),
    { label: t("menu.move"), testid: "menu-move", glyph: ArrowUpDown, submenu: () => (options.inFavorites ? favoriteMoves(workspace) : listMoves(workspace)) },
    // For every game: shows where Tavora found it, and lets you pick the game yourself when no launcher knows it.
    ...(game
      ? [{ label: t("menu.gameProgram"), testid: "menu-game-program", glyph: AppWindow, separator: true, run: () => (dialog.value = { kind: "game-program", workspaceId: workspace.id }) } satisfies MenuItem]
      : []),
    // Removing many workspaces at once happens in Settings > Workspaces.
    { label: t("menu.manageWorkspaces"), testid: "menu-manage-workspaces", glyph: Settings, separator: !game, run: () => openSettings({ section: "workspaces" }) },
    {
      label: t("menu.removeWorkspace"),
      testid: "menu-remove",
      glyph: Trash2,
      danger: true,
      // To Trash at once; Undo on the toast puts it back where it was.
      run: () => void deleteWithUndo({ type: "trash-workspace", workspaceId: workspace.id }, t("menu.remove.done", { name: workspace.name })),
    },
  ];
}

/** Move, for a favorite: up and down among the favorites. */
function favoriteMoves(workspace: WorkspaceView): MenuItem[] {
  const { favorites } = lib();
  const index = favorites.indexOf(workspace.id);
  return [
    {
      label: t("menu.moveUp"),
      testid: "menu-favorite-up",
      glyph: ArrowUp,
      disabled: index <= 0,
      run: () => act({ type: "favorite", workspaceId: workspace.id, index: index - 1 }),
    },
    {
      label: t("menu.moveDown"),
      testid: "menu-favorite-down",
      glyph: ArrowDown,
      disabled: index >= favorites.length - 1,
      run: () => act({ type: "favorite", workspaceId: workspace.id, index: index + 1 }),
    },
  ];
}

/** Move, for the main list: up or down, into another folder, or out of one. */
function listMoves(workspace: WorkspaceView): MenuItem[] {
  const library = lib();
  const where = placement(workspace.id);
  const manual = library.sort === "manual" || where.folderId !== null;
  const items: MenuItem[] = [];
  if (manual) {
    items.push(
      {
        label: t("menu.moveUp"),
        testid: "menu-up",
        glyph: ArrowUp,
        disabled: where.index <= 0,
        run: () => act({ type: "move-workspace", workspaceId: workspace.id, folderId: where.folderId, index: where.index - 1 }),
      },
      {
        label: t("menu.moveDown"),
        testid: "menu-down",
        glyph: ArrowDown,
        disabled: where.index >= where.size - 1,
        run: () => act({ type: "move-workspace", workspaceId: workspace.id, folderId: where.folderId, index: where.index + 1 }),
      },
    );
  }
  // Above the folders, so it doesn't read as one of them.
  if (where.folderId) {
    items.push({
      label: t("menu.takeOut"),
      testid: "menu-unfolder",
      glyph: FolderOutput,
      run: () => act({ type: "move-workspace", workspaceId: workspace.id, folderId: null }),
    });
  }
  items.push(
    { label: t("menu.move.toFolder"), heading: true, separator: true },
    ...Object.values(library.folders)
      .filter((folder) => folder.id !== where.folderId)
      .map(
        (folder): MenuItem => ({
          label: folder.name,
          testid: `menu-folder-${folder.id}`,
          glyph: Folder,
          run: () => act({ type: "move-workspace", workspaceId: workspace.id, folderId: folder.id }),
        }),
      ),
    { label: t("menu.newFolder"), testid: "menu-new-folder", glyph: FolderPlus, run: () => newFolderWith(workspace.id) },
  );
  return items;
}

function renameItem(workspace: WorkspaceView): MenuItem {
  return {
    label: t("menu.rename"),
    testid: "menu-rename",
    glyph: Pencil,
    run: () =>
      prompt({
        title: t("menu.rename.title", { name: workspace.name }),
        label: t("menu.rename.label"),
        value: workspace.name,
        confirm: t("menu.rename.confirm"),
        submit: (name) => submitAction({ type: "rename-workspace", workspaceId: workspace.id, name }),
      }),
  };
}

function iconItem(workspace: WorkspaceView): MenuItem {
  return {
    label: t("menu.changeIcon"),
    testid: "menu-icon",
    glyph: Image,
    // Three choices, one current: choosing any replaces the others, so there is nothing to "remove".
    submenu: () => [
      // A workspace has no icon of its own; its letters are where it starts.
      ...(workspace.kind === "game"
        ? [
            {
              label: t("menu.icon.original"),
              testid: "menu-icon-original",
              checked: workspace.iconChoice === "original",
              radio: true,
              run: () => act({ type: "use-original-icon", workspaceId: workspace.id }),
            } satisfies MenuItem,
          ]
        : []),
      {
        label: t("menu.icon.letters"),
        testid: "menu-icon-label",
        checked: workspace.iconChoice === "letters",
        radio: true,
        run: () =>
          prompt({
            title: t("menu.icon.letters.title"),
            label: t("menu.icon.letters.label"),
            value: workspace.icon.kind === "monogram" ? workspace.icon.text : "",
            maxLength: 3,
            confirm: t("common.save"),
            submit: (label) => submitAction({ type: "set-workspace-label", workspaceId: workspace.id, label }),
          }),
      },
      // Popular services have logos ready; a game has its own icon.
      ...(workspace.kind === "personal"
        ? [
            {
              label: t("menu.icon.service"),
              testid: "menu-icon-service",
              checked: workspace.iconChoice === "service",
              radio: true,
              run: () => (dialog.value = { kind: "service-logo", workspaceId: workspace.id }),
            } satisfies MenuItem,
          ]
        : []),
      {
        label: t("menu.icon.own"),
        testid: "menu-icon-image",
        checked: workspace.iconChoice === "image",
        radio: true,
        run: () => act({ type: "choose-workspace-image", workspaceId: workspace.id }),
      },
      // Only for a game whose icon Tavora does not have yet: the whole entry is the offer.
      ...(workspace.shareIcon
        ? [{ label: t("menu.shareIcon"), testid: "menu-share-icon", glyph: Share2, separator: true, run: () => (dialog.value = { kind: "share-icons", workspaceIds: [workspace.id] }) } satisfies MenuItem]
        : []),
    ],
  };
}

export function folderMenu(folder: FolderView): MenuItem[] {
  const library = lib();
  const index = library.root.findIndex((item) => item.kind === "folder" && item.id === folder.id);
  const items: MenuItem[] = [
    {
      label: t("menu.rename"),
      testid: "menu-rename",
      glyph: Pencil,
      run: () =>
        prompt({
          title: t("menu.rename.title", { name: folder.name }),
          label: t("rail.folderName"),
          value: folder.name,
          confirm: t("menu.rename.confirm"),
          submit: (name) => submitAction({ type: "rename-folder", folderId: folder.id, name }),
        }),
    },
    {
      label: t("menu.icon.letters"),
      testid: "menu-folder-label",
      glyph: CaseSensitive,
      run: () =>
        prompt({
          title: t("menu.folder.letters.title"),
          label: t("menu.folder.letters.label"),
          value: folder.label ?? "",
          maxLength: 3,
          confirm: t("common.save"),
          submit: (label) => submitAction({ type: "set-folder-label", folderId: folder.id, label }),
        }),
    },
  ];
  if (folder.label) {
    items.push({
      label: t("menu.folder.showIcons"),
      testid: "menu-folder-collage",
      glyph: LayoutGrid,
      run: () => act({ type: "set-folder-label", folderId: folder.id, label: null }),
    });
  }
  if (library.sort === "manual") {
    items.push(
      {
        label: t("menu.moveUp"),
        testid: "menu-up",
        glyph: ArrowUp,
        disabled: index <= 0,
        run: () => act({ type: "move-folder", folderId: folder.id, index: index - 1 }),
      },
      {
        label: t("menu.moveDown"),
        testid: "menu-down",
        glyph: ArrowDown,
        disabled: index >= library.root.length - 1,
        run: () => act({ type: "move-folder", folderId: folder.id, index: index + 1 }),
      },
    );
  }
  items.push({
    label: t("menu.folder.delete"),
    testid: "menu-delete-folder",
    glyph: Trash2,
    danger: true,
    // Its workspaces go back to the rail; Undo on the toast puts the folder back around them.
    run: () => void deleteWithUndo({ type: "delete-folder", folderId: folder.id }, t("menu.folder.deleted")),
  });
  return items;
}
