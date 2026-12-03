import { Menu, Tray, type MenuItemConstructorOptions } from "electron";

/**
 * Tavora's icon in the tray (Settings > General, "When you close the window"). A click opens the window; the menu
 * opens it, switches to the game running now, checks for updates or quits. The menu is built when it opens, so it
 * always names the game running then and speaks the language set then.
 */

export interface TrayLabels {
  tooltip: string;
  open: string;
  switchTo: (game: string) => string;
  checkUpdates: string;
  quit: string;
}

export interface TrayActions {
  open(): void;
  /** The game of the library running now, if any. */
  runningGame(): { id: string; name: string } | null;
  switchTo(workspaceId: string): void;
  /** Null in a run from source, which has no updates to look for. */
  checkUpdates: (() => void) | null;
  quit(): void;
}

/** The menu's entries, top to bottom. */
export function trayMenu(labels: TrayLabels, actions: TrayActions): MenuItemConstructorOptions[] {
  const game = actions.runningGame();
  const items: MenuItemConstructorOptions[] = [{ label: labels.open, click: () => actions.open() }];
  if (game) items.push({ label: labels.switchTo(game.name), click: () => actions.switchTo(game.id) });
  const update = actions.checkUpdates;
  if (update) items.push({ type: "separator" }, { label: labels.checkUpdates, click: () => update() });
  items.push({ type: "separator" }, { label: labels.quit, click: () => actions.quit() });
  return items;
}

export class AppTray {
  private readonly tray: Tray;

  constructor(icon: string, labels: () => TrayLabels, actions: TrayActions) {
    this.tray = new Tray(icon);
    this.tray.setToolTip(labels().tooltip);
    this.tray.on("click", () => actions.open());
    this.tray.on("right-click", () => this.tray.popUpContextMenu(Menu.buildFromTemplate(trayMenu(labels(), actions))));
  }

  dispose(): void {
    if (!this.tray.isDestroyed()) this.tray.destroy();
  }
}
