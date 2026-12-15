## 0.5.8

A module's own hotkey can open its panel over the game. `tavora.panel.toggleOverGame()` opens Tavora's in-game layer with just one panel of the module over the game, taking the keyboard so the user can type at once, or closes the layer when it is open (the game gets its keyboard back). It comes with the next Tavora (`PANEL_TOGGLE_OVER_GAME_TAVORA` in `protocol.ts`, 1.0.94; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- Only right after a press of one of the module's own hotkeys (`hotkeys.onPress`), one press for one call; a click doesn't allow it. PERMISSION_DENIED otherwise.
- The panel is one the user put over the game (Show in game, or the Overlay page) in a setup on screen now: the one asking when it is, else the module's panel from the same workspace used last. Nothing is added to a setup: with none, Tavora tells the user (over a game) where to add it and answers `unavailable`, as it does over a game that owns the screen. `off` while overlays are off in Settings or stopped.
- The layer then shows only that panel (overlays stay as always) and opens in Use; Esc, the layer key or the module's key again close it. The panel hears `panel.onOverGameChange` as with the layer key.
- On an older Tavora it throws UNKNOWN_METHOD: check `sdk.supports("panel.toggleOverGame")`.
- `@tavora/sdk/testing`: the memory host takes the call (a gesture when gestures are enforced) and moves the panel over the game or back (`host.panelOverGame`).

## 0.5.7

Picture-sheet cells in the shared tooltip. A tooltip's `image` can be one cell of a picture sheet instead of a path: `{ sheet, x, y, width, height }` (`TooltipSheetCell`), so a module with many small pictures (gems, items) ships a few sheets instead of a file each. It comes with the next Tavora (`TOOLTIP_SHEET_TAVORA` in `protocol.ts`, 1.0.83; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `sheet` follows the rules of a plain `image` path: a `dist/` PNG, JPEG, WebP or GIF up to 512 KB, read only from the module's own bundle. A wrong path refuses the tooltip, as before.
- `x`, `y`, `width` and `height` are whole pixels of the sheet: `x` and `y` 0 to 4,095, `width` and `height` 1 to 1,024, and the sheet at most 4,096 pixels each way, as its header says (`TOOLTIP_SHEET_LIMITS`; the whole sheet is decoded to cut a cell out). Other numbers, a larger sheet or a cell past the sheet's edge show the card without a picture; they never refuse it. Cells needn't be square.
- Tavora shows the cell as a picture of its own, `width` × `height`, in the rich, card and unit layouts, scaled by the same rules as any picture.
- Check `sdk.supports("ui.tooltip.sheet")`. On an older Tavora the SDK leaves a cell out (the card shows without a picture; tags over it become badges), since that Tavora would refuse the whole tooltip.
- `tooltipSheetCell(image)` and `cellFits(cell, width, height)` are the checks Tavora, the UI kit and `@tavora/sdk/testing` use.

## 0.5.6

Overlay pictures: a panel can hand pictures to Tavora for its module's overlay pages, full size and animated, such as a chat's emotes and badges (`sdk.overlay.pictures`). Tavora keeps them in memory and serves them next to the overlay page, so the page still reaches no network and its policy (`img-src 'self' data:`) stays. It comes with the next Tavora (`OVERLAY_PICTURES_TAVORA` in `protocol.ts`, 1.0.68; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `overlay.pictures.put(picture)` takes a `Blob`, `ArrayBuffer` or `Uint8Array` and answers with `{ id, width, height }` (`OverlayPictureInfo`). Tavora reads the kind from the bytes: PNG (APNG too), GIF, WebP (animated too), JPEG or AVIF (still; an animated AVIF is refused), nothing else (no SVG), at most `LIMITS.maxOverlayPictureBytes` (1 MB) and `LIMITS.maxOverlayPictureSide` (1024) pixels each way, read from the file's header. It plays as it is; Tavora doesn't re-encode. The id comes from the bytes, so the same picture gives the same id and is kept once. INVALID_PARAMS for another kind of file or a larger picture, QUOTA_EXCEEDED past 1 MB, or past 32 MB or 600 pictures handed over in a minute or 4 at once per module (`LIMITS.maxOverlayPictureBytesPerMinute`, `LIMITS.maxOverlayPictureUploadsPerMinute`, `LIMITS.maxOverlayPictureUploads`; each counts as at least 4 KB, refused ones too): try again later.
- On the wire the bytes go to the panel's own address, `POST /_overlay-pictures/` (`OVERLAY_PICTURES_PATH`), like `blobs.put`. `overlay.pictures.delete(id)` and `overlay.pictures.clear()` are the bridge calls `overlay.deletePicture` and `overlay.clearPictures`. Needs no click and no permission, and works from any panel of the module in the workspace, also one over the game or running with its game.
- The overlay page shows one with `overlayPicture(id)` (next to `watchOverlay`), the relative address `_pictures/<id>` (`OVERLAY_PICTURE_PATH`; it works from any folder of the page): over the game, in a live view, on the Overlay page (samples too), in the preview window and in OBS. Only the overlay pages of the same module (publisher and id) in the same workspace get them.
- Memory only: gone when Tavora quits, the module is removed or replaced by another publisher's, the workspace is deleted, or on `clear()`. Not when panels close. When the module's pictures in a workspace (`LIMITS.maxOverlayPictures`, 500, and `LIMITS.maxOverlayPicturesBytes`, 32 MB) or all modules' (`LIMITS.maxOverlayPicturesTotalBytes`, 128 MB; the module's own go first there) are full, the one used longest ago (handed over again or shown) goes without an error; the page gets 404 for it and shows its fallback.
- On an older Tavora `put` fails with UNKNOWN_METHOD without sending anything: check `sdk.supports("overlay.pictures")` and keep small pictures inside the state there. `pictureHeader` (in `protocol.ts`) is the check Tavora and `@tavora/sdk/testing` use.
- `@tavora/sdk/testing`: the memory host keeps the pictures (`host.overlayPictures`, the one used longest ago first) with the same checks, ids and drops per module and workspace; the limits per minute, at once and for all modules together are not counted there.

## 0.5.5

Samples for overlay sources. An `overlay.setSources` entry can carry a `sample`: a state in the shape the module publishes for its key. While nothing is published, the frame on the Overlay page draws the overlay page with it, marked as a sample, so the user sees the frame's size and look while arranging it outside a game. It comes with the next Tavora (`SOURCE_SAMPLE_TAVORA` in `protocol.ts`, 1.0.54; the number is given when it merges). An older Tavora drops the key without an error, so `MIN_TAVORA` stays (Tavora 0.21.43).

- The page gets the sample through `watchOverlay` like any state; it needs no code of its own. A published state takes its place at once, and the sample comes back when the state goes back to `null`.
- Never over the game (also not in the game layer's Arrange mode), in OBS or in the preview window.
- Plain JSON, at most `LIMITS.maxOverlayStateBytes` (16 KB) each and the new `LIMITS.maxOverlaySamplesBytes` (64 KB) for one list; QUOTA_EXCEEDED past either, INVALID_PARAMS for anything but plain JSON. `null` is no sample.
- Check `sdk.supports("overlay.setSources.sample")`. `isPlainJson` (in `protocol.ts`) is the check Tavora and `@tavora/sdk/testing` use.
- `@tavora/sdk/testing`: `host.sources` keeps the sample, checked as Tavora does.

## 0.5.4

When the service ends a sign-in by itself (the user took the app's access back there, or it ran out), the next Tavora (`ENDED_FORGETS_TAVORA` in `protocol.ts`, 1.0.52; the number is given when it merges) leaves the module a forget request, as a sign-out does, and the account turns `sign-in-again`. Twitch's Developer Services Agreement asks apps to delete a user's data when they take its access back, and Tavora can't tell that from a sign-in that ran out. Nothing on the wire changes, so `MIN_TAVORA` stays (Tavora 0.21.43).

- Only when the service says the user's grant is gone (Twitch: "Invalid refresh token"). Any other refusal, such as one about the client id, ends the sign-in and leaves the data until the user signs out.
- On an older Tavora the data stays until the user signs out or in as someone else: a module that must delete then does so itself when its account turns `sign-in-again`.

## 0.5.3

A burst of `network.fetch` calls waits its turn instead of failing. Tavora runs 6 of a panel's calls at once and refuses a seventh with BAD_REQUEST; the SDK now holds the ones over that back on the module's side, so it works on every Tavora and `MIN_TAVORA` stays (Tavora 0.21.43). Tavora's limit and checks stay as they were.

- Calls over `LIMITS.maxNetworkInFlight` (6) wait in the order made and go as slots free up. At most `LIMITS.maxNetworkWaiting` (64) wait, each at most `LIMITS.networkWaitMs` (30 seconds) from the call; past that it fails with the new SDK code `NETWORK_BUSY` and nothing is sent. Space such bursts out.
- A call Tavora still refuses for its limit (requests of the page before a reload still run there) is sent again every 250 ms while it may wait.
- `network.fetch(url, { signal })` takes an `AbortSignal` (`NetworkFetchInit`): a call still waiting leaves the queue unsent, a sent one rejects at once with the signal's reason (its answer is dropped, but it may still reach the server). An aborted signal sends nothing. The signal is never sent to Tavora.
- `@tavora/sdk/testing`: `network.fetch` goes through the same queue.

## 0.5.2

Forget requests per workspace. A module's documents, files, settings and browser storage belong to a workspace, so from the next Tavora (`FORGET_PER_WORKSPACE_TAVORA` in `protocol.ts`, 1.0.48; the number is given when it merges) a forget request waits for each workspace that held the module's data when the user signed out. Nothing on the wire changes, so `MIN_TAVORA` stays (Tavora 0.21.43).

- `accounts.onForget(fn)` hears a request in the panels of those workspaces only, the replay included; a workspace made after the sign-out never gets it.
- `accounts.forgotten(id)` confirms it for the calling panel's workspace. The request goes, and Settings stops showing it as waiting, once every one of those workspaces confirmed, was deleted or holds none of the module's data any more. With no workspace holding any, the first confirm closes it, as before.
- Delete what the module shares across workspaces (`storage.app`, `blobs.app`) on every request too: after the first there is nothing left.

## 0.5.1

Live connections: a module can hold a WebSocket to its account's service, such as Twitch EventSub, through Tavora (`sdk.live`). It comes with the next Tavora (`LIVE_TAVORA` in `protocol.ts`, 1.0.47; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `live.open(account, url, { key })` opens a connection for one of the manifest's `accounts` while the user is signed in to it: `wss` to one of its service's live hosts only (Twitch: `eventsub.wss.twitch.tv`), on the standard port, with no user name, password or `#` in the address, and to public addresses only (PERMISSION_DENIED otherwise). The sign-in never goes on it: subscribe with `network.fetch(url, { account })` and the session id. Needs no click or permission, and works over the game.
- Every panel of the module that opens the same account and `key` (1 to 64 letters, digits, - and _), in any workspace, shares one connection and hears every message. At most the service's number per account (Twitch: 3); one more is QUOTA_EXCEEDED.
- The `LiveConnection` it gives: `send(text)`, `onMessage(fn)`, `onClose(fn)`, `reconnect(url)` and `close()`. Messages are text, at most 1 MB each (`LIMITS.maxLiveMessageBytes`; a larger one coming in closes the connection with `limit`, a larger one going out is QUOTA_EXCEEDED). At most 100 a second are passed on (`LIMITS.maxLiveMessagesPerSecond`); the rest are dropped, and the next message's `info.dropped` (or the close's) says how many. Messages that came before the first `onMessage`, such as Twitch's welcome, go to it first.
- Tavora closes a connection 30 seconds after the last panel stopped listening (`close()`, or the panel closed or reloaded; `LIMITS.liveLingerMs`), and at once when the user signs out, the service ends the sign-in or the module is removed. `onClose(reason)` says why: `offline`, `server`, `limit` or `signed-out`. Tavora never opens it again by itself.
- `reconnect(url)` moves the connection, for every panel that shares it, to another address on the same rules: Twitch's `session_reconnect` URL. It still counts once against the limit, and the old one goes when the service closes it.
- On the wire: `live.open`, `live.send`, `live.reconnect`, `live.close`, and the `live.message` (`LiveMessage`) and `live.closed` events. On an older Tavora `live.open` fails with UNKNOWN_METHOD without asking; check `sdk.supports("live.open")`.
- `@tavora/sdk/testing`: `live.open` checks as Tavora does (the account, the address, `liveHosts` and `liveLimit` on a `TestAccount`), and `host.liveConnections` lists the connections, pushes messages into them (`push`) and closes them with a reason (`close`). Signing out closes the account's connections with `signed-out`.

## 0.5.0

Connected accounts: a module can use an account of the user's at an outside service, such as Twitch, or an API key, named in the manifest's `accounts` (module-schema). The user signs in in Tavora's own dialog and Tavora keeps the sign-in; the module never gets a token or a key. It comes with the next Tavora (`ACCOUNTS_TAVORA` in `protocol.ts`, 1.0.46; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `accounts.list()` gives the module's accounts in the manifest's order (`Account`: `id`, `service`, `kind`, `status`, `name` and `userId` once signed in, `scopes`, and `can`, what it may do in Tavora's words and the user's language). Needs no click.
- `accounts.signIn(id, { scopes? })` opens Tavora's sign-in dialog, asking for `scopes` (each one the manifest lists, INVALID_PARAMS otherwise; none asks for all). It answers with the account once signed in, or `null` when the user cancelled. `accounts.signOut(id)` signs out after Tavora asked the user, saying what the module deletes (the manifest's `keeps`), and answers whether it did. Both only right after a click or key press in the panel.
- `accounts.onChange(fn)` hears the whole list when an account changed (`accounts.changed`). `accounts.onForget(fn)` hears forget requests (`AccountForgetRequest`: `id`, `account`, `userId`, `at`): the user signed out, so the module deletes what it kept for `userId` and calls `accounts.forgotten(id)`. The requests still open when it starts listening come first, also those from while no panel was open or the module was removed; each comes once per listener.
- `network.fetch(url, { account })` sends a request with the account's sign-in, only to an API host of its service that is also in `permissions.network`. Tavora sets `Authorization` (and Twitch's `Client-Id`, or where an API key goes), so a request that sets them is refused. No redirect is followed, a token is refreshed 5 minutes before it runs out and once after a 401, and the sign-in shows up as `[hidden]` wherever it would be in the answer. PERMISSION_DENIED while the user isn't signed in.
- On an older Tavora every `accounts` call fails with UNKNOWN_METHOD, `onForget` replays nothing, and `network.fetch` with `account` fails with UNKNOWN_METHOD without sending anything; check `sdk.supports("accounts.list")`.
- `@tavora/sdk/testing`: the `accounts` option sets up accounts (`TestAccount`), `host.accounts` changes them (`set`, `signOut`), pushes forget requests (`forget`) and answers `network.fetch` with an account (`answerFetch`). Calls check the manifest and the click as Tavora does.

