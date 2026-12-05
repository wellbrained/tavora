# Changelog

What changed in `@tavora/module-schema`, newest first.

## 0.2.16

- The permission words in `ACCOUNT_SERVICES` are written to go on in a sentence ("read chat messages"; German nouns keep their capital), so Tavora can join them in one line and start each with a capital in a list.

## 0.2.15

- `accounts`: the outside services a module signs in to (`ModuleAccount`), 1 to `MAX_ACCOUNTS` (4). A service Tavora knows (`OAuthAccount`: `service`, `clientId`, `scopes`) comes from `ACCOUNT_SERVICES` (Twitch so far), which holds its hosts, limits and the words for each permission in English and German; the module never describes a permission itself. An API key the user types (`ApiKeyAccount`: `kind: "api-key"`, `name`, `hosts`, `key` as `{ header, prefix? }` or `{ query }`, `getKey`). Both take `keeps`, what the module keeps for the account (one line, `MAX_ACCOUNT_KEEPS`, 120 characters), translated through `translations.<language>.accounts`.
- `validateManifest` checks the service, the client id's shape, that each permission has words, that the service's API hosts (an API key's `hosts`) are in `permissions.network`, unique ids, that a key's header isn't one the browser or Tavora sets (`isKeyHeader`, `REFUSED_KEY_HEADERS`), and that an API key never goes to a host of a known service (`serviceHosts`), so a module can't ask for a token with permissions Tavora never words. It needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_ACCOUNTS` (1.0.45), except Tavora's own modules. The JSON Schema checks the shape, the service, the client id and the permissions.
- `translateManifest` translates `keeps`.

## 0.2.14

- `API_REASONS` adds the answers of pulling a listed version: `already-pulled`, `bad-reason`, `last-version`, `reason-link`, `reason-unclear`, `reason-words` and `still-waiting`.

## 0.2.13

- File rules (`FileRules`): which file types modules may save (`save`) and have Tavora organize (`organize`, each an `OrganizeRule` with the folders its files stay in, `home`, and where, `roots`), and setting names Tavora masks on top of its own (`secretWords`, `secretEndings`). Tavora's copy is `BUILT_IN_FILE_RULES`; the catalogue signs newer ones (the `rules` list of `@tavora/pack`).
- The hard limits stay in code, and `fileRulesProblem(rules)` refuses rules that go past them: a type that is a program, library, script, shortcut or key file (`isRuleFileType`), organizing outside `ORGANIZE_ROOTS` (Documents, Saved Games), a home that isn't 1 to 4 plain folder names, something twice or too many.
- `validateManifest` takes any `save` or `permissions.organize` type within the hard limits: which ones Tavora saves and organizes is up to the file rules where it is installed and used (`fileRulesGaps(manifest, rules)` lists what they don't allow; `allowedSavePatterns`, `allowedOrganizeTypes` and `organizeRuleOf` give what they do). A type outside `SAVE_TYPES_BEFORE_RULES` or `ORGANIZE_TYPES_BEFORE_RULES` (the 1.0.15 lists) needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_FILE_RULES` (1.0.15), except Tavora's own modules.
- `isSecretKeyName(name, rules?)` counts the rules' words too; Tavora's own always count.
- The JSON Schema takes any lowercase extension in `permissions.organize[].types`.

## 0.2.12

- A module whose `permissions.folders` reads or saves files that can hold passwords or tokens may only reach this PC: `validateManifest` refuses it with a website in `permissions.network` (`localhost:<port>` is fine) or the `discord`, `leaderboards` or `stream-overlay` connector (`OUTBOUND_CONNECTORS`), whatever its version or `minTavora`. Such files are those of `SECRET_FILE_TYPES` (`ini`, `cfg`, `conf`, `cnf`, `config`, `json`, `jsonc`, `json5`, `xml`, `yaml`, `yml`, `toml`, `properties`, `env`, `vdf`, `txt`, `log`) in `read`, an exact name in `files` with such a type after any of its dots, a `save` pattern, or a path of a game's install folder that can match one (`**`, or a name with `*` and no type fixed after its last `*`); `names` don't count. `readsSecretFiles(entry)` and `reachesOut(permissions)` tell each part. The JSON Schema can't check this one.

## 0.2.11

- `save` in a `permissions.folders` entry: where the module may ask Tavora to save whole files (`folders.save`), such as `{ "path": "Documents/StarCraft II", "read": ["sc2hotkeys"], "save": ["Accounts/*/Hotkeys/*.SC2Hotkeys", "*.SC2Hotkeys"] }`. 1 to `MAX_SAVE_PATTERNS` (16) paths inside the folder (`isSavePattern`), at most `MAX_SAVE_FOLDER_LEVELS` (8) folders deep: a folder is a name or `*` (any one folder that is there already), and the file's name has up to 2 `*` and ends in one exact extension. Each once, case aside. Never in a game's install folder (`Game/<game>`).
- A pattern's type must be one of `SAVE_TYPES` (`sc2hotkeys`, `ini`, `cfg`, `json`, `xml`, `txt`: the copy built into Tavora; the signed rules from the catalog may add more later) and in the entry's `read` too. `REFUSED_SAVE_TYPES` (programs, libraries, scripts, installers, shortcuts, `reg`, `inf`, key files...) and `REFUSED_SAVE_NAMES` (`desktop.ini`, `autorun.inf`, `thumbs.db`) are refused whatever any list says, and so are names starting with a dot and those that often hold secrets.
- `saveMatch(save, parts)` tells which pattern a path inside the folder matches, or null; `savePatternType(pattern)` its type.
- `folderKey` adds what an entry may save as a fifth part, so a grant to read never covers saving and an update that adds or changes `save` asks again; `parseFolderKey` reads it back. Keys without `save` stay as they were.
- It needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_FOLDER_SAVE` (1.0.12; it is set to the version of Tavora that saves files when that merges), except Tavora's own modules. `validateManifest` checks all of this; the JSON Schema checks each pattern's shape.
- `SECRET_KEY_WORDS`, `SECRET_KEY_ENDINGS` and `isSecretKeyName(name)`: the setting names whose values Tavora's save dialog hides until the user presses Show (never a plain `key`, which every key binding has).

## 0.2.10

- `FOLDER_ROOTS` adds `Game` (`GAME_ROOT`), a game's install folder, which can be anywhere on a local drive: `{ "path": "Game/StarCraft II", "files": [".build.info", "SC2Data/config/**", "SC2Data/data/*.idx", "SC2Data/data/data.###"] }`. The path names exactly one folder, the game's name as Windows' list of installed programs has it. The entry is `{ path, files }` only, never `read` or `names`. The user confirms the folder (`isConfirmedFolder`; `isGameInstall` tells such an entry).
- In such an entry, `files` are paths inside the folder (`isInstallFilePath`): up to 16, joined by `/`, at most `MAX_INSTALL_FOLDER_LEVELS` (8) folders and `MAX_INSTALL_FILE_PATH` (200) characters. A name has letters (A to Z), digits, spaces, `_`, `.` and `-`, `#` for one digit and up to `MAX_INSTALL_NAME_WILDCARDS` (2) `*`; a last `**` is every file in every folder below, never alone, after folders named exactly. A pattern has at least one letter or digit (never `*` or `*.*`) and never names a shortcut, a key file or one of `INSTALL_SECRET_EXTENSIONS` / `INSTALL_SECRET_NAMES` (`.ovpn`, `.kdbx`, `accounts.json`...). Only the file's own name may start with a dot, written out exactly, and never one of `SECRET_DOT_NAMES` or any name starting with `.env` (`.envrc`, `.env.local`, `.npmrc`, `.git-credentials`, `.vault-token`...); shortcuts, key files and `SECRET_FILE_NAMES` are refused as elsewhere. At least one path names a file exactly (`isExactInstallPath`), so Tavora can tell the folder is the game's. Each path once, case aside.
- `installFileMatches(item, parts)` says whether a path of `files` matches a file (any case), never a name that holds secrets, a dot name a pattern matched, a file of `INSTALL_SECRET_EXTENSIONS` or `INSTALL_SECRET_NAMES` a pattern matched, or anything in a dot-folder; `installFolderLeads(files, folders)` whether a folder leads toward one of them.
- It needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_GAME_FOLDERS` (1.0.11), except Tavora's own modules. The JSON Schema checks the shape, the paths and that one is exact, but not the secret names that don't start with a dot, Windows' device names (`con`, `aux`...) or the same path in another case.

## 0.2.9

- `permissions.organize`: files a module asks Tavora to organize, renaming them and moving them into folders, such as `{ "path": "Documents/StarCraft II", "types": ["sc2replay"] }`. 1 to `MAX_FOLDERS` (4) entries, each `{ path, types }` and nothing else. `path` must be one of the module's `permissions.folders`, written the same way, and starts at `Documents` or `Saved Games` (`ORGANIZE_ROOTS`), never at `AppData` or `Steam cloud`; a folder is listed once. `types` lists each file type once from `ORGANIZE_TYPES` (`sc2replay` only, so far; Tavora's own list, a new type is the maintainer's decision), and each must be in that folder's `read`. `OrganizeAccess` is the entry's type and `organizeAccessProblem(entry, folders)` says what is wrong with one, or null.
- It needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_ORGANIZE` (1.0.9; it is set to the version of Tavora that has organizing when that merges), except Tavora's own modules, because an older Tavora refuses it. `validateManifest` checks all of this. The JSON Schema checks the shape, the path and the types, but not that the path is in `permissions.folders` or that the type is in its `read`.
- `organizeKey(entry)` is what the user grants for an entry: its path and its types, sorted (`Documents/StarCraft II|sc2replay`). It is never a `folderKey`, so a yes to read a folder is none to organize it, and a new or changed entry asks the user again. `parseOrganizeKey(key)` reads one back, or gives null when it isn't one.

## 0.2.8

- An entry of `permissions.folders` may list `files`: exact names and patterns of files the module may read, for game files without an extension, such as `{ "path": "AppData/LocalLow/Company/Game", "read": ["sav"], "files": ["cacheMinimapMask"] }`. 1 to `MAX_FOLDER_FILE_NAMES` (16) of them. A name is checked by the new `isFolderFileName`: 1 to 64 of `A` to `Z` in either case, digits, spaces, `_`, `.` and `-`, and what `isFolderName` refuses is refused here too. A name counts anywhere in the folder and in any case, so the same name in another case is refused as listed twice. Names that start with a dot (`.env`), shortcuts (`lnk`, `url`), key files (`KEY_EXTENSIONS`), SSH host keys (`ssh_host_rsa_key`, also with `.pub`) and the new `SECRET_FILE_NAMES` (a browser's sign-in files such as `Cookies` and `Login Data`, `credentials`, `_netrc`, SSH keys such as `id_rsa`) can't be named. An entry may have only `files`, without `read` or `names`.
- A pattern (`isFolderFilePattern`) has one or two `*` (`MAX_FOLDER_FILE_WILDCARDS`), not next to each other and each for any run of characters, and no dot: it only matches files without an extension (`cacheMinimap*`; `*` is all of them). `folderFileMatches(item, name)` is the one rule for both, and never matches a name that can't be listed.
- `FOLDER_ROOTS` adds `AppData/Local` and `AppData/Roaming`: `{ "path": "AppData/Roaming/StardewValley", "files": ["*"] }`. A path there names at least `APPDATA_MIN_DEPTH` (1) folder, the game's own, never one of `APPDATA_REFUSED_FOLDERS` (`isAppDataGameFolder`). The user confirms such a folder (`isConfirmedFolder`) in the system's folder dialog. It needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_APPDATA_FOLDERS` (1.0.0, as for `files`), except Tavora's own modules. The JSON Schema checks the paths and patterns.
- `FOLDER_ROOTS` adds `Steam cloud` (`STEAM_CLOUD_ROOT`), the folder where Steam keeps one game's cloud saves: `{ "path": "Steam cloud/892970", "read": ["fch"] }`. First comes the game's Steam app id, up to nine digits and never one of `STEAM_CLOUD_REFUSED_APPS` (7, 760), then any folders inside it (`isSteamCloudGameFolder`). The user confirms it too (`isConfirmedFolder`; `isAppDataRoot` tells the two in AppData apart). It needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_STEAM_CLOUD_FOLDERS` (1.0.0), except Tavora's own modules. The JSON Schema checks the paths.
- `isSecretFileName(name)`: whether a file's name starts with a dot, is one of `SECRET_FILE_NAMES` (with Firefox's `cookies.sqlite`, `webappsstore.sqlite`, `logins.json`, `key4.db`, `previous.jsonlz4`...), a browser's open pages (`Session_` or `Tabs_` with a time, Firefox's `upgrade.jsonlz4-` with digits) or an SSH host key. Tavora shows no such file anymore, by extension either (`.env.local` with `read: ["local"]`).
- A manifest with `files` needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_FOLDER_FILES` (1.0.0), except Tavora's own modules. The JSON Schema checks the names, but not for the same name in another case.
- `isFolderPath` refuses a path through a folder that starts with a dot (`Documents/My Game/.git`), with any list, in the JSON Schema too. Tavora shows nothing in such folders anymore, by extension or by name.
- `folderKey` adds the names and patterns as a fourth part when there are any, so a new one asks the user again, and `parseFolderKey` reads both forms. Keys without `files` stay the same.

## 0.2.7

- `catalogListingProblem` refuses a version with a number of more than `MAX_VERSION_DIGITS` (15) digits: Tavora compared longer ones as equal to their neighbours, so the module could never update past it. `validateManifest` still takes them, so an installed module keeps running.

## 0.2.6

- `catalogUploadProblem` checks every checksum of a PNG screenshot, as the catalog does, so a damaged picture is told before the upload.
- Lengths in the manifest (names, descriptions, homepage, support link) count characters, an emoji as one, as the JSON Schema does.
- `translateManifest` and `translationsFor` ignore names that only exist on every object (`constructor`, `toString`).
- `isNetworkHost` also refuses `.lan`, `.localdomain`, `.home`, `.corp`, `.intranet` and `.private` hosts (in the JSON Schema too).

## 0.2.5

- `catalogUploadProblem(manifest, files, zipBytes)`: why the catalog would refuse an upload, before it is sent. It checks `catalogListingProblem`, the readme (UTF-8 text of at most `MAX_README_BYTES`), the screenshots (a PNG or WebP by their own bytes, as named, at most `MAX_SCREENSHOT_BYTES` and the new `MAX_SCREENSHOT_PIXELS`, 4096) and the new `UPLOAD_BUDGET_BYTES` (88 MB for the zip and its files unpacked). `describeUploadProblem` words it in English. tavora-pack and Tavora's Publish screen use it; the catalog checks the same limits.
- A module id whose first part is a name Windows keeps for a device (`con.tool`, `nul.x`, `com1.a`) is refused, in the check and the JSON Schema: the id is the install folder, so it could never be installed.

## 0.2.4

Four kinds of manifest that passed this check but never worked in Tavora are refused now, as `0.1.11` did for folders: the check, the packer and the catalog say so before an install.

- A top-level `inGame` (a module without panel types) needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_MODULE_IN_GAME` (0.21.4): the field came in Tavora 0.21.5, and 0.21.3 and 0.21.4 refuse it. A panel type's `inGame` stays at 0.21.2.
- Paths (`entry`, `icon`, `readme`, `screenshots`, `overlay`, a panel type's) refuse `% # ? * < > " |`, control characters, a part ending in a dot or space and a Windows device name (`con`, `nul`, `com1`…): Tavora couldn't load them or the packer refused them.
- `permissions.webAssembly: true` is refused for a module whose id doesn't start with `tavora.`; Tavora never loaded one.
- A network host whose last label is `0x` and hex digits (`169.254.169.0xfe`, `example.0x1f`) is refused, as digits-only ones were: browsers read them as addresses.
- The JSON Schema follows all four, and its path rule no longer lets a line break through.
- `isActionId` and `isPanelTypeId` come from `@tavora/sdk/protocol` (0.4.11) and work as before.
- `catalogListingProblem(manifest)`, with `MAX_LISTED_GAMES` (100) and `MAX_LISTED_VERSION` (64): why the catalog can't list a manifest (too many games, a version too long). The catalog checks it when a version is published; `validateManifest` doesn't, so an installed module keeps running. They came after 0.2.3 without an entry.

## 0.2.3

- `isWindowsDeviceName` now comes from `@tavora/sdk/protocol` (0.4.6), which Tavora's document ids use too, so there is one rule for every name; it works as before. The package depends on `@tavora/sdk` for it.

## 0.2.2

- A panel type may set `withGame: true`: with the user's yes, Tavora runs that panel out of sight while one of the module's games runs. At most one type per module, only for a module whose `games` names its games, and it needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_WITH_GAME_PANELS` (0.24.130). Tavora's built-in modules (`tavora.*`) can't set it. `panelTypes` passes it on (`ResolvedPanelType.withGame`), and `withGamePanelType(manifest)` names that type. The JSON Schema knows the field.

## 0.2.1

- New `isWindowsDeviceName(name)`: whether Windows keeps a name for a device, also with an extension or spaces after it (`NUL.txt`, `com1.x`, `CON .json`), with a superscript digit (`COM¹`, `LPT³`) and as `CONIN$` or `CONOUT$`. `isFolderName` uses it, so a manifest folder name such as `COM¹` or `CONIN$` is now refused too.

## 0.2.0

**Breaking.** The old manifest field `workspaces` is gone, so the manifest is ready to be locked for Tavora 1.0.

- `workspaces` (the old name of `personalWorkspaces`) is refused with "workspaces was renamed personalWorkspaces; use that". Use `personalWorkspaces`, which needs a `minTavora` newer than 0.21.42. `allowsPersonalWorkspaces` and the JSON Schema read only `personalWorkspaces`, and the `workspaces` type field is gone.

## 0.1.11

- `permissions.folders` no longer takes Tavora's own folder in Documents (`Documents/Tavora`, in any case, or any folder below it) and no longer takes key files (`KEY_EXTENSIONS`: `pem`, `key`, `p12`, `pfx`, `ppk`) in `read`; a key file may still be listed in `names`. Tavora already refused both at runtime (such a folder is never read, a key file in `read` is only a name); now the manifest check, the catalog upload and the JSON Schema refuse them too, so a module that asks for them is not accepted. Pictures\Tavora and Downloads\Tavora need no rule here: a manifest path can only start at Documents, Saved Games or AppData/LocalLow. `isTavoraOwnFolder` tells whether a path is Tavora's folder; `folderAccessProblem` and `isFolderAccess` apply both rules, `parseFolderKey` (a stored grant) still reads keys made before.

## 0.1.10

- `permissions.folders` may start at a third root, `AppData/LocalLow` (in `FOLDER_ROOTS`), where most Unity games keep their settings and saves: `{ "path": "AppData/LocalLow/Company/Game", "read": ["json"] }`. Below it a path names at least `LOCALLOW_MIN_DEPTH` (2) folders, the company and the game, and never starts at one of `LOCALLOW_REFUSED_FOLDERS` (`Microsoft`, `Sun`, `Oracle`, `Adobe`, `Google`, `Mozilla`, `Intel`, `NVIDIA`, `AMD`, `Apple`, `Apple Computer`, `Temp`, `webviewdata`, in any case). The rest of AppData stays refused. A manifest with it needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_LOCALLOW_FOLDERS` (0.24.43), except Tavora's own modules. The JSON Schema checks the path.
- `splitFolderPath` splits a folder path into its root (which may have two parts) and the folders below it; `isLocalLowGameFolder` tells whether the folders below `AppData/LocalLow` may be a module's.

## 0.1.9

- `panelLayout`: a module's starter layout for `panels.openMany` (`PanelLayoutNode`, `PanelLayoutSplit`), a `row` or `column` of parts, each `{ panel, size? }` or a split running the other way, 2 to `MAX_PANEL_TYPES` parts per split and at most `MAX_PANEL_LAYOUT_DEPTH` (3) splits inside each other. Each panel type at most once and only types in `panels`; `size` is a share above 0, up to `MAX_PANEL_LAYOUT_SIZE`. A manifest with it needs `panels` and a `minTavora` newer than `LAST_TAVORA_WITHOUT_PANEL_LAYOUT` (0.23.28), except Tavora's own modules. The JSON Schema checks the shape.

## 0.1.8

- `isReleaseVersion`: whether a module version is plain `major.minor.patch`, the only kind that can be packed and published. `validateManifest` still accepts a pre-release such as `2.0.0-beta.1`, so modules installed at one keep loading.

## 0.1.7

- `API_REASONS` (`ApiReason`, `isApiReason`, `apiReason`): every `reason` code Tavora's service sends with a refusal.

## 0.1.6

- `viewport.wide`: the smallest size while a panel is wider than tall (`ModuleMinimum`), for a module with a second layout for that shape; the panel type's `viewport` takes it too. With it, `minWidth` must be no larger than `minHeight` and `wide.minWidth` larger than `wide.minHeight`. A manifest with it needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_WIDE_LAYOUT` (0.21.93), except Tavora's own modules.

## 0.1.5

- `leaderboards`: the boards a module keeps on Tavora's service (`LeaderboardBoard`), up to `MAX_LEADERBOARD_BOARDS` (20) with ids checked by `isLeaderboardId`. It needs the new `leaderboards` connector, the connector needs it, and both need a `minTavora` newer than `LAST_TAVORA_WITHOUT_LEADERBOARDS` (0.21.91), except Tavora's own modules.
- Five kinds (`LEADERBOARD_KINDS`): `{ kind: "streak", daily? }`, `{ kind: "score", order?, unit? }`, `{ kind: "total", unit? }`, `{ kind: "average", order?, minGames?, unit? }` and `{ kind: "rate", minGames? }`. `minGames` is a whole number up to `LEADERBOARD_MIN_GAMES.max` (default `LEADERBOARD_MIN_GAMES.default`, 10); `unit` and every board's `name` are one line of at most `MAX_LEADERBOARD_UNIT` and `MAX_LEADERBOARD_NAME` characters.
- Every board has a `name` users see, translatable through `translations.boards`. Names, units, `minGames` and the `total`, `average` and `rate` kinds need a `minTavora` newer than `LAST_TAVORA_WITHOUT_BOARD_NAMES` (0.21.96); a manifest for an older Tavora may leave the names out, and `validateManifest` gives each such board its id as its name.
- `LEADERBOARD_PERIODS` (`LeaderboardPeriod`, `isLeaderboardPeriod`): the day, week, month, year or all time a board can be read for.

## 0.1.4

- `personalWorkspaces`: whether a module for any game may be added to a personal workspace, which belongs to no game. It replaces `workspaces`, its name from before Tavora called every item on the rail a workspace (Tavora 0.21.43). `workspaces` is still read until Tavora's 1.0 preparation; never set both. A manifest with `personalWorkspaces` needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_PERSONAL_WORKSPACES` (0.21.42), except Tavora's own modules. `allowsPersonalWorkspaces(manifest)` tells under either name.

## 0.1.3

- Connector permissions include `stream-overlay`, `system-info` and `media`, with the matching host-version checks. `permissions.onRequest` lets a module ask for supported access when the user uses it.
- Overlay pages and manifest `actions` describe stream overlays and host-managed hotkeys. Optional in-game sizes let overlays and panels start at the module's preferred size.

- `inGame` at the top for a module without panel types, the same as a panel type's `inGame`; not together with `panels`.
- Panel types: `inGame`, whether the user may show the panel in their game (`LAST_TAVORA_WITHOUT_IN_GAME_PANELS`, 0.21.2). The panel appears over the game only while the user holds Tavora's in-game layer open. A manifest with it needs a `minTavora` newer than that, except Tavora's own modules.
- `overlay` no longer needs the `stream-overlay` connector: game overlays (`overlay.showOverGame`) show the page without it. The connector still needs an `overlay`. A manifest with an `overlay` and no connector needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_GAME_OVERLAYS` (0.20.50), except Tavora's own modules, because older Tavoras refuse it.
- `translations`: the module's name, description, panel and action names in other languages, keyed by language code (`ModuleTranslation`, `isLanguageCode`, `MAX_TRANSLATIONS`). `translateManifest` gives the manifest in a language, `translationsFor` the translations that apply. A manifest with them needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_TRANSLATIONS` (0.20.12), except Tavora's own modules.
- `support`: where users send feedback, an `https` address or an email address (`isSupportLink`, `isSupportEmail`, `MAX_SUPPORT_LENGTH`). The module's page has a Send feedback button for it. Needs Tavora 0.20.39 or newer.
- `homepage`: the module's web page, `http` or `https`, shown in the catalog (`isHomepage`, `MAX_HOMEPAGE_LENGTH`). Needs Tavora 0.18.17 or newer.
- `readme`: a `.md` or `.txt` file of at most 20 KB introducing the module (`MAX_README_BYTES`), shown as plain text on its catalog page. `tavora-pack` packs it. Needs Tavora 0.18.19 or newer.
- `screenshots`: 1 to 5 PNG or WebP files in the package, shown in the catalog before installing (`MAX_SCREENSHOTS`, `MAX_SCREENSHOT_BYTES`). `manifestFiles` lists them, so `tavora-pack` packs them. Needs Tavora 0.18.17 or newer.

## 0.1.2

- `changelog`: the path of a JSON file with the module's patch notes. `validateChangelog` checks its contents: at most 100 versions, each once, with 1 to 20 plain lines of at most 500 characters; `CHANGELOG_LIMITS` holds the limits. Needs Tavora 0.18.2 or newer.

## 0.1.1

- `workspaces`: whether a module for any game may be added to a personal workspace, which belongs to no game. Optional, true when left out; it can only be true while `games` is empty. Needs Tavora 0.18.1 or newer.

## 0.1.0

- First release on npm: `validateManifest`, `needsNewerTavora` and the JSON Schema for `tavora.module.json`.
