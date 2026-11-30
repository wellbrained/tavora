# Permissions and consent

A module can do everything inside its own panel without asking anyone. Whatever reaches outside it, such as a web API or the user's Discord, needs the user's yes first. This page is what that looks like from your side; the rules the host enforces are in the [security model](./security.md).

## Ask in the manifest

List what your module needs under `permissions` in [`tavora.module.json`](../reference/manifest.md):

```json
"permissions": {
  "network": ["api.example.com"],
  "connectors": ["discord"]
}
```

- **`network`**: the exact hosts you call with `tavora.network.fetch`, HTTPS only, at most 32. No wildcards, IP addresses or local names. To read a program on the user's PC, such as a game's local API, list `localhost:<port>` (read only: `GET` and `HEAD`, see [Network](../reference/protocol.md#network)). Your page itself still has no network: no `fetch`, remote images, CDN scripts or web fonts.
- **`connectors`**: `"ai-usage"` for the user's Claude and Codex usage, `"discord"` for the Discord app on this PC (paused for now: it never connects), `"system-info"` for the PC's hardware, how busy it is and how its connection is doing, `"media"` for what plays on the PC (Spotify, browsers, video players) with play/pause and skip, `"stream-overlay"` to show your [overlay page](../reference/manifest.md#overlay) in OBS, `"leaderboards"` for [leaderboards](./leaderboards.md) with the user's Tavora account. Tavora keeps the sign-in; you get answers, never a token.
- **`folders`**: folders on the user's PC you read with `tavora.folders`, such as a game's replays or saves, at most 4 (Tavora 0.23.113 and newer). Each names its place from `Documents` or `Saved Games` and the extensions you may read (`read`) or only see by name (`names`, the only place for key files such as `.pem`): `{ "path": "Documents/My Game", "read": ["sav"], "names": ["lnk"] }`. A game that saves in `AppData\LocalLow` (most Unity games) names the company and the game folder there: `{ "path": "AppData/LocalLow/Company/Game", "read": ["json"] }` (Tavora 0.24.44 and newer). A game that saves in `AppData\Local` or `AppData\Roaming` names its own folder there: `{ "path": "AppData/Roaming/StardewValley", "files": ["*"] }` (with a `minTavora` newer than 1.0.0). The user then chooses exactly that folder once in the folder dialog, and until they do (or while it isn't there) `folders.state` says `missing`. A game that keeps its saves in Steam Cloud names its Steam app id: `{ "path": "Steam cloud/892970", "read": ["fch"] }` (with a `minTavora` newer than 1.0.0). That is the game's `remote` folder in Steam's `userdata`, and the path can go on to folders in it (`Steam cloud/892970/worlds`). Tavora finds Steam and the account, and the user chooses the folder the same way; without Steam or the folder, `folders.state` says `missing`. For files without an extension, list their exact names or a pattern in `files`: `{ "path": "Documents/My Game", "files": ["mapcache", "cacheMinimap*"] }` (with a `minTavora` newer than 1.0.0). A pattern has one or two `*` and only matches files without an extension; `*` alone is all of them, so ask for the narrowest one that works. Names that start with a dot or often hold secrets can't be listed, and never show, whatever you list. Folders that start with a dot (`.git`) never show, whatever you list, and the path can't go through one, see [Security](./security.md#folders-on-this-pc). Never `Documents/Tavora`, Tavora's own folder. Read only, see [Folders](../reference/protocol.md#folders). A browser or WebView2 profile in the folder (such as an `EBWebView` or `Local Storage` folder, or one holding `Local State`) is never shown, so ask for your game's own folder.
- **`onRequest`**: connectors your module works without, which Tavora should ask for only when it first needs one. So far that's `"stream-overlay"`: list it in `connectors` and `onRequest`, and users are asked on their first Copy OBS link instead of when they add your module.

Ask for as little as you can. Every host, connector and folder is a line in the dialog the user reads.

## What the user sees

When a user adds your module, Tavora shows its own dialog, which your page can't draw or hide. It names each host and connector, and says who made the module:

| Your module is | The dialog says |
| --- | --- |
| A zip signed with a key that is linked to a developer name | "By *name*, signed with their publisher key …" |
| A zip signed with a key that isn't linked | "Signed by the publisher key …" |
| An unsigned folder, such as your development folder | "From a folder on this PC. It is not signed, so Tavora cannot tell who made it." |

How to get your name there is in [Your publisher key](./publisher-key.md#show-your-name).

If the user cancels, the module isn't added. They can take a grant back any time in Settings > Connections (websites, AI usage and the other connectors; Discord is paused for now and hidden there) or Settings > Overlays & Streaming (stream overlays), which removes the module's panels. An update that asks for more keeps what was granted, and its panels offer the user to review the new hosts, which they can put off with **Not now**.

## Check before you call

The handshake says what is granted right now:

```ts
const tavora = await connect();
const canFetch = tavora.host.capabilities.includes("network");
```

Without a grant, the call fails with `PERMISSION_DENIED`, and `error.capability` names what is missing. Show something useful instead, such as "Allow api.example.com in Settings > Connections to load prices", rather than an empty panel.

```ts
try {
  const answer = await tavora.network.fetch("https://api.example.com/prices");
} catch (error) {
  if (error instanceof TavoraError && error.code === "PERMISSION_DENIED") showAskForAccess();
  else if (error instanceof TavoraError && error.code === "NETWORK_ERROR") showOffline();
  else throw error;
}
```

A 404 or 500 from the API is an answer with that `status`, not an error.

## Calls that need a click

Some calls need no grant but only work right after the user clicked or pressed a key in your panel, within 2 seconds, one call per press:

- `tavora.links.open(url)`: opens a web page in the workspace's Browser panel or the user's own browser, as they chose.
- `tavora.clipboard.writeImage(png)`: copies a PNG.
- `tavora.clipboard.writeText(text)`: copies plain text.
- `tavora.pictures.save(png, name)`: saves a PNG where the user picks in Tavora's save dialog.
- `tavora.ui.showMenu(...)`: a menu Tavora draws above every panel.
- `tavora.overlay.copyLink(key)`: copies an overlay's link for OBS.
- `tavora.overlay.showOverGame(key)`: shows an overlay over the user's game. It needs no permission, only the click.
- `tavora.overlay.preview(key)`: opens a preview window of an overlay. It needs no permission, only the click.
- `tavora.overlay.openPage()`: shows Tavora's Overlay page, where the user arranges the module's overlays. It needs no permission, only the click.
- `tavora.hotkeys.set(action, target, label)`: opens Tavora's hotkey dialog.
- `discord.connect`, `discord.allowControl`, joining a voice channel, muting and unmuting.

Call them straight from the click or key handler. Called later, for example after a timer, an extra `await` on something slow, or on page load, they fail with `PERMISSION_DENIED`.

## Grants follow the publisher

A grant belongs to your module's id together with the key that signed it. A module with your id but another key gets nothing, and neither does your unsigned development folder: it is asked again, as its own module. See [Your publisher key](./publisher-key.md).