## 0.4.23

A panel can say it has drawn what it shows first, so Tavora shows it sooner. It comes with the next Tavora (`PANEL_READY_TAVORA` in `protocol.ts`, 1.0.35; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `panel.ready()`: Tavora keeps a new page hidden until it has filled in. Without this call it waits until the page's calls have been quiet for 150 ms; after it, the panel shows as soon as the calls the page made are answered. Call it once, when what the panel shows first is in the page (after Vue's `nextTick` for data that just came); too early shows it half-filled. Only the first call after the page loads counts. Needs no click or permission. On an older Tavora it does nothing.
- `@tavora/sdk/testing`: `panel.ready()` sets the panel's `ready`.

## 0.4.22

A module can ask whether one of its games runs. It comes with the next Tavora (`GAME_RUNNING_TAVORA` in `protocol.ts`, 1.0.15; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `game.running(game)`: `true` while `game`, an id of the manifest's `games`, runs, as Tavora sees it (the same as for panels that run with their game). Any other id, every id for a module made for any game, and a game the user added by name (`local-…`) is PERMISSION_DENIED. Ask it when the page starts. Yes or no only: nothing about the game's process, window or memory. Needs no permission. On an older Tavora it fails with UNKNOWN_METHOD; check `sdk.supports("game.running")`.
- `game.onChange(fn)` hears the `game.changed` event (`GameChange`: `{ game, running }`) when one of the manifest's games starts or stops, in every panel of the module.
- `@tavora/sdk/testing`: `game.running` answers `false` unless scripted with `host.answer`, and refuses an id outside the new `games` option, as Tavora does; `host.emit("game.changed", …)` plays a change.

## 0.4.21

A module can have Tavora save whole files into its folders: `save` in a folder entry of `permissions.folders` (module-schema 0.2.11) and `folders.save`. It comes with the next Tavora (`FOLDER_SAVE_TAVORA` in `protocol.ts`, 1.0.13; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43). Every save asks the user: there is no standing right to write.

- `folders.save(folder, files, { title? })` saves files where the folder's `save` patterns allow. Each file is `{ path, text | bytes, ifModified, label? }` (`FolderSaveInput`): `ifModified` is the `modifiedAt` `folders.list` gave for the file it replaces, or `null` for a new one. Tavora shows the user every file, new or replaced, with what changes in it (worked out by Tavora, values of secret-looking settings hidden), and saves only after their yes, keeping the files it replaces so the user can undo the save in Tavora. It resolves with each file saved (`FolderSaved`: its path and whether it replaced one), or `null` when the user said no. Call it from a click or key press.
- Nothing is saved unless every file can be: a file that changed since it was read, or a new one that is there by now, fails the whole save with CONFLICT, and `TavoraError.paths` lists them (`ErrorPayload.paths`). A folder a pattern's `*` stands for must be there already. At most `MAX_SAVE_FILES` (100) files, `MAX_SAVE_FILE_BYTES` (50 MB) each, `MAX_SAVE_BYTES` (200 MB) in all; `label` up to `MAX_SAVE_LABEL` (60) characters, `title` up to `MAX_SAVE_TITLE` (80).
- On the wire it is two steps, which the SDK does for you: `folders.saveStart` lists the files and takes the click, then the page sends their bytes to `FOLDER_SAVE_PATH`. On an older Tavora `folders.save` fails with UNKNOWN_METHOD without asking; check `sdk.supports("folders.save")`.
- `@tavora/sdk/testing`: `folders.save` is scripted with `host.answer`; unscripted it answers `null`, as if the user said no.

## 0.4.20

A module can read a game's install folder (`Game/<game>` in `permissions.folders`, module-schema 0.2.10), and big files in it in parts. Both come with the next Tavora (`FOLDER_GAME_TAVORA` in `protocol.ts`, 1.0.12; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43). Tavora only ever reads files on the drive, never a running game.

- `folders.readRange(folder, path, { offset, length, ifModified? })` reads `length` bytes from `offset` of a file the module may read, of any size, fewer at its end (`FolderRange`). At most 16 MB per call (`MAX_FOLDER_RANGE_BYTES`, QUOTA_EXCEEDED past it); an offset past the end is INVALID_PARAMS. Pass the file's `modifiedAt` from `folders.list` as `ifModified`: when the file changed since, or while it was read (the game updated), the call fails with CONFLICT, so list again. `folders.read` and `folders.readRange` together read at most 1 GB a minute per module (`FOLDER_READ_BUDGET_BYTES` per `FOLDER_READ_WINDOW_MS`; QUOTA_EXCEEDED, try again in a minute). It goes over the same address as `folders.read` (`FOLDER_READ_PATH`). On an older Tavora it fails with UNKNOWN_METHOD without asking; check `sdk.supports("folders.readRange")`.
- `sdk.supports("folders.game")` tells whether the Tavora takes a game's install folder in the manifest. Every `folders` call works for it, with only the paths of its `files`. The user confirms the folder Tavora found, or chooses it, when allowing it; until then `folders.state` says `missing`, and `folders.choose` asks for it.
- `@tavora/sdk/testing`: `folders.readRange` is scripted with `host.answer`, as `folders.read` is.
- `sdk.supports(name)` answers `false` for a name this SDK doesn't know (a newer SDK's call, a typo), where it threw before.

## 0.4.19

Tavora can organize files for a module: rename them and move them into folders, in a folder of `permissions.organize`. There is no undo. It comes with Tavora 1.0.10 and newer, so `MIN_TAVORA` stays (Tavora 0.21.43). A module that uses it sets `minTavora` newer than 1.0.9 (module-schema 0.2.9) or checks `sdk.supports("organize.run")`.

