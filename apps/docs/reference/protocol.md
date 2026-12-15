# Bridge protocol v1

**Status:** Version 1 is what `@tavora/sdk` speaks. It is stable from Tavora 1.0: what exists stays as it is, and breaking changes need a new major version (see [Versioning](#versioning)). What changed when is in the [changelog](./changelog.md).

Module authors normally use `@tavora/sdk` and never see these messages. This page is for people writing another SDK, reviewing the host, or debugging.

## Connecting

1. The module posts `{ type: "tavora:hello", v: 1 }` to its own window (`window.postMessage(..., location.origin)`).
2. The host's preload sees it and asks the main process for a channel. The main process creates a `MessagePort` pair and binds it to the panel that asked: its module id, workspace and panel instance. Only the panel's top frame can ask; iframes are ignored.
3. The preload posts `{ type: "tavora:port", v: 1 }` back to the window with the port attached.
4. The module sends `bridge.handshake` on the port. Every other request before a successful handshake fails with `BAD_REQUEST`, and the host sends no events until then.

Asking again (a new hello) closes the old port and creates a new one. A reload or navigation inside the module also closes the port; the new page connects again.

Identity is never part of a message. Fields such as `moduleId` or `workspaceId` in params are rejected or ignored: the host only uses what it bound to the port.

## Messages

All messages are plain JSON-compatible objects (structured clone of JSON values).

**Request**, module to host:

```json
{ "v": 1, "id": 7, "method": "storage.set", "params": { "key": "count", "value": 3 } }
```

`id` is a positive integer chosen by the module, unique among its requests in flight. Messages without a usable `id` are dropped, since there is nobody to answer.

**Response**, host to module, exactly one per request:

```json
{ "v": 1, "id": 7, "ok": true, "result": null }
{ "v": 1, "id": 7, "ok": false, "error": { "code": "QUOTA_EXCEEDED", "message": "settings are limited to 5242880 bytes per module and workspace" } }
```

**Event**, host to module, after the handshake:

```json
{ "v": 1, "event": "workspace.resize", "data": { "width": 500, "height": 624 } }
```

Ports a module attaches to a message are closed by the host.

## Methods

Methods without params must be sent with `params` left out.

| Method | Params | Result |
| --- | --- | --- |
| `bridge.handshake` | `{ protocol: 1, sdkVersion: string }` | `{ protocol: 1, host: { name: "tavora-desktop", version }, module: { id, version }, capabilities, panel: { type } }`: `capabilities` lists what the user has granted, such as `["network"]`; `panel.type` is the [panel type](./manifest.md#panel-types) this panel shows, or `null` for a module without panel types (Tavora 0.17.12 and newer) |
| `workspace.getCurrent` | none | `{ id, displayName, kind }` of the workspace this panel is in; `kind` is `"game"` for a game workspace (its `id` is the game's id, the one a manifest's `games` lists) or `"personal"` for a personal workspace that belongs to no game (Tavora 0.21.43 and newer) |
| `storage.get` | `{ key }` | the stored JSON value, or `null` |
| `storage.set` | `{ key, value }` | `null` |
| `storage.delete` | `{ key }` | `null` |
| `storage.keys` | none | sorted array of keys |
| `storage.compareAndSet` | `{ key, expected, value }` | `true` when `value` was set: only while the key holds `expected` (`null`: not set), in one step, so two panels can't overwrite each other's change. Values count as equal when they hold the same JSON, whatever the order of their keys. `false`: read it again and retry (Tavora 0.21.92 and newer) |
| `storage.app.get`, `storage.app.set`, `storage.app.delete`, `storage.app.keys`, `storage.app.compareAndSet` | as `storage.*` | the same calls for settings shared by every workspace, see [Where data lives](#where-data-lives) |
| `documents.list` | none | `DocumentSummary[]`, newest first |
| `documents.get` | `{ id }` | `{ id, title, revision, updatedAt, bytes, data }` or `null` |
| `documents.put` | `{ id?, title, data, ifRevision? }` | `DocumentSummary` of the saved document |
| `documents.delete` | `{ id, ifRevision? }` | `null` (also when the document did not exist) |
| `panel.getState` | none | this panel's state, or `null` |
| `panel.setState` | `{ value }` | `null`; `value: null` removes the state |
| `panel.getLaunch` | none | why this page is loading, the same on every call until it loads again: `{ reason: "add" }` for a panel the user just added, `{ reason: "restore", content }` for one that was open before, with what it last showed through `panel.setContent` (or `null`), or `{ reason: "open", content }` for one another panel opened with `panels.open` (Tavora 0.17.18 and newer). See [Content per panel](#content-per-panel) (Tavora 0.17.17 and newer) |
| `panels.open` | `{ type, content? }` | `"shown"`, `"switched"`, `"opened"` or `"failed"`: opens one of this module's own panel types in the current workspace, on `content` (`{ id, title }`) when given. See [Opening another panel](#opening-another-panel). Only right after a real click or key press in the panel, once per click (`PERMISSION_DENIED` otherwise); `INVALID_PARAMS` for a type the module does not have (Tavora 0.17.18 and newer) |
| `panels.openMany` | `{ types }` | an object with `"opened"`, `"shown"` or `"failed"` for each type: opens several of this module's own panel types at once, each at most once and without content, inside the asking panel's group as the manifest's [`panelLayout`](./manifest.md#panel-layout) lays them out. See [Opening several panels](#opening-several-panels). Only right after a real click or key press in the panel; one press covers the call (`PERMISSION_DENIED` otherwise); `INVALID_PARAMS` for an empty list, a type named twice or a type the module does not have (Tavora 0.23.29 and newer) |
| `panel.navigated` | `{ requestId, handled, ok }` | `null`; the answer to a `panel.navigate` event. The SDK sends it for you from `panel.onNavigate` (Tavora 0.17.18 and newer) |
| `panel.setContent` | `{ content }` | `null`; `content` is `{ id, title }` or `null`: what the panel shows now. `id` is your own, 1 to 200 characters; `title` is its full name, 1 to 200 characters, kept on one line. `INVALID_PARAMS` otherwise (Tavora 0.17.17 and newer) |
| `panel.isMaximized` | none | `true` while the panel fills the workspace (Maximize in its menu, or `panel.setMaximized`) (Tavora 0.20.20 and newer) |
| `panel.isOverGame` | none | `true` while the panel is over the game: Tavora lends it to the in-game layer while the user holds the layer open, in its spot there and see-through. Ask it when the page starts, since a page that loads while over the game hears no `panel.overGame` (Tavora 0.24.90 and newer). Panels over the game show no tooltips: Tavora hides the kit's tooltips and hover cards there, and `ui.tooltip.show` answers `false` |
| `panel.toggleOverGame` | none | `"opened"`, `"closed"`, `"off"` or `"unavailable"`: opens the in-game layer with just one panel of this module over the game, taking the keyboard, or closes the layer when it is open (the game gets its keyboard back). The panel is one the user put over the game in a setup on screen now: this one when it is, else the module's panel of this workspace used last. Nothing is added to a setup: with none Tavora tells the user where to add it (over a game) and answers `"unavailable"`, as over a game that owns the screen; `"off"` while overlays are off or stopped. `PERMISSION_DENIED` unless one of the module's own hotkeys was just pressed for this panel (one press, one call; a click doesn't count) (Tavora 1.0.94 and newer) |
| `panel.setDialog` | `{ open, width?, height? }` | `null`; `true` shows the panel big in a dialog centred over the workspace, with the module's name and a close button over the dimmed app, `false` puts it back in its slot. `width` and `height` are the page's size in it (240 to 2000, default 560 x 640); Tavora makes it fit the workspace. `true` only right after a real click or key press in the panel (`PERMISSION_DENIED` otherwise), or once within 10 seconds of the page starting for a panel whose launch reason is `add` (a welcome; that dialog doesn't close on a click beside it); over the game it closes the in-game layer and opens the dialog in Tavora, which comes to the front (Tavora 0.21.95 and newer; versions before this one did nothing over the game) |
| `panel.setDialogTitle` | `{ title }` | `null`; `title` is a string of 1 to 200 characters, or `null`. Changes the title in the frame of the panel's dialog (the module's name by default) while the dialog is open, for example to name the thing its settings are about; shown as plain text on one line. `null` goes back to the module's name. Nothing happens while no dialog is open, and the next one starts with the module's name again. Needs no click and no permission; `INVALID_PARAMS` for an empty or too long title (Tavora 0.23.71 and newer) |
| `panel.setMaximized` | `{ maximized }` | `null`; `true` makes the panel fill the workspace, as Maximize in its menu does, `false` puts it back. Nothing happens while the panel is the only one, as it fills the workspace already. `true` only right after a real click or key press in the panel (`PERMISSION_DENIED` otherwise) (Tavora 0.20.20 and newer) |
| `panel.ready` | none | `null`; the page has drawn what it shows first. Tavora keeps a new page hidden until it has filled in: after this call it shows the panel as soon as the calls the page made are answered, instead of waiting until they have been quiet for 150 ms. Only the first call after the page loads counts. Needs no click and no permission (Tavora 1.0.35 and newer; the SDK skips it on an older one) |
| `panel.setLive` | `{ state }` | `null`; `state` is any JSON up to 16 KB, or `null`. What this panel's [live view](#live-views) shows; `null` shows nothing. `QUOTA_EXCEEDED` when too big. Needs no click and no permission (Tavora 0.21.11 and newer) |
| `workspace.getViewport` | none | `{ width, height }` of the panel in CSS pixels |
| `ui.getLanguage` | none | the language of Tavora's own texts as a code, `"en"` or `"de"` for now; show your module in it, or in English when you have no translation |
| `ui.showMenu` | `{ items, at, side?, align? }` | the chosen item's `id`, or `null` when the user closed the menu; see [Menus](#menus) |
| `links.open` | `{ url }` | `null`; opens the web address (http or https, at most 2048 characters) where the user wants links from modules (Settings > Browser): in Tavora, as a new tab in the workspace's Browser panel (with none open, Tavora asks where), or in their own browser. With Shift + click (the main button, or a tap) or Shift + Enter it opens the other way; any other press with Shift follows the setting. Tavora reads Shift together with the press, in its isolated preload and from real events only, so there is nothing to pass on, but don't give Shift + click on a link another meaning. The 2048 characters also count for the address percent-encoded, as it is opened (`|`, `^`, `` ` ``, `{` and `}` count as three). The host must be a plain domain name (letters, digits, hyphens and dots; other scripts as punycode) or an IP address (`INVALID_PARAMS`), and an address with a user name or password is refused (`PERMISSION_DENIED`). Only right after a real click or key press in the panel, once per click (`PERMISSION_DENIED` otherwise); `INVALID_PARAMS` for anything but a web address. The same rules hold for both places, and the answer says nothing about where it opened or about the page |
| `blobs.list` | none | `BlobInfo[]` (`{ id, bytes, type, createdAt }`), oldest first |
| `blobs.usage` | none | `{ bytes, count, maxBytes, maxFileBytes }` for this module and workspace |
| `blobs.delete` | `{ id }` | `null` (also when the file did not exist); `INVALID_PARAMS` for an id the host did not make |
| `blobs.app.list`, `blobs.app.usage`, `blobs.app.delete` | as above | the same for the module's files shared by every workspace, see [Files](#files-blobs). Tavora 0.23.101+ |
| `ui.getTheme` | none | `{ mode, colors: { background, surface, text, textMuted, accent }, tokens, radius, toasts, font, style, tabOverflow }`: `tokens` holds every semantic colour by its shadcn-vue name (`THEME_TOKENS`, with `toast`, `toast-foreground` and the three `primary-fill` tokens always filled in), `radius` is in CSS pixels, `toasts` is where the user wants toasts (`bottom-center`, `bottom-right` or `top-center`; older Tavora leaves it out), `font` is the interface font the user picked as `{ id, family }` (`family` is a CSS `font-family` value whose files the page already has; older Tavora leaves it out, which means Inter), `style` is the design style the user picked as `{ id, name, looks, values }` (one look per part of `STYLE_LOOKS`, sizes in `STYLE_RANGES`; Tavora before `STYLE_TAVORA` leaves it out, which means Classic), `tabOverflow` is how the user reaches tabs that don't fit a row (`list` or `arrows`, Settings > Appearance > Too many tabs; Tavora before `TAB_OVERFLOW_TAVORA` leaves it out, which means `list`; `tabOverflowOf(theme)` reads it so, and treats a value it doesn't know as `list`) |
| `network.fetch` | `{ url, method?, headers?, body?, responseType? }` | `{ status, url, headers, body }`; needs the `network` capability, see [Network](#network) |
| `network.readPage` | `{ url }` | `{ status, url, title, html }`; isolated public page capture, same `network` grant, Tavora 0.19.3+ |
| `aiUsage.accounts` | none | `AiUsageAccountInfo[]` in the user's order; needs the `aiUsage` capability, see [Connectors](#connectors) |
| `aiUsage.read` | `{ accountId }` | `AiUsageReading`; needs the `aiUsage` capability |
| `systemInfo.info` | none | `SystemInfo`; this PC's processor, memory, graphics cards and drives. Needs the `systemInfo` capability, see [Connectors](#connectors). Tavora 0.21.1+ |
| `systemInfo.watch` | `{ blocks, intervalMs }` | `null`; sets what this panel watches, see [Connectors](#connectors). Needs the `systemInfo` capability |
| `systemInfo.connectionLog` | none | `{ outages }`; the drops of the connection in the last 30 days, newest first. Needs the `systemInfo` capability, see [Connectors](#connectors). Tavora 0.21.22+ |
| `systemInfo.clearConnectionLog` | none | `null`; empties that list. Needs the `systemInfo` capability, and only works for Tavora's own System Monitor, right after a click or key press (`PERMISSION_DENIED` otherwise). Tavora 0.21.22+ |
| `systemInfo.connectionSettings` | none | `{ enabled, target }`; whether the connection is watched and which address is pinged. Needs the `systemInfo` capability. Tavora 0.21.22+ |
| `systemInfo.setConnectionSettings` | `{ enabled?, target? }` | `{ enabled, target }`; changes what is given. A `target` that is not a public IPv4 address or a public name is `INVALID_PARAMS`. Needs the `systemInfo` capability, and only works for Tavora's own System Monitor, right after a click or key press (`PERMISSION_DENIED` otherwise); one change every 5 seconds (`QUOTA_EXCEEDED` after that). Tavora 0.21.22+ |
| `media.watch` | `{ on }` | `MediaState` (or `null` for `on: false`); starts or ends this panel's watch of what plays, see [Connectors](#connectors). Needs the `media` capability. Tavora 0.21.18+ |
| `media.control` | `{ session, action }` | `boolean`; asks the session's app to `playPause`, go to the `next` or `previous` song. Needs the `media` capability, a watch and a click, key press or the module's hotkey for that control just before |
| `systemInfo.apps` | none | `SystemApps`; the apps running now with their memory and CPU. Only for Tavora's own System Monitor, see [Connectors](#connectors). Tavora 0.21.21+ |
| `systemInfo.traffic` | none | `SystemTraffic`; what this PC downloaded and uploaded this week and month and the 3 months before. Only for Tavora's own System Monitor, see [Connectors](#connectors). Tavora 0.21.31+ |
| `discord.state` | none | `DiscordState`; starts the connection for this panel. Needs the `discord` capability, see [Connectors](#connectors) |
| `discord.connect`, `discord.allowControl` | none | `null`; only right after a real click or key press in the panel (`PERMISSION_DENIED` otherwise) |
| `discord.command` | `{ command, args }` | `DiscordResult`; one of `DISCORD_COMMANDS` |
| `discord.subscribe`, `discord.unsubscribe` | `{ event, channelId? }` | `null`; one of `DISCORD_EVENTS` |
| `discord.image` | `{ url }` | a small PNG as a `data:` address, or `null` |
| `overlay.publish` | `{ key, state }` | `null`; what the overlay for `key` shows now, on its stream link and over the game. Needs no capability since Tavora 0.20.51; before that it needed `overlay`. See [Stream overlays](#stream-overlays) (Tavora 0.19.26 and newer) |
| `overlay.remove` | `{ key }` | `null`; the overlay shows nothing until it is published again, and keeps its link. Needs no capability since Tavora 0.20.51 |
| `overlay.copyLink` | `{ key }` | `"copied"`: the link is on the clipboard; `"off"`: Stream overlays are off, and Tavora opened that setting. `"denied"`: the module asks for the connector on request and the user said no in Tavora's dialog (Tavora 0.19.32 and newer). Only right after a real click or key press in the panel, once per click (`PERMISSION_DENIED` otherwise) |
| `overlay.resetLink` | `{ key }` | `null`; the overlay gets a new link and the old one stops working. Needs the `overlay` capability |
| `overlay.showOverGame` | `{ key }` | `"shown"`: the overlay is over the game now, or already was; `"off"`: Game overlays are off, and Tavora opened Settings > Overlays & Streaming; `"full"`: the setup it lands in already has 8 items. Needs no capability. Only right after a real click or key press in the panel, once per click (`PERMISSION_DENIED` otherwise); `INVALID_PARAMS` for a module without an `overlay` page. See [Game overlays](#game-overlays) (Tavora 0.20.51 and newer) |
| `overlay.hideOverGame` | `{ key }` | `null`; takes this module's game overlay for `key` of the panel's workspace out of every setup it is in. Needs no click and no capability; nothing happens when there is none (Tavora 0.21.3 and newer) |
| `overlay.overGame` | none | `string[]`; the keys of this module's game overlays of the panel's workspace, whichever setups they are in. Needs no capability (Tavora 0.21.3 and newer) |
| `overlay.setSources` | `{ sources }` | `null`; what this panel can show over the game on its own: `sources` is a list of `{ key, name, group?, size?, grows?, sample? }`, at most `LIMITS.maxOverlaySources` (64), `key` the overlay key, `name` 1 to `LIMITS.maxOverlaySourceName` (100) characters shown as plain text, `group` for a group of things shown as one line, `size` `{ width, height }` in pixels of a 1080 px high game window (1 to 4000), `grows` for a frame that follows `size` (see below; Tavora 0.23.94 and newer), `sample` what the frame shows on the Overlay page while nothing is published (see below; plain JSON, at most `LIMITS.maxOverlayStateBytes` (16 KB) each and `LIMITS.maxOverlaySamplesBytes` (64 KB) for the list; `SOURCE_SAMPLE_TAVORA` and newer). The last call wins; an empty list says there is nothing to show right now, and the panel is still not offered as a whole. See [Offering overlays on the Overlay page](#offering-overlays-on-the-overlay-page). Needs no click and no capability; `INVALID_PARAMS` for a bad entry or a key twice, `QUOTA_EXCEEDED` for too many (Tavora 0.23.43 and newer) |
| `overlay.openPage` | none | `null`; shows Tavora's Overlay page, where the user adds the module's overlays to their game and arranges them, and closes the panel's dialog if it is open. Takes no key and tells the module nothing. Needs no capability. Only right after a real click or key press in the panel, once per click (`PERMISSION_DENIED` otherwise); refused for a panel in the game layer (Tavora 0.23.77 and newer) |
| `overlay.preview` | `{ key }` | `null`; opens a small Tavora window showing the overlay for `key` at its real size, on a dark, light or checkered background, so the user can see how it looks. One window per overlay; a second call brings it forward. Needs no capability and works whether Game overlays and Stream overlays are on or off. Only right after a real click or key press in the panel, once per click (`PERMISSION_DENIED` otherwise); `INVALID_PARAMS` for a module without an `overlay` page. See [Overlay preview](#overlay-preview) (Tavora 0.21.3 and newer) |
| `overlay.deletePicture` | `{ id }` | `null`; drops one of this module's [overlay pictures](#overlay-pictures) of the panel's workspace; nothing happens when there is none. Needs no click and no capability; `INVALID_PARAMS` for an id Tavora can't have made (`OVERLAY_PICTURES_TAVORA` and newer) |
| `overlay.clearPictures` | none | `null`; drops every [overlay picture](#overlay-pictures) of this module in the panel's workspace. Needs no click and no capability (`OVERLAY_PICTURES_TAVORA` and newer) |
| `clipboard.writeText` | `{ text }` | `null`; puts plain text on the clipboard. Not empty, at most 1 MiB as UTF-8 (`INVALID_PARAMS`, `QUOTA_EXCEEDED`). Only right after a real click or key press in the panel, once per press (`PERMISSION_DENIED` otherwise). Needs no capability. See [Clipboard](#clipboard) (Tavora 0.25.23 and newer) |
| `hotkeys.list` | none | `{ action, target }[]`: the hotkeys the user set for this module in the current workspace, never the keys. See [Hotkeys](#hotkeys) (Tavora 0.19.26 and newer) |
| `hotkeys.set` | `{ action, target, label }` | `"set"`, `"removed"` or `"cancelled"`: what the user did in Tavora's hotkey dialog. Only right after a real click or key press in the panel (`PERMISSION_DENIED` otherwise); `INVALID_PARAMS` for an action the manifest does not list |
| `hotkeys.remove` | `{ target, action? }` | `null`; removes the target's hotkeys, or only the one for `action` |

### Where data lives

| Kind | Scope | Removed when |
| --- | --- | --- |
| `storage` | module + workspace, shared by all its panels | never by closing panels; with the module's data in Settings > Modules |
| `storage.app` | module, shared by all its panels in every workspace | never by closing panels or deleting a workspace; with the module's data in Settings > Modules |
| `documents` | module + workspace, shared by all its panels | as above |
| `blobs` (pictures, PDFs, sounds) | module + workspace, shared by all its panels | the workspace is deleted from the Trash; never by closing panels |
| `blobs.app` | module, shared by all its panels in every workspace | never by closing panels or deleting a workspace; with the module's data in Settings > Modules |
| `panel` state | one panel instance | the panel is closed |
| panel content (`panel.setContent`) | one panel instance | the panel is closed |

A module never sees another module's data, or its own data for another workspace (except what it keeps in `storage.app` for every workspace). `storage.app` has the same limits as a workspace's `storage`; use it for settings the user expects to stay the same from workspace to workspace. Data belongs to the module's id together with who published it (the key that signed its zip, or "local" for an unsigned folder), so a module from another publisher with the same id starts with nothing.

### Files (blobs)

A module can keep pictures, PDF files and sounds that are too big for a document: up to 50 MB each and 500 MB together per module and workspace. They live in a folder Tavora manages (`module-blobs` in its data folder by default; the user can move it in Settings > Modules), shared by all of the module's panels, and are removed with the workspace.

`sdk.blobs.app` (Tavora 0.23.101 and newer) is the same for files the module shares across every workspace, such as a sound library the user builds once: `put`, `url`, `list`, `usage` and `delete`, at `/_app-blobs/`, with limits of their own (50 MB each, 500 MB together per module). They stay when a workspace is deleted and go with the module's data in Settings > Modules. Set `minTavora`, or check `sdk.supports("blobs.app.put")`.

- **Storing:** `sdk.blobs.put(file)` sends the file to the module's own address, `POST /_blobs/`, as the request body, so it is streamed to disk and never held in memory whole. The answer is a `BlobInfo`: `id` (32 lowercase hex characters chosen by the host), `bytes`, `type` and `createdAt`. A module never names a file. At most 4 files are stored at once for a module in a workspace; up to 16 more wait their turn, and any past that fail with `BAD_REQUEST`. When the user moves the pictures folder, `put` can fail until the move is done (`INTERNAL`), also for a file that is already on its way; try again then.
- **Showing:** `sdk.blobs.url(id)` is the address to use as an image source (`GET /_blobs/<id>`). It only works from the module's own page. For a sound, `fetch` it and decode it with Web Audio (`decodeAudioData`), or use it as an `<audio>` source.
- **What is accepted:** PNG, JPEG, GIF and WebP pictures, PDF files and (Tavora 0.23.101 and newer) MP3, Ogg and WAV sounds, judged by the first bytes of the file itself (`%PDF-` for a PDF; an ID3 tag or an MPEG layer III frame for an MP3, `OggS` for Ogg, `RIFF`…`WAVE` for WAV), never by its name or type. Anything else (SVG, BMP, other documents, scripts) is refused with `INVALID_PARAMS`. Over the limits it is `QUOTA_EXCEEDED`, and nothing is left behind.
- **Serving:** each file is sent with its real type, `X-Content-Type-Options: nosniff` and a policy that lets it load nothing, so a picture can only be shown. A PDF also carries `Content-Disposition: attachment`: Tavora never shows it as a page, the module reads the bytes and draws them itself. The SDK exports `PICTURE_TYPES` (the four pictures), `AUDIO_TYPES` (`audio/mpeg`, `audio/ogg`, `audio/wav`) and `BLOB_TYPES` (all of them and `application/pdf`). A Tavora from before PDF or sound support refuses that file with `INVALID_PARAMS`.

### Clipboard

`sdk.clipboard.writeImage(png)` puts a picture on the system clipboard so the user can paste it into any app. The PNG is sent to the module's own address, `POST /_clipboard/`, as the request body. `sdk.clipboard.writeText(text)` does the same for plain text, as a normal call (Tavora 0.25.23 and newer; check `sdk.supports("clipboard.writeText")`). The browser's own Clipboard API doesn't work in a panel: Tavora gives a panel no browser permissions. The kit's `copyText` and `copyImage` use these calls, and fall back by themselves on an older Tavora and outside Tavora.

- **Only after the user did something:** it must follow a real click or key press in the module (within 2 seconds), and one press copies one picture; otherwise it is refused with `PERMISSION_DENIED`. Call it from the click handler of the button.
- **Only a complete PNG:** the host checks every part of the file before using it (`INVALID_PARAMS` for anything else, such as a different format, a cut-off or damaged file, or a picture over 16384 pixels on a side or 40 million pixels; older versions of Tavora took up to 100 million), and a file over 20 MB is `QUOTA_EXCEEDED`.
- **Text:** plain text only, not empty, at most 1 MiB as UTF-8 (`INVALID_PARAMS`, `QUOTA_EXCEEDED`). The same press rule applies: one press copies once, shared with the picture calls.
- **Write only:** a module cannot read the clipboard.

### Saving pictures

`sdk.pictures.save(png, name)` saves a picture as a `.png` file where the user says. Tavora's save dialog opens in the folder they last saved a picture to, at first Tavora's own folder in their Pictures (`Pictures\Tavora`), with `name` filled in. The PNG is sent to the module's own address, `POST /_pictures/?name=…`, as the request body, and the answer is `{ fileName }`, the name the file was saved under, or `null` when the user closed the dialog. Tavora 0.20.16 and older save in `Pictures\Tavora` without a dialog.

- **Only after the user did something:** the same as the clipboard, one picture per click or key press within 2 seconds, otherwise `PERMISSION_DENIED`. A press used for the clipboard is used up for saving too.
- **Only a complete PNG,** with the same checks and limits as the clipboard, except that a picture may have up to 100 million pixels (`INVALID_PARAMS`, `QUOTA_EXCEEDED`).
- **The user picks the file:** `name` is a suggestion. Tavora takes out anything a file name cannot hold (slashes, colons, control characters, leading and trailing dots), shortens it to 80 characters, uses `Picture` when nothing is left, adds `.png`, and adds ` (2)`, ` (3)` and so on when the folder already has it. Only the user chooses the folder and name, and a file is replaced only when they confirm that in the dialog. A module cannot choose the folder or the type, and never learns where the file went.

### Menus

`sdk.ui.showMenu(request)` shows a menu that Tavora draws above every panel, in its own style and theme. A menu inside your page is cut off at the panel's edge; this one is not.

- **Only after the user did something:** call it from the click, right-click or key press that asked for it (within 2 seconds); each press opens one menu, otherwise `PERMISSION_DENIED`. One menu shows at a time: a new one closes the last, and Esc, a click elsewhere or switching workspaces closes it too. It resolves with the chosen item's `id`, or `null`.
- **Where:** pass the element the menu is for as `anchor` (the button for a dropdown, the right-clicked row for a context menu); the SDK reads its box when you call. On the wire that box is `at`, in your panel's CSS pixels from its top left corner (`getBoundingClientRect()` values: `{ x, y, width, height }`), and `at` still works if you have no element. The menu opens next to it, never on top of it or at the pointer. `side` (`"bottom"`, `"top"`, `"right"`, `"left"`; default bottom) and `align` (`"start"`, `"center"`, `"end"`; default start) say where it opens when there is room; Tavora keeps it inside the window.
- **What:** `items` is a list of entries:
  - `{ type: "item", id, label, hint?, color?, checked?, radio?, disabled?, disabledReason?, danger? }`: `id` is what you get back (unique in the menu, up to 64 letters, digits, `.`, `_`, `:` or `-`). `hint` is small text on the right, such as a shortcut. `color` adds a dot: `#rgb`/`#rrggbb`, a colour function of numbers such as `oklch(0.7 0.17 150)`, or `transparent` for an empty ring. `checked` shows a check mark (a dot with `radio`); in a list where any item sets it, the others keep the column so labels line up. `danger` makes it red, except while it is switched off.
  - **Say why an item is off** with `disabledReason` next to `disabled: true`: a short sentence on one line, up to 120 characters ("Already used by another line."). The item stays reachable with the pointer and the arrow keys and can't be picked. It shows the reason in its row where the hint sits, instead of the hint; a long one is cut with "…", and screen readers get all of it. A disabled item without a reason is skipped, as before. A reason on an item that is on, or with a line break, is `INVALID_PARAMS`. Tavora 0.25.68 and newer: check `sdk.supports("ui.showMenu.disabledReason")`. On an older Tavora the SDK shows the reason as the item's `hint` when it has none (cut to 30 characters) and leaves it out otherwise; a raw caller leaves it out itself.
  - `{ type: "separator" }` and `{ type: "heading", label }`.
  - `{ type: "submenu", label, color?, disabled?, items }`: one level only; its items hold no further submenus.
- **Text only:** labels are plain text (at most 80 characters, hints 30, reasons 120), never HTML, and a menu holds at most 100 entries, submenus included. Anything else is `INVALID_PARAMS`. There are no sliders or other controls in menus; keep those in your page.

```ts
button.addEventListener("click", async () => {
  const choice = await tavora.ui.showMenu({
    anchor: button,
    align: "end",
    items: [
      { type: "item", id: "rename", label: "Rename", hint: "F2" },
      { type: "item", id: "pin", label: "Pin", disabled: true, disabledReason: "Already pinned." },
      { type: "submenu", label: "Color", items: [{ type: "item", id: "red", label: "Red", color: "#e5675a", radio: true, checked: true }] },
      { type: "separator" },
      { type: "item", id: "delete", label: "Delete", danger: true },
    ],
  });
  if (choice === "rename") startRename();
});
```

### Network

A module's page has no network of its own: it cannot fetch, load remote images or open sockets. It names the hosts it needs in [`permissions.network`](./manifest.md), and once the user has granted them, `sdk.network.fetch(url, init)` asks Tavora to make the request. The user is asked when they first add the module; until they agree, the handshake reports no `network` capability and every call fails with `PERMISSION_DENIED`. When an update asks for more hosts, what was granted keeps working and the module's panels offer the user to review the new ones. The user can take a grant back at any time in Settings > Connections > Website access, which removes the module's panels.

- **Which addresses:** only `https:` on the standard port (except a program on this PC, below), to a host the module lists and the user granted, without a user name or password. A redirect is followed only to such an address too (at most 5); anything else is `PERMISSION_DENIED`. A granted name that points to this PC or the local network is refused as well.
- **Params:** `method` is `GET` (default), `HEAD`, `POST`, `PUT`, `PATCH` or `DELETE`; `headers` is an object of text values; `body` is text (send binary data as base64 or JSON), not allowed with `GET` and `HEAD`; `responseType` is `"text"` (default, read as UTF-8) or `"base64"` for pictures and other binary answers.
- **Set by Tavora:** `Cookie`, `Host`, `Origin`, `Referer`, `User-Agent` (`Tavora/<version> (module <id>)`), `Accept-Encoding`, `Connection`, `Content-Length`, `Transfer-Encoding` and the other transfer headers, `Proxy-*` and `Sec-*` cannot be sent (`INVALID_PARAMS`). No cookies are sent or kept. On a redirect to another host, `Authorization` is dropped.
- **The answer:** `status`, the final `url`, `headers` with lowercase names (without `Set-Cookie`), and `body`. Compressed answers are unpacked. An error status such as 404 or 500 is an answer, not an error.
- **Limits:** at most 5 MB of body (after unpacking; `QUOTA_EXCEEDED` otherwise), 15 seconds per request including redirects, and 6 requests at once per panel (Tavora refuses a seventh with `BAD_REQUEST`, `at most 6 network requests at once`). When no answer comes at all (unknown host, refused connection, certificate error, too slow), the error is `NETWORK_ERROR`.
- **Bursts:** the SDK (0.5.3 and newer) holds calls over the 6 back and sends them in the order made as slots free up, so a burst, such as subscribing to several Twitch EventSub events after the welcome, goes through instead of failing; it works the same on an older Tavora. At most 64 wait (`LIMITS.maxNetworkWaiting`), each at most 30 seconds for a slot (`LIMITS.networkWaitMs`); past that the call fails with `NETWORK_BUSY` and nothing is sent. Space such bursts out, or send fewer at once. `sdk.network.fetch(url, { signal })` takes an `AbortSignal`: a call still waiting leaves the queue unsent, a sent one rejects at once with the signal's reason but may still reach the server.
- **To show a picture** from a granted host, ask for `responseType: "base64"` and use a `data:` address, or store it with `blobs.put`.
- **A program on this PC** (such as a game's local API): list it as `localhost:<port>` (port 1024 to 65535) and set `minTavora` newer than 0.23.111. Read it with `sdk.network.fetch("http://localhost:6119/game")` (`127.0.0.1` works too). Only `GET` and `HEAD`, `http` or `https` (a self-made certificate is accepted), no redirects; Tavora's own ports and a few sensitive ones (debuggers, Docker, Discord's local RPC) are always refused with `PERMISSION_DENIED`. A program that isn't running gives `NETWORK_ERROR`.

### Folders

A module that lists folders in `permissions.folders` (Tavora 0.23.113 and newer) can read them once the user allowed them, with the `folders` capability. Every call names a folder by its manifest `path` (`"Documents/My Game"`, `"AppData/LocalLow/Company/Game"` from Tavora 0.24.44, `"AppData/Local/Game"` and `"AppData/Roaming/Game"` where `sdk.supports("folders.appdata")` is true, or `"Steam cloud/892970"`, by the game's Steam app id, where `sdk.supports("folders.steamCloud")` is true) and every file by its path inside it, joined by `/`; the module never learns where the folder is. A folder in `AppData/Local` or `AppData/Roaming` is only there once the user chose it in the folder dialog, which Allow opens; until then, and on another PC, `folders.state` says `missing`, and `folders.choose` takes only that folder. The same goes for a folder in `Steam cloud`, where `folders.choose` takes only the game's folder in one of this PC's Steam accounts; the module never learns which. When such a folder isn't there (or Steam isn't), Allow opens no dialog for it, and `folders.choose` asks for it later. An entry can list exact file names, and patterns with `*` for files without an extension, in `files` from the Tavora `sdk.supports("folders.files")` is true for (`FOLDER_FILES_TAVORA` in `@tavora/sdk/protocol`); every call takes them like files of a `read` extension. When something goes whose name is listed or matches a pattern, `folders.changed` asks for a new listing (`rescan`) instead of naming it in `removed`, as it may have been a folder. Nothing in a folder that starts with a dot (`.git`) is listed, read, shown or reported: a path through one is `PERMISSION_DENIED`, whether or not it is there. The same goes for a file whose name starts with a dot or often holds a secret, whatever the manifest lists.

- `folders.state({ folder })`: `{ found: true }`, or `{ found: false, reason }` with `"missing"` (not where the manifest says; offer `folders.choose`) or `"not-granted"`.
- `folders.list({ folder })`: `{ files: [{ path, size, modifiedAt, readable }], truncated }`, the files of the manifest's extensions, names and patterns in the folder and its subfolders, up to 8 deep and 20,000 files (`truncated` past that, or past 5,000 folders). `readable` is false for `names` extensions. Links, junctions and browser profiles (see [Security](../guide/security.md#folders-on-this-pc)) are left out.
- `folders.read(folder, path)` (SDK): POSTs `{ folder, path }` to `/_folders/read` in the module origin and returns a Uint8Array, at most 50 MB, for a file of a `read` extension or matched by `files`. Two reads at a time per module. A path with `..`, a drive or a backslash is `INVALID_PARAMS`; a file the manifest doesn't let it read is `PERMISSION_DENIED`; a file that is gone, or that a link puts outside the folder, is `BAD_REQUEST`.
- `folders.readRange(folder, path, { offset, length, ifModified? })` (SDK, Tavora 1.0.12 and newer, `sdk.supports("folders.readRange")`): POSTs `{ folder, path, offset, length, ifModified }` to the same address and returns `length` bytes from `offset` of a file it may read, of any size, fewer at its end (`FolderRange`). `length` is 1 to 16 MB (`MAX_FOLDER_RANGE_BYTES`, `QUOTA_EXCEEDED` past it), `offset` at most the file's size (`INVALID_PARAMS` past it). With `ifModified`, the file's `modifiedAt` from `folders.list`, a file that changed since answers `CONFLICT`, and so does one that changed while it was read (a game's update): list again. `folders.read` and `folders.readRange` together read at most 1 GB a minute per module (`FOLDER_READ_BUDGET_BYTES`; `QUOTA_EXCEEDED`, try again in a minute) and share the two reads at a time.
- A game's install folder (`Game/<game>` in `permissions.folders`, Tavora 1.0.12 and newer, `sdk.supports("folders.game")`) works with every call here; only the paths of its `files` show. Tavora reads files on the drive only, never a running game.
- `folders.watch({ folder, on })`: while on, the panel gets `folders.changed` with `{ folder, changed, removed, rescan }` about a moment after files it may see were added, changed or removed; `rescan` asks for a new listing (a folder came or went, or too much changed at once). The SDK's `folders.watch(folder, fn)` returns a function that stops it. Watches end when the panel closes, the grant is taken back, the user chooses another folder or another one takes its place: watch again after `folders.choose`.
- `folders.choose({ folder })`: after a real click or key press, opens the system's folder dialog so the user can show Tavora where the folder is; `true` when they chose one Tavora accepts (not a drive, their own folder, AppData outside a game's folder, anything in AppData's Local or Roaming or Steam's `userdata` for a folder that isn't there itself, a dot-folder, or Tavora's data). List it again after that.
- `folders.showInFolder({ folder, path })` (Tavora 0.23.116 and newer): after a real click or key press, selects the file in Explorer, like `files.showInFolder` does for a picked file; `null` back, nothing else. The path follows the same checks as a listing, and the file must be one the manifest lists (`read`, `names` or `files`, as a listing shows). A path with `..`, a drive or a backslash is `INVALID_PARAMS`; another file is `PERMISSION_DENIED`; a folder that isn't there is `BAD_REQUEST` (as for a read). A file that is gone (or only a link or short name for something else) selects the folder it was in instead; when that folder isn't there either, or isn't exactly the path asked for, nothing is shown and the answer is still `null`, so the answer never tells which subfolders exist. Nothing is opened or launched. Not while the panel is over the game.
- `folders.save(folder, files, { title? })` (SDK, Tavora 1.0.13 and newer, `sdk.supports("folders.save")`): has Tavora save whole files where the folder's `save` patterns allow (see [Saving files](../guide/security.md#saving-files)). Each file is `{ path, text | bytes, ifModified, label? }`: `ifModified` is the `modifiedAt` from `folders.list` of the file it replaces, or `null` for a new one; `text` is saved as UTF-8 exactly as given; `label` (up to 60 characters) and `title` (up to 80) are shown as the module's words. After a real click or key press only. Tavora's own dialog shows every file, new or replaced, with what changes in it, and saves after the user's yes, keeping the files it replaces for Undo in Tavora; the answer is `[{ path, replaced }]`, or `null` when they said no. Nothing is saved unless every file can be: a file that changed since it was read, or a new one that is there by now, answers `CONFLICT` with `paths`; list again and ask again. A folder a pattern's `*` stands for must be there already (`BAD_REQUEST` otherwise); other folders Tavora makes. At most 100 files, 50 MB each, 200 MB in all (`QUOTA_EXCEEDED`). Not while the panel is over the game or runs out of sight with it. On the wire it is two steps: `folders.saveStart({ folder, files: [{ path, size, text, ifModified, label? }], title? })` takes the click and checks the list, answering `{ upload }`; then the page POSTs the files' bytes, one after another in that order, to `/_folders/save/<upload>` in the module origin, which answers `{ saved }` once the user did. An upload id is good once, for 30 seconds, for the same module and workspace. A `text` file must be UTF-8 without a NUL (`INVALID_PARAMS`); a name in a path may have 200 characters at most, and no hidden marks or `~` with a digit after it.

See [Security](../guide/security.md#folders-on-this-pc).

### Organizing files

A module that lists folders in `permissions.organize` (Tavora 1.0.10 and newer; set `minTavora` newer than `1.0.9` or check `sdk.supports("organize.run")`) can have Tavora rename files in them and move them into folders, once the user allowed it, with the `organize` capability. It is a grant of its own, apart from the one to read the folder, and the module also lists the same folder in `permissions.folders`. Tavora does the renaming and moving, never the module: there is no call to write, copy, replace or delete a file, the module never learns where the folder is, and what is in a file never changes. Every call names the folder by its manifest `path` and every file by its path inside it, as `folders.list` gives it. Tell a file by what is in it, not by its path or name, since both change.

```ts
type OrganizeFile = { path: string; name: string; folders: string[] };
```

`name` is the new name without the extension, which stays, and `folders` are the folders it goes into, one in the other, below the folder its kind lives in (for a replay, its own `Replays/Multiplayer`); none keeps it there. A name or folder Windows doesn't take as it is, one that starts with a dot or often holds a secret, more than 4 folders, a folder name over 64 characters or a name over 180 is `bad-name`. See [Security](../guide/security.md#organizing-files) for every rule.

- `organize.state({ folder })`: `{ allowed, automatic }`. `allowed`: Tavora may organize files in that folder for the module now. `automatic`: the user has Automatic on. It needs no grant.
- `organize.run({ folder, files })`: organizes `files` (1 to 2,000, each path once), old ones too. After a real click or key press. Tavora's own dialog first lists every old and new name and folder, and nothing moves before the user's yes: the answer is `null` when they said no, otherwise one result per file. Not while the panel is over the game or runs out of sight with it.
- `organize.runNew({ folder, files })`: organizes new files without a click or a dialog, only while the user has Automatic on (`PERMISSION_DENIED` otherwise) and only files that last changed after they turned it on, each once: a file from before and one organized before come back `not-new`. It works in a panel that runs with its game. One result per file.
- `organize.setAutomatic({ folder, on, example? })`: after a real click or key press, turns Automatic on or off and answers whether it is on now. Turning it on opens Tavora's own question and answers `false` when the user says no. `example` is one of the user's files as it would be organized; Tavora checks it like any other and shows it in the question, and nothing moves. Turning it off needs no question. A panel that runs out of sight with its game can't call it, and over the game it can only turn it off.

A result is `{ path, to }`, where the file went inside the folder (a taken name gets a number, as in `name (2)`), or `{ path, skipped }` with a reason:

| `skipped` | Meaning |
| --- | --- |
| `missing` | The file isn't there, or Tavora can't tell it apart from another (a link, a short name, a second name, a drive without file ids). |
| `in-use` | Another program uses it. Try again later. |
| `not-finished` | It changed less than 10 seconds ago. Try again later. |
| `not-allowed` | Not a file, type or place Tavora organizes (also a type Tavora's file rules took out), or the user took the grant back. |
| `bad-name` | The new name or a folder can't be used. |
| `name-taken` | The name and every number behind it is taken. |
| `unchanged` | The file is there already. |
| `not-new` | `organize.runNew` only: from before Automatic was turned on, or organized before. |

There is no undo: a file keeps the name and folder it got. If your module needs a way back, organize the files again with their old names. A call without the grant is `PERMISSION_DENIED` with `capability: "organize"`; a shape that isn't `{ path, name, folders }`, a path listed twice or more than 2,000 files is `INVALID_PARAMS`; a folder that isn't there is `BAD_REQUEST`; and `CONFLICT` means the grant or the folder changed while the user was asked: call again. The event `organize.changed` tells when something was organized, or Automatic changed, here, in another panel or in Settings: ask `organize.state` again.

The memory host of `@tavora/sdk/testing` grants `organize` like every capability. Unless a test scripts an answer, `organize.state` says `{ allowed: true, automatic: false }`, `organize.run` says `null`, `organize.runNew` says `[]` and `organize.setAutomatic` says `false`.

See [Security](../guide/security.md#organizing-files).

### Isolated public pages

`sdk.network.readPage(url)` is an optional public-page fallback when a source needs
its own scripts to render. Set `minTavora` to `0.19.3` or newer. It accepts no script,
selector or interaction. The hidden sandbox uses a new session with no user sign-ins,
and only granted HTTPS domains; it closes after capturing HTML. A module parses that
HTML as untrusted data and must never evaluate scripts extracted from it. Verification
and login pages fail with `NETWORK_ERROR`; attach a file as a fallback. There is one
active page import per module (`BAD_REQUEST` otherwise), a 30-second deadline and a
5 MiB returned-HTML limit. Panel disconnect cancels the import. Resource and connection
limits and DNS protection are described in the [security model](../guide/security.md#isolated-public-page-importing).

### Connectors

A connector is a part of Tavora that reaches outside the module's panel, such as a sign-in or streaming software on this PC, and lets a module use it without ever seeing what is behind it. A module asks for one in [`permissions.connectors`](./manifest.md); the user agrees when they first add the module, and can take it back in Settings > Connections. Until then the handshake reports no capability for it and its calls fail with `PERMISSION_DENIED`.

**`ai-usage`** (capability `aiUsage`, `sdk.connectors.aiUsage`): the Claude and Codex accounts the user set up in Settings > Connections > AI usage, by the folder of each CLI profile. Tavora reads each account with its own login and hands over only the answer.

- `aiUsage.accounts` gives `{ id, provider, label, plan }` per account, in the user's order: `provider` is `"claude"` or `"codex"`, `plan` a name such as `"Pro"` or `"Max 5×"`, or `null`. The profile folder is never given out. The `aiUsage.accountsChanged` event says the list changed.
- `aiUsage.read` gives `{ status, retryAfterMs, answer, email, plan, readAt }`. `status` is `ok`, `sign-in` (no usable subscription login), `rate-limited` (wait `retryAfterMs`), `api-key` (the profile uses an API key, which has no subscription allowance), `cli-missing` (the Codex command line is not installed) or `unavailable`. For `ok`, `answer` is the provider's answer as it came: Claude's usage answer (undocumented, it may change) or the result of the Codex app-server's `account/rateLimits/read`. `email` is who is signed in, when the provider says; keep it in memory only. `readAt` is an ISO 8601 time.
- Tavora reads each account at most once a minute for all modules together; asking sooner gives the last reading again, and a provider's wait applies to every module. One read can take up to 40 seconds while the Codex command starts. An unknown `accountId` is `INVALID_PARAMS`.

**`system-info`** (capability `systemInfo`, `sdk.connectors.systemInfo`, Tavora 0.21.1+): this PC's hardware and how busy it is. Tavora reads Windows' own performance counters inside its process, the same numbers Task Manager shows. It starts no helper program, uses no driver and no sensor, and sends nothing anywhere. A module gets numbers and names only, never a path, a serial number or a file name.

- `systemInfo.info` gives `{ cpu: { model, threads }, ramBytes, gpus, drives }`. `gpus` lists the graphics cards as `{ id, name, dedicated, vramBytes }` without software adapters; `id` is the card's LUID such as `"0x00000000_0x0001defc"`, `dedicated` means 512 MB or more of its own memory. `drives` lists the drives with a letter as `{ id: "C:", label, kind, totalBytes }`; `kind` is `internal`, `removable`, `network` or `other`, CD and DVD drives are left out, and a network drive has an empty `label` and no size, because asking it can hold everything up. Tavora reads it once and keeps it; ask again after `systemInfo.drivesChanged`.
- `systemInfo.watch` takes `{ blocks, intervalMs }` and replaces what this panel watched before. `blocks` may hold `cpu`, `gpu`, `ram`, `tavora` (each `true` or `false`) and `drives` (up to 26 letters such as `"C:"`); anything else, or an `intervalMs` other than 1000, 2000, 5000, 15000 or 60000, is `INVALID_PARAMS`. Empty `blocks` stop watching. A first `systemInfo.snapshot` follows almost at once, then one every `intervalMs`.
- Tavora reads the PC only while at least one panel that is shown watches something, and opens only the counters those panels need. A panel that is hidden, minimized or covered gets no snapshots and counts for nothing; when it is shown again it gets a snapshot at once. With no watching panel nothing runs at all. Panels share one reader, so more panels cost almost nothing.
- A `systemInfo.snapshot` holds `at` (milliseconds since 1970), `intervalMs` and only the blocks the panel asked for. `cpu` is `{ usage, peak, cores }`, `gpus` is `{ id, usage, peak, vramUsedBytes, temperatureC, clockMhz, powerW }` for each graphics card, `ram` is `{ usedBytes, totalBytes }`, `drives` is `{ id, connected, freeBytes, totalBytes, readBytesPerSec, writeBytesPerSec }` for each drive asked for, in that order, and `tavora` is `{ cpu, memoryBytes }` for Tavora itself. Percentages run from 0 to 100 with one decimal. `usage` is the average since the last snapshot, as Task Manager counts (a graphics card is as busy as its busiest kind of work, such as 3D). `peak` is the busiest second since the last snapshot when `intervalMs` is 5000 or more, and the same as `usage` below that. A drive that is gone (an unplugged USB stick) has `connected: false`, `null` sizes and speeds of 0. `temperatureC` (whole degrees Celsius of the graphics chip), `clockMhz` (graphics clock) and `powerW` (watts with one decimal) come from NVIDIA's own library on the PC and are only there for NVIDIA cards, in Tavora 0.21.8 and newer; for other cards, or when a card doesn't say, they are `null`, and older Tavora leaves them out. A block Windows can't read right now is left out.
- `systemInfo.drivesChanged` says a drive letter appeared or went away; ask `systemInfo.info` again. It comes only while the panel watches.
- `systemInfo.apps` (Tavora 0.21.21+) is only for Tavora's own System Monitor; every other module gets `PERMISSION_DENIED`, with the grant or without. It gives `{ apps, usedBytes }`: `apps` lists each running app once, its processes taken together, as `{ name, memoryBytes, cpu, windows }`, the biggest first. `name` is the program's file name without `.exe` and with a capital first letter, `memoryBytes` is its private working set (Task Manager's Memory column), `cpu` is its share of the whole PC since the last call with one decimal (`null` on the first call after a while), and `windows` marks Windows' own processes. `usedBytes` is the memory the PC uses in all. Tavora reads the list with one call into Windows that opens no process, only when asked; outside Windows `apps` is empty.
- `systemInfo.traffic` (Tavora 0.21.31+) is only for Tavora's own System Monitor; every other module gets `PERMISSION_DENIED`, with the grant or without. It gives `{ week, months }`: this week (from Monday, local time) and this month with the 3 months before it, newest first, each `{ start, end, downBytes, upBytes, countedFrom }`. The numbers are Windows' own, the record behind Settings > Network > Data usage, which Windows keeps whether Tavora runs or not: every network the PC used (wired, Wi-Fi, mobile), not VPNs and other virtual adapters, whose traffic already goes through a real one. Windows keeps the record for 60 days, so Tavora keeps each month's totals in its data folder once the month is over. `countedFrom` is where the record of a period begins: `start`, a later time when it begins inside the period, or `null` with `null` bytes when there is none. Tavora reads Windows' record only when asked, at most every 5 minutes; outside Windows the bytes are `null`.
- Outside Windows the connector answers with the processor and memory only: no graphics cards, no drives and no `cpu`, `gpus` or `drives` in snapshots.
- **The connection** (Tavora 0.21.22+). Add `connection: true` to `blocks` and each `systemInfo.snapshot` carries `connection`: `{ state, routerMs, internetMs, routerFound, lossPercent, downMbit, upMbit, target, since }`. `state` is `online`; `offline` (Windows says there is no network); `no-router` (the router answered before and has lost 3 pings in a row, and the internet is down too); `no-internet` (3 pings in a row to `target` were lost, and the router answers, is not found or never answers pings); or `off` (the watcher is switched off, so there are no readings). A drop keeps the worst of these it had, so it does not flip back and forth. `routerMs` and `internetMs` are the last ping in milliseconds, `null` when lost; `routerFound` is `false` when Tavora found no router. `lossPercent` is the share of the last 100 pings lost, the worse of the router and the internet, 0 to 100 with one decimal. `downMbit` and `upMbit` are the megabits per second through the network adapter in use since the last check (not a speed test), `null` before the second check. `target` is the address pinged on the internet and `since` when the current drop began (`null` while online).
- **The watcher runs by itself.** While a System Monitor panel exists in any workspace and the user granted it System info, Tavora pings the router and `target` every 5 seconds, shown or not, and logs drops. That is one ICMP echo to each (the router is the next hop on the way to the internet, found by Tavora), one question to Windows whether it is online, and one read of the adapter's counters; it starts no program and sends nothing else (a `target` that is a name is also looked up with the PC's name server, at most every 5 minutes, and only a public address is pinged). A drop begins when Windows says there is no network or 3 pings to `target` in a row are lost; single losses only count towards `lossPercent`. It ends with the first answer. `connection` is only in snapshots when the panel asks, and the watcher costs nothing when the module is not there. `systemInfo.connectionChanged` carries the same `connection` when the state changes (a drop begins, changes kind or ends); it comes only while the panel watches `connection` and is shown, and is the moment to ask `systemInfo.connectionLog` again.
- `systemInfo.connectionLog` gives `{ outages: [{ start, end, kind, durationMs }] }`, newest first. `start` and `end` are milliseconds since 1970 (`end` is `null` while the drop goes on), `kind` is `offline`, `no-router` or `no-internet`, and `durationMs` is how long it lasted so far. Tavora keeps drops for 30 days, per PC, and `systemInfo.clearConnectionLog` empties the list (a drop that still goes on stays). `systemInfo.setConnectionSettings` is for the whole PC, not one panel, and for Tavora's own System Monitor alone: `enabled: false` stops the watcher, `target` is a public IPv4 address or a name with a dot such as `example.com` (default `1.1.1.1`). Addresses on this PC or the local network, names without a dot, local endings such as `.lan` and router names such as `fritz.box` are `INVALID_PARAMS`. Other modules granted System info can read the log and the settings, not change them.

**`media`** (capability `media`, `sdk.connectors.media`, Tavora 0.21.18+): what plays on this PC, as Windows' media controls (the volume flyout) show it, and play/pause, next and previous. Tavora reads it with a small helper program of its own that waits for Windows' change events; nothing polls and nothing leaves the PC.

- `media.watch` with `{ on: true }` starts this panel's watch and answers a `MediaState`: `{ state, sessions }`. `state` is `starting` (Tavora is still looking; a `media.changed` follows), `ready`, `unavailable` (not Windows, or a Tavora built without the helper) or `failed` (the helper kept stopping; watching again tries again). `{ on: false }` ends the watch; so does closing the page.
- Each session is one app that plays something: `{ id, app: { id, name }, current, title, artist, album, status, positionMs, positionAt, durationMs, cover, can }`. `app.id` is the name Windows gives it (such as `"Spotify.exe"` or `"Chrome"`), `app.name` a readable one (`"Spotify"`). `current` marks the session Windows' media keys work on now. `status` is `playing`, `paused`, `stopped`, `changing` or `closed`. Texts are as the app gives them and may be empty; a browser tab's title can be the page's title.
- `positionMs` is where the song was at `positionAt` (milliseconds since 1970). While `status` is `playing` it runs on from there, so count forward yourself; a new `media.changed` comes when it jumps (a seek, a new song), not every second. Both are `null`, like `durationMs`, when the app doesn't say. Some apps report the position late or not at all.
- `cover` is a JPEG data URL of at most 300 px a side, or `null` when the app gives none; it may come in a second `media.changed` a moment after the song. `can` says which of `playPause`, `next` and `previous` the app takes now.
- `media.changed` carries the whole `MediaState` after every change: a song, play or pause, a jump, an app that starts or stops playing. It also comes while the panel is hidden, so an overlay can stay current.
- `media.control` with `{ session, action }` asks the app of a watched session to do one of `playPause`, `next` or `previous`, and answers whether it took it (`false` also for a session that is gone). It needs a click or key press in the panel within 2 seconds, or a press of the module's hotkey for that control: an [action](./manifest.md#actions) with the id `play-pause` for `playPause`, `next` or `previous`. One press allows one call; otherwise `PERMISSION_DENIED`.
- Outside Windows `state` is always `unavailable`.

**`leaderboards`** (capability `leaderboards`, `sdk.leaderboards`, Tavora 0.21.92+; periods, `leaderboards.mine` and the `total`, `average` and `rate` kinds 0.21.97+): the boards of the manifest's [`leaderboards`](./manifest.md#leaderboards), kept on Tavora's service with the user's Tavora account. Tavora keeps the sign-in and talks to the service; the module gets names, ranks and numbers, never an account id or anything made from one. See the [guide](../guide/leaderboards.md).

- `leaderboards.status` gives `{ online, signedIn, available, shown, name }`: Tavora's service answered (while it can't be reached, `available` and `shown` are false and `name` is `null`; ask again later); signed in to Tavora; the service runs this module's boards (a catalog module once Tavora allowed it, a development copy always); the user agreed to show their results here; and, once `shown`, the name the boards show for them (their Tavora profile name, or a neutral one such as `"User · K7"`), else `null`. It never fails for being offline.
- `leaderboards.show` asks the user, in Tavora's own words in this panel, whether to show their Tavora name and results; signed out, it offers to sign in instead (the user signs in in Settings, then your module asks again). It answers the status after the user's answer, and asks nothing while offline. Only right after a real click or key press in the panel, once per click, and not while the panel is over the game.
- `leaderboards.hide` takes the user off this module's boards; the service deletes their results for it. Only right after a real click or key press.
- `leaderboards.submit` with `{ board, results }` sends 1 to 50 finished games to a board of the manifest. A result on a streak or rate board is `{ id, outcome: "won" | "lost", at, day }`, on a score, total or average board `{ id, value, at, day }`: `id` a UUID you make once per game (`crypto.randomUUID()`), `at` when it ended in milliseconds since 1970, `day` the local calendar day as `YYYY-MM-DD`, which decides the day, week, month and year the game counts for (the SDK and Tavora fill it in from `at` when you leave it out; on a daily board give the puzzle's day), `value` a number (0 or more on a total board). It answers `{ accepted, rejected }`: `accepted` lists the ids the board took, also ones it had already, so sending a result again is safe; `rejected` lists `{ id, reason }`, with `reason` `invalid` (its shape is off), `time` (`at` in the future or more than a year ago), `archive` (a result that ended outside its `day`), `day-taken` (the board has another result for that day) or `full` (the account keeps too many results for this module). A refused result never counts: drop it. Each result is taken or refused on its own; one without a string `id` is left out of both lists. `PERMISSION_DENIED` while the user is signed out, hasn't agreed, or the board isn't live on the service yet, and `NETWORK_ERROR` while the service can't be reached or is busy: keep the results and send them later. An unknown board, no or more than 50 results, or a call whose body is over 30 KB is `INVALID_PARAMS`. The body is the board's settings (its kind, and `daily`, `order` or `minGames` where the kind has them) and each result's fields, so the room for results differs a little by kind: send fewer at once when it is refused.
- `leaderboards.top` with `{ board, period?, day?, limit? }` gives `{ rows }`, the best lines of a board, `limit` of them (1 to 100, default 20). `period` is `day`, `week` (Monday to Sunday), `month`, `year` or `all` (the default); `day`, the user's local day, picks which one (default today; a past day reads a past period, nothing later than tomorrow). Streak boards have no `day` period: it answers no rows. Each row is `{ rank, of, name, self }` with the board's numbers: `current` and `best` on a streak board, `value` (the best) on a score board, `value` (the sum) and `games` on a total board, `value` (the mean) and `games` on an average board, `value` (the share won, 0 to 100) with `games` and `wins` on a rate board. `of` is how many users the board has in that period; average and rate boards list a user only after `minGames` games. Equal lines share a rank. `self` marks the user's own line, which comes last when they are further down. On a daily board, pass the user's local `day`: a streak whose last day was before yesterday shows `current` 0. Signed out it still answers, without a `self` line. A development copy's test boards show only the user's own line.
- `leaderboards.mine` with `{ day? }` gives `{ boards }`: every board of the manifest as `{ id, name, periods }`, `name` in Tavora's language and `periods` the user's own standing for `day`, `week`, `month`, `year` and `all` (`{ rank, of, ...numbers }` as in a `top` row, or `null` where they aren't on the board). Signed out, not shown or offline, every standing is `null`. Tavora's profile card shows the same.

**`discord`** (capability `discord`, `sdk.connectors.discord`): the Discord app on this PC, through Tavora's own Discord sign-in (PKCE, no Client Secret). Tavora keeps the local connection, the sign-in and the token; a module sends a fixed list of RPC commands and gets Discord's answers as they came. Nothing goes through Tavora's service, and Tavora can't hear, talk or read messages.

> **Paused for now.** Discord lets an app use voice only for a few approved testers until it approves the app, so Tavora doesn't connect to Discord at the moment: `discord.state` stays `connecting`, `discord.command` answers `not-connected` and `discord.image` gives `null`. Your module keeps its grant and comes back to life once the connector does.

- `discord.state` gives `{ status, error, user, canControl, canSaveSignIn }` and makes the panel a user of the connection, which runs while at least one panel uses it and stops with the last one. `status` is `connecting`, `not-running` (no Discord app found; Tavora keeps looking), `signed-out`, `approving` (Discord shows its pop-up), `connected` or `error`; `error` is then `not-approved`, `no-code`, `offline`, `no-sign-in` or `failed`. `canControl` says the sign-in may mute and deafen; one made before Tavora 0.5.11 can't until the user presses a button that calls `discord.allowControl`. The `discord.state` event tells every change.
- `discord.connect` signs in, asking for approval in Discord the first time. It and `discord.allowControl` only work right after a real click or key press in the panel, once per click.
- `discord.command` sends one of these, with exactly these arguments (anything else is `INVALID_PARAMS`): `GET_SELECTED_VOICE_CHANNEL` and `GET_GUILDS` (no arguments), `GET_GUILD` and `GET_CHANNELS` (`guild_id`), `GET_CHANNEL` (`channel_id`), `SELECT_VOICE_CHANNEL` (`channel_id`, or `null` to leave; only right after a real click or key press, once per click), `SET_VOICE_SETTINGS` (`mute` and/or `deaf`; needs `canControl`, and like joining only right after a real click or key press, once per click, since unmuting turns the user's microphone back on) and `SET_USER_VOICE_SETTINGS` (`user_id` with `volume` 0 to 200 and/or `mute`). Ids are Discord ids (digits). The result is `{ ok: true, data }` with Discord's answer, or `{ ok: false, reason, code, message }`: `not-connected`, `refused` (Discord's error `code` and `message`) or `no-answer` (no answer in 15 seconds, the connection ended, or an answer over 512 KB). Joining takes the user out of a call they are in, as Discord's own list does.
- `discord.subscribe` sends a Discord event to this panel as the `discord.event` event (`{ event, data }`, the data as Discord sent it) until `discord.unsubscribe` or the panel goes. `VOICE_CHANNEL_SELECT` (the user joined, moved or left) takes no `channelId`; `VOICE_STATE_CREATE`, `VOICE_STATE_UPDATE`, `VOICE_STATE_DELETE`, `SPEAKING_START` and `SPEAKING_STOP` need the voice channel's id. Subscriptions are kept across reconnects and shared: Discord is asked once, whichever panels want it. At most 32 per panel.
- `discord.image` fetches a picture from Discord's image server, an avatar (`https://cdn.discordapp.com/avatars/<user id>/<hash>.<ext>`) or a server icon (`…/icons/<server id>/<hash>.<ext>`, as `GET_GUILD` gives it), and gives it as a small PNG `data:` address; any other address, or any problem, gives `null`.
- Names and everything else from Discord are Discord's: show them as text only.

### Stream overlays

A module that lists an [`overlay`](./manifest.md#overlay) page and the `stream-overlay` connector can show it in OBS or other streaming software on the user's PC, as a Browser Source. It works with keys: one overlay per key, such as an item id, each with its own link.

- `overlay.publish` sets what the overlay for a key shows: any JSON, at most 16 KB. Tavora keeps it, so the overlay goes on showing it while none of the module's panels runs, and after a restart. Publish when something changes, not on every frame: a running clock publishes when it starts or stops, and its overlay counts the time itself.
- `overlay.copyLink` puts the overlay's link on the clipboard after a click. It and `overlay.resetLink` are the calls that need the connector. A module that lists the connector in [`permissions.onRequest`](./manifest.md) is not asked for it when it is added; Tavora shows its consent dialog on the first `copyLink` instead, and the call gives `"denied"` if the user says no. The user turns Stream overlays on in Settings > Overlays & Streaming; while they are off, the call gives `"off"` and Tavora opens that setting.
- `overlay.remove` empties an overlay (an item was deleted) and `overlay.resetLink` gives it a new link. The user can also reset every link in Settings.

The overlay page runs in the streaming software, not in Tavora, so it has no bridge. It reads what the module published from `_state` next to it as server-sent events, each message `{ "state": <JSON or null>, "font": "inter" }`, the first one right away; `watchOverlay(fn)` in the SDK does it for you and reconnects when Tavora restarts. `null` means there is nothing to show. `font` is the interface font the user picked: its stylesheet is `_font.css` next to the page (its files and `--tavora-font-sans`), and when the user picks another font the same state comes again with the new id. `watchOverlay` keeps that stylesheet in the page for you. Older Tavoras send no `font` and have no `_font.css`.

In OBS the page runs inside a frame of Tavora's own, on an address of its own per link, and gets the link's query and `#…`. It can't navigate away, open windows, send forms or start workers there, and it is shown only inside that frame, so keep every address it uses relative (`_state`, `_font.css`, its own files), as `watchOverlay` does. Its address is new with the frame, so what an overlay page kept in browser storage before starts fresh, and a Browser Source that was open while Tavora updated may need one Refresh in OBS. OBS puts the Browser Source's Custom CSS into the frame; `watchOverlay` puts it into your page as a `<style>`, so it works as before. `watchOverlay` also tells the frame the page's `color-scheme`, and again when it changes, because Chromium draws an opaque backdrop behind a frame whose scheme differs from its page's. A page that reads `_state` without `watchOverlay` gets no Custom CSS and should leave `color-scheme` at `normal`.

Tavora serves the page and the files next to it from `127.0.0.1` only, under a random link per overlay, with a policy that loads nothing from anywhere else and talks only to Tavora. The link works while Stream overlays are on, the module is installed under the same publisher and the user still grants the connector; otherwise it gives `404`. Theme and language don't reach the overlay: give it what it needs in the state.

### Game overlays

The same [`overlay`](./manifest.md#overlay) page can also be shown over the user's game, in a window of Tavora's own, with `overlay.showOverGame(key)`. Call it from the click or key press that asked for it, for example a Show over game button. The page and what it publishes work exactly as for Stream overlays (one page per key, `overlay.publish`, `watchOverlay`), and it needs no connector and no permission: the user decides in Settings > Overlays & Streaming.

- The call gives `"off"` while the user has Game overlays off (they are off at first); Tavora then opens Settings > Overlays & Streaming. It gives `"full"` when the setup the overlay lands in already has 8 items; the user can remove one on the Overlay page. Otherwise it gives `"shown"`, also when the overlay was already added.
- The overlay shows only while its game is running and in front (or, in All games, any library game without a setup of its own), and hides when the user switches to another window, Tavora included. The user picks per overlay whether it is always shown or toggled by a key, and how see-through it is. They place and resize it on the Overlay page, or in the game by holding the in-game layer open with the "Tavora over game" key. Its place sticks to the nearest corner or edge of the game window and scales with the window's height, and the page is scaled the same way: it is laid out as in a 1080 px high window, and shown bigger or smaller with the game window.
- Tavora keeps overlays in setups: Everywhere (over any program), Outside games (over any program while no game is in front), All games, and one per game workspace. An overlay asked for from a game workspace lands in that game's setup, which Tavora adds when there is none; one asked for from a personal workspace lands in All games. Your module never puts anything in Everywhere or Outside games; the user does. Each setup has room for 8 items (`LIMITS.maxGameOverlays`), panels in game included. In Everywhere and Outside games the overlay is placed and scaled on the main screen instead of a game window, so lay it out for any size.
- Once the user has started the overlays, the panels behind the game overlays and panels in game of the setups that can show now keep running: Everywhere always, Outside games while no game is in front (or has its overlays stay over it), and while a game runs (or is in front, or the overlays stay over it) its own setup, or All games for a game without one. They keep running while their workspace isn't shown and while Tavora is minimized, and aren't paused for being out of sight (no `lifecycle.suspend`), so keep publishing from there. The panels behind the items of the other setups rest: they get `lifecycle.suspend` like any hidden panel, and `lifecycle.resume` when that setup's game starts, with their page and what it holds kept. A panel in several setups runs when any of them can show. What you published last stays on the overlay meanwhile, so keep time from a start timestamp rather than by counting ticks. An overlay open in OBS keeps its panel running the same way, whether game overlays are on or not; it counts for half a minute after it closed, so a refresh doesn't stop your panel. For an overlay it is the panel that published its key last; until one has, every panel of the module in that workspace.
- The Overlay page also starts, hidden, the panels behind the items it shows and every panel that can show over a game, until the page is left. One that runs only for the page is out of sight like any hidden panel: it gets `lifecycle.suspend`, except while its settings dialog is open over the page (and Tavora's window isn't hidden or minimized). It can still publish.
- Tavora draws its own window above the game. It does not touch the game: nothing is injected into it or drawn by it. Games that run in exclusive full screen hide it; the user is told to switch the game to borderless. Windows only; elsewhere the call gives `"off"`.
- The page has no bridge and runs under the same policy as a Stream overlay page, with no network. Clicks go through it to the game, so it can't take input.
- Theme and language don't reach the page, and its size is the user's choice, so lay it out for any size and keep its background transparent.
- A panel type that sets [`inGame: true`](./manifest.md#panel-types) in the manifest gets **Show in game** in its menu. The panel is then over the game only while the user holds the in-game layer open (their "Tavora over game" key), and goes back into its workspace slot when the layer closes. Your panel isn't told and calls nothing different: it keeps its bridge, and hears `workspace.resize` for the new size, `lifecycle.suspend` and `lifecycle.resume` as it moves. Clicks and key presses reach it only while the layer is open. In game the panel is scaled with the game window's height (laid out as in a 1080 px high window, as an overlay page is) with a style on the page, not the browser's zoom, which the module's other panels of the game would share. A page that sizes itself with `100vh` can overflow its panel in game; use `100%` height instead. While it is in the layer, calls that need Tavora's own window (`pictures.save`, `files.saveJson`, `files.openJson`, `files.pickReadOnly`, `files.showInFolder`, `overlay.copyLink` when it needs the consent dialog or a setting, `overlay.showOverGame`, `overlay.preview`, `overlay.openPage`, `hotkeys.set`, `ui.showMenu`, `panels.open`, `panels.openMany`, `panel.setMaximized` and `links.open`) are refused with `PERMISSION_DENIED`; Tavora tells the user to close the layer first.

### Offering overlays on the Overlay page

A panel that can show several things on its own (Clock & Counter's clocks, counters and groups) tells Tavora what they are with `overlay.setSources(sources)`, and calls it again whenever the things, their names or their sizes change. The Overlay page then lists one row for each source under the module's name; the panel as a whole is not offered any more. A click on a row adds the overlay for its `key` to the setup the user is arranging, as `overlay.showOverGame` does, but into that setup and without the module's own click (the click is the user's, on Tavora's page). The frame starts at the source's `size` (with some room around it, on the grid, and where no other frame is). Tavora keeps the list in memory for as long as the panel exists, per panel; it is never saved. Names are drawn as plain text.

- The module hears the change through `overlay.onOverGameChange`, and should publish the state of each new key (`overlay.publish`) so the frame shows it at once, and keep its own switches right.
- Settings on a frame (or a double-click on it) puts the panel in its dialog over the Overlay page, even while the panel's workspace isn't the one shown (the panel runs in the background, and is started when it does not), and tells it which overlay with `panel.onOpenSettings`. The dialog closes with `panel.closeDialog` or the user's close button, and the user is still on the Overlay page. A module without a handler shows its panel as it is.
- Frames from before, that show the whole panel (`panel.setLive`), keep working; they are listed apart from the sources.
- `grows: true` makes the frame follow the content, like an OBS text source without a bounding box: it is as big as `size` with a little room around it, times a scale the user sets by dragging a corner (in the Overlay page and in the game layer). When the panel lists a new `size` (a longer text, a bigger font), the frame grows or shrinks with it, from the edge it is anchored to, and keeps its scale; Reset size puts the scale back to 100 %. A frame from before keeps how big its content looked. With `grows: false` (or without it) the user sizes the frame and the page fits itself in; say `false` for a box whose content is drawn at 100 %, so it keeps that size if it grows later.
- Tavora's own frames load the overlay page with `?tavoraFrame=1` (`inTavoraFrame()` in the SDK): there the page can take its scale from the frame's height, so a text that just got longer keeps its size until the frame follows. OBS, the preview window and older Tavoras don't set it; the page then fits itself into the window it gets. The kit's `OverlayText` does both.
- `sample` is a state in the shape `overlay.publish` takes for that key. While nothing is published for it, the frame on the Overlay page draws the overlay page with the sample, and Tavora marks the frame as a sample, so the user sees its size and look while arranging it outside a game. The page gets it through `watchOverlay` like any state and needs no code of its own. It never shows over the game (also not in the game layer's Arrange mode), in OBS or in the preview window; a published state takes its place at once, and the sample comes back when the state goes back to `null`. Without a sample (or with `null`) the frame says there is nothing to show right now. The user can turn samples off (the Samples switch on that page): the page then gets no state, and the frame says its sample is hidden. Needs `SOURCE_SAMPLE_TAVORA` (`sdk.supports("overlay.setSources.sample")`); an older Tavora drops it without an error.
- Needs Tavora 0.23.43 or newer: check `sdk.supports("overlay.setSources")` and set `minTavora` to at least `0.23.43` if you rely on it.

### Live views

When the user shows a panel in game (the [`inGame`](./manifest.md#panel-types) item in its menu) and its module has an [`overlay`](./manifest.md#overlay) page, Tavora shows that page over the game even while the in-game layer is closed: read-only, click-through, in exactly the panel's spot and size. Feed it with `panel.setLive(state)` (or `tavora.panel.setLive` in the SDK): any JSON up to `LIMITS.maxOverlayStateBytes` (16 KB), or `null` to show nothing. Tavora keeps the last state in memory and keeps showing it while the panel isn't running, for example while the user looks at another game in Tavora; it forgets it when the panel closes for good. After a restart nothing shows until the panel runs again and calls `setLive`.

- The page reads the state with `watchOverlay`, like any overlay page (no key to pick: it gets the state of its own panel). It has no bridge and no network, and can't take input.
- Nothing shows until the panel passes a state. While the layer is open the full panel is there instead, and the view returns in the new spot and size when the layer closes. The panel learns that it is over the game with `panel.isOverGame` and the `panel.overGame` event (`tavora.panel.isOverGame()` and `onOverGameChange` in the SDK; Tavora 0.24.90 and newer), so it can keep the live view's look there and let the user edit in place.
- The user picks per panel whether the view is always there or toggled by a key, and its opacity, on the Overlay page (the Overlay button in the workspace header).
- Needs no click and no permission. Tavora 0.21.11 and newer, so set `minTavora` to at least `0.21.11` if you rely on it.

### Running with the game

A panel type with [`withGame`](./manifest.md#running-with-the-game) runs while one of the module's games runs, after the user allowed it: the panel of that type in the game's workspace, or a hidden one that is never placed in the layout. Its page loads and runs as usual (`getLaunch` says `restore`), is never shown and never paused (no `lifecycle.suspend`), also while Tavora's window is minimized. Chromium still slows timers of a page out of sight, so react to `folders.watch` events rather than polling. It ends with `lifecycle.dispose` when the game closes, like a closed panel.

While it runs only for the game (the hidden panel, or the panel of a workspace not shown now), what needs the user fails with `PERMISSION_DENIED` ("… is not available while the panel runs with its game, out of sight") and nobody is told: every call that needs a click or key press (`links.open`, `panels.open`, `panels.openMany`, `panel.setMaximized`, `panel.openDialog`, `ui.showMenu`, `ui.tooltip.show`, `files.pickReadOnly`, `files.showInFolder`, `folders.choose`, `folders.showInFolder`, `organize.run`, `organize.setAutomatic`, `hotkeys.set`, `overlay.copyLink`, `overlay.showOverGame`, `overlay.preview`, `overlay.openPage`, `clipboard.writeText`, `leaderboards.show`, …). The save, open and clipboard addresses (`pictures.save`, `files.saveJson`, `files.openJson`, `files.save`, `files.open`, `files.exportJson`, clipboard writes) fail too, even after a click in another panel of the module. `organize.runNew` is the exception: it works there, while the user has Automatic on. Show a toast or ask only in a panel the user has open. A page that crashes, or stays unresponsive for 10 seconds, starts once more; a second time in the same game session leaves it off until the game starts again. Tavora 0.24.131 and newer (`minTavora` newer than `0.24.130`).

### Whether a game runs

- `game.running({ game })` (Tavora 1.0.15 and newer, `sdk.game.running(game)`, check `sdk.supports("game.running")`): `true` while `game` runs, as Tavora sees it (the same as for panels that run with their game). `game` is an id of the manifest's `games`; any other id, every id for a module made for any game (an empty `games`), and a game the user added by name (`local-…`) is `PERMISSION_DENIED`. Needs no permission and no click. Ask it when the page starts: a page that loads while the game runs hears no change for it.
- The event `game.changed` with `{ game, running }` comes to every panel of the module when one of its games starts or stops (`sdk.game.onChange`).
- Yes or no only: never the game's process, window, memory or any other program, and nothing about a game the manifest doesn't name. See [Security](../guide/security.md#knowing-when-a-game-runs).

### Overlay preview

`overlay.preview(key)` opens a small, normal Tavora window with the overlay page for `key` at its real size, so the user can see how it looks without a game or OBS. A footer switches the background between dark, light and checkered. Call it from the click or key press that asked for it, for example a Preview button next to Show over game. The page gets the same live state as in the game (`overlay.publish`, `watchOverlay`), no bridge and no network. It needs no connector and no permission, the module needs an `overlay` in its manifest, and it works whether Game overlays and Stream overlays are on or off. There is one window per overlay: calling it again brings that window forward. Tavora 0.21.3 and newer, so set `minTavora` to at least `0.21.3` if you rely on it.

### Overlay pictures

An overlay page has no bridge and gets only its state, at most 16 KB, so a picture that doesn't fit there as a `data:` address (an animated GIF, an item icon) goes through Tavora instead. The panel hands it over and puts the id in the state; the page shows it from next to itself.

```ts
import { overlayPicture, watchOverlay } from "@tavora/sdk";

// In the panel:
const { id } = await tavora.overlay.pictures.put(file); // a Blob, ArrayBuffer or Uint8Array
await tavora.overlay.publish("item-1", { name, icon: id });

// In the overlay page:
watchOverlay((state) => (img.src = state ? overlayPicture(state.icon) : ""));
```

- **Handing over:** `sdk.overlay.pictures.put(picture)` sends it to the module's own address, `POST /_overlay-pictures/`, as the request body, and gives `{ id, width, height }`. Tavora reads the kind and size from the bytes: PNG (also animated), GIF, WebP, JPEG or AVIF (still: an animated AVIF is refused), at most `LIMITS.maxOverlayPictureSide` (1024) pixels each way and `LIMITS.maxOverlayPictureBytes` (1 MB). Anything else, SVG included, is `INVALID_PARAMS`; the type you send it as doesn't count. The id is 32 lowercase hex characters made from the bytes, so the same picture gives the same id and is kept once. Needs no click and no capability.
- **Showing:** `overlayPicture(id)` gives the relative address `_pictures/<id>`, for an `<img>`, a CSS `background-image` or a `fetch`. It also works from a folder (a stylesheet in `assets/` asking for `_pictures/<id>`) and after the page changed its own address. It works on every overlay page of the module in the workspace the panel is in: over the game, in live views, on the Overlay page, in the preview window and in OBS. An id Tavora doesn't have (any more) gives `404`, so let the page show something else then.
- **How long:** in memory only. Pictures go when Tavora quits, when the module is removed or updated from another publisher, when the workspace is deleted, and with `overlay.deletePicture(id)` or `overlay.clearPictures()`. Closing a panel keeps them. After a restart, hand them over again (the same bytes give the same id).
- **When it's full:** each module keeps at most `LIMITS.maxOverlayPictures` (500) pictures and `LIMITS.maxOverlayPicturesBytes` (32 MB) per workspace, and all modules together `LIMITS.maxOverlayPicturesTotalBytes` (128 MB). Past that the picture used longest ago goes without an error; handing it over again or a page showing it counts as using it. When all modules' pictures are full, your module's own go first (in any workspace). A module can hand over `LIMITS.maxOverlayPictureBytesPerMinute` (32 MB) and `LIMITS.maxOverlayPictureUploadsPerMinute` (600) pictures a minute, each counted as at least 4 KB (refused ones too), and `LIMITS.maxOverlayPictureUploads` (4) at once; more is `QUOTA_EXCEEDED`, as is a picture over 1 MB. A panel left from a removed module or a deleted workspace gets `PERMISSION_DENIED`.
- Needs `OVERLAY_PICTURES_TAVORA` (`sdk.supports("overlay.pictures")`). On an older Tavora `put` fails with `UNKNOWN_METHOD` and sends nothing: put a small picture into the state as a `data:` address there instead.

### Hotkeys

A module lists what it can do on a key press in the manifest's [`actions`](./manifest.md#actions), such as Start/Pause. `hotkeys.set` opens Tavora's own dialog, where the user presses the keys for one action on one target (an item id, say); `label` names the target there. The binding belongs to the current workspace. A module never learns which key it is.

When the user presses it, one panel of the module in the workspace shown now, the one used last, gets the `hotkeys.pressed` event with `{ action, target }`, so one press is one action however many panels are open. Hotkeys work system-wide, also while the game has the focus, but only while their workspace is shown in Tavora and the module has a panel in it, or while one of the module's items from that workspace shows over the game or the screen and a panel of it runs for it (a timer's Start key works in game while Tavora shows Home; the panel of that workspace gets the press). A key of the workspace shown wins one that such a workspace has too. The game doesn't get a key that is a hotkey. Settings > Overlays & Streaming lists every hotkey, and the user can remove them there.

### Documents

A document is a named JSON value with a title and a revision. `DocumentSummary` is `{ id, title, revision, updatedAt, bytes }`; `updatedAt` is an ISO 8601 timestamp and `bytes` the size of `data` as stored.

- `id`: 1 to 64 characters from `A-Z a-z 0-9 _ -`, starting with a letter or digit. Leave it out of `documents.put` to get a new random id. Ids are saved as file names. So a new document can't be called `index` or a name Windows keeps for devices (`con`, `prn`, `aux`, `nul`, `com0` to `com9`, `lpt0` to `lpt9`), in any case (Tavora 0.24.73 and newer; `com0` and `lpt0` from 0.24.103). Its id also can't differ from an existing document's id only by case (`Notes` next to `notes`). `documents.put` refuses these with `INVALID_PARAMS`; documents saved under such ids before stay readable.
- `revision` starts at 1 and goes up by one on every put.
- `ifRevision` makes a put or delete conditional: it fails with `CONFLICT` (and `error.revision` set to the current revision) unless the stored revision equals it. `ifRevision: 0` means "only if it does not exist yet".
- After a successful put or delete, every **other** connected panel of the same module and workspace gets a `documents.changed` event. The panel that made the change does not.

Writes are atomic: a crash leaves either the old or the new document, never a mix.

### Content per panel

Each panel of a module can show something different: one build, character, run or document of your own, picked in a selector in your panel's toolbar. Tavora has no model of its own for it; it only needs to know what each panel shows. Needs Tavora 0.17.17 or newer.

- When the page loads, ask `panel.getLaunch()`. `{ reason: "add" }` means the user just added the panel: pick the content yourself, such as the one used last, or show a picker. `{ reason: "restore", content }` means the panel was open before (a restart, a switch back to this workspace, a reload); `content` is what it last showed, or `null`. Keep the panel's own choice in its `panel` state too, so each copy keeps its own.
- Whenever the selection changes, call `panel.setContent({ id, title })`, or `panel.setContent(null)` for nothing. Tavora keeps it with the panel and shows `title` when the user hovers the tab, below the panel's and the module's names. Tabs stay short, so copies of one panel type look the same; the hover text and your toolbar tell them apart.
- Show long titles shortened in your toolbar, with the full name on hover.
- When the content a panel shows is deleted, keep the panel open: say so where the content was, keep the selector, and never switch to other content by yourself.

#### Opening another panel

A panel can open the module's other panel types on what it shows, such as the gear for the build in the planner: `panels.open(type, { content })`. Needs Tavora 0.17.18 or newer. Only right after a click or key press in the panel, once per click, and only the module's own types in the workspace shown now. Tavora picks the panel:

1. A panel of that type that already shows `content` (by `id`, as its `panel.setContent` said) comes to the front: `"shown"`. Without `content`, the panel of that type used last comes to the front.
2. Else the panel of that type the user used last is asked to switch: it gets a `panel.navigate` event, which the SDK hands to your `panel.onNavigate` handler. Save any pending edits there, switch, and resolve: `"switched"`, and it comes to the front. Other copies keep what they show.
3. Else, or when that page has no `onNavigate` handler, a new panel of that type opens; its `panel.getLaunch()` says `{ reason: "open", content }`: `"opened"`.

When the handler throws, or does not resolve within 5 seconds, the panel keeps its content and edits, the call answers `"failed"`, and Tavora tells the user and offers to open the content in a new panel instead. Never switch content without saving first.

The Panel Types Example in Tavora's examples folder does all of this.

#### Opening several panels

A welcome page, for one, can let the user tick the panels they want and open them with one button: `panels.openMany(types)`. Needs Tavora 0.23.29 or newer (check `sdk.supports("panels.openMany")`). Only right after a click or key press in the panel; one press covers the whole call, and only the module's own types (each once, no content) in the workspace shown now. For each type:

1. A panel of that type that is open already in the workspace (the asking panel's own type, too) comes to the front where it is: `"shown"`. No second copy opens and no panel switches.
2. Else a new panel of that type opens, with `panel.getLaunch()` saying `{ reason: "open", content: null }`: `"opened"`.
3. When it can't open (the workspace is full), `"failed"`.

The new panels go inside the asking panel's group, laid out by the manifest's [`panelLayout`](./manifest.md#panel-layout): the asking panel keeps its group (with any other tabs in it) as its slot, and the new ones split off around it in the layout's directions and sizes, measured against that group. Types that are not asked for or stay where they are leave the layout, and their neighbour takes the room. A slot that would be smaller than its panel's minimum size opens as a tab in the asking panel's group instead. Panels of other modules never move. Without a `panelLayout`, or when the asking panel's type isn't in it, each new panel opens where `panels.open` would put it. The asking panel keeps the focus. There is no Undo.

## Method index

Every call with the first Tavora that answers it, its capability and whether it needs a click. The table is generated from the code, so it cannot go out of date.

<!-- protocol-index:start -->
<!-- generated from METHOD_INFO by apps/docs/scripts/protocol-index.ts; do not edit -->

A Tavora older than **Since** throws `UNKNOWN_METHOD` for the call; `sdk.supports(call)` tells beforehand. **Click** says the call must come right after a click or key press in the panel, always or for the params named. `MIN_TAVORA` is 0.21.43: the newest of the calls not marked later (the ones before it work on every Tavora the SDK supports).

| Call | Since | Capability | Click |
| --- | --- | --- | --- |
| `bridge.handshake` | always |  |  |
| `workspace.getCurrent` | 0.21.43 |  |  |
| `storage.get` | always |  |  |
| `storage.set` | always |  |  |
| `storage.delete` | always |  |  |
| `storage.keys` | always |  |  |
| `storage.compareAndSet` | 0.21.92 |  |  |
| `storage.app.get` | 0.16.10 |  |  |
| `storage.app.set` | 0.16.10 |  |  |
| `storage.app.delete` | 0.16.10 |  |  |
| `storage.app.keys` | 0.16.10 |  |  |
| `storage.app.compareAndSet` | 0.21.92 |  |  |
| `documents.list` | always |  |  |
| `documents.get` | always |  |  |
| `documents.put` | always |  |  |
| `documents.delete` | always |  |  |
| `panel.getState` | always |  |  |
| `panel.setState` | always |  |  |
| `panel.getLaunch` | 0.17.17 |  |  |
| `panel.setContent` | 0.17.17 |  |  |
| `panel.navigated` | 0.17.18 |  |  |
| `panel.isMaximized` | 0.20.20 |  |  |
| `panel.setMaximized` | 0.20.20 |  | making it fill the workspace |
| `panel.isOverGame` | 0.24.90 |  |  |
| `panel.toggleOverGame` | 1.0.94 |  | always |
| `game.running` | 1.0.15 |  |  |
| `panel.setDialog` | 0.21.95 |  | opening |
| `panel.setDialogTitle` | 0.23.71 |  |  |
| `panel.ready` | 1.0.35 |  |  |
| `panel.setLive` | 0.21.11 |  |  |
| `panels.open` | 0.17.18 |  | always |
| `panels.openMany` | 0.23.29 |  | always |
| `workspace.getViewport` | always |  |  |
| `ui.getTheme` | always |  |  |
| `ui.getLanguage` | 0.5.9 |  |  |
| `ui.showMenu` | 0.17.9 |  | always |
| `ui.tooltip.show` | 0.18.18 |  | pinned |
| `ui.tooltip.move` | 0.18.18 |  |  |
| `ui.tooltip.hide` | 0.18.18 |  |  |
| `ui.tooltip.close` | 0.18.18 |  |  |
| `ui.tooltip.defineSkin` | 0.24.29 |  |  |
| `links.open` | 0.11.0 |  | always |
| `blobs.list` | 0.12.0 |  |  |
| `blobs.usage` | 0.12.0 |  |  |
| `blobs.delete` | 0.12.0 |  |  |
| `blobs.app.list` | 0.23.101 |  |  |
| `blobs.app.usage` | 0.23.101 |  |  |
| `blobs.app.delete` | 0.23.101 |  |  |
| `network.fetch` | 0.16.8 | `network` |  |
| `network.readPage` | 0.19.3 | `network` |  |
| `accounts.list` | 1.0.46 |  |  |
| `accounts.signIn` | 1.0.46 |  | always |
| `accounts.signOut` | 1.0.46 |  | always |
| `accounts.forgets` | 1.0.46 |  |  |
| `accounts.forgotten` | 1.0.46 |  |  |
| `live.open` | 1.0.47 |  |  |
| `live.send` | 1.0.47 |  |  |
| `live.reconnect` | 1.0.47 |  |  |
| `live.close` | 1.0.47 |  |  |
| `aiUsage.accounts` | 0.16.10 | `aiUsage` |  |
| `aiUsage.read` | 0.16.10 | `aiUsage` |  |
| `leaderboards.status` | 0.21.92 | `leaderboards` |  |
| `leaderboards.show` | 0.21.92 | `leaderboards` | always |
| `leaderboards.hide` | 0.21.92 | `leaderboards` | always |
| `leaderboards.submit` | 0.21.92 | `leaderboards` |  |
| `leaderboards.top` | 0.21.92 | `leaderboards` |  |
| `leaderboards.mine` | 0.21.97 | `leaderboards` |  |
| `systemInfo.info` | 0.21.1 | `systemInfo` |  |
| `systemInfo.watch` | 0.21.1 | `systemInfo` |  |
| `systemInfo.connectionLog` | 0.21.22 | `systemInfo` |  |
| `systemInfo.clearConnectionLog` | 0.21.22 | `systemInfo` | always |
| `systemInfo.connectionSettings` | 0.21.22 | `systemInfo` |  |
| `systemInfo.setConnectionSettings` | 0.21.22 | `systemInfo` | always |
| `systemInfo.apps` | 0.21.21 | `systemInfo` |  |
| `systemInfo.traffic` | 0.21.31 | `systemInfo` |  |
| `media.watch` | 0.21.18 | `media` |  |
| `media.control` | 0.21.18 | `media` | always |
| `discord.state` | 0.16.11 | `discord` |  |
| `discord.connect` | 0.16.11 | `discord` | always |
| `discord.allowControl` | 0.16.11 | `discord` | always |
| `discord.command` | 0.16.11 | `discord` | SELECT_VOICE_CHANNEL or SET_VOICE_SETTINGS |
| `discord.subscribe` | 0.16.11 | `discord` |  |
| `discord.unsubscribe` | 0.16.11 | `discord` |  |
| `discord.image` | 0.16.11 | `discord` |  |
| `overlay.publish` | 0.19.26 |  |  |
| `overlay.remove` | 0.19.26 |  |  |
| `overlay.copyLink` | 0.19.26 | `overlay` | always |
| `overlay.resetLink` | 0.19.26 | `overlay` |  |
| `overlay.showOverGame` | 0.20.51 |  | always |
| `overlay.hideOverGame` | 0.21.3 |  |  |
| `overlay.overGame` | 0.21.3 |  |  |
| `overlay.setSources` | 0.23.43 |  |  |
| `overlay.preview` | 0.21.3 |  | always |
| `overlay.openPage` | 0.23.77 |  | always |
| `overlay.pictures.put` | 1.0.68 |  |  |
| `overlay.deletePicture` | 1.0.68 |  |  |
| `overlay.clearPictures` | 1.0.68 |  |  |
| `hotkeys.list` | 0.19.26 |  |  |
| `hotkeys.set` | 0.19.26 |  | always |
| `hotkeys.remove` | 0.19.26 |  |  |
| `blobs.put` | 0.12.0 |  |  |
| `blobs.app.put` | 0.23.101 |  |  |
| `clipboard.writeImage` | 0.14.1 |  | always |
| `clipboard.writeText` | 0.25.23 |  | always |
| `files.pickReadOnly` | 0.21.13 |  | always |
| `files.forget` | 0.21.13 |  |  |
| `files.check` | 0.23.6 |  |  |
| `files.showInFolder` | 0.23.6 |  | always |
| `files.read` | 0.21.13 |  |  |
| `folders.state` | 0.23.113 | `folders` |  |
| `folders.list` | 0.23.113 | `folders` |  |
| `folders.watch` | 0.23.113 | `folders` |  |
| `folders.choose` | 0.23.113 | `folders` | always |
| `folders.showInFolder` | 0.23.116 | `folders` | always |
| `folders.read` | 0.23.113 | `folders` |  |
| `folders.readRange` | 1.0.12 | `folders` |  |
| `folders.saveStart` | 1.0.13 | `folders` | always |
| `folders.save` | 1.0.13 | `folders` | always |
| `organize.state` | 1.0.10 |  |  |
| `organize.run` | 1.0.10 | `organize` | always |
| `organize.runNew` | 1.0.10 | `organize` |  |
| `organize.setAutomatic` | 1.0.10 | `organize` | always |
| `files.exportJson` | 0.19.17 |  | always |
| `files.saveJson` | 0.21.13 |  | always |
| `files.openJson` | 0.21.13 |  | always |
| `files.save` | 0.23.102 |  | always |
| `files.open` | 0.23.102 |  | always |
| `pictures.save` | 0.17.19 |  | always |

<!-- protocol-index:end -->

## Events

| Event | Data | When |
| --- | --- | --- |
| `workspace.resize` | `{ width, height }` | the panel's size changed |
| `ui.theme` | theme, as `ui.getTheme` | the host theme changed |
| `ui.language` | language code, as `ui.getLanguage` | the user changed the language |
| `documents.changed` | `{ id, revision, deleted }` | another panel of this module changed a document |
| `aiUsage.accountsChanged` | `null` | the user added, renamed or removed an AI account; only with the `aiUsage` capability |
| `systemInfo.snapshot` | `SystemSnapshot` | how busy the PC is, for what this panel watches; only with the `systemInfo` capability, while it watches and is shown |
| `systemInfo.drivesChanged` | `null` | a drive letter appeared or went away; only with the `systemInfo` capability, while the panel watches |
| `systemInfo.connectionChanged` | `SystemConnection` | the connection went down, changed kind or came back; only with the `systemInfo` capability, while the panel watches `connection` and is shown. Tavora 0.21.22+ |
| `media.changed` | `MediaState` | what plays on the PC changed; only with the `media` capability, while the panel watches (also while hidden) |
| `folders.changed` | `{ folder, changed, removed, rescan }` | files of the module's types changed in a folder the panel watches (`folders.watch`); only with the `folders` capability. Tavora 0.23.113+ |
| `organize.changed` | `null` | files were organized for the module, or Automatic was turned on or off, here, in another panel or in Settings; ask `organize.state` again. Only with the `organize` capability. Tavora 1.0.10+ |
| `discord.state` | `DiscordState` | the connection to the Discord app changed; only with the `discord` capability, after `discord.state` was asked |
| `discord.event` | `{ event, data }` | a Discord event the panel subscribed to; only with the `discord` capability |
| `hotkeys.pressed` | `{ action, target }` | the user pressed a hotkey set for this module in the workspace shown now, or in a workspace whose item of the module shows over the game; sent to one panel of the module there, the one used last |
| `panel.navigate` | `{ requestId, content }` | another panel of this module asked this one to show `content` (`panels.open`); answer with `panel.navigated` within 5 seconds. The SDK does it for you: use `panel.onNavigate` (Tavora 0.17.18 and newer) |
| `overlay.overGameChanged` | `{ keys }` | the user added or removed one of this module's game overlays of the panel's workspace on the Overlay page; `keys` is what `overlay.overGame` gives now. The SDK hands it to `overlay.onOverGameChange` (Tavora 0.23.43 and newer) |
| `panel.openSettings` | `{ key }` | the user pressed Settings on the frame of one of this module's overlays on the Overlay page. Tavora has put the panel in its dialog already (it hears `panel.dialog` first); show the settings of what `key` shows. The SDK hands it to `panel.onOpenSettings`, and keeps one that comes before the handler exists (Tavora 0.23.43 and newer) |
| `panel.dialog` | `{ open }` | the panel's dialog opened or closed, by `panel.setDialog` or the user (the close button or a click beside it). The SDK hands it to `panel.onDialogChange` (Tavora 0.21.95 and newer) |
| `panel.maximized` | `{ maximized }` | the panel started or stopped filling the workspace, by the user or `panel.setMaximized`. The SDK hands it to `panel.onMaximizedChange` (Tavora 0.20.20 and newer) |
| `panel.overGame` | `{ over }` | the panel went over the game (the user opened the in-game layer) or came back to its slot. The SDK hands it to `panel.onOverGameChange` (Tavora 0.24.90 and newer) |
| `game.changed` | `{ game, running }` | one of the games the manifest names started or stopped (`game.running`). The SDK hands it to `game.onChange` (Tavora 1.0.15 and newer) |
| `lifecycle.suspend` | `null` | the panel is hidden (window minimized or hidden, its tab is in the background, or another group is maximized); pause timers and animations. Not sent while the panel runs for started game overlays whose setup can show now (Everywhere, Outside games while no game is in front, or the setup a running game uses: its own, else All games), an overlay open in OBS or with its game, also while Tavora is minimized (a panel behind a setup no running game uses does get it, All games too while every running game has its own setup, and so does one that runs only for the Overlay page, except while its settings dialog is open over the page). Also sent right after the handshake if the panel connects while hidden |
| `lifecycle.resume` | `null` | the panel is visible again |
| `lifecycle.behind` | `{ behind }` | Tavora's window went behind another program, usually the game (`behind: true`), or came back in front. The panel is not hidden and keeps running; only what the user must be there to see, such as a toast with Undo, should wait. A panel shown over the game is never behind. Also sent right after the handshake if the panel connects while the window is behind. The SDK hands it to `lifecycle.onBehindChange` (Tavora 0.23.82 and newer) |
| `lifecycle.dispose` | `null` | the panel is closing. Saves sent right after it are still answered for a moment (at most a second), nothing else. Best effort only: it may never arrive, so never rely on it to save |

## Default look

Tavora inserts a stylesheet into every module page before it renders, as a
*user* stylesheet. It sits above the browser's defaults and below everything
the module writes, so any rule of the module's own wins. It makes a page that
styles nothing look like part of Tavora: no page margin, the theme's
background and text colour, the user's interface font at 14 px, dark buttons, fields and
scrollbars, a gold focus ring, muted `small` and `dt` text, and headings
sized like the host's.

It also defines the theme's tokens as CSS custom properties, the same values
`ui.getTheme` returns, so a module can use them in its own CSS without the
SDK:

| Property | Use |
| --- | --- |
| `--tavora-background`, `--tavora-foreground` | Page background and text |
| `--tavora-card` | Raised surfaces and fields |
| `--tavora-primary`, `--tavora-primary-hover`, `--tavora-primary-foreground` | The one main action, its hover, and text on it |
| `--tavora-primary-fill`, `--tavora-primary-fill-hover`, `--tavora-primary-fill-foreground` | Solid surfaces with text on them, such as the main button, its hover and the text on it. The same as `primary` when the theme sets no fill; a Tavora that doesn't know them leaves them out, so fall back to `--tavora-primary` |
| `--tavora-secondary`, `--tavora-accent` | Default buttons; hover and selection surfaces |
| `--tavora-muted-foreground` | Secondary text |
| `--tavora-border`, `--tavora-input`, `--tavora-ring` | Dividers, field outlines, focus ring |
| `--tavora-destructive`, `--tavora-success`, `--tavora-warning`, `--tavora-info` | States |
| `--tavora-radius` | Corner radius of controls |
| `--tavora-font-sans`, `--tavora-font-mono` | Text and code fonts. `--tavora-font-sans` is the font the user picked (Inter unless they changed it) and changes with it while the page is open; its files come in a stylesheet of their own |

## Errors

| Code | Meaning | Extra fields |
| --- | --- | --- |
| `BAD_REQUEST` | Malformed message, wrong `v`, no handshake yet, over the size limit or too many requests in flight | `supported` for a wrong `v` |
| `UNKNOWN_METHOD` | The method is not part of the protocol | |
| `INVALID_PARAMS` | Params missing, of the wrong shape or not JSON, or params sent to a method that takes none | |
| `PERMISSION_DENIED` | The method exists but needs a capability this module was not granted; also a call that needs a click it did not get, Tavora's own window while the panel is over the game, or the user while the panel [runs with its game](#running-with-the-game) out of sight | `capability` (only for a missing capability) |
| `QUOTA_EXCEEDED` | A storage, document or panel-state limit would be exceeded, or a network answer is over 5 MB | |
| `NETWORK_ERROR` | `network.fetch` got no answer: the host could not be found or reached, the connection or certificate failed, or it took too long | |
| `CONFLICT` | `ifRevision` did not match; for `folders.readRange` and `folders.save`, a file changed since it was read | `revision`; `paths` for `folders.save` |
| `INCOMPATIBLE` | The handshake asked for a protocol version this host does not speak | `supported` |
| `INTERNAL` | The host failed; details are only in the host's log | |

The SDK adds codes of its own, never sent by the host: `TIMEOUT` (no answer within the request timeout, 10 s by default), `HOST_UNAVAILABLE` (no port within the connect timeout, 5 s by default, for example when the page is opened outside Tavora) and `NETWORK_BUSY` (`network.fetch` calls came faster than Tavora runs them: more than 64 were waiting, or one waited 30 seconds; nothing was sent, so space out bursts, see [Network](#network)).

`message` is for people. Code against `code` and the extra fields only.

## Capabilities

Some methods need a capability the user grants. A module asks for it in its manifest's `permissions`; the user's yes is a grant, kept by Tavora for the module's publisher and id and checked on every call, so a grant the user takes back stops working at once. The handshake's `capabilities` lists what is granted when the module connects.

| Method | Capability | |
| --- | --- | --- |
| `network.fetch` | `network` | granted per host, see [Network](#network) |
| `network.readPage` | `network` | the same exact-host grant; fresh isolated session |
| `aiUsage.accounts`, `aiUsage.read` | `aiUsage` | granted for the `ai-usage` connector, see [Connectors](#connectors) |
| `systemInfo.*` | `systemInfo` | granted for the `system-info` connector, see [Connectors](#connectors) |
| `media.*` | `media` | granted for the `media` connector, see [Connectors](#connectors) |
| `discord.*` | `discord` | granted for the `discord` connector, see [Connectors](#connectors) |
| `leaderboards.*` | `leaderboards` | granted for the `leaderboards` connector, see [Connectors](#connectors) |
| `overlay.copyLink`, `overlay.resetLink` | `overlay` | granted for the `stream-overlay` connector, see [Stream overlays](#stream-overlays). `overlay.publish`, `overlay.remove`, `overlay.showOverGame`, `overlay.preview` and `overlay.openPage` need none |
| `folders.state`, `folders.list`, `folders.read`, `folders.readRange`, `folders.watch`, `folders.choose`, `folders.showInFolder`, `folders.save` | `folders` | granted per folder of `permissions.folders`, see [Folders](#folders) |
| `organize.run`, `organize.runNew`, `organize.setAutomatic` | `organize` | granted per entry of `permissions.organize`, apart from `folders`, see [Organizing files](#organizing-files). `organize.state` needs none |
| `clipboard.readText` | `clipboard` | reserved |
| `sharedData.publish`, `sharedData.read`, `sharedData.subscribe` | `sharedData` | reserved |

Without the capability every one of them fails with `PERMISSION_DENIED` and `capability`. The reserved ones cannot be granted yet and always fail that way, so a module can feature-detect them safely; their params and results are not specified yet.

## Limits

| Limit | Value |
| --- | --- |
| Request size (serialized, text counted as UTF-8) | 8 MiB |
| Requests in flight per panel | 64 |
| Bytes of requests in flight per panel | 16 MiB |
| Storage key length | 256 characters |
| Storage per module and workspace | 5 MiB (keys + serialized values); the same again for `storage.app` |
| One document's `data` | 4 MiB |
| All documents per module and workspace | 50 MiB, at most 1000 documents |
| Document title | 200 characters |
| Panel content (`panel.setContent`) | `id` 200 characters, `title` 200 characters |
| `panels.open` | one per click or key press; the panel asked to switch has 5 s |
| `panels.openMany` | one call per click or key press, 1 to 16 types, each once |
| Stored files (`blobs`) | 50 MB each, 500 MB per module and workspace (`blobs.app`: 500 MB per module); PNG, JPEG, GIF, WebP, PDF, MP3, Ogg and WAV only |
| `clipboard.writeImage` | one PNG per click or key press, at most 20 MB, 16384 pixels on a side and 40 million pixels |
| `clipboard.writeText` | one copy per click or key press, at most 1 MiB as UTF-8 |
| `pictures.save` | the same as `clipboard.writeImage`, but up to 100 million pixels; names up to 80 characters |
| `files.saveJson`, `files.openJson` | one file per click or key press, JSON up to 8 MiB; names up to 80 characters |
| `files.save`, `files.open` | one file per click or key press, `.csv` or `.xlsx` up to 8 MiB; names up to 80 characters |
| Panel state | 256 KiB |
| JSON nesting depth | 64 |
| `network.fetch` answer | 5 MB of body, 15 s, 5 redirects, 6 requests at once per panel; the SDK holds up to 64 more back, each for at most 30 s |
| `network.readPage` answer | 5 MiB of HTML, 30 s, 5 redirects, one active import per module |
| `aiUsage.read` | one reading per account and minute for all modules, 40 s, answers up to 256 KB |
| `systemInfo.watch` | one watch per panel, 26 drives; Tavora reads at most once a second, for all panels together. The connection is checked every 5 seconds, whatever the panels ask |
| `media.control` | one per press; an app gets 5 s to answer |
| `discord.command` | 15 s, answers and events up to 512 KB; 32 subscriptions per panel |
| `leaderboards.submit` | 50 results per call and 30 KB of body, which depends on the board's kind; the service keeps 10,000 results per account and module and takes 60 requests a minute per account and module |
| `leaderboards.top` | 100 lines |
| `ui.showMenu` | one menu per click or key press, 100 entries, labels 80 characters, hints 30, reasons 120 on one line |
| `overlay.publish` | 16 KB of state per overlay, 200 overlays per module and workspace; keys up to 64 letters, digits, `-` and `_` |
| `overlay.pictures.put` | 1 MB and 1024 pixels on a side each; PNG, GIF, WebP, JPEG and AVIF (still) only. 500 pictures and 32 MB per module and workspace, 128 MB for all modules; per module 32 MB and 600 pictures a minute (each at least 4 KB, refused ones too) and 4 at once. On the wire (`POST /_overlay-pictures/`): `413` past 1 MB, `429` past the limits a minute or at once, `415` for another kind of file or a larger picture, `400` for no body, `403` for a removed module or deleted workspace |
| `hotkeys` | 100 per module and workspace; labels 60 characters on one line; targets like overlay keys |

These limits are checked first inside your own page, by the preload Tavora gives it, before a message reaches the host. A request over a limit is answered with `BAD_REQUEST` (`INVALID_PARAMS` for data that is not plain JSON) and never sent on, so a module that sends something huge can only slow itself down. A request id cannot be reused while its answer is pending.

Values must be JSON: `null`, booleans, finite numbers, strings, arrays and plain objects. `undefined`, `Date`, `Map`, typed arrays, `NaN` and similar are rejected with `INVALID_PARAMS`, not converted.

## Versioning

- `v` on every message is the major protocol version. A host answers a message with another `v` with `BAD_REQUEST` and `supported`.
- The handshake carries the version the SDK wants. A host that cannot serve it answers `INCOMPATIBLE` with the versions it supports, and the SDK's `connect()` rejects with that error.
- Within a major version, the host may add methods, events, optional params, result fields and error codes. Modules must ignore event names and result fields they do not know.
- Removing or changing anything existing needs a new major version. A host should keep serving the previous major version for as long as published modules use it.
- The manifest's `apiVersion` names the major version the module was built for, and `minTavora` the oldest Tavora that has everything it uses.
- From Tavora 1.0, version 1 is stable. Calls, events, manifest fields and result fields are only added. Something that has to go is deprecated first: it keeps working, and the [changelog](./changelog.md) and this page say what replaces it. It is removed only in a new major version.

## Shared rich tooltips (Tavora 0.18.18+)

- `ui.tooltip.show({ id, at: { x, y }, content, pinned?, pinnable? })` returns whether it was
  accepted. `pinnable: false` says the card can't be pinned (hover only): its footer leaves out
  "Click to pin item details", and `pinned: true` together with it is refused with `INVALID_PARAMS`.
  Left out, the card says it can be pinned. `pinnable` needs Tavora 0.23.91; an older one rejects
  the unknown key, so the SDK leaves it out there (`sdk.supports("ui.tooltip.pinnable")` tells) and
  a raw caller checks the version itself. Coordinates are CSS pixels relative to the source panel. Pinning needs
  a genuine click/key press; hover must follow trusted source input. A current pin
  rejects ordinary hover. The host prefers the right side, then left, bounded to
  the application window.
- `ui.tooltip.move({ id, at })` moves only the owner's matching unpinned tooltip. In the SDK, `anchor` (an element or its box) can take the place of `at` in `show` and `move`; the SDK sends the middle of its right edge.
- Hover (`show` without `pinned`, and `move`) is taken only while the panel's last reported pointer, at most 2 s old,
  is within 40 px of `at` in x and in y; an unpinned `show` is also taken right after a click or key press. `show` and
  `move` may carry `box: { x, y, width, height }`, the anchor element's box in the same CSS pixels: then the pointer may also
  be anywhere over it, plus 8 px. A box wider or taller than 600 px, without a size, or not around `at` (1 px for
  rounding) is ignored and the 40 px rule applies; a box that isn't four finite numbers is refused with
  `INVALID_PARAMS`. `box` needs a Tavora with `sdk.supports("ui.tooltip.anchorBox")`; an older one rejects the unknown
  key, so the SDK sends it only there: the element's box for `anchor`, or a `box` given with `at` (a raw caller
  checks the version itself).
- `ui.tooltip.hide({ id })` ends hover, leaving a pin unchanged.
- `ui.tooltip.close({ id })` explicitly closes the owner's matching tooltip.
- `ui.tooltipClosed` carries `{ id }` when the host dismisses or replaces details.

`TooltipContent` contains a title (200 characters), optional subtitle, a `look`
(`"neutral"`, the default, or `"poe"`), rarity `tone`, bundle-relative raster `image` (`dist/...png`, JPEG, WebP or GIF,
or one cell of a picture sheet, see below), up to
8 badges and requirements, 20 properties, and 12 sections with up to 100 rows in
total. A row has text, optional right-aligned badges/status and a connected-affix
marker. Content is limited to 40,000 characters; no HTML, CSS or links. Raster
assets are capped at 512 KB. See the SDK's exported types for individual bounds.

`image` can also be one cell of a picture sheet, `{ sheet, x, y, width, height }` (Tavora 1.0.83 and newer,
`sdk.supports("ui.tooltip.sheet")`): `sheet` follows the rules of a plain `image` path (a wrong one refuses the
tooltip), and the numbers are whole pixels of the sheet, `x` and `y` 0 to 4,095, `width` and `height` 1 to 1,024; the sheet itself is at most 4,096 pixels each way.
Tavora shows that rectangle as a picture of its own in every layout, so cells needn't be square. Other numbers, a
larger sheet, a cell past the sheet's edge, or a sheet it can't read leave the picture out; the card still shows. On an older
Tavora the SDK leaves a cell out, since that Tavora would refuse the whole tooltip.

### Item cards and skins

These need a Tavora with `ui.tooltip.defineSkin` (its version is in the table above; `sdk.supports("ui.tooltip.skin")`).


- `content.layout` is `"rich"` (the default, the layout above), `"card"` or `"unit"` ([Unit cards](#unit-cards)). `"card"` is the picture large on top, the title with
  the badges right-aligned beside it (under it when they don't fit), the subtitle as the type line, the effect box,
  the stats (properties, label and value in columns, no colon) and sections.
- A property may have `per` (up to 40 characters, e.g. `"×1.2"`): how much the stat grows, say per level. With it,
  `value` may be empty. On the card a third column shows it in the accent colour, with `content.perHeading` (up to 60
  characters, e.g. "Per level") as a small heading over it; the column and heading appear only when a property of the
  card has `per`. The rich layout shows it after the value ("12 · +3"). `per` and `perHeading` need a Tavora with
  `sdk.supports("ui.tooltip.per")`; on an older one the SDK puts `per` into the value and leaves the heading out (a raw
  caller does that itself).
- A property may have `more`: up to 3 extra values after `value` (up to 40 characters each), say the stat at level 2
  and 3. On the card each gets a column of its own in the accent colour, after the value and before `per`; a property
  with fewer leaves the rest empty, and an empty text leaves its cell empty. With a filled `more`, `value` may be empty.
  `content.columns` (up to 4 headings of up to 20 characters, e.g. `["Lv 1", "Lv 2", "Lv 3"]`) heads the value column
  and then each extra column, in the small style of `perHeading`; the heading row shows only with `columns`. The number
  columns take what they need and a long label wraps; the card stays 280 px wide. The rich layout shows the extra
  values after the value ("6 · 12 · 18"). `more` and `columns` need a Tavora with `sdk.supports("ui.tooltip.columns")`:
  an older one refuses the unknown keys, and with them the whole tooltip, so the SDK puts `more` into `per` there
  ("12 / 18") and the headings after the first into `perHeading` ("Lv 2 / Lv 3"), or all of it into the value where
  `per` isn't known either (a raw caller does that itself). A `more` cell that is exactly "–" (U+2013) means "doesn't
  change": the card draws it faint, in the label's colour.
- `content.artTags` are up to 3 small tags over the card's picture, say a kind and a rarity: `{ text, color?, side? }`,
  `text` up to 24 characters, `color` "#rrggbb" only (any other form refuses the tooltip), `side` `"left"` or
  `"right"` (the default). Each side is a row in that bottom corner of the picture's box, 6 px from its edges, the
  tags 4 px apart. They look like badges on a mostly opaque patch of the card's surface; `color` sets a tag's text and
  edge, without it the card's text and line colours (square on a skinned card). Only the card layout draws them, and
  only with an `image`; without one, and in the rich layout, their texts follow the badges, in their order, without
  colour. The unit layout leaves them out. `artTags` needs a Tavora with `sdk.supports("ui.tooltip.artTags")`: an
  older one refuses the unknown key, and with it the whole tooltip, so the SDK adds their texts to `badges` there (up
  to 8 badges) and leaves `artTags` out (a raw caller does that itself).
- A property may have `icon`: a small pictogram before its label (a heart for health, a sword for damage). It follows
  the rules of `image` (a `dist/` path, up to 500 characters, read only from the module's own bundle), but must be a
  PNG or WebP (it is a mask: a JPEG would draw a filled square, a GIF would animate), up to 64 KB. Only its shape counts: the card draws it as a mask in the label's colour (the
  theme's softer text, the PoE look's or the skin's `muted`), 14 px high, centred on the label's first line, with hard
  pixels on a `pixelArt` skin, so give it a transparent background. When a property of the card has one, every label keeps
  its room, so they line up. An icon that can't be read shows nothing; the rich layout shows none. It is decoration
  (hidden from screen readers); the label stays the stat's name. `icon` needs a Tavora with
  `sdk.supports("ui.tooltip.propertyIcon")`: an older one refuses the unknown key, and with it the whole tooltip, so
  the SDK leaves it out there (a raw caller does that itself).
- `content.effect` is a text (up to 1,000 characters) or up to 40 runs `{ text, accent?, strong?, italic? }` (1,000
  characters in all); `accent: true` runs take the accent colour, and bold and italic ones need
  [formatting](#formatting).
- `content.skin` names one of the module's skins; only the card and unit layouts wear it. A name that isn't defined shows the
  plain card, without an error.
- `ui.tooltip.defineSkin({ name, skin })` defines or replaces a skin for every panel of the module, until Tavora
  restarts. Names are 1 to 32 of `a-z`, `0-9` and `-`; at most 32 skins per module. `skin` is
  `{ frame?: { image, slice }, colors?: { surface, text, muted?, accent?, box?, boxText?, boxBorder?, bar? }, font?, pixelArt?, titleCaps? }`
  (`bar` is the unit layout's title bar, see [Unit cards](#unit-cards)).
  `frame.image` is a `dist/` path to a PNG or WebP, `font` to a WOFF2, each judged by its first bytes and up to 512 KB,
  read only from the module's own bundle. `slice` is four whole numbers from 0 to 64 (top, right, bottom, left): the
  nine-slice insets and the frame's width. Colours are `#rrggbb`; with `colors`, `surface` and `text` are needed,
  `muted` and `accent` default to `text`, `box` to `surface`, `boxText` to `text`. Text, muted text and the box's text
  need a contrast of 4.5:1 with what they sit on, and so does the accent with the box (its numbers are text); the
  accent with the surface (a line there) 3:1. `boxBorder` is the effect box's 2 px edge and needs 3:1 with the box;
  without it a skinned box has no edge (a plain card's box has a 1 px line in the theme's line colour). It needs a
  Tavora with `sdk.supports("ui.tooltip.boxBorder")`: an older one refuses the unknown colour, and with it the whole
  skin, so the SDK leaves `boxBorder` out there (a raw caller does that itself). A skin that fails is refused with `INVALID_PARAMS` and the reason, and
  nothing of it is kept. When the same name is defined twice at once, the later call wins. All modules together keep at
  most 16 MB of skin files (each file once); a skin beyond that is refused. A module's skins go when it reloads,
  updates, is turned off or removed, so a page defines its skins when it starts.
- Tavora sets every size: on a skinned card the title is 17 px and the effect 15 px, on a plain card 15 and 13 px;
  badges and the footer 12 px (the kit's small size), the rest 13 px. The skin's font is used for the title and the effect box only, with the theme font for letters it lacks;
  a skin's colours ignore the theme.

### Unit cards

These need a Tavora with `sdk.supports("ui.tooltip.unit")` (`UNIT_CARD_TAVORA` in `@tavora/sdk/protocol`).

- `content.layout: "unit"` is a game unit as games show it on the board: the `image` as a small framed portrait
  (44 × 67 px, cut to fill) sticking out at the top left, a title bar from the portrait to the right edge with the
  title and the corner value, and below it the body, indented under the portrait: the `subtitle`, the `effect` (plain
  text, accent runs in the accent colour), the stats, the sections, the icon row and the pips on the body's bottom
  edge. It leaves out `badges`, `artTags`, `requirements`, `perHeading`, `columns` and a property's `per`, `more` and `icon`. Without an `image` the
  bar and body start at the left edge. The card is at least 316 px wide and grows to fit the stats and the icon row, up
  to 520 px; the effect, the type line and the rows wrap to it and never widen it. The footer with the module's name
  stays, under the body.
- `content.corner` is `{ text, icon? }`: `text` up to 20 characters (e.g. `"27"` units), `icon` a pictogram after it
  by the rules of a property's `icon` (a `dist/` PNG or WebP, up to 64 KB, only its shape counts), drawn 16 px in the
  title's colour, and left out when it can't be read.
- The stats are three columns: the labels, as wide as the longest; the values, right-aligned in a column as wide as the
  widest, never wrapped, in the accent colour; and a property's `suffix` (up to 40 characters, kept as given, a leading
  space too) hanging past the values' right edge with no gap, in the accent colour, never wrapped: `"3.95"` with
  `"E+12"`, or `"99.999"` with `" (MAX)"`, keep their numbers in line. 4 px between rows. In the card and rich layouts a
  suffix is part of the value; the SDK puts it there, and so does Tavora for a raw caller.
- `content.icons` is up to 12 `{ image, label, count? }`: small framed pictures (spells, buffs, items), each `image` a
  `dist/` PNG or WebP up to 64 KB shown in full colour at 38 × 34 px (cut to fill), `label` (up to 100 characters) its
  name for screen readers, `count` (up to 8 characters, e.g. `"95"`) a badge at its bottom right, in the card's text size. A picture that
  can't be read leaves an empty frame. The row wraps when it is wider than the card can be.
- `content.pips` is `{ filled, total, extra? }`: `total` diamonds (1 to 10, whole) centred on the body's bottom edge,
  the first `filled` (0 to `total`, whole) of them filled, and `extra` (up to 12 characters, e.g. `"+67"` for a level
  over the most) under them.
- A skin (`content.skin`) dresses a unit too: `surface` for the body, `text` for the text and the lines (borders,
  pips), `muted` for the type line, `accent` for the values, the suffixes and the effect's accent runs, and the new
  `colors.bar` for the title bar (without it, the surface). The title and the corner value need a contrast of 4.5:1 with
  `bar`, or the skin is refused. The skin's font is for the whole unit card (not the footer), and `pixelArt` draws the
  pictures with hard pixels; a unit wears no frame. Without a skin the unit takes the theme's colours.
- Sizes are the game's: the title and the corner value 19 px, the body 16 px, the icon counts and the pips' extra
  label 12 px.
- On a Tavora without the unit layout the SDK shows it as a `"card"` (and older still, as described above), without
  `corner`, `icons` and `pips`, each `suffix` after its value, and leaves `colors.bar` out of `defineSkin`: such a
  Tavora refuses the unknown keys, and with them the whole tooltip or skin (a raw caller leaves them out itself).
- A card shown before its skin is defined is plain; when the define lands while it is still shown, it is drawn again
  in the skin.
- On an older Tavora the SDK leaves `layout` and `skin` out of `ui.tooltip.show`, puts the `effect` text into a
  section row (first section, plain text), and `defineSkin` does nothing (`sdk.supports("ui.tooltip.skin")` tells); a raw caller checks the version itself, since an older Tavora
  rejects the unknown keys.

### Formatting

These need a Tavora with `sdk.supports("ui.tooltip.formatting")` (`TOOLTIP_FORMATTING_TAVORA` in `@tavora/sdk/protocol`).
They work in every layout and look, and are drawn as the kit's panel parts of the same name, in the card's own colours
and sizes, so a card looks the same in a panel (`ItemCard`, `ItemTooltip`) and here.

- A run (of `effect`, a paragraph or the footer) may be `strong: true` (bold) and `italic: true` (slanted, the game's
  names or quotes), next to `accent`. A "\n" in an effect or a paragraph is a line break.
- `content.blocks` are up to 12 parts after the sections (in the card layout before the requirements, in the unit
  layout before the icon row):
  - `{ type: "text", text?, runs?, tone?, size?, box? }`: a paragraph (`TooltipText`), `text` or up to 40 `runs` (not
    both), up to 1,000 characters. `tone: "muted"` is the softer text, `size: "small"` the small size, `box: true` the
    effect box around it.
  - `{ type: "heading", text }`: a small heading over the part under it (`TooltipHeading`), up to 100 characters.
  - `{ type: "list", items }`: up to 20 lines with bullets (`TooltipList`), each a text (up to 300 characters) or
    `{ text, meta? }`, `meta` (up to 40) a short value at the right.
  - `{ type: "tags", tags }`: up to 8 tags in the badge look (`TooltipTags`), each a text (up to 24 characters) or
    `{ text, color? }`, `color` `#rrggbb` only, for its text and edge.
- `content.footer` is a line across the card's bottom, under a line, above Tavora's own footer (`TooltipFooter`): a text
  or up to 40 runs, up to 300 characters, on one line (it wraps when long). A bold label: `[{ text: "Skill points: ",
  strong: true }, { text: "3" }]`.
- Texts in blocks and the footer are plain: a line break only in a paragraph, and no other control characters, no
  zero-width marks and none of the marks that reorder text. Anything else is `INVALID_PARAMS`.
- On an older Tavora, which refuses the unknown keys and with them the whole tooltip, the SDK leaves `strong` and
  `italic` out (the text stays) and turns `blocks` and `footer` into sections after the module's own: a heading becomes
  the title of the rows under it, a paragraph one row, a list's lines rows with `meta` as their status, tags one row
  ("Stone · Legendary"), the footer a last section of one row; within the 12 sections and 100 rows that Tavora takes. A
  raw caller does that itself.

```ts
await tavora.ui.tooltip.show({
  id: "skill:multi-shot",
  anchor: element,
  content: {
    title: "Multi Shot",
    layout: "card",
    effect: [{ text: "Shooting " }, { text: "Regular Arrows", italic: true }, { text: " has a " }, { text: "20%", accent: true }, { text: " chance." }],
    blocks: [{ type: "text", runs: [{ text: "Practice makes the arrow fly true.", italic: true }], tone: "muted" }],
    footer: [{ text: "Skill points: ", strong: true }, { text: "3" }],
  },
});
```

The neutral look draws with Tavora's own colours and follows the user's theme; `tone` and the affix
colours are ignored there. The `poe` look is the gold, brown and purple one of Path of Exile 2 item
tooltips, with fixed colours; ask for it only for items that look like that in the game. A Tavora before
this field rejects a tooltip that has `look` (`INVALID_PARAMS`), so be ready for `show` to fail.

Use `ui.tooltip.onClose` to clear local pin state. Close details before changing
source data or destroying the triggering UI. Underlying panels remain live.

## Saving and opening JSON files

`sdk.files.saveJson(value, name?)` saves JSON as a `.json` file where the user says, and `sdk.files.openJson()` opens one they pick. Both use Tavora's own dialogs, which start in the folder the user last saved a file to or opened one from for this module, at first Tavora's own folder in their Documents (`Documents\Tavora`). Each module has its own remembered folder.

- `saveJson` POSTs the JSON to the module's own address, `/_files/json/save/?name=…`; `name` is filled in (cleaned, up to 80 characters, numbered `name (2).json` when taken) and `.json` is added when missing. The answer is `{ fileName }`, the name it was saved under, or `null` when the user closed the dialog. Replacing a file needs the user's OK in the dialog.
- `openJson` POSTs to `/_files/json/open/`. The answer is `{ fileName, value }` with the parsed content (a file over 8 MiB is `QUOTA_EXCEEDED`, a file that is not JSON is `INVALID_PARAMS`), or `null` when the user closed the dialog.
- Both work only right after a real click or key press (one file per press, shared with the clipboard and picture calls), otherwise `PERMISSION_DENIED`. The module never learns a path. No extra permission grant.

They go through module addresses rather than bridge calls so a document up to 8 MiB does not hit the bridge's message limit, like `pictures.save`.

## Saving and opening CSV and Excel files (Tavora 0.23.102+)

`sdk.files.save(data, { type, name? })` saves a `.csv` (`data` is the text) or an `.xlsx` (`data` is the bytes) where the user says, and `sdk.files.open({ types? })` opens one they pick. They use the same dialogs and the same remembered folder per module as `saveJson` and `openJson` (at first `DocumentsTavora`). Only these two extensions can be chosen.

- `save` POSTs the bytes to the module's own address, `/_files/save/?type=csv|xlsx&name=…`. `type` is required; `name` is filled in (cleaned, up to 80 characters, numbered `name (2).csv` when taken) and the extension is added when missing. A `.csv` must be UTF-8 text and an `.xlsx` must be a zip archive, otherwise `INVALID_PARAMS`; more than 8 MiB is `QUOTA_EXCEEDED`. The answer is `{ fileName }`, or `null` when the user closed the dialog. Replacing a file needs the user's OK in the dialog.
- `open` POSTs to `/_files/open/?types=csv,xlsx` (both when left out). The answer is the file's bytes, with its name (URI-encoded) in `X-Tavora-File-Name` and its kind in `X-Tavora-File-Kind`; the SDK gives `{ fileName, type: "csv", text }` (UTF-8, or Windows-1252 when it is not UTF-8) or `{ fileName, type: "xlsx", bytes }`. A file over 8 MiB is `QUOTA_EXCEEDED`, another extension is `INVALID_PARAMS`. When the user closed the dialog the answer is `null`.
- Both work only right after a real click or key press (one file per press, shared with the clipboard and picture calls), otherwise `PERMISSION_DENIED`. The module never learns a path. No extra permission grant. A Tavora older than 0.23.102 has neither address: the SDK throws `UNKNOWN_METHOD` (`sdk.supports("files.save")`).

`files.open` and `files.save` used to be reserved bridge methods that always failed with `PERMISSION_DENIED`. They are module addresses now, so on the bridge they are unknown methods, like `files.saveJson`.

## JSON exports (Tavora 0.19.17+)

`files.exportJson(value, name?)` (deprecated: use `files.saveJson`) in SDK 0.2.10 POSTs JSON to `/_exports/json/?name=...` in the module origin. Maximum 8 MiB before and after host formatting (1 MiB in Tavora 0.20.7 and older). A trusted click/key press is consumed once, shared with picture operations, and a press over the game doesn't count. Tavora now shows the same save dialog as `files.saveJson` (name filled in, the module's last folder, at first Documents\Tavora) and returns `{ fileName }`; closing the dialog fails with `PERMISSION_DENIED`, since this call promises a name (`files.saveJson` returns null instead). Older Tavora versions saved a new sanitized `.json` in Downloads/Tavora without asking, at most 30 exports and 64 MiB per module an hour. No extra permission grant.


### Remembered read-only files

The native picker is opened with `files.pickReadOnly({ extensions: ["ksd"] })` after a real click/key press. Cancellation returns null; selection returns `{ id, name, size }`. With `multiple: true` (Tavora 0.23.6 and newer) the user can pick several files, and the answer is a list of them, empty when cancelled. With `near: { file, up }` (Tavora 0.23.30 and newer; older ones ignore it) the picker starts in the folder of a file the module linked, `up` folders higher (0 to 3), for a second file that lies next to the first; it only chooses where the dialog opens and grants nothing. With `near: { folder, path }` the picker starts in one of the module's own folders, such as a game's saves: `{ folder: "Steam cloud/892970", path: "characters" }`. Set `minTavora` to `PICK_IN_FOLDER_TAVORA` (in `@tavora/sdk/protocol`), or check `sdk.supports("files.pickInFolder")`; an older Tavora refuses such a call, so the SDK leaves `near` out there. `folder` is a `path` of the manifest's `permissions.folders`, exactly as it is there; any other is `BAD_REQUEST`, and the press stays unused. The optional `path` names up to 8 folders inside it, joined by `/`: no `..`, backslash, drive, absolute path or folder that starts with a dot (`INVALID_PARAMS`). `near` takes a file or a folder, not both. The user needn't have allowed the folder, and `near` doesn't allow it: the module can read only the files picked. The picker starts in the folder the user chose for it, else where the manifest says (for `Steam cloud`, in the account that used the game last). When that or `path` isn't there, can't be used (see [Security](../guide/security.md#folders-on-this-pc)) or two accounts used the game last at the same time, the picker starts where it does without `near`. The module gets the same answers either way. File names are basenames; references are opaque 128-bit values scoped by publisher, module and workspace. No other path or folder is accepted from module code. The SDK allows time for the user to use the dialog.

`files.read(id)` POSTs to `/_read-only-files/<id>` in the module origin and returns a Uint8Array, up to 50 MiB (32 MiB before Tavora 0.23.6). The selected file can be reread after restart without another picker. Two concurrent reads are allowed per scope, four across the host, including reference lookups; errors use the protocol error envelope. `files.forget(id)` revokes access without deleting the selected file. `files.check(id)` (Tavora 0.23.6 and newer) looks at the file without reading it: `{ found: true, size, modifiedAt }` while it is the file that was picked, `{ found: false, reason: "gone" }` when it was deleted, moved or now points elsewhere, and `{ found: false, reason: "unlinked" }` when this PC has no link for the id (one made on another PC, or forgotten). `files.showInFolder(id)` (Tavora 0.23.6 and newer, after a real click/key press) opens the file's folder with the file selected; a file that is gone fails with `BAD_REQUEST`. These calls are separate from `files.open` and `files.save`, which open and save a CSV or Excel file through Tavora's own dialogs.

References stay on the current PC outside backups/cloud copies and are cleared with module/workspace data. Data copied to another PC may contain an inert reference and must relink files. The page receives no arbitrary filesystem or write access. See [Security](../guide/security.md#remembered-read-only-files).
