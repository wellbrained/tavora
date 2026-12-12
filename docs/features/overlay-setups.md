# Overlay setups (steps 1 to 3 built)

Decided with the owner on 2026-10-27. Replaces the separate Overlay layout window (see [overlay-layout.md](overlay-layout.md) for how the page works now); the per-game overrides are gone since step 1. It uses the names from the [Game → Workspace rename](workspace-rename.md), which is done.

## Setups

An overlay setup is a saved overlay layout: which items show, where, and how each one is set (mode, opacity, hotkey).

| Setup | Exists | Shows when |
|---|---|---|
| Everywhere | always | always, over any app, except while Tavora's own window is in front |
| Outside games | always | no game is in front (the desktop and other apps), except while Tavora's own window is in front |
| All games | always | a game is in front that has no setup of its own |
| One per game workspace | added by the user | that game is in front |

- On screen: Everywhere, plus either the game's own setup or All games, or with no game Outside games. Game setups stand alone; they never stack with All games, and Outside games never shows with either.
- **Outside games** (2026-12-12, decided with the owner; the other idea, a "Hide in games" switch per item, was dropped). It is for what should show on the desktop and in other apps but not in a game, such as a clock. It takes the place a game's setup has next to Everywhere, so an item in both shows once, as Outside games has it. Like Everywhere it sits on the main screen, takes personal items only, can't be deleted and has a picture of its own to choose.
  - **A game in front** is the same test All games uses: the program belongs to a library game, with or without a setup of its own. A game that runs while another app is in front doesn't hide it, unless the alt-tab setting keeps the game's items on its window ("Stay on the game") and the game has something to show (its own setup, or All games): then they hold the place and Outside games stays hidden too, keys included. A game with nothing to show holds nothing, so alt-tabbing out of it shows Outside games at once. What counts is that the game has items, not that they show right now: switched-off items still hold the place.
  - **Resting.** The panels behind its items run while it can show: while no game is in front and none has its items stay over its window (a game running in the background doesn't stop them; Tavora's own window in front doesn't either, as for Everywhere). While one does, they rest like those of any setup that can't show. A panel also in Everywhere keeps running.
  - **Saved as** one more entry in the `setups` list of `game-overlays.json` (id `$outside`), file version unchanged (5), written only while it holds an item: a user who doesn't use it gets the same file as before (`saved-pins.test.ts`), and a file without it loads with an empty one. A Tavora from before it reads the entry as a game setup whose workspace doesn't exist and writes it back with the rest, so nothing is lost; its Overlay page lists it by the raw id (`$outside`), where it can even be deleted (with Undo), and never shows it. The cloud copy carries the file as it is.
- A game setup is added from its workspace (not from the Overlay page): "Add overlay" / "Overlay hinzufügen" in the workspace's menu on the rail, or the button joined to Start / Stop in the workspace header. Both add it and open the Overlay page on it; once the game has one they read "Edit overlay" / "Overlay bearbeiten" and only open it. It is deleted with the trash button next to the setup dropdown on the Overlay page, at once, with Undo (see below). Everywhere and All games can't be deleted. Removing a workspace removes its setup (for good).
- A game setup has no name of its own: it is called after its workspace, so it is renamed by renaming the workspace.
- Up to 8 items per setup.
- Per-game overrides of general positions ("Customize for this game", "Follow All games") go away.
- Nested setups (a "Basic" setup inside a game setup) are dropped for now and kept only as a loose idea.

## Items and sources

An item is an existing panel from some workspace, or a module overlay (`overlay.showOverGame`). It is the same panel as in its workspace, never a copy; closing the panel in its workspace removes it from every setup. One panel can be in several setups, with its own position and settings in each.

- Panels from a personal workspace can go into any setup.
- Panels from a game workspace (game modules and general modules such as Notes alike) can only go into that game's setup.
- Module overlays land in their game's setup (created if missing), or in All games when they come from a personal workspace. Personal items can move between Everywhere and All games.

## Overlay page

A page in the main window that works like a workspace (opened by the Overlay button at the foot of the rail, which stays lit there, or on one game's setup from its workspace); the separate Overlay layout window goes away. The layout is fixed: the canvas and the sidebar, which sits on the left or the right as set in Settings > Overlays.

- First in the toolbar above the canvas (not in the header): the setup dropdown. In its list (Everywhere, Outside games, All games, then the games), the first three say what they are for under their name; a game says it in a tooltip. It opens on the running game's setup, else All games while a game runs, else Everywhere.
- Canvas: every setup can have a picture under the grid. Game setups can Take picture from the running game; every setup can Choose picture (the main way for Everywhere and All games, which have no one window to take) and Remove picture. With none, a quiet line under the canvas says how to add one. The picture is letterboxed, never stretched.
- Preview as, next to Grid: the canvas shows the game's window or the main screen (with its ratio), 16:9, 16:10, 21:9, 32:9, or any connected monitor's shape. It is a preview only: positions are saved anchored to edges, so the choice never changes them. A drop in another shape is saved through the anchored rectangle. The choice is kept per setup until Tavora closes.
- Sidebar: Sources, with search, its whole height. "In this overlay" on top, then everything that can be added, one section per workspace (see Sources list under Details).
- What is set for a frame is in its menu (a right-click on the canvas, or the ··· on its row under "In this overlay"): after Settings, Show (Always on / On a key, each with a line saying what it does, and for one frame on a key its Key), Opacity, then Copy to and Move to. Show and Opacity say the current value, or Mixed for several frames that differ. Reset position, Reset size and Remove are on the frame's toolbar too. There is no Settings box any more (2026-12-10).

## Header

The header is the workspace's own header on the Overlay page too, with every button in the same place (the ones for a workspace, Layouts and Add module, are dimmed there). A button in it, next to Layouts, in up to two parts:

- **Start / Stop** (text and icon) starts and stops overlays. Overlays are stopped whenever Tavora starts; the user starts them. There is no Pause state. Its text is "Start overlays" or "Stop overlays". Start is green and Stop is red; the tooltip says what a click does, whether something shows or the overlays wait for a game, and shows the start or stop key once one is set.
- **This game's overlay** (an icon, joined on the right, in a game workspace only) opens the Overlay page on that game's setup, adding it first when there is none.

The button is hidden while overlays are off in Settings. Main sends a new live state to the renderer for it; today's `GameOverlaysView` has none.

## Settings and runtime

- Settings > Overlays keeps only the on/off switch and the global options (Keep overlays on the game when you alt-tab, the layer key, the key that starts and stops overlays).
- The layer key works whenever something shows, including Everywhere over the desktop; Esc closes it. The layer opens in Use (panels ready to click and type in, no frames); its card at the top switches to Arrange to move and resize ([overlay-layout.md](overlay-layout.md#panels-in-the-in-game-layer)).
- "Start or stop overlays" is a second key, none by default. It does what the header button does, from anywhere, in game too, so it is taken whenever overlays are on in Settings, stopped or not (`$start-stop` in `hotkeys.json`; an older Tavora keeps the entry and never takes the key).
- Under the Overlay page's canvas a quiet line shows the layer key with Change, or Set key while there is none: the same setting as in Settings.
- Everywhere showing outside games is a new reach for module pages: the [security model](../../apps/docs/guide/security.md) is updated in the same pull request.

## Moving today's data

- General items (from personal workspaces) go to All games.
- A game's own items go to a new setup for that game.
- Customized per-game positions of general items are lost; the patch note says so.
- Nothing starts showing in a new place after the update.

Built in step 1 (decided with the owner on 2026-10-27 while building): each new game setup also gets copies of the general items at their All games place, up to 8 with the game's own items first, so nothing stops showing over a game that had both. Only the customized per-game places are lost.

## How step 1 is built

`game-overlays.json` version 5 holds `setups` (`$everywhere`, `$all`, and one per game workspace id, in `game-overlays.ts`). Choices made while building, not covered above:

- **The move.** A file of version 4 or older is read with its old limits, moved in memory and written at start. The old file is first copied to `backups/before-overlay-setups/`; if that copy fails, the store goes read-only for the session and never writes over the old file. Until the first write, a restart redoes the same move from the same file. Older Tavora versions can't read version 5 and set the file aside.
- **Hotkeys stay per item.** One toggle key per overlay or panel, working in every setup it is in; `hotkeys.json` is unchanged.
- **One window per item.** An item in Everywhere and in the game-side setup on screen shows once, as the game-side setup has it.
- **Everywhere sits on the main screen**, in units of its height, like game-side items on the game window; so does Outside games.
- **Tavora in front** means one of Tavora's own windows (not an overlay or the veil) has the focus.
- **A new game setup starts with copies of All games' items**, leaving one slot for the item that made it, so the game shows what it showed before. A setup made by a failed show is removed again. An empty game setup is kept until its workspace or Delete overlay removes it.
- **Where things land.** `overlay.showOverGame` and Show in game land in the item's game setup or All games (`landingSetup`); "exists" when the item is in any setup already. Putting personal items into Everywhere comes with the Overlay page (step 2).
## How step 2 is built

The Overlay page is `renderer/pages/OverlayPage.vue`, shown by a third screen (`Screen = "overlay"`) in the main window, opened by the `open-overlay-page` action. Choices made while building, not covered above:

- **No window of its own.** The live pages and the layer sit as native views over the page's canvas area (`main/overlay-canvas.ts`, the old window's code without the window); leaving the page (a workspace on the rail, Home, or the lit Overlay button) takes them away. The state stays `overlay-layout.ts`; the saved window place is gone from `game-overlays.json` (an older file's is ignored).
- **Opens on** the setup asked for, else the running game's own, else All games while a game runs, else Everywhere. The dropdown always lists Everywhere and All games, then the games with a setup. Add overlay is on the workspace (rail menu and header); Delete overlay is next to the dropdown.
- **Sources list.** On top, "In this overlay · n of 8": what the setup holds, in the order it was added, each with a ··· (the frame's menu, the canvas's without its toolbar rows; frames hidden on the canvas are reached this way), an eye (hide on the canvas only) and a line saying where it is from. A right-click on the row, the menu key and Shift+F10 open the menu too, next to the row and toward the canvas (its submenus too, so they never cover the list), for the selection when the row is in it, else for that frame, which is selected first; closing it gives the focus back to what opened it. Then everything from every workspace that can go into the setup, one section per workspace, in a steady order:
  - A panel added as a whole is one row.
  - What a panel lists itself (`overlay.setSources`) folds under its module's name; tree lines tie each thing to its module, ending at the last. A panel's name is shown only where two panels of the module list things in that workspace, to tell them apart. A linked group has a link icon with a tooltip. There is at most one indent.
  - A module is open when something of it is in the overlay shown, and doesn't close by itself while the page is up. One you opened or closed stays that way, per overlay and over a restart (`source-folds.ts`).
  - A row that is in the setup shows a check instead of the +; a click selects it. A click on any other adds it, and the rows don't move under the pointer.
  - The line "Workspace › Module" ("StarCraft II › SC2 Companion") adds the panel only in that same case ("Personal › Clock & Counter: Deaths"). Only "In this overlay" and search results have it; under a workspace heading it isn't needed.
  - A search lists its matches from all workspaces in one list, with the line; it matches names, panels, modules, workspaces and "Linked group". "In this overlay" is filtered too.
  - Panels that can't be added (only for their game, can't show over a game, no room left) are not listed; a search for one says why in one line.
- **Move to** is a submenu of the frame's menu (one frame only) listing the other setups the item's workspace may be in, in the picker's order (an item of a personal workspace: all of them, Outside games included; a game's own: none). The item goes with its place and settings; if the other setup has it already, that one stays and this one is dropped.
- **Hotkey dialog** is the main window's one now (the old window asked for its own).
- Leaving goes to the last workspace, else Home.
- **Rail menu** of a game workspace: Add overlay or Edit overlay, one entry (hidden while overlays are off in Settings); both end on the Overlay page. Deleting the setup there closes its windows at once.
- **Header** of a game workspace: an icon button joined to Start / Stop does the same as that entry. On the Overlay page it stays where it was, dimmed (for the workspace shown last), so the header never moves.
- **Delete with Undo** (2026-11-02, the owner's rule "what people can add, they can edit and delete"). Deleting a game's setup (the Overlay page, host action `remove-game-setup`) is saved at once and answers with an `undo-delete` token (the host's undo shelf); the toast "Overlay for X deleted" offers Undo for the usual few seconds. Undo puts the setup back in its place in the dropdown with every frame, its place and settings, and the toggle keys that went with them (`GameOverlays.takeSetup`). It can't come back (the toast then says so) when its workspace is gone or none of its frames can be shown again; a frame whose panel closed, whose module is gone or that no longer fits stays out. If the game got a setup again meanwhile (a game workspace's overlay or panel lands in its own setup, Copy to makes one), Undo merges the deleted frames into it: the ones the new setup has too go back to how they were, the others are added up to the limit, and what the new setup got on its own stays. Undo works once. The setup's picture is not deleted. While the setup is gone the game shows All games, as for a game without one. A page open on the deleted setup falls back to All games, and Undo shows it again (when the page is still on All games). The page's Ctrl+Z is its own history of the setup shown: it never takes the delete back, and the toast's Undo never touches that history, so nothing is undone twice. The page drops the undo steps it kept for a deleted setup, and no step of the page can make a deleted game's setup again.

## Steps

0. [Game → Workspace rename](workspace-rename.md) (done).
1. Setups in the data, the which-setup-shows rule, the source rules, the limit, showing outside games, the data move, the security page (done).
2. The Overlay page; Add overlay / Remove overlay on the workspace (done).
3. The header button and the live state; Settings trimmed (done, built before step 1 and 2).

Each step adds a patch note; the last one raises the minor version once the owner calls the feature complete.