- `sdk.organize`: `state(folder)`, `run(folder, files)`, `runNew(folder, files)`, `setAutomatic(folder, on, example?)` and `onChange(fn)`. Tavora does the renaming and moving; the module only says the new `name` and `folders` of each file (`OrganizeFile`, up to `MAX_ORGANIZE_FILES`, 2,000, per call) and never gets a path on the PC. Tavora never replaces a file (a taken name gets a number, `name (2)`) and keeps which files it organized, so Automatic never takes one again.
- The grant is its own, apart from `folders`: capability `organize` (`Capability` has it now) for `run`, `runNew` and `setAutomatic`. `state` needs none.
- `run` is for older files, or after a pattern change: after a click, Tavora's own dialog lists every old and new name and folder, and the answer is `null` when the user says no. `setAutomatic(folder, true)` opens Tavora's own question after a click (with `example`, one file as it would be organized), and answers whether Automatic is on now; it is off at first, and only the user's yes turns it on. `runNew` needs no click and works in a panel that runs with its game (`withGame`), but only while Automatic is on (`PERMISSION_DENIED` otherwise) and only for files that changed after it was turned on, each once.
- Types in `protocol.ts`: `OrganizeFile` (`path`, `name`, `folders`), `OrganizeResult` (`{ path, to }` or `{ path, skipped }`), `OrganizeSkip` (`missing`, `in-use`, `not-finished`, `not-allowed`, `bad-name`, `name-taken`, `unchanged`, `not-new`), and `OrganizeState` (`allowed`, `automatic`). The methods `organize.state`, `organize.run`, `organize.runNew` and `organize.setAutomatic` are in `METHOD_INFO` (since 1.0.10; the click column follows from it), and the event `organize.changed` (`null`, only with the capability) tells when files were organized, or Automatic changed, so ask `state` again.
- `@tavora/sdk/testing`: the memory host grants `organize` and answers the four calls without a script (`state` with `{ allowed: true, automatic: false }`, `run` with `null`, `runNew` with `[]`, `setAutomatic` with `false`); script them with `host.answer`. It does not move files.

## 0.4.18

A folder in `permissions.folders` can list exact file names and patterns with `*` (`files`), for game files without an extension, and can be a game's own folder in `AppData/Local` or `AppData/Roaming`, or its cloud saves in Steam (`Steam cloud/892970`). They come with the next Tavora (`FOLDER_FILES_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `folders.list` shows those files with `readable: true`, and `folders.read`, `folders.watch` and `folders.showInFolder` take them like files of a `read` extension. When something with one of these names goes, `folders.watch` asks for a new listing (`rescan`), as it may have been a folder. No call changed.
- Nothing in a folder that starts with a dot (`.git`) is listed, read, shown or reported anymore, by extension or by name, nor is a file whose name starts with a dot or often holds a secret (`credentials`, `id_rsa`...); `folders.read` and `folders.showInFolder` answer PERMISSION_DENIED.
- A `folders.watch` ends when the user chooses another folder or another one takes its place, so it never tells about the wrong one: watch again after `folders.choose`.
- A folder in `AppData/Local`, `AppData/Roaming` or `Steam cloud` is there once the user chose it in the folder dialog, which Allow opens; until then `folders.state` says `missing`. When the folder isn't there (or Steam isn't), Allow opens no dialog for that one; `folders.choose` asks for it later. A module never learns which Steam account it is.
- `sdk.supports("folders.files")` tells whether the Tavora takes `files`, `sdk.supports("folders.appdata")` (`FOLDER_APPDATA_TAVORA`) whether it takes those folders, `sdk.supports("folders.steamCloud")` (`FOLDER_STEAM_CLOUD_TAVORA`) whether it takes Steam's cloud saves. A manifest with any of them needs a `minTavora` newer than 1.0.0 (module-schema 0.2.8).
- `files.pickReadOnly` can start in one of the manifest's folders: `near: { folder, path? }` (`PickNearFolder`; `PickNear` is now it or `PickNearFile`). `folder` is a `path` of `permissions.folders`, exactly as there, and `path` names folders inside it (`"characters"`, up to 8 joined by `/`, no `..`, none starting with a dot). It only chooses where the picker starts, works without the folder being allowed, and grants nothing. A folder that isn't there gives the same answers; one the manifest doesn't list is BAD_REQUEST. It comes with a later Tavora (`PICK_IN_FOLDER_TAVORA` in `protocol.ts`): set `minTavora` to it or check `sdk.supports("files.pickInFolder")`. The SDK leaves `near` out for an older Tavora, which would refuse the call, and the memory host does the same.
- `protocol.ts`: `isPathInFolder` checks `near.path`. `isFolderName` is there now too, and `@tavora/module-schema` passes it on.

## 0.4.17

Formatting in the shared tooltip, drawn as the kit's panel parts, so a card looks the same in a panel and above the workspace. It comes with the next Tavora (`TOOLTIP_FORMATTING_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `TooltipEffectRun` (now also `TooltipTextRun`) takes `strong` and `italic` next to `accent`, in the effect, a paragraph and the footer.
- `TooltipContent.blocks` (`TooltipBlock`, up to 12): parts after the sections, a paragraph (`text` or `runs`, `tone: "muted"`, `size: "small"`, `box`; line breaks kept), a heading, a list (`items`, each with an optional `meta`) and tags (`tags`, each with an optional `#rrggbb` colour).
- `TooltipContent.footer`: a line across the card's bottom, a text or runs, up to 300 characters on one line.
- The shared check (`checkTooltip`) takes them with their limits, and refuses control characters (but a line break in a paragraph), zero-width marks and the marks that reorder text in blocks and the footer.
- An older Tavora refuses the new keys, and with them the whole tooltip, so the SDK leaves `strong` and `italic` out there and turns the blocks and the footer into sections of plain rows (within the 12 sections and 100 rows it takes). `sdk.supports("ui.tooltip.formatting")` tells which case you are in; the memory host does the same.

## 0.4.16

