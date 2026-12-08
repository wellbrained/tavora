# Module manifest (`tavora.module.json`)

**Status:** `apiVersion` `"1"`, stable from Tavora 1.0.

Every module package has a `tavora.module.json` at its root. Tavora refuses to load a module whose manifest has errors, including fields it does not know: a typo is reported as an error, not ignored.

```json
{
  "$schema": "./node_modules/@tavora/module-schema/schema/tavora.module.schema.json",
  "id": "community.example.campaign-companion",
  "name": "Campaign Companion",
  "description": "Tracks quests and campaign progress per character.",
  "version": "1.0.0",
  "apiVersion": "1",
  "entry": "dist/index.html",
  "icon": "assets/icon.png",
  "games": ["poe2"],
  "viewport": { "minWidth": 320, "minHeight": 240, "preferredWidth": 720, "preferredHeight": 600 },
  "permissions": { "network": [] }
}
```

The JSON Schema ([download](/schema/tavora.module.schema.json), [source](https://github.com/wellbrained/tavora/blob/main/packages/module-schema/schema/tavora.module.schema.json)) gives editors completion and errors. The validator in `@tavora/module-schema` is what Tavora actually runs; tests keep the two in agreement.

## Fields

| Field | Required | Rules |
| --- | --- | --- |
| `$schema` | no | Any string. Ignored by Tavora. |
| `id` | yes | `publisher.module-name`: 2 to 5 dot-separated parts, at most 128 characters. The first part is lowercase letters and digits and starts with a letter; the others are lowercase letters, digits and `-` and start with a letter or digit. Data and permissions are keyed on it, so never change it after release. |
| `name` | yes | 1 to 80 characters, not only spaces. |
| `description` | no | 1 to 300 characters, not only spaces. |
| `version` | yes | `major.minor.patch`, e.g. `1.0.0`. Only plain versions can be packed and published; a pre-release such as `2.0.0-beta.1` still loads from a folder, but `tavora-pack` and the catalog refuse it. |
| `apiVersion` | yes | `"1"` (a string). The [bridge protocol](./protocol.md) major version the module was built for. |
| `minTavora` | no | The oldest Tavora the module works with, as `major.minor.patch` (e.g. `0.18.0`). An older Tavora refuses to install the zip or load the folder and tells the user which version is needed. Set it to the Tavora version that added the newest SDK feature you use (see the [changelog](./changelog.md)). |
| `entry` | yes | The HTML page to load, as a path inside the package. Must end in `.html`. |
| `icon` | no | A `.png` or `.webp` file inside the package, square, at least 128 × 128. |
| `changelog` | no | A `.json` file inside the package with the module's [patch notes](../guide/getting-started.md#patch-notes): an array of `{ "version", "date"?, "notes": [...] }`, newest first, each version once, 1 to 20 plain lines of at most 500 characters per version, at most 100 versions and 64 KB. Users read them in Settings > Modules. Needs Tavora 0.18.2 or newer. |
| `homepage` | no | The module's web page, an `http` or `https` address of at most 300 characters, without a user name or password. The catalog shows it, and Tavora opens it in a Browser panel, or asks where when none is open, whatever the user chose for links from modules. Needs Tavora 0.18.17 or newer. |
| `support` | no | Where users send feedback: an `https` address or an email address of at most 300 characters (a web address without a user name or password; an email address as a plain `name@example.com`, not `mailto:`). Your module's page gets one **Send feedback** button for it. A click opens the web page in a Browser panel (with none open, Tavora asks where), whatever the user chose for links from modules, or your users' mail app. Tavora never opens it by itself and never sends anything with it. Needs Tavora 0.20.39 or newer. |
| `readme` | no | A `.md` or `.txt` file inside the package introducing the module, at most 20 KB of UTF-8 text. Its catalog page shows it as the module's description, sorted into [fixed sections](../guide/publishing.md#writing-the-description): headings, paragraphs, lists, code, bold, italic and `http` or `https` links as text; pictures and HTML are never shown. Needs Tavora 0.18.19 or newer. |
| `screenshots` | no | 1 to 5 `.png` or `.webp` files inside the package, each once, shown in the catalog before users install. Each must really be that kind of picture, at most 1 MB and 4096 × 4096 pixels; the catalog refuses the upload otherwise. A wide picture (16:9) shows best. Needs Tavora 0.18.17 or newer. |
| `games` | yes | Game ids the module is made for, e.g. `["poe2"]`; see [Game ids](#game-ids). Tavora lists the module in Add module only in workspaces of these games. An empty array means any game. A module can ask whether one of these games runs (`game.running`, Tavora 1.0.15 and newer). |
| `personalWorkspaces` | no | `false` keeps a module for any game out of personal workspaces, which belong to no game. Left out, a module with an empty `games` is offered there too; a module for one game never is, and `true` is refused next to a non-empty `games`. Needs Tavora 0.21.43 or newer, so set `minTavora` to a version newer than `0.21.42`; Tavora refuses the manifest otherwise. |
| `viewport.minWidth`, `viewport.minHeight` | yes | Smallest usable panel size in CSS pixels, 1 to 10000. Tavora refuses to open a panel it cannot give this much room. A panel shown over a game can't be resized below it either (pixels of a 1080 px high game window). In a workspace Tavora won't go below 200×96, so a smaller value (`viewport.wide` and panel types too) is raised to that. |
| `viewport.preferredWidth`, `viewport.preferredHeight` | no | Size the module looks best at, 1 to 10000. A panel shown in the game (`inGame`) starts at this size. |
| `viewport.wide` | no | `{ "minWidth": 500, "minHeight": 300 }`: the smallest size while the panel is wider than tall, for a module with a second layout for that shape. `viewport.minWidth` and `minHeight` then apply while the panel is taller than wide or square. `wide.minWidth` must be larger than `wide.minHeight`, and `minWidth` no larger than `minHeight`. Without it, one minimum applies to every shape. See [Tall and wide](../guide/look-and-languages.md#tall-and-wide). Needs Tavora 0.21.94 or newer, so set `minTavora` to a version newer than `0.21.93` (except Tavora's own modules); Tavora refuses the manifest otherwise. |
| `permissions.network` | yes | Hosts the module asks to reach with [`network.fetch`](./protocol.md#network), at most 32, e.g. `["api.example.com"]`; `[]` for none. Exact lowercase public names only: no scheme, port, path, wildcard, IP address, `localhost`, `.local`, `.internal`, `.lan`, `.localdomain`, `.home`, `.corp`, `.intranet` or `.private`. The one exception is a program on this PC, read only, as `localhost:<port>` (1024 to 65535, e.g. `"localhost:6119"`; needs a `minTavora` newer than 0.23.111, see [Network](./protocol.md#network)). Each one works only once the user has granted it. A module whose `permissions.folders` reads or saves files that can hold passwords or tokens (`.ini`, `.cfg`, `.conf`, `.cnf`, `.config`, `.json`, `.jsonc`, `.json5`, `.xml`, `.yaml`, `.yml`, `.toml`, `.properties`, `.env`, `.vdf`, `.txt` and `.log`) may only list `localhost:<port>` here, and no `discord`, `leaderboards` or `stream-overlay` connector: see [Security](../guide/security.md#files-that-can-hold-secrets). |
| `permissions.connectors` | no | Connectors the module asks to use: `"ai-usage"` to read the usage of the user's Claude and Codex accounts, `"discord"` to use the Discord app on this PC with Tavora's Discord sign-in (see [Connectors](./protocol.md#connectors); paused for now), `"stream-overlay"` to show its [`overlay`](#overlay) page in streaming software on this PC, `"system-info"` to read this PC's hardware, how busy it is and how its connection is doing (Tavora 0.21.1 or newer, the connection 0.21.22 or newer; set `minTavora`), `"media"` to see what plays on this PC and play, pause or skip it (Tavora 0.21.18 or newer; set `minTavora`), `"leaderboards"` to keep [leaderboards](#leaderboards) with the user's Tavora account (needs `leaderboards`). Each name once; each works only once the user has granted it. |
| `permissions.folders` | no | Folders on this PC the module asks to read with [`folders`](./protocol.md#folders), 1 to 4, each `{ path, read, names, files, save }` with at least one of the first three lists: `path` starts at `Documents` or `Saved Games` and names up to 6 folders below it with `/` (`"Documents/My Game"`), or at `AppData/LocalLow` and names 2 to 6 below it, the company and the game first (`"AppData/LocalLow/Company/Game"`), or at `AppData/Local` or `AppData/Roaming` and names 1 to 6 below it, the game's own first (`"AppData/Roaming/StardewValley"`; the user also chooses that folder in the folder dialog when allowing it, and the first folder is never another program's, such as `Discord`, `Steam`, `Packages` or `Programs`, see [Security](../guide/security.md#folders-on-this-pc)), or at `Steam cloud` and names the game's Steam app id (digits only, up to nine, never `7` or `760`) and up to 5 folders inside that game's cloud saves (`"Steam cloud/892970"`, `"Steam cloud/892970/worlds"`: the `remote` folder of that app id in Steam's `userdata`, which is not in the path; the user chooses that folder too); below the three in `AppData` never `Microsoft`, `Sun`, `Oracle`, `Adobe`, `Google`, `Mozilla`, `Intel`, `NVIDIA`, `AMD`, `Apple`, `Apple Computer`, `Temp` or `webviewdata` as the first folder, in any case; `read` lists the extensions it may read, `names` those it may only see by name (lowercase, without the dot, up to 16 each; `lnk`, `url` and key files (`pem`, `key`, `p12`, `pfx`, `ppk`) only in `names`; a manifest with one in `read` is refused); `files` lists files it may read by exact name (`"cacheMinimapMask"`) or by a pattern that only matches files without an extension (`"cacheMinimap*"`, one or two `*` for any run of characters, not next to each other and without a dot; `"*"` alone is every file without an extension): up to 16 names and patterns of 1 to 64 letters (A to Z), digits, spaces, `_`, `.` and `-`, never a path, a name Windows doesn't allow, one that starts with a dot (`.env`), `credentials`, `_netrc`, a shortcut, a key file, an SSH key (`id_rsa`, `ssh_host_rsa_key`...) or a browser's sign-in file (`Cookies`, `Login Data`...). A pattern never matches such a name either, and a file with one that starts with a dot or often holds a secret never shows, whatever its extension. Both count at any depth in the folder and in any case, and come before the extensions. Browser and WebView2 profiles in it are never shown (see [Security](../guide/security.md#folders-on-this-pc)). Nothing in a folder that starts with a dot (`.git`) ever shows, and `path` can't go through one. Never the rest of AppData, a drive, the user's folder or Tavora's own folder (`Documents/Tavora`, in any case, or any folder below it). A game's install folder, anywhere on a local drive, is `{ path, files }` only: `path` is `Game/` and the game's name as one folder, as Windows' list of installed programs has it (`"Game/StarCraft II"`), and `files` lists up to 16 paths inside it joined by `/` (`".build.info"`, `"SC2Data/data/*.idx"`, `"SC2Data/data/data.###"`, `"SC2Data/config/**"`): `*` is any run of characters in one name (up to two per name), `#` one digit, a last `**` every file in every folder below, after folders named exactly (never alone); a pattern has a letter or digit (never `*` or `*.*`) and never matches a shortcut, a key file or a file that holds sign-ins or passwords (`.ovpn`, `.kdbx`, `accounts.json`...), which only an exact path can name; at most 8 folders deep and 200 characters; at least one path names a file exactly, which Tavora checks the folder holds, so it knows it is the game's; only the file's own name may start with a dot, written out, and never `.env` (or a name starting with it), `.npmrc`, `.git-credentials` or another that holds secrets. Tavora takes exactly the folder the user picks. The user confirms the folder Tavora finds, or chooses it, when allowing it (see [Security](../guide/security.md#folders-on-this-pc)). Each works only once the user has granted it, and needs a `minTavora` newer than 0.23.112 (newer than 0.24.43 for `AppData/LocalLow`, newer than 1.0.0 for `files`, `AppData/Local`, `AppData/Roaming` and `Steam cloud`, newer than 1.0.11 for `Game`). `save` (Tavora 1.0.13 and newer, `minTavora` newer than `1.0.12`) lists where the module may ask Tavora to save whole files with [`folders.save`](./protocol.md#folders), as paths inside the folder: 1 to 16, a folder a name or `*` (any one that is there already), the file's name with up to 2 `*` and one exact extension of a type Tavora saves (its [file rules](../guide/security.md#file-rules); in Tavora 1.0.15 `sc2hotkeys`, `ini`, `cfg`, `json`, `xml`, `txt`, and any other needs a `minTavora` newer than `1.0.15`) that `read` lists too, such as `["Accounts/*/Hotkeys/*.SC2Hotkeys", "*.SC2Hotkeys"]`; never programs, libraries, scripts or shortcuts, and never in a `Game/` folder. Every save asks the user. |
| `permissions.organize` | no | Files the module asks Tavora to organize, renaming them and moving them into folders, with [`organize`](./protocol.md#organizing-files), 1 to 4, each `{ path, types }`: `{ "path": "Documents/StarCraft II", "types": ["sc2replay"] }`. `path` is one of the module's `permissions.folders`, written the same way, and starts at `Documents` or `Saved Games`, never `AppData` or `Steam cloud`; each folder once. `types` lists extensions (lowercase, without the dot) Tavora organizes (its [file rules](../guide/security.md#file-rules), which also say where each type's files stay; in Tavora 1.0.15 `sc2replay` only, and any other needs a `minTavora` newer than `1.0.15`), each once, and each must also be in that folder's `read`. A type the rules don't allow can't be installed or published. Tavora does the renaming and moving, never the module, and never changes what is in a file (see [Security](../guide/security.md#organizing-files)). It is a grant of its own, apart from reading the folder, and turning on Automatic is the user's alone. Needs Tavora 1.0.10 or newer, so set `minTavora` to a version newer than `1.0.9` (`LAST_TAVORA_WITHOUT_ORGANIZE` in `@tavora/module-schema`; Tavora's own modules are excepted); Tavora refuses the manifest otherwise. An update that adds or changes an entry is held for review in the catalog and asks the user again. |
| `permissions.onRequest` | no | Connectors from `permissions.connectors` that Tavora asks for only when your module first needs one, not when it is added, so it works without them. Only `"stream-overlay"` so far: Tavora asks on the first `overlay.copyLink`. Needs Tavora 0.19.32 or newer. |
| `permissions.webAssembly` | no | `true` lets the page compile WebAssembly (the page's security policy gets `'wasm-unsafe-eval'`). Only Tavora's own modules (ids starting with `tavora.`) may ask for it; the manifest of any other module that sets it to `true` is refused. |
| `panels` | no | Named [panel types](#panel-types) the module offers, 1 to 16. Without it the module has one panel, made from `entry`, `icon` and `viewport`. |
| `panelLayout` | no | How the panel types sit next to each other when [`panels.openMany`](./protocol.md#opening-several-panels) opens several from one click, see [Panel layout](#panel-layout). Needs `panels` and a `minTavora` newer than `0.23.28`. |
| `inGame` | no | For a module without `panels`: `true` when the user may show its panel in their game, as a panel type's `inGame` does (see below). Not together with `panels`. Needs a `minTavora` newer than `0.21.4` (except Tavora's own modules), because 0.21.3 and 0.21.4 don't know this field. |
| `overlay` | no | The page for streaming software, see [Overlay](#overlay). The `"stream-overlay"` connector (for OBS links) needs this page, but the page needs no connector: without it the page serves game overlays only, and `minTavora` must be newer than `0.20.50`, because older Tavoras refuse it. Needs Tavora 0.19.26 or newer. The same page is the [live view](./protocol.md#live-views) of a panel the user shows in game. |
| `overlaySize` | no | `{ "width": 440, "height": 100 }`: the size in pixels the `overlay` page starts at over the user's game; the user can still resize it, down to 240 wide (a text listed with `grows` has no such limit). Without it the overlay starts at a fifth of the game window's width. Needs `overlay` and a `minTavora` newer than `0.21.27`, because older Tavoras refuse it. |
| `actions` | no | What the module can do on a key press, 1 to 16, see [Actions](#actions). Needs Tavora 0.19.26 or newer. |
| `translations` | no | The name, description, panel, action and leaderboard names in other languages, see [Translations](#translations). Needs a `minTavora` newer than `0.20.12`. |
| `accounts` | no | Outside services the module signs in to, such as Twitch, or an API key the user types, see [Accounts](#accounts). Needs a `minTavora` newer than `1.0.45`. |
| `leaderboards` | no | The module's boards, see [Leaderboards](#leaderboards). Needs the `"leaderboards"` connector and a `minTavora` newer than `0.21.91`; board names, the `total`, `average` and `rate` kinds, `unit`, `minGames` and translated board names need one newer than `0.21.96`. |

Paths (`entry`, `icon`, `readme`, `screenshots`, `overlay`, and the same fields of a panel type) are relative to the package root and must stay inside it: no leading `/`, no `.` or `..` segments, no empty segments, no backslashes or `:`, none of `% # ? * < > " |` or control characters, no part ending in a dot or space and no part Windows keeps for a device (`con`, `nul`, `com1`, ...). Tavora also checks that both files exist when it discovers the module.

## Panel types

A module can offer several tools as separate panels, such as an Inventory, a Build planner and a Map tracker. Users add each one on its own from the module library, dock it anywhere and may open several copies side by side. All panel types of a module share its saved content (`storage`, `documents`, `blobs`) and its permissions; each open panel keeps its own `panel` state. Needs Tavora 0.17.12 or newer, so set `minTavora` to at least `0.17.12`.

```json
"panels": [
  { "id": "overview", "name": "Overview", "continues": true },
  { "id": "planner", "name": "Build planner", "entry": "dist/planner.html", "icon": "dist/icons/planner.png",
    "viewport": { "minWidth": 480, "minHeight": 320 } },
  { "id": "inventory", "name": "Inventory" }
]
```

| Field | Required | Rules |
| --- | --- | --- |
| `id` | yes | Stable identity: lowercase letters, digits and `-`, starting with a letter, at most 32 characters, unique in the module. Saved layouts and open panels keep it, so never change it after release. |
| `name` | yes | The short name on the panel's tab, 1 to 24 characters. Renaming it keeps every saved layout. |
| `entry` | no | This type's page. The module's `entry` when left out, so one page can serve every type and ask [`panel.type`](./protocol.md#methods) which one it is. |
| `icon` | no | This type's tab icon. The module's `icon` when left out. |
| `viewport` | no | This type's sizes, with the same rules as the module's `viewport`, `wide` included. The module's when left out; a type with its own `viewport` doesn't take the module's `wide`. |
| `continues` | no | `true` on the type that panels opened before the module had panel types become, keeping their state. At most one type; without it, the first type. |
| `inGame` | no | `true` when the user may show this panel in their game: its menu offers **Show in game**, and the panel appears over the game only while the user holds Tavora's in-game layer open (see [Game overlays](./protocol.md#game-overlays)). Types without it get no such item. In game the panel is scaled with the game window's height, so give its page `height: 100%` rather than `100vh`, which can overflow there (see [Game overlays](./protocol.md#game-overlays)). Needs Tavora 0.21.3 or newer, so `minTavora` must be newer than `0.21.2` (except Tavora's own modules); Tavora refuses the manifest otherwise. |
| `withGame` | no | `true` when this panel should keep running, out of sight, while one of the module's games runs, for example to watch the game's save folder and record runs while the user plays. Tavora asks the user with the module's other permissions, and runs it only after a yes (see [Running with the game](#running-with-the-game)). At most one type per module, only for a module whose `games` names its games (not empty). Needs a `minTavora` newer than `0.24.130`; Tavora refuses the manifest otherwise. Tavora's own built-in modules can't use it. |

When an update removes a panel type, its open panels keep their place and say the type is gone; the user can remove them or pick another type of the same module. The module's saved content is not touched. Each panel can also show content of its own, such as a different build; see [Content per panel](./protocol.md#content-per-panel). The Panel Types Example in Tavora's examples folder shows every option, and [Several panels](../guide/panels.md) walks through a module built this way.

### Running with the game

A panel type with `withGame: true` runs while one of the module's games runs, even when the user has no panel of the module open:

- **Only after the user's yes.** Tavora asks with the module's other permissions when it is added (or when an update first brings it): "Run while 9 Kings runs". The user can switch it off for the module in Settings > Connections > Runs while its game runs; it isn't asked again then, until a version newly brings it. A version made for a game the user didn't allow it for (a new entry in `games`) asks again.
- **Only while the game runs.** When Tavora sees one of the module's games running that is in the user's library (a game workspace; the one opened last when there are several), it starts the panel in that workspace, also when the game ran already as Tavora started, and lets it go when the game closes. A game that isn't in the library starts nothing.
- **One panel, never two.** If that workspace's layout has a panel of this type, that panel runs. Otherwise Tavora runs a hidden one that is never placed in the layout; it keeps the same id every time, so what it saves with `panel.state` is there next time. Its storage, documents and files are the module's, as for every panel of that workspace.
- **Out of sight it can't ask the user anything.** It can read and write its data, read and watch its granted folders, use the network and connectors it was granted and publish overlay or live state. Calls that need the user fail with `PERMISSION_DENIED` (see [Running with the game](./protocol.md#running-with-the-game)).
- **A crash starts it once more,** and so does a page that stays unresponsive for 10 seconds. A second time in the same game session leaves it off until the game starts again. The user isn't told.

Nothing is shown over the game.

## Panel layout

`panelLayout` is the module's starter layout for [`panels.openMany`](./protocol.md#opening-several-panels): a row or column of parts, each a slot for one panel type or a split running the other way. `size` is a part's share of its split, relative to its siblings (left out: 1). Needs a `minTavora` newer than `0.23.28` (except Tavora's own modules); Tavora refuses the manifest otherwise.

```json
"panelLayout": { "row": [
  { "size": 50, "column": [ { "panel": "map", "size": 60 }, { "panel": "bosses", "size": 40 } ] },
  { "size": 50, "panel": "paldeck" }
]}
```

- The top is `{ "row": [...] }` (side by side) or `{ "column": [...] }` (stacked), without a `size`. Each row or column holds 2 to 16 parts.
- A part is `{ "panel": "<type id>" }` or a split; inside a row only columns, inside a column only rows. At most 3 rows and columns inside each other.
- One panel type per slot, no tabs. Each type at most once, and only types listed in `panels`. Types you leave out open where `panels.open` would put them.
- `size` is a number above 0, up to 10000.

Tavora uses it only inside the group of the panel that called `panels.openMany`, and only when that panel's type is in the layout: it keeps that group as its slot, and lays out the new panels around it measured against the group. Types not opened (not asked for, or open elsewhere already) leave the layout and their neighbour takes the room. A slot smaller than its panel's minimum (`viewport`) opens as a tab in the asking panel's group instead. Panels of other modules never move.

## Overlay

`overlay` names an `.html` page inside the package that OBS or other streaming software shows as a Browser Source, on top of the game on stream. The user copies its link from your panel (`overlay.copyLink`); Tavora serves it with the files next to it from this PC only, and passes on what your panels publish for it. It runs outside Tavora, so it has no bridge: it reads its data with `watchOverlay` from the SDK. See [Stream overlays](./protocol.md#stream-overlays).

The same page is what `overlay.showOverGame` shows over the user's game, in a window of Tavora's own; see [Game overlays](./protocol.md#game-overlays). That needs no connector. List `stream-overlay` (with `onRequest`, the user is asked only if they copy an OBS link) only if you want OBS links too. A module that lists no connector needs a `minTavora` newer than `0.20.50`; Tavora refuses the manifest otherwise.

```json
"overlay": "dist/overlay.html",
"permissions": { "network": [], "connectors": ["stream-overlay"] }
```

The page loads only its own files: bundle your fonts, and give it colours and texts in what you publish, since it gets neither the theme nor the language. The one exception is Tavora's font: with `watchOverlay`, the page has the font the user picked as `var(--tavora-font-sans)` (give it a fallback for older Tavoras, such as `var(--tavora-font-sans, "Inter Variable", sans-serif)`), and it changes when the user picks another. Its background should stay transparent.

## Actions

`actions` lists what your module can do on a key press, such as Start/Pause or Counter +1. Users bind the keys in Tavora (`hotkeys.set`), per target and game; your panels hear `hotkeys.pressed`. See [Hotkeys](./protocol.md#hotkeys).

```json
"actions": [
  { "id": "start-pause", "name": "Start/Pause" },
  { "id": "reset", "name": "Reset" }
]
```

| Field | Required | Rules |
| --- | --- | --- |
| `id` | yes | Stable identity: lowercase letters, digits and `-`, starting with a letter, at most 32 characters, unique in the module. Saved hotkeys keep it, so never change it after release. |
| `name` | yes | What Tavora shows next to the key, 1 to 40 characters on one line. |

With the `media` connector, the actions with the ids `play-pause`, `next` and `previous` are your media keys: a press of one lets your panel make that one `media.control` call (`playPause`, `next` or `previous`) without a click. A press of any other action's key allows none.

## Translations

`translations` gives your module's name, description, panel, action and leaderboard names in other languages, so users see them in the language they picked in Tavora. Key each language by its lowercase code, such as `de` or `pt-br`:

```json
"translations": {
  "de": {
    "name": "Kampagnen-Begleiter",
    "description": "Plant deine Builds.",
    "panels": { "planner": "Planer" },
    "actions": { "reset": "Zurücksetzen" },
    "boards": { "daily": "Tagesserie" }
  }
}
```

| Field | Required | Rules |
| --- | --- | --- |
| `name` | no | Like `name`: 1 to 80 characters. |
| `description` | no | Like `description`: 1 to 300 characters. |
| `panels` | no | Panel type `id` to its tab name, 1 to 24 characters on one line. Only ids `panels` lists. |
| `actions` | no | Action `id` to its name, 1 to 40 characters on one line. Only ids `actions` lists. |
| `boards` | no | Leaderboard `id` to the board's name, 1 to 40 characters on one line. Only ids `leaderboards.boards` lists. |
| `accounts` | no | Account `id` to `{ "keeps": "…" }`: what the module keeps for that account, 1 to 120 characters on one line. Only ids `accounts` lists. |

Each text Tavora shows comes from the translation for exactly the user's language, else from its base language (`pt` for `pt-br`), else from the plain field. Leave out what stays the same; the plain fields are what users in every other language see, so write them in English. At most 32 languages; codes Tavora doesn't speak yet are fine. The readme and patch notes have one language for now.

Older Tavoras refuse a manifest with `translations`, so set `minTavora` to a version newer than `0.20.12`; Tavora refuses the manifest otherwise. The catalog then doesn't offer your module to older Tavoras.

## Leaderboards

`leaderboards` declares the boards your module keeps on Tavora's service (`sdk.leaderboards`, see the [guide](../guide/leaderboards.md)). It needs `"leaderboards"` in `permissions.connectors`, and the connector needs it.

```json
"leaderboards": {
  "boards": [
    { "id": "daily", "name": "Daily streak", "kind": "streak", "daily": true },
    { "id": "fastest", "name": "Fastest solve", "kind": "score", "order": "low", "unit": "s" },
    { "id": "solved", "name": "Puzzles solved", "kind": "total" },
    { "id": "average", "name": "Average time", "kind": "average", "order": "low", "minGames": 5, "unit": "s" },
    { "id": "wins", "name": "Win rate", "kind": "rate" }
  ]
}
```

A module uses only the kinds it needs. Every board can be read for a day, a week, a month, a year and all time, so declare each board once.

| Field | Required | Rules |
| --- | --- | --- |
| `boards` | yes | 1 to 20 boards. |
| `boards[].id` | yes | Stable identity: lowercase letters and digits in words joined by `-`, starting with a letter, at most 32 characters, unique in the module. Results are kept by it, so never change it after release. |
| `boards[].name` | yes | The board's name as users see it, such as `Daily streak`, 1 to 40 characters on one line. Tavora shows it in the user's profile. `translations.<language>.boards` names it in other languages, keyed by board id. A manifest with `minTavora` `0.21.96` or older may leave it out; its boards then go by their id. |
| `boards[].kind` | yes | `"streak"`: won and lost games; a user's line has their current and best winning streak, ranked by the best, then the current one. `"score"`: one number per game; a user's line has their best. `"total"`: one number per game, 0 or more; a user's line has the sum, such as puzzles solved (send `1` per game). `"average"`: one number per game; a user's line has the mean. `"rate"`: won and lost games; a user's line has the share won. |
| `boards[].daily` | no | Streak boards only. `true`: one result per calendar day, and a missed day ends the streak. A result counts only when it ended within its day, so replaying an old puzzle never does. |
| `boards[].order` | no | Score and average boards. `"high"` (the default): the highest number wins. `"low"`: the lowest wins, such as a time. |
| `boards[].minGames` | no | Average and rate boards. How many games a user needs before they are on the board, 1 to 1000, default 10, so one lucky game can't top it. On equal numbers, more games rank first. |
| `boards[].unit` | no | Score, total and average boards. A short text Tavora shows after the number, such as `s` or `pts`, at most 10 characters. |

Tavora's service reads a catalog module's boards from its newest listed version, so a board works once the version that declares it is listed. A development copy uses the boards of its own manifest.

## Accounts

`accounts` names the outside services your module signs in to. Tavora runs the sign-in in its own dialog, keeps the sign-in and adds it to your module's requests to that service (`network.fetch(url, { account: "twitch" })`). Your module never sees it.

```json
"accounts": [
  {
    "id": "twitch",
    "service": "twitch",
    "clientId": "<from the Twitch developer console>",
    "scopes": ["user:read:chat", "moderator:read:followers", "channel:read:subscriptions", "bits:read"],
    "keeps": "Your chat history, alerts and stream numbers"
  },
  {
    "id": "faceit",
    "kind": "api-key",
    "name": "FACEIT",
    "hosts": ["open.faceit.com"],
    "key": { "header": "Authorization", "prefix": "Bearer " },
    "getKey": "https://developers.faceit.com/"
  }
],
"permissions": { "network": ["api.twitch.tv", "open.faceit.com"] }
```

There are two kinds. A **service Tavora knows** (no `kind`) gets its sign-in address, hosts and the words for each permission from Tavora, so the user always reads Tavora's words for what your module may do. An **API key** (`"kind": "api-key"`) is one the user types in Tavora's dialog; you say where it goes.

| Field | Required | Rules |
| --- | --- | --- |
| `id` | yes | What your module calls the account in `sdk.accounts` and `network.fetch`: lowercase letters, digits and `-`, starting with a letter, at most 32 characters, unique in the module. Sign-ins are kept by it, so never change it after release. |
| `keeps` | no | What your module keeps for this account, such as `Your chat history, alerts and stream numbers`, 1 to 120 characters on one line. Tavora shows it when the user signs out, and your module deletes it then. `translations.<language>.accounts` gives it in other languages. |
| `service` | yes, for a known service | One Tavora knows: `twitch`. |
| `clientId` | yes, for a known service | Your app's client id at the service, from its developer console. Twitch's are 20 to 40 lowercase letters and digits. No client secret: Tavora's sign-in needs none. |
| `scopes` | yes, for a known service | Every permission your module may ever ask for, each once. A sign-in asks for some of them; asking for more later asks the user again for just the new ones. Twitch: `user:read:chat`, `moderator:read:followers`, `channel:read:subscriptions`, `bits:read`, `moderator:manage:chat_messages`, `moderator:manage:banned_users`, `user:write:chat`. |
| `kind` | yes, for an API key | `"api-key"`. |
| `name` | yes, for an API key | The service's name the user sees, such as `FACEIT`, 1 to 40 characters on one line. |
| `hosts` | yes, for an API key | The hosts Tavora sends the key to, 1 to 8 public host names. |
| `key` | yes, for an API key | Where the key goes in each request: `{ "header": "Authorization", "prefix": "Bearer " }` (the prefix is optional) or `{ "query": "key" }`. Not a header the browser or Tavora sets itself, such as `Cookie`, `Host` or `Origin`. |
| `getKey` | no | An `https` page where the user gets a key. Tavora's dialog links to it. |

At most 4 accounts. Each service's API hosts (Twitch: `api.twitch.tv`), or an API key's `hosts`, must also be in `permissions.network`. An API key never goes to a host of a service Tavora knows: use the service instead, so the user reads Tavora's words for what your module may do. Older Tavoras refuse a manifest with `accounts`, so set `minTavora` to a version newer than `1.0.45`.

Signing in and `sdk.accounts` come in a later Tavora. Until then, Tavora checks this field and does nothing else with it.

## Game ids

The games built into Tavora, with the ids to put in `games`.

Any other game goes by the id Tavora's game search gives it, such as `9-kings`. A player who added the game by its name (typed in, or a game Tavora's search didn't know) still gets the module: Tavora finds the game by its Steam id, or by its name when it has none, when it reads the catalog.

| Id | Game |
| --- | --- |
| `age-of-empires-2` | Age of Empires II |
| `alchemy-factory` | Alchemy Factory |
| `apex-legends` | Apex Legends |
| `baldurs-gate-3` | Baldur's Gate 3 |
| `battlefield-6` | Battlefield 6 |
| `civilization-6` | Sid Meier's Civilization VI |
| `counter-strike-2` | Counter-Strike 2 |
| `cyberpunk-2077` | Cyberpunk 2077 |
| `dark-souls-3` | Dark Souls III |
| `dead-by-daylight` | Dead by Daylight |
| `deep-rock-galactic` | Deep Rock Galactic |
| `destiny-2` | Destiny 2 |
| `diablo-4` | Diablo IV |
| `dota-2` | Dota 2 |
| `elden-ring` | Elden Ring |
| `enshrouded` | Enshrouded |
| `factorio` | Factorio |
| `final-fantasy-14` | Final Fantasy XIV |
| `fortnite` | Fortnite |
| `genshin-impact` | Genshin Impact |
| `grand-theft-auto-5` | Grand Theft Auto V |
| `guild-wars-2` | Guild Wars 2 |
| `hades-2` | Hades II |
| `helldivers-2` | Helldivers 2 |
| `hollow-knight` | Hollow Knight |
| `last-epoch` | Last Epoch |
| `league-of-legends` | League of Legends |
| `lost-ark` | Lost Ark |
| `minecraft` | Minecraft |
| `monster-hunter-wilds` | Monster Hunter Wilds |
| `no-mans-sky` | No Man's Sky |
| `overwatch-2` | Overwatch 2 |
| `oxygen-not-included` | Oxygen Not Included |
| `palworld` | Palworld |
| `path-of-exile` | Path of Exile |
| `poe2` | Path of Exile 2 |
| `red-dead-redemption-2` | Red Dead Redemption 2 |
| `rimworld` | RimWorld |
| `rocket-league` | Rocket League |
| `rust` | Rust |
| `satisfactory` | Satisfactory |
| `skyrim` | The Elder Scrolls V: Skyrim |
| `slay-the-spire` | Slay the Spire |
| `starcraft-2` | StarCraft II |
| `stardew-valley` | Stardew Valley |
| `starfield` | Starfield |
| `stellaris` | Stellaris |
| `terraria` | Terraria |
| `the-sims-4` | The Sims 4 |
| `the-witcher-3` | The Witcher 3: Wild Hunt |
| `total-war-warhammer-3` | Total War: Warhammer III |
| `valheim` | Valheim |
| `valorant` | Valorant |
| `warframe` | Warframe |
| `world-of-warcraft` | World of Warcraft |

## What is not in v1 yet

- Permissions other than `network`, `connectors`, `folders`, `organize`, `onRequest` and `webAssembly`. `sharedData` arrives with its capability; the file and clipboard calls that exist need no permission (see [Capabilities](./protocol.md#capabilities)).
- Author and license. These belong to the catalog listing, not to what the desktop host needs to run a module.