A switched-off menu item can say why. It comes with the next Tavora (`MENU_DISABLED_REASON_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `MenuEntry` items take `disabledReason` next to `disabled: true`: one line of up to 120 characters (`LIMITS.maxMenuReason`). Tavora keeps the item reachable with the pointer and the arrow keys, shows the reason in a tooltip beside it and to screen readers, and doesn't let it be picked. A reason on an item that is on, or with a line break or another control character, is `INVALID_PARAMS`.
- An older Tavora refuses the new key, and with it the whole menu, so the SDK shows the reason as the item's `hint` there when it has none (cut to 30 characters) and leaves it out otherwise. `sdk.supports("ui.showMenu.disabledReason")` tells which case you are in; the memory host does the same.

## 0.4.15

The memory host checks a few more things as Tavora does. `MIN_TAVORA` stays (Tavora 0.21.43).

- `protocol.ts`: `leaderboardSubmitProblem`, `leaderboardSubmitBody`, `leaderboardDeclaration`, `leaderboardResultFields` and `LEADERBOARD_SUBMIT_MAX_BYTES`: the body of `leaderboards.submit` depends on the board's kind, and at most 30 KB of it goes to the service. Tavora and the memory host use them.
- `@tavora/sdk/testing`: the `leaderboards` option can carry each board's `kind`, `daily`, `order` and `minGames`; `submit` then refuses results past 30 KB with INVALID_PARAMS, before the sign-in check. `files.exportJson(undefined)` answers INVALID_PARAMS instead of throwing. An empty picture or file, and a picture to copy or save past `LIMITS.maxClipboardImageBytes`, are refused.

## 0.4.14

Modules can copy text. `MIN_TAVORA` stays (Tavora 0.21.43).

- `clipboard.writeText(text)` puts plain text on the clipboard, like `writeImage` does a picture: only right after a click or key press, one copy per press, never empty and at most 1 MiB as UTF-8 (`LIMITS.maxClipboardTextBytes`). It needs no capability, and there is still no way to read the clipboard. Tavora 0.25.23 and newer: check `sdk.supports("clipboard.writeText")` or set `minTavora`. The browser's `navigator.clipboard` doesn't work in a panel, as Tavora gives panels no browser permissions.
- `protocol.ts`: `checkClipboardText`, used by Tavora's bridge and the memory host. `clipboard.writeText` is no longer in `RESERVED_METHODS`; `clipboard.readText` still is.
- `@tavora/sdk/testing`: the memory host answers `clipboard.writeText` with the same checks and press rule; `host.calls["clipboard.writeText"]` holds what was copied.

## 0.4.13

The memory host checks menus, tooltips, Discord pictures and leaderboards as Tavora does. `MIN_TAVORA` stays (Tavora 0.21.43).

- `protocol.ts`: Tavora's own checks for `ui.showMenu` (`checkMenu`), `ui.tooltip.*` (`checkTooltip`, `checkTooltipAnchor`, `checkTooltipId`, `checkTooltipSkin`), `discord.image` (`checkDiscordImage`) and `leaderboards.submit`, `top` and `mine` (`checkLeaderboardSubmit`, `checkLeaderboardTop`, `checkLeaderboardMine`), with `LEADERBOARD_PERIODS`, `TOOLTIP_SKIN_NAME`, `MAX_SKIN_SLICE` and `SKIN_COLOR_KEYS`. Tavora's bridge and the memory host both use them.
- `@tavora/sdk/testing`: the memory host refuses what Tavora refuses, scripted or not: a menu of more than 100 entries, a label over 80 or a hint over 30 characters, an unknown field or colour; a tooltip with an unknown `look`, a title over 200 characters or a picture outside `dist/`; a skin with a bad name or colour; an empty Discord picture address; `leaderboards.top` with a `limit` over 100 or an unknown period, `mine` with a `day` that isn't YYYY-MM-DD, and `submit` with no results.
- `@tavora/sdk/testing`: the `leaderboards` option takes the manifest's boards (`id` and `name`). Then `submit` and `top` refuse another board with `INVALID_PARAMS`, before the sign-in, and `leaderboards.mine()` lists every board with empty periods, signed out too, as Tavora does. Without it any valid board id passes and `mine` lists none, as before. `submit` now says signed out before offline, as Tavora does.

## 0.4.12

A newer module's data stays when an older copy saves. `MIN_TAVORA` stays (Tavora 0.21.43).

- `@tavora/sdk/store`: `openDocument` takes `toStored(data)`, which turns the panel's data into what is saved. With it, `parse` can keep aside entries a newer version of the module wrote (an item of a kind this one doesn't know) and `toStored` puts them back in their place, so a save here doesn't drop them.

## 0.4.11

The memory host checks params as Tavora does, and two fixes in the store and the file calls. `MIN_TAVORA` stays (Tavora 0.21.43).

- `files.read` reads files up to 50 MiB, as 0.3.3 said: it still refused anything over 32 MiB after reading it. An answer that isn't JSON (a Tavora without the address) now fails with a `TavoraError` too, not a `SyntaxError`. `MAX_READ_ONLY_FILE_BYTES` in `protocol.ts` is the limit; Tavora uses the same number.
- `@tavora/sdk/store`: `session.rename(id)` of the open item while another panel has deleted it rejects with `ItemNotFoundError`. Before, it saved a blank item under the new name and dropped `deletedCopy`, so the text was lost. Bring it back with `restoreDeleted()` first.
- `openResults`: `record` keeps a result whose `day` is `undefined`; before, Tavora refused the stored list (`INVALID_PARAMS`). The day is filled in from `at` when it is sent, as before.
- `protocol.ts`: Tavora's own param checks, `checkModuleKey`, `checkOverlaySources`, `checkHotkeyLabel`, `checkActionId`, `checkDialogTitle`, `checkBlobId`, `checkFileReference` and `checkPickReadOnly` (each answers a `ParamCheck`), and `isPanelTypeId` and `isActionId`. Tavora's bridge and the memory host both use them.
- `@tavora/sdk/testing`: the memory host refuses what Tavora refuses, so a module test can't pass with a call that fails in the app: overlay keys such as `"boss:1"` in every `overlay.*` call, a hotkey's action, target and label, `files.pickReadOnly` extensions such as `".ksd"`, ids for `blobs.delete` and the linked-file calls, overlay sources (a name of only spaces, `group`, `grows` and `size`), panel type ids, and a dialog title measured once it is trimmed. Refused calls leave a click unused, as in Tavora.
- `@tavora/sdk/testing`: the default capabilities include `folders` ("all of them", as the option says). `onRequest` names capabilities the manifest asks for on request: `overlay.copyLink` then asks the user, and `consent: "deny"` makes it answer `"denied"`. Without the grant, `overlay.publish` keeps state only for a key a game overlay shows, as Tavora does.
- `@tavora/sdk/testing`: a Settings press (`host.openSettings`) that comes before `panel.onOpenSettings` goes to the first handler, as the SDK does in Tavora.
- `@tavora/sdk/testing`: `catalogProblems(en, de)` lists what differs between a module's English and German texts, without the kit; `pnpm check:modules` counts a test that calls it.

## 0.4.10

A focus ring that fades in is no longer missed. `MIN_TAVORA` stays (Tavora 0.21.43).

- `@tavora/sdk/testing`: `checkFocus` and `inspectFocus` with `strictRing` let a ring's fade (a transition on `outline` or `box-shadow`, on the control or the field around it) run to its end before they look. Before, a ring read as missing until its fade had drawn a first frame, so a slow machine (Windows CI) could call a ring missing that shows. A ring that is really missing is still reported. `ringSettleMs` stays for rings that appear by other means.

## 0.4.9

Tags over an item card's picture, say a kind and a rarity. They come with the next Tavora (`ITEM_CARD_ART_TAGS_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `TooltipContent` takes `artTags`: up to 3 `{ text, color?, side? }` (type `TooltipArtTag`), each up to 24 characters. The card layout draws them over the bottom corners of `image`, a row per `side` (`"left"` or `"right"`, the default), like badges on a mostly opaque patch of the card's surface. `color` ("#rrggbb" only) sets a tag's text and edge; without it, the card's text and line colours. Without an `image`, and in the rich layout, their texts follow `badges`, in their order; the unit layout leaves them out.
- A stat's `more` cell that is exactly "–" (U+2013) means "doesn't change": the card draws it faint, in the label's colour.
- An older Tavora refuses the new key, and with it the whole tooltip, so the SDK adds the tags' texts to `badges` there (up to the 8 a card may have) and leaves `artTags` out. `sdk.supports("ui.tooltip.artTags")` tells which case you are in; the memory host does the same.

## 0.4.8

Extra value columns on item cards, say a stat at level 1, 2 and 3. They come with the next Tavora (`ITEM_CARD_COLUMNS_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- A property takes `more`: up to 3 extra values after `value`, each up to 40 characters. The card shows each in a column of its own in the accent colour; a row with fewer leaves the rest empty, and an empty text leaves its cell empty. With a filled `more`, `value` may be empty. With `per` too, the order is label, value, `more`, `per`. The rich layout shows them after the value ("6 · 12 · 18").
- `TooltipContent` takes `columns`: up to 4 headings of up to 20 characters, over the value column and then each extra column (["Lv 1", "Lv 2", "Lv 3"]), in the small style of `perHeading`. The heading row shows only with `columns`. The unit layout leaves both out.
- An older Tavora refuses the new keys, and with them the whole tooltip, so the SDK puts `more` into `per` there ("12 / 18", before a `per` the stat already had: "12 / 18 · +3") and the headings after the first into `perHeading` ("Lv 2 / Lv 3"); on a Tavora without `per` either, all of it goes into the value. `sdk.supports("ui.tooltip.columns")` tells which case you are in; the memory host does the same.

## 0.4.7

Too many tabs. Tavora tells modules how the user reaches tabs that don't fit a row (Settings > Appearance > Too many tabs), so the kit's `TabStrip` can follow it like Tavora's own panel tabs. It comes with the next Tavora (`TAB_OVERFLOW_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `TavoraTheme` gets an optional `tabOverflow`: `"list"` (a button with the hidden tabs' count opens a menu of them) or `"arrows"` (‹ › open the tab before or after the open one). It comes with `ui.getTheme` and every `ui.theme` event, so it can change while the module is open. Type `TabOverflow`, values `TAB_OVERFLOWS`.
- `tabOverflowOf(theme)` reads it: an older Tavora leaves it out, and that, like a value this SDK doesn't know, means `"list"`.
- `@tavora/sdk/testing`: the memory host and `themeFromPackage` send `"list"`, `host.changeTheme({ tabOverflow })` sends another one and `{ tabOverflow: undefined }` none; a host older than `TAB_OVERFLOW_TAVORA` never sends one.

## 0.4.6

The document-id rule in one place. `MIN_TAVORA` stays (Tavora 0.21.43).

- `@tavora/sdk/testing`: the memory host's `documents.put` now refuses the ids Tavora refuses for a new document, with `INVALID_PARAMS` and Tavora's message: `index` and the names Windows keeps for devices (`con`, `nul`, `com1`, …) in any case, and an id that differs from a saved one only by case (`Notes` next to `notes`). Before, a module test could pass with an id Tavora refuses. The id is checked before `ifRevision`, as in Tavora. A host older than `DOCUMENT_ID_RULE_TAVORA`, Tavora 0.24.73, still takes them, and one older than `DOCUMENT_ID_ZERO_DEVICES_TAVORA`, Tavora 0.24.103, still takes `com0` and `lpt0`, as those Tavoras do.
- `protocol.ts`: `newDocumentIdProblem(id, savedIds)` says why a new document can't have an id (or null), the rule Tavora itself uses. `isWindowsDeviceName(name)` comes from here now; `@tavora/module-schema` passes it on.

## 0.4.5

Unit cards. The shared tooltip gets a layout for a game unit as games show it on the board. It comes with the next Tavora (`UNIT_CARD_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `content.layout: "unit"`: the picture as a small framed portrait sticking out at the top left, a title bar with the title and `content.corner` (`{ text, icon? }`, up to 20 characters and a pictogram drawn from its shape), then the type line, the effect, the stats, the sections, `content.icons` (up to 12 `{ image, label, count? }`, type `TooltipIcon`) and `content.pips` (`{ filled, total, extra? }`, 1 to 10 diamonds on the bottom edge). It leaves out badges, requirements, `perHeading` and a stat's `per` and `icon`.
- A property takes `suffix` (up to 40 characters, kept as given): the unit layout lines the values up on their right edge and hangs the suffix past it ("3.95" + "E+12"). In the other layouts the SDK puts it at the end of the value.
- A skin takes `colors.bar`, the unit's title bar; the text needs a contrast of 4.5:1 on it. A skin dresses a unit with its colours, its font for the whole card and `pixelArt`, never its frame.
- An older Tavora refuses the new keys, and with them the whole tooltip or skin, so the SDK shows a unit there as a card, without `corner`, `icons` and `pips`, with each suffix in its value, and leaves `colors.bar` out of `defineSkin`. `sdk.supports("ui.tooltip.unit")` tells which case you are in; the memory host does the same.

## 0.4.4

Design styles. Tavora will let users pick a design style besides the theme: how surfaces, tabs, buttons, inputs, lists and labels are drawn, and a few sizes. It comes with the next Tavora (`STYLE_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `TavoraTheme` gets an optional `style: { id, name, looks, values }` (type `TavoraStyle`). `looks` names one look per part (`STYLE_LOOKS`, `StylePart`, `StyleLooks`), `values` the sizes (`StyleValues`: `borderWidth`, `depth`, `textSize`, `controlHeight`, `spacing`, `glassOpacity`, kept in `STYLE_RANGES`). The style's corner and font arrive in `radius` and `font` as before. An older Tavora leaves `style` out, which means Classic (`CLASSIC_STYLE`).
- `applyHostTheme`, and with it `bootstrapModule`, writes it to the page: `data-style`, `data-look-<part>` and the variables of `STYLE_VARIABLES` (`--style-border-width`, `--style-depth`, `--style-text`, `--style-control-height`, `--style-space`, `--style-glass-opacity`). A theme without a style takes them away again. `styleMarks(style)` gives the same as a list, for a page that writes them itself. `ThemeRoot` gets optional `removeAttribute` and `style.removeProperty` for that.
- `@tavora/sdk/testing`: the memory host sends Classic with the theme, `themeFromPackage` and `themeOf` include it, `host.changeTheme({ style })` sends another one and `{ style: undefined }` none; a host older than `STYLE_TAVORA` never sends one.

## 0.4.3

Stream overlays in OBS. The next Tavora shows an overlay page in OBS inside a frame of its own, so the page can't navigate away. `MIN_TAVORA` stays (Tavora 0.21.43).

- `watchOverlay` tells that frame the page's `color-scheme` (the `OVERLAY_COLOR_SCHEME_MESSAGE` message in `protocol.ts`), at once and whenever it changes, so a page with a dark one stays see-through in OBS.
- It also puts the Browser Source's Custom CSS into the page: OBS adds it to the frame, which passes it on (`OVERLAY_CSS_MESSAGE`, at most `MAX_OVERLAY_CSS` characters).
- In Tavora's own windows, and with an older Tavora, nothing changes.

## 0.4.2

Panels learn when they are over the game. It comes with the next Tavora (`PANEL_OVER_GAME_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.21.43).

- `tavora.panel.isOverGame()` says whether the panel is over the game now: Tavora lends it to the in-game layer while the user holds the layer open, in its spot there and see-through. `tavora.panel.onOverGameChange(fn)` fires when it goes over or comes back (the `panel.overGame` event, `{ over }`). Ask `isOverGame` when the page starts: a page that loads while over the game hears no change.
- An older Tavora answers `isOverGame` with `UNKNOWN_METHOD` and never fires the event. `sdk.supports("panel.isOverGame")` tells which case you are in.
- `@tavora/sdk/testing`: `host.setPanelOverGame(over)` lends the panel or brings it back, and `host.panelOverGame` reads it.

## 0.4.1

The interface font. Tavora will let users pick the font of its interface, and it can change while a module is open, like the colours. `MIN_TAVORA` stays (Tavora 0.21.43).

- `TavoraTheme` gets an optional `font: { id, family }` (type `ThemeFont`): `family` is the CSS `font-family` value of the font the user picked, whose files Tavora puts in the page. An older Tavora leaves it out, which means Inter (`DEFAULT_THEME_FONT`).
- `applyHostTheme`, and with it `bootstrapModule`, sets it as `--tavora-font-sans`, now and on every `ui.theme` event.
- `@tavora/sdk/testing`: `themeFromPackage` and `themeOf` include Inter as the font.
- Overlay pages get it too: `watchOverlay` puts `_font.css` (`OVERLAY_FONT_PATH`, the font's files and `--tavora-font-sans`) in the page and swaps it when the user picks another font. Tavora now sends the font's id with every `_state` message (`{ state, font }`); an older Tavora sends none, so give the variable a fallback.

## 0.4.0

**Breaking.** The last deprecated pieces go, so the protocol is ready to be locked for Tavora 1.0. `MIN_TAVORA` is now `0.21.43` (Tavora 0.21.43).

- `tavora.game.getCurrent()`, the `game.getCurrent` call and the type `TavoraGame` are gone. Use `tavora.workspace.getCurrent()`, which answers `{ id, displayName, kind }` with `kind` `"game"` or `"personal"`.
- `workspace.getCurrent` no longer falls back to `game.getCurrent` on an older Tavora, so the SDK needs Tavora 0.21.43 or newer (it was 0.19.32). A module that must run on an older Tavora can't use this SDK version.
- `@tavora/sdk/testing`: the memory host loses `game.getCurrent` too, and a host older than 0.21.43 answers `workspace.getCurrent` with `UNKNOWN_METHOD`.

## 0.3.20

Hover cards on big elements. They come with the next Tavora (`TOOLTIP_ANCHOR_BOX_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- Tavora takes a hover card (`ui.tooltip.show` without `pinned`, and `ui.tooltip.move`) only while the pointer is near where it opens. That used to be within 40 px of `at`, the middle of the anchor's right edge, so on an element wider than about 80 px a card was refused while the pointer was over its left part. With `anchor`, the SDK now also sends the element's box (`box`), and Tavora takes the card while the pointer is anywhere over it (plus 8 px). A box wider or taller than 600 px, or one `at` is not on, falls back to the 40 px rule.
- An older Tavora refuses a key it doesn't know, and with it the whole tooltip, so the SDK leaves `box` out there. `sdk.supports("ui.tooltip.anchorBox")` tells which case you are in. With `at` instead of `anchor` you can give `box` yourself; it is left out there the same way.

## 0.3.19

Icons on an item card's stats. They come with the next Tavora (`ITEM_CARD_ICON_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- A property takes `icon`: a small pictogram before its label, like a heart for HP or a sword for damage. It is a `dist/` path like `image`, but only to a PNG or WebP (up to 64 KB); for the kit's `ItemCard` it is a URL your page can load. Only its shape counts: the card draws it in the label's colour, so give it a transparent background. When some stats have one, every label keeps the icon's room, so they still line up. Only the card layout shows it.
- An older Tavora refuses a key it doesn't know, and with it the whole tooltip, so the SDK leaves `icon` out there. `sdk.supports("ui.tooltip.propertyIcon")` tells which case you are in.

## 0.3.18

The item card's effect box gets an edge. It comes with the next Tavora (`ITEM_CARD_BOX_BORDER_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- A skin's `colors` take `boxBorder` (`#rrggbb`): a 2 px edge around the effect box, which needs a contrast of 3:1 with `box`. Without it a skinned box has no edge; a plain card's box now has a thin line in the theme's line colour.
- An older Tavora refuses a colour it doesn't know, and with it the whole skin, so the SDK leaves `boxBorder` out of `defineSkin` there. `sdk.supports("ui.tooltip.boxBorder")` tells which case you are in.

## 0.3.17

Stats that grow on item cards. They come with the next Tavora (`ITEM_CARD_PER_TAVORA` in `protocol.ts`; the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- A property takes `per` (how much it grows, e.g. `"×1.2"`), and `TooltipContent` takes `perHeading` (the heading over that column, e.g. "Per level"). The card shows a third column in the accent colour only when a property has `per`; with `per`, `value` may be empty. The rich layout shows it after the value.
- On an older Tavora the SDK puts `per` into the value ("12 · +3") and leaves `perHeading` out. `sdk.supports("ui.tooltip.per")` tells which case you are in.

## 0.3.16

Item cards and skins for the shared tooltip. They come with the next Tavora (`ITEM_CARD_TAVORA` in `protocol.ts`; `later`: the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `TooltipContent` takes `layout: "card"` (the picture large on top, a name bar, the type line, badges, an effect box, then properties and sections; `"rich"`, the default, is the tooltip as before), `effect` (a text, or runs `{ text, accent? }` where accent runs take the accent colour) and `skin` (the name of one of the module's skins).
- `ui.tooltip.defineSkin(name, skin)` defines or replaces a skin (`TooltipSkin`: a nine-slice `frame`, `colors`, a WOFF2 `font` for the title and the effect box, `pixelArt`, `titleCaps`). Tavora checks its files and contrast and refuses one that fails with `INVALID_PARAMS` and the reason.
- On an older Tavora the SDK leaves `layout` and `skin` out and puts the `effect` text into a section row, so the card still shows (in the rich layout, with the effect as plain text), and `defineSkin` does nothing. `sdk.supports("ui.tooltip.skin")` tells which case you are in.
- The memory host answers `ui.tooltip.defineSkin` without checking files.

## 0.3.15

What the tavora-modules acceptance runs found missing in `@tavora/sdk/testing`. Nothing here talks to Tavora, so `MIN_TAVORA` stays (Tavora 0.19.32).

- `mountPanel`'s `start(container, panel)` gets the panel's `host` and `sdk` before the page starts, so a test can script what the page asks for as it starts (`host.answer`).
- `createMemoryHost({ state })` (and so `mountPanel`) starts a panel with a saved state of its own, as Tavora restores one. With `share` and a restore `launch`, a closed panel comes back with its state and content.
- `inspectLayout` / `checkLayout` also check dialogs, menus, lists, popovers and the kit's toasts drawn outside the panel's element (`layers`; Tab counts the toasts too), against the window's edges, and accept a line clamp that has a title, like an ellipsis.
- The memory host keeps one press, as Tavora does: the latest click or key press lets one call through that needs it, within `GESTURE_MS` (2 s, exported). Presses no longer add up, so `host.gesture(3)` is one press, and a click that makes two such calls gets the second refused, as in Tavora. A test that gave several presses at once now gives one before each call (`host.click(fn)`). Presses are timed with the host's `now` option, so a fake clock can let one run out.
- The memory host has Tavora's add pass: a panel just added (`launch.reason` "add", the default) may open its dialog once without a click, within `ADD_DIALOG_MS` (10 s, exported) of starting. Its first `panel.openDialog` uses it up either way, and a press waiting to be used goes first. `createMemoryHost({ addPass: false })` turns it off, for a test of a welcome Tavora holds back. A test that gave a press at the start to stand in for it no longer needs to.
- `links.open` on the memory host checks the link as Tavora does: anything but an `http`/`https` address of at most 2,048 characters is INVALID_PARAMS, and an address on this PC or the local network (Tavora's own rule: `localhost`, private and link-local ranges, names like `nas.local` or `fritz.box`) is PERMISSION_DENIED. This runs with `gestures: "ignore"` too, so a default memory host now refuses `http://localhost/…`, which it used to let through.
- The memory host checks a call's params before it takes the press or the add pass, where Tavora's bridge does: `panel.openDialog` (open, width, height), `panel.setMaximized`, the shape of `panels.open` and `panels.openMany`, and `links.open`. A call refused for its params leaves both unused, so `panel.openDialog({ width: 99999 })` no longer costs the welcome. Whether a panel type is the module's own is checked after the press, and the calls a page makes over HTTP (files, pictures, the clipboard) take the press first, both as in Tavora.
- A memory host is by default the newest Tavora the SDK knows: `LATEST_TAVORA` is now the newest version of any call (0.23.116), not 0.23.102, so a default host answers `folders.*`.
- `inspectFocus` / `checkFocus` compare two stops in the innermost area both are in, so a footer after a list that scrolled is no longer read as "Tab goes up the page". With a dialog open, the walk starts at the top of the dialog on top (its × first), not at the field it focused. Order is read within one layer: a stop in the panel and the next in a dialog or the toasts drawn over it are not compared. A strict ring check waits for a ring that fades in (`ringSettleMs`, 150 ms with `strictRing`), and counts a ring the field around a control draws (a number field's frame).

## 0.3.14

Testing a real panel in the browser. Nothing here talks to Tavora, so `MIN_TAVORA` stays (Tavora 0.19.32). All of it is in `@tavora/sdk/testing`, and none of it needs a test runner, framework or browser driver.

- `mountPanel({ start, ...memoryHostOptions })` runs a module's real page code on a memory host, as Tavora loads a panel, and waits until it has connected. The page's own `connect()` (also through `bootstrapModule()` or the kit's `connectModule()`) gets that panel's host, so the module's code stays as it is. Calls that need a click are refused without a real press in the panel (`gestures: "enforce"`), and the theme is Tavora Dark. `unmount()` closes it like Tavora (`onDispose` first, storage stays); `share: panel.host` reopens it or opens a second panel.
- `themeOf("dark" | "light")` is Tavora Dark or Hearthwood Light as a panel gets them. `themeFromPackage(json, variation?)` turns any `tavora.theme.json` into the theme Tavora sends.
- `inspectLayout(root, options?)` lists what sticks out of the panel, text that is cut off or under 12 px, and input values that don't fit. `inspectFocus(root, { pressTab })` presses Tab through the panel and checks reach, reading order, positive tabindexes and focus rings. Both run in the page; `checkLayout(page, root)` and `checkFocus(page, root)` run them from Node in any page with `evaluate` and `keyboard.press`, such as a Playwright or Puppeteer page.
- `connect()` returns the SDK `mountPanel` left for the page when there is one; otherwise nothing changes.

## 0.3.13

Saving and opening CSV and Excel files. The new calls come with Tavora 0.23.102 (`later`: the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `files.save(data, { type, name? })` saves a `.csv` (`data` is its text) or an `.xlsx` (`data` is its bytes) through Tavora's save dialog, up to 8 MiB. It opens in the same remembered folder as `files.saveJson` (at first `Documents\Tavora`) with the name filled in, only that extension can be chosen, and it resolves with `{ fileName }`, or `null` when the user closed the dialog.
- `files.open({ types? })` opens a `.csv` or `.xlsx` the user picks, up to 8 MiB, and resolves with `{ fileName, type: "csv", text }` (UTF-8, or Windows-1252 when that is what the file is), `{ fileName, type: "xlsx", bytes }`, or `null` when the dialog was closed.
- Both need a real click or key press, one file per press, and no permission. The module never learns a path. `files.open` and `files.save` are no longer reserved bridge methods; they are module addresses like `files.saveJson`. Check `sdk.supports("files.save")` and `sdk.supports("files.open")`; an older Tavora throws `UNKNOWN_METHOD`.
- The memory host (`@tavora/sdk/testing`) answers both (`host.saved` lists the `csv` and `xlsx` files; script `files.open` with `host.answer`) and defaults to Tavora 0.23.102.

## 0.3.12

Frames that grow with their content. The new field comes with Tavora 0.23.94 (`later`: the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `OverlaySource.grows`: the frame of that source follows its `size`, like an OBS text source without a bounding box. It is as big as the content times a scale the user drags it to, grows and shrinks when the panel lists a new size, and Reset size puts it back to 100 %. An older Tavora ignores it.
- `inTavoraFrame()` tells an overlay page that it is drawn in one of Tavora's own frames (they load it with `?tavoraFrame=1`, `OVERLAY_FRAME_PARAM`), which keep that size. In OBS, the preview window and an older Tavora it is false.

## 0.3.11

Hover-only item cards. The new field comes with Tavora 0.23.91 (`later`: the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `ui.tooltip.show` takes `pinnable?: boolean`. `false` says the card can't be pinned: its footer drops "Click to pin item details", and `pinned: true` with it is refused (`INVALID_PARAMS`, in the SDK too). Left out, nothing changes.
- A Tavora older than 0.23.91 rejects the unknown key, so the SDK leaves `pinnable` out there and the card shows with the old hint. `sdk.supports("ui.tooltip.pinnable")` tells which case you are in.
- The memory host (`@tavora/sdk/testing`) defaults to Tavora 0.23.91.

## 0.3.10

A signal for "the user is in the game". The new event comes with Tavora 0.23.82 (`later`: the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `lifecycle.onBehindChange(fn)` calls `fn(true)` when Tavora's window goes behind another program, usually the game, and `fn(false)` when it is back in front (at once with `true` if it is behind already). The panel is not hidden and keeps running, so `onSuspend` does not fire; use it for what the user must be there to see, such as a toast with Undo. A panel shown over the game is never behind. An older Tavora never calls it.
- The memory host (`@tavora/sdk/testing`) has `host.behind(behind = true)` and defaults to Tavora 0.23.82.

## 0.3.9

A way to Tavora's Overlay page. The new call needs Tavora 0.23.77 (`later`: the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `overlay.openPage()` shows Tavora's Overlay page, where the user adds the module's overlays to their game and arranges them, and closes the panel's dialog if it is open. Only right after a click or key press in the panel, no permission, nothing comes back. Check `sdk.supports("overlay.openPage")` and leave the link out for an older Tavora.
- The memory host (`@tavora/sdk/testing`) answers it and defaults to Tavora 0.23.77.

## 0.3.8

A title for the panel's dialog. The new call needs Tavora 0.23.71 (`later`: the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `panel.setDialogTitle(title)` changes the title in the frame of the panel's dialog while it is open (the module's name by default), for example to name the thing its settings are about; `null` goes back to the module's name. Plain text of 1 to `LIMITS.maxTitleLength` characters, no click and no permission. Nothing happens while no dialog is open, and the next dialog starts with the module's name, so call it when `onDialogChange` says the dialog opened. Check `sdk.supports("panel.setDialogTitle")` and keep a heading in the page for an older Tavora.
- The memory host (`@tavora/sdk/testing`) answers it (`host.dialogTitle`, `null` while no dialog is open) and defaults to Tavora 0.23.71.

## 0.3.7

Themes get a button fill. The new tokens come with the Tavora that ships them (`later`: the number is given when it merges), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `THEME_TOKENS` has three more colours: `primary-fill`, `primary-fill-hover` and `primary-fill-foreground`. They colour solid surfaces that carry text, such as the Primary button, so a theme can have a deep button with light text while `primary` stays bright for links, highlights and lines. A theme that sets none of them gets `primary`, `primary-hover` and `primary-foreground`, so `theme.tokens` always has all three and `applyHostTheme` writes them as `--primary-fill`, `--primary-fill-hover` and `--primary-fill-foreground`.
- `OPTIONAL_THEME_TOKENS` lists them next to the toast colours, with the token each one copies.
- A Tavora that doesn't know them leaves them out of `theme.tokens`. Read them with a fallback (`var(--primary-fill, var(--primary))`, as the shared kit does), or the button has no colour there.

## 0.3.6

The shared tooltip gets a look. The new field needs Tavora 0.23.53 (`later`), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `TooltipContent.look` is `"neutral"` or `"poe"`. **Neutral is now the default**: the tooltip uses Tavora's own colours and follows the user's theme, with no rarity colours. The gold, brown and purple look it always had is now `look: "poe"` (with the `tone` colours and the affix lines): ask for it only for items that look like that in the game, as PoE 2 Builds does. A module that sets neither still gets a tooltip, in the neutral look.
- A Tavora that doesn't know `look` rejects the whole tooltip (`INVALID_PARAMS`), so a module that sends it should be ready for `ui.tooltip.show` to fail, as PoE 2 Builds is (it falls back to its own tooltip).

## 0.3.5

What a panel can show over the game on its own, and Settings from the Overlay page. The new call and events need Tavora 0.23.43 (`later`), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `overlay.setSources(sources)` tells Tavora what this panel can show over the game on its own: one `{ key, name, group?, size? }` per item, with the overlay key it shows from. The Overlay page lists them under the panel, and a click on one adds the overlay for its key to the setup shown, as `showOverGame` does. `size` is how big the overlay needs to be (pixels of a 1080 px high game window); a new frame starts at that size. A panel that has sent a list (an empty one too) is not offered as a whole any more. The last call wins; at most `LIMITS.maxOverlaySources` (64) entries, names of at most `LIMITS.maxOverlaySourceName` (100) characters; no click and no permission. Check `sdk.supports("overlay.setSources")`.
- `overlay.onOverGameChange(fn)` fires with the keys now shown when the user added or removed a game overlay of the module on the Overlay page, so the panel can publish the new ones and keep its Over game switches right.
- `panel.onOpenSettings(fn)` fires with `{ key }` when the user presses Settings on an overlay's frame on the Overlay page. Tavora has put the panel in its dialog (as `openDialog` does) over the Overlay page; show the settings of what `key` shows. A press that arrives before the handler is registered is given to it once it is. Without a handler the dialog shows the panel as it is.
- The memory host (`@tavora/sdk/testing`) answers `overlay.setSources` (`host.sources`), and `host.setOverGame(keys)` and `host.openSettings(key)` stand in for the user. It defaults to Tavora 0.23.43.

## 0.3.4

Several panels from one click. The new call needs Tavora 0.23.29 (`later`), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `panels.openMany(types)` opens several of the module's own panel types at once, each at most once and without content, and answers per type: `"opened"`, `"shown"` (open already; it comes to the front where it is) or `"failed"`. New panels go inside the asking panel's group, as the manifest's `panelLayout` lays them out. One click or key press covers the whole call. Check `sdk.supports("panels.openMany")`.
- The memory host (`@tavora/sdk/testing`) answers it and defaults to Tavora 0.23.29.

## 0.3.3

Files a module linked can be checked and shown in their folder. The new calls need Tavora 0.23.6 (`later`), so `MIN_TAVORA` stays (Tavora 0.19.32).

- `files.pickReadOnly({ extensions, multiple: true })` lets the user pick several files in one go and answers with a list (empty when the dialog was closed). Without `multiple` it works as before.
- `files.check(id)` says whether a linked file is still there, with its size and last change (`{ found: true, size, modifiedAt }`), or why not (`{ found: false, reason: "gone" | "unlinked" }`), without reading it. `unlinked` means this PC has no link for the id, such as one made on another PC.
- `files.showInFolder(id)` opens the folder of a linked file with the file selected. It needs a click or key press.
- `files.read` reads files up to 50 MiB (was 32 MiB).
- The memory host (`@tavora/sdk/testing`) answers the new calls and defaults to Tavora 0.23.6.

## 0.3.2

Two rare item-session cases. Nothing changes on the wire, so `MIN_TAVORA` stays (Tavora 0.19.32).

- `session.remove(id)` of the open item while its `restoreDeleted()` still runs waits for the restore, then deletes the item and opens the next one, where the restore could put it back after the remove.
- `pick(id)` and `rename(id, …)` of a missing item reject with `ItemNotFoundError` also when `parse` throws for `null`, where they gave the parse(null) error.

## 0.3.1

The last gaps of the item session, and the kit's last deprecated helpers go. Nothing changes on the wire, so `MIN_TAVORA` stays (Tavora 0.19.32).

- `session.restoreDeleted(copy?)` puts back `copy` instead of `deletedCopy`, so edits made after the "deleted elsewhere" notice are not lost. Without an argument it works as before (the kept copy; `onDeleted` stays "keep" by default). The kit's `useItemSession` passes it through.
- `restoreDeleted` no longer cancels a `pick` that is still opening: the item is put back in storage, and the pick wins. `reload()` was checked for the same race and the "deleted, re-created by this panel's own `documents.put`, then `reload()`" case: it does not cancel a pick, and the unsaved edits are applied on top of the newer copy.
- A `parse` that throws for `null` now fails with a message that says so (`parse(null) must return a valid empty value …`), where the raw error hid that the document was missing or deleted.
- The kit no longer exports `serial` (the document store saves one after another), and `connectModule` no longer accepts no argument or a callback: use `connectModule({ texts })` (or `{}`) and read `handle.sdk`, `handle.language` and `handle.onLanguage`.

## 0.3.0

The helper entries are complete: `testing`, `store` (document store, item session, result queue, run store), `bootstrap` and the generated protocol table. Nothing changes on the wire, so `MIN_TAVORA` stays (Tavora 0.19.32).

- Item session: `reload()` reads the open item again after something other than its handle wrote it (the panel's own `documents.put` is not reported back to it), keeping unsaved edits on top; `deletedCopy` is the last copy of an item deleted by another panel (unsaved edits included, null otherwise), so a panel can keep showing it. `parse(null)` must return a valid placeholder: the docs say so now.
- Document store: `reload()` on the handle is the same for one document.
- The kit's `useItemSession` returns `deletedCopy` and `reload`.
- The kit no longer exports `updateDocument`, `readDocument`, `applyTheme`, `Versioned` and `UpdateOptions`; use `openDocument` / `useDocument`, and `connectModule({ texts })`. `serial` and the callback form of `connectModule` stayed one more version (removed in 0.3.1).

## 0.2.21

The protocol table: every call declared once. Nothing changes on the wire or for a running module, so `MIN_TAVORA` stays (Tavora 0.19.32).

- `METHOD_INFO` in `@tavora/sdk/protocol` holds, for each call, the first Tavora that answers it (`since`), the permission it needs (`capability`) and whether it needs a click or key press (`gesture`). The memory host (`@tavora/sdk/testing`) reads it instead of its own copy, and so does `apps/docs/reference/protocol.md`, whose method index is generated from it. `needsGesture(call, params)`, `supportsCall(version, call)` and `versionAtLeast(version, wanted)` are exported with it, and `HttpCalls` types the file, picture and blob calls that go over HTTP.
- `sdk.supports(call)` says whether the Tavora the module runs in has a call: `sdk.supports("storage.compareAndSet")`, `sdk.supports("panel.openDialog")`. Use it to pick a fallback before calling.
- `MIN_TAVORA` is worked out from the table (the newest call not marked `later`, and `permissions.onRequest`), not written by hand.
- The memory host now agrees with Tavora about capabilities: `clipboard.writeImage`, `files.*` and `overlay.publish`/`overlay.remove` need no grant there, as in the real host (they answered `PERMISSION_DENIED` in tests before).
- Doc comments and the changelog name the real error code `UNKNOWN_METHOD`, where they said `METHOD_NOT_FOUND`.

## 0.2.20

The result queue and the run store: `openResults` and `openRuns` in `@tavora/sdk/store`. Nothing changes for a running module, so `MIN_TAVORA` stays (Tavora 0.19.32).

- `openResults(sdk, { boards?, key?, pollMs? })` keeps finished games for a leaderboard. `record(board, result)` stores the result in `storage.app` at once (compare-and-set, so two panels never lose one) and sends in the background, in batches of up to 50 per board through `leaderboards.submit`. Results the board refused leave the queue like taken ones; results wait while the user is signed out or has not agreed (`status` `"waiting"`, checked again every `pollMs`), while Tavora's service is away (`"offline"`, retried after 1, 2, 4 … at most 30 minutes) and when the leaderboard connector is not allowed (`"denied"`). A panel resuming sends too. `onStanding(fn)` gets `leaderboards.mine()` after results were taken (not on a Tavora older than 0.21.97). `pending`, `has(id)`, `flush()`, `onStatus(fn)` and `dispose()` complete it. A Tavora without an `online` field in the status counts as online.
- `rowsOf(answer)`, `isOffline(status)` and `retryDelay(failures)` are exported for the leaderboard tab: `top` answers with a bare list on Tavora 0.21.92 and `{ rows }` later.
- `openRuns(sdk, { validate, awaitsUpload, keys?, groups?, groupOf?, keep?, now? })` keeps the played games of a daily-puzzle module (`start`, `change`, `finish`, `expire`, `makeCasual`, `fold`, `statistics`, `load`, `onChange`). Every change is a compare-and-set on the run's own key and is applied again on the newest copy; a ranked run whose time is up ends first, so a move after the deadline never counts. `fold()` folds old finished unlimited runs into a summary but keeps runs that `awaitsUpload`, and yields to another panel that folded first. Also exported: `localDate`, `previousDate`, `msUntilMidnight`, `onItsDay`, `runStatistics`, `finishRun`, `expireRun`, `makeRunCasual`, `defaultRunKeys`.

## 0.2.19

The anchor form: pass the element a menu or tooltip is for. Nothing changes on the wire or for a running module, so `MIN_TAVORA` stays (Tavora 0.19.32).

- `ui.showMenu({ anchor, items, side?, align? })`: `anchor` is the element (its box is read when you call) or a box `{ x, y, width?, height? }`. The SDK sends that box as `at`; Tavora adds the gap and opens the menu next to it, never at the pointer. `at` still works for the rare case without an element; with neither, the call rejects with `INVALID_PARAMS`. The new `MenuOptions` type describes the argument (`MenuRequest` stays the wire shape).
- `ui.tooltip.show` and `ui.tooltip.move` take `anchor` instead of `at`: with an element, the tooltip opens next to it, at the middle of its right edge. `TooltipShowOptions` and `TooltipMoveOptions` are the new argument types.
- The memory host (`@tavora/sdk/testing`) does the same, so `host.calls["ui.showMenu"]` holds the box that was sent.

## 0.2.18

The item session: `openItems` in `@tavora/sdk/store`. Nothing changes for a running module, so `MIN_TAVORA` stays (Tavora 0.19.32).

- `openItems(sdk, { prefix, parse, title, rename?, newItem?, content?, onAdd?, onDeleted?, followNavigate?, restore?, whenEmpty?, merge?, debounceMs? })` keeps the items of one kind (documents whose id starts with `prefix`) and the one a panel has open, on top of `openDocument`. `items` follows `documents.onChange` and the panel's own saves; `current` is the open item's document handle. `pick(id)` saves the open item and opens another; a slow pick that finishes after a newer one resolves `false`, an unknown id rejects with `ItemNotFoundError`. `create`, `rename` and `remove` keep the list in step; `remove` deletes only the copy that was listed (else `CONFLICT`), opens the next item when it was the open one and returns an `undo`. A panel that was open before (or opened by `panels.open`) shows its item again; a new one follows `onAdd` (`last`, `first`, `none`). `panel.setContent` and `panel.onNavigate` are kept in step. When another panel deletes the open item, the session stays on it (`onDeleted: "keep"`, default; `deleted` turns true and `restoreDeleted()` puts its last copy back) or opens the next one (`"fallback"`); `flush()` and `pick` never create a deleted item again. A `pick` that cannot save the open item rejects with `ItemSaveError` and keeps it open. `job(fn)` runs one async job at a time and shows what other panels changed meanwhile once afterwards; `panels.open` and the fallback wait for it (`busy`). `restore(launch, state)` lets a module choose the item to show from `panel.getState`, and `whenEmpty()` creates a starter item once for an empty list.

## 0.2.17

The module bootstrap: `@tavora/sdk/bootstrap`. Nothing changes for a running module, so `MIN_TAVORA` stays (Tavora 0.19.32).

- `bootstrapModule()` connects, applies the host theme now and whenever it changes, and tracks the language. It returns `{ sdk, theme, language, status, error?, onLanguage(fn), onTheme(fn), dispose() }`; `dispose()` removes every listener it added. A failed connection does not throw: `status` is `"failed"` and `error` says why, so the page can show "Could not connect".
- `applyHostTheme(theme, root?)` writes the theme to the page: every token as `--<token>`, the summary colours as `--host-background`, `--host-surface`, `--host-text`, `--host-text-muted` and `--host-accent`, `--radius`, `color-scheme`, the `dark` class and `data-mode` (`"dark"` or `"light"`).
- `isGerman(language)` and `languageOf(language)`: anything but German (`de`, `de-AT`, `de_DE`, …) is English, as in the host.


## 0.2.16

The document store: `@tavora/sdk/store`. Nothing changes for a running module, so `MIN_TAVORA` stays (Tavora 0.19.32).

- `openDocument(sdk, id, { parse, title, merge?, debounceMs? })` keeps one document for a panel: `update(change)` shows an edit at once and saves it after a short pause, one save at a time. What the panel shows is what gets saved; make ids and timestamps outside the change function, because after a `CONFLICT` the store reads the newest copy and applies your edits on it again (up to 5 attempts). An edit that throws on the newest copy is dropped (`onError(error, "change")`), the others stay. When a save gives up, `onError(error, "save")` fires and `data` goes back to the saved copy plus the edits made meanwhile, which are saved next; the `onChange` event has `source: "rollback"`. `status` is `idle`, `dirty`, `saving` or `error`, and an empty `flush()` leaves it alone. When another panel changes the document, the store reloads it (also after a delete and re-create), or applies your unsaved edits on the new copy; a delete elsewhere pauses saving and keeps your edits until your next `update` or `flush()`. `merge: "mine"` is for an editor that owns the whole document: its copy wins a conflict, a failed save keeps the copy on screen (`status` `error`, retried on the next `flush()` or `update`), and another panel's copy arrives as `event.remote` for `adoptRemote()`. `flush()`, `dispose()` and the panel being hidden save what is pending.

## 0.2.15

A test host: `@tavora/sdk/testing`. Nothing changes for a running module, so `MIN_TAVORA` stays (Tavora 0.19.32).

- `createMemoryHost()` gives `{ sdk, host }`: `sdk` is a whole `TavoraSDK` that keeps its state in memory and follows the real host's rules (limits, document revisions and `CONFLICT`, `compareAndSet`, panel state, events), and `host` is what a test uses to set things up, raise events and look at the calls the module made. It can simulate an older Tavora, refuse calls that need a click, and share its state with a second panel. See [Testing your module](https://docs.mytavora.app/guide/testing).

## 0.2.14

Panel dialogs, with Tavora 0.21.95 or newer. `MIN_TAVORA` stays (Tavora 0.19.32): on an older Tavora `openDialog` throws `UNKNOWN_METHOD`, so a module can show its settings in the panel instead.

- `panel.openDialog({ width, height })` shows the panel big in a dialog centred on the app, over everything else, with the module's name and a close button: for settings or details that don't fit a small panel. It is the same page, so it keeps all it had. Opening needs a real click or key press. `panel.closeDialog()` puts it back, and `panel.onDialogChange` hears when it opens or closes, also when the user closes it. From a panel over the game, Tavora closes the in-game layer and comes to the front with the dialog open.
- Toasts follow the user: `theme.toasts` (`ToastPosition`, one of `TOAST_POSITIONS`: `"bottom-center"`, `"bottom-right"` or `"top-center"`) says where they want toasts in a panel; an older Tavora leaves it out, which means bottom center. The new theme tokens `toast` and `toast-foreground` colour them; a theme may leave them out (`OPTIONAL_THEME_TOKENS`) and Tavora fills them in as flipped pills, so a module always gets every token.

## 0.2.13

Leaderboards, with Tavora 0.21.92 or newer; board names, the `total`, `average` and `rate` kinds, periods and `mine()` with Tavora 0.21.97 or newer. Everything else still works on every Tavora the SDK supports (Tavora 0.19.32), so `MIN_TAVORA` stays; a module that uses leaderboards sets `minTavora` to 0.21.92.

- `leaderboards`: the boards a manifest's `leaderboards` declares, kept on Tavora's service with the user's Tavora account, through the new `leaderboards` connector. `status()` says whether Tavora's service answered (`online`, so it never fails offline), whether the user is signed in, whether the boards run for the module, and whether the user agreed to be shown, with their public name once they did. `show()` (after a click) has Tavora ask the user in the panel; `hide()` (after a click) takes them off and deletes their results. `submit(board, results)` sends up to 50 games, each taken or refused on its own, and `top(board, { period, day, limit })` reads a board as `{ rows }`. A module never gets an account id, only a `self` mark on the user's own line.
- Five kinds of board, so most games find one that fits: `streak` (won and lost games, optionally one a day), `score` (a user's best number, highest or lowest), `total` (the sum of a user's numbers), `average` (the mean, after `minGames` games) and `rate` (the share of games won, after `minGames`). Every board has a `name` users see, translatable through `translations.boards`, and `score`, `total` and `average` boards may name a `unit`.
- Every board can be read for a `period`: a day, a week, a month, a year or all time. A result counts for the periods its `day` is in; the SDK fills `day` in from `at` when a result has none.
- `mine()` gives the user's own standing on every board of the module in every period: rank, how many users the board has, and their numbers. Tavora shows the same in the user's profile.
- `storage.compareAndSet(key, expected, value)` and `storage.app.compareAndSet`: set a value only while the key still holds what you read, so two panels can't overwrite each other's change.

## 0.2.12

From Tavora 0.21.43 every item on its rail is a workspace: a game workspace, linked to a game, or a personal workspace.

- `workspace.getCurrent()` answers the `TavoraWorkspace` the panel is in: `{ id, displayName, kind }`, with `kind` `"game"` (its id is the game's, the one your manifest's `games` lists) or `"personal"`. It works on every Tavora the SDK supports (Tavora 0.19.32): an older one is asked `game.getCurrent` instead and answered in the new words, so `MIN_TAVORA` stays.
- `game.getCurrent()` and `TavoraGame` are deprecated: they still answer, with `kind` `"workspace"` for a personal workspace, until Tavora's 1.0 preparation.

## 0.2.11

Stream overlays and hotkeys (Tavora 0.19.26). `MIN_TAVORA` is now `0.19.32`, for `permissions.onRequest`.

- Stream overlays: a manifest `overlay` page that OBS or other streaming software shows as a Browser Source, with the new `stream-overlay` connector. `overlay.publish(key, state)` sets what an overlay shows (Tavora keeps it while no panel runs), `overlay.copyLink(key)` copies its link after a click, `overlay.remove` and `overlay.resetLink`. The overlay page reads its state with `watchOverlay(fn)`.
- `permissions.onRequest`: list `"stream-overlay"` there too, and players are asked for it on the first `overlay.copyLink` instead of when they add the module; the call then gives `"denied"` if they say no (Tavora 0.19.32).
- Hotkeys: manifest `actions`, which players bind to keys in Tavora's own dialog (`hotkeys.set(action, target, label)` after a click). Panels hear `hotkeys.onPress` while their game is shown; `hotkeys.list` and `hotkeys.remove` manage them. A module never learns the key.
- In-game overlays: `overlay.showOverGame`, `hideOverGame`, `overGame` and `preview` show, remove, list and preview a module's overlay. `panel.setLive` supplies the read-only live view for a panel shown in game. See each method's host-version requirement.
- Panels: `isMaximized`, `setMaximized` and `onMaximizedChange` share the host's Maximize state; maximizing requires a real click or key press.
- Files: remember a file chosen with `pickReadOnly`, reread it with `read`, and revoke its reference with `forget`. `saveJson` and `openJson` use Tavora's dialogs without exposing paths. `exportJson` is deprecated in favour of `saveJson`; its limit is now 8 MiB. `pictures.save` also uses a save dialog.
- System info: the consented `system-info` connector adds PC readings, running apps, connection checks and history, and Windows traffic totals. Sampling and host-version requirements are documented on the methods and protocol types.
- Media: the consented `media` connector reads Windows media sessions, watches changes, and sends play/pause, previous or next only after a real click or key press. No player sign-in or token reaches a module.

## 0.2.10

Requires the JSON export host (Tavora 0.19.17). Adds `files.exportJson(value, name?)`: gesture-gated, bounded JSON export to a new file in Downloads/Tavora.

# Changelog

What changed in `@tavora/sdk` and the bridge protocol it speaks, newest first. From Tavora 1.0 the bridge protocol and the SDK are stable: calls and events are added, never removed or changed, until a new major version, and a call is deprecated here first. Until then a change that breaks modules raises the minor version (0.3 → 0.4) and is marked **Breaking** here. Anything else raises the patch version. To make sure players have a Tavora that knows what your module uses, set [`minTavora`](https://docs.mytavora.app/reference/manifest) in its manifest.

## 0.2.9

- `network.readPage(url)` (Tavora 0.19.3): bounded public HTML capture in a fresh hidden sandbox, using existing exact-domain grants. No module script execution API, interactions or player cookies. Owner disconnect cancels it. `MIN_TAVORA` is now `0.19.3`.

## 0.2.8

- Shared rich tooltips (Tavora 0.18.18). Adds `ui.tooltip.show/move/hide/close/onClose` for checked rich details over neighbouring panels. Hover is pointer-transparent; a pin requires real input. One shared pin remains until closed or its source goes away.

## 0.2.7

- Manifest `changelog`: a JSON file in the package with the module's patch notes, `[{ "version", "date", "notes": [...] }]`, newest first. Players read them under the module in Settings > Modules, and an update marks the new ones (Tavora 0.18.2). `MIN_TAVORA` is now `0.18.2`.

## 0.2.6

- `game.getCurrent()` answers `kind`: `"game"`, or `"workspace"` for a personal workspace the player made for modules that belong to no game, such as notes (Tavora 0.18.1). An older Tavora leaves it out, which means a game. `MIN_TAVORA` is now `0.18.1`.
- Manifest `workspaces`: modules for any game are offered in personal workspaces too. Set `"workspaces": false` for one that only makes sense in a game; a module for one game is never offered there (Tavora 0.18.1).

## 0.2.5

- `pictures.save(png, name)`: saves a PNG as a new file in the player's `Pictures\Tavora` folder, right after a click or key press in the panel; resolves with the file name it got (Tavora 0.17.19). `MIN_TAVORA` is now `0.17.19`.

## 0.2.4

- Opening another panel: `panels.open(type, { content })` opens one of the module's own panel types in the current game, right after a click or key press. Tavora brings forward a panel of that type already showing the content, else asks the one used last to switch through `panel.onNavigate(fn)` (save pending edits, then resolve; throw to refuse; 5 seconds), else opens a new one, whose `panel.getLaunch()` is `{ reason: "open", content }`. It resolves with `"shown"`, `"switched"`, `"opened"` or `"failed"`; when a switch fails, the player is offered the content in a new panel (Tavora 0.17.18). Set `minTavora` to `0.17.18` or newer when you use them.

## 0.2.3

- Content per panel: `panel.setContent({ id, title } | null)` tells Tavora what the panel shows now, such as the build picked in your toolbar. Tavora keeps it with the panel across game switches and restarts and shows the title when the player hovers the tab. `panel.getLaunch()` says why the page is loading: `{ reason: "add" }` for a panel the player just added (pick the content yourself, such as the last one used), or `{ reason: "restore", content }` for one that was open before (Tavora 0.17.17). Set `minTavora` to `0.17.17` or newer when you use them.

## 0.2.2

- `MIN_TAVORA`: the oldest Tavora that has everything this SDK version offers, for `minTavora` in your manifest.
- Panel types: a manifest may list `panels`, named tools such as Inventory and Build planner that players add, dock and copy on their own, all sharing the module's saved content and permissions. `panel.type` says which one a page runs as; the handshake carries it as `panel.type` (Tavora 0.17.12). Set `minTavora` to `0.17.12` or newer when you use them: an older Tavora refuses the `panels` field.

## 0.2.1

- `ui.showMenu(request)`: a menu Tavora draws above every panel, so it is never cut off at the panel's edge. Items with an optional colour dot, check or radio mark, hint and danger style; separators; headings; one level of submenus. Only right after a click, right-click or key press in the panel; resolves with the chosen id or null (Tavora 0.17.9).

## 0.2.0

Needs Tavora 0.17.8 or newer for `minTavora`; everything else works from the Tavora version named next to it.

- `minTavora` in the manifest: the oldest Tavora a module works with. An older Tavora refuses to install or load it and says why (Tavora 0.17.8).
- `connectors.discord`: the Discord app on the player's PC through Tavora's Discord sign-in: `state()`, `connect()`, `allowControl()`, `command()` for a fixed list of RPC commands, `subscribe()` and `onEvent()` for voice events, and `image()` for avatars and server icons. Needs `"discord"` in `permissions.connectors` and the player's consent (Tavora 0.16.11).
- `connectors.aiUsage`: the usage of the player's Claude and Codex accounts, without ever seeing a login. Needs `"ai-usage"` in `permissions.connectors` (Tavora 0.16.10).
- `storage.app`: small settings shared by every game, next to `storage` for the current game (Tavora 0.16.10).
- `network.fetch`: web requests to the hosts in `permissions.network`, after the player allowed them; HTTPS only, no cookies (Tavora 0.16.8).
- `clipboard.writeImage(png)`: puts a PNG on the clipboard right after a click or key press in the panel (Tavora 0.14.1).
- `blobs`: pictures a module keeps for a game, served from the module's own address (Tavora 0.12.0).
- `links.open(url)`: opens a web address in the game's Browser panel, right after a click or key press (Tavora 0.11.0).
- `ui.getLanguage()` and `ui.onLanguageChange()`: the language Tavora shows its texts in (Tavora 0.5.9).

## 0.1.0

The first version: `connect()`, the current game, `storage`, `documents` with revisions and change events, panel state, the panel's size, the theme and its changes, and the suspend, resume and dispose lifecycle. Bridge protocol v1.
