# Connected accounts (decided, being built)

Planned on 2026-12-05 for the Stream Suite module (`tavora-modules/ideas/stream-suite.md`, commits 4db41db0 and
d7a0d5c8). Nik chose a general capability over a Twitch-only connector (vault `AI/Decisions.md`, "2026-12-05 Tavora:
Stream Suite module and connected accounts"). On 2026-12-05 Nik took every recommendation below and gave the go to
build, starting with PR 1.

A module names the outside services it works with, such as Twitch. The user signs in to them in Tavora's own dialog.
Tavora keeps the sign-in encrypted, adds it to the module's requests to that service and holds live connections. The
module never sees the sign-in.

## Words

Also in the glossary (vault `Github/Tavora/GLOSSARY.md`).

| Word | Means | Avoid |
| --- | --- | --- |
| **Service** | An outside platform a module works with, such as Twitch or FACEIT, named in its manifest. | provider, integration, connector |
| **Account** (connected account) | One sign-in of the user at a service, made for one module and kept by Tavora. In the app: "Account" / "Konto". | connection, login (in texts), token |
| **Sign-in** | What Tavora keeps for an account: the tokens or the API key. Never leaves the main process except to the service. | credentials, secret (in texts), token (in texts) |
| **Service preset** | Tavora's built-in description of a service: its sign-in addresses, API and live hosts, limits and the plain words for each permission. | template, driver |
| **Live connection** | A WebSocket Tavora holds to a service's live host for a module, such as Twitch EventSub. | socket (in texts), stream |
| **Forget request** | Tavora's note to a module that an account was signed out, so the module deletes what it kept for it. It stays until the module says it is done. | wipe, purge |

A **connector** (Discord, AI usage, Media...) stays what it is: a fixed part of Tavora with fixed commands. Connected
accounts are not a connector. The fence is the service's hosts and the permissions the user approved, not a list of
commands (trade-off Nik accepted on 2026-12-05).

## How it works

1. **The manifest** names each service (`accounts`) and lists the service's API hosts in `permissions.network`.
2. **Adding the module**: Tavora's question shows one more line, "Use your Twitch account", saying the module will ask
   for a sign-in later. No sign-in happens yet.
3. **Signing in**: the module's own settings show a Sign in button (a kit control). A click calls `accounts.signIn`.
   Tavora opens its own dialog: what the module may do, in Tavora's words, then the code to type on Twitch (device
   code) or a field for an API key. The module sees none of it, only the result: signed in as `nik_streams`.
4. **Using it**: `network.fetch(url, { account: "twitch" })` to a host of that service. Tavora adds the sign-in,
   refreshes it when needed and follows no redirects.
5. **Live**: `live.open("twitch", "wss://eventsub.wss.twitch.tv/ws")`. Tavora holds the WebSocket, shares it between
   the module's panels and keeps to the service's limits (Twitch: 3 per account).
6. **Signing out** works in the module and in Settings > Connections. Tavora asks first and says what the module
   deletes ("your chat history, alerts and stream numbers", from the manifest). It revokes the sign-in at the service,
   deletes it here and leaves a forget request for the module. The module deletes its data and confirms, now or the
   next time it opens, in each workspace that held its data.

## Decisions

Asked as questions, each with a recommendation. Nik answered "yes" to all of them on 2026-12-05, so each
recommendation is the decision.

### Shape

**Q1. Words.** Use the words in the table above: "Account" / "Konto" in the app, "Service" in the docs and code, and
no "token" in any text the user sees.
Recommendation: yes.

**Q2. Manifest shape.**
- a) Tavora knows each OAuth service as a built-in **preset**: its sign-in addresses, hosts, limits and permission
  words. The module gives only the preset name, its own client id, the permissions it may ask for and what it keeps.
  API-key services are declared by the module itself (name, hosts, where the key goes), since the user types the key
  and sees where it goes.
- b) Fully general: the module declares any OAuth service, with its addresses and its own words for each permission.
- c) Presets only, no API keys yet.

Recommendation: a. With b, a module would describe its own permissions, so it could call `user:write:chat` "read
chat". The permission words must come from Tavora. A new OAuth service is then a small Tavora pull request (a preset
with words in English and German), not a new connector. Example in [Manifest](#manifest).

**Q3. Where presets live.**
- a) Built into Tavora; a new service comes with a Tavora release.
- b) A signed list Tavora gets from the server, like the file rules, so a service arrives without a release.

Recommendation: a for now. b later, once there are more than two or three services.

**Q4. Whose account.**
- a) An account belongs to one module (its publisher and id). Two modules that both want Twitch each sign in. A
  development folder that takes over the id gets nothing, as with grants.
- b) One account per service, shared by every module that asks.

Recommendation: a. With b, a module could use permissions another module asked for, and Twitch ties a sign-in to
the client id of the app that asked, which differs per publisher anyway.

**Q5. When the user agrees.**
- a) Adding the module shows "Use your Twitch account" as a note (picture 5). The real yes is in the sign-in dialog,
  which lists what the module may do.
- b) Everything is asked when the module is added, including the permission list.

Recommendation: a. The user sees the permissions right where they sign in, and a module that never signs in asks
for nothing.

**Q6. Sign-in kinds in the first version.**
- a) Device code (Twitch) and API key now. Browser sign-in with PKCE comes with YouTube (it needs Google's review
  anyway).
- b) All three now.

Recommendation: a. It saves about a day, and the loopback code from the Discord login is there to reuse later.

**Q7. Settings > Connections.** One new row, "Accounts" / "Konten", listing every account: service, name, module,
what it may do and its state, each with Sign out (and Sign in again when the service ended the sign-in). It only
shows once a module that names a service is installed. Picture 1.
Recommendation: yes.

**Q8. A kit control for the module's settings.** A new `AccountRow` in `@tavora/official-ui`: a settings row with
the service name, the state ("Signed in as nik_streams") and Sign in or Sign out, wired to the SDK. With a specimen in
the UI Playground and a minor kit version. Picture 4. The other way is that each module builds it from `SettingsRow`
and `Button`.
Recommendation: the kit control (CLAUDE.md: a new control is the maintainer's call, so this needs your yes).

### Keeping the sign-in

**Q9. Where and how.** One sealed file, `accounts.json` in the data folder, encrypted with the system's key store
(DPAPI on Windows), like `discord.json` and `account.json` (D3, A11). Nothing is saved without it (Linux's plain-text
fallback): the sign-in lasts until Tavora quits, with a note. Never in backups, the cloud copy or diagnostic info.
Each PC signs in on its own.
Recommendation: yes.

**Q10. Refresh.** Tavora refreshes 5 minutes before the access token runs out, and once after a 401. One refresh
at a time per account. Twitch's refresh tokens work only once, so the new one is saved before the new access token
is used. Twitch's check (`/oauth2/validate`) runs when the module first uses the account after Tavora starts, then
every hour while a panel of the module is open. Being offline never signs anyone out.
Recommendation: yes.

**Q11. When the service ends the sign-in** (the user removed the app on twitch.tv, or the refresh token was unused for
30 days):
- a) The account shows "Sign in again". What the module kept stays until the user signs out or signs in as someone
  else.
- b) Tavora treats it like a sign-out and the module deletes at once.

Recommendation: a, because Tavora can't tell an expired sign-in from a revoked one. Re-check against Twitch's Developer
Services Agreement before release, as the Stream Suite plan already notes.

Changed on 2026-12-07 (Nik): b, with the account still showing "Sign in again". The Developer Services Agreement
(Schedule 1 C) says to delete a user's data "upon termination of this Agreement, revocation, or reduction in scope of
end user authorization", and Tavora can't tell a revoked sign-in from one that ran out, so both delete. Only a refusal
that says the grant is gone counts (Twitch: 400 "Invalid refresh token"); another one, such as about the client id,
ends the sign-in without deleting.

### Permissions, hosts and live connections

**Q12. Permissions (scopes).** The manifest lists every permission the module may ever ask for. `signIn` asks for a
part of them, and a later `signIn` with more shows Tavora's dialog with only the new ones. The validator refuses a
permission the preset has no words for. Stream Suite v1 asks for `user:read:chat`, `moderator:read:followers`,
`channel:read:subscriptions` and `bits:read`; moderation and sending chat ask again when they come.
Recommendation: yes.

**Q13. Requests with the sign-in.**
- a) Opt in per request: `network.fetch(url, { account: "twitch" })`. The host must be one of the service's API hosts
  and in `permissions.network`. Tavora sets `Authorization` and, for Twitch, `Client-Id`; the module may not set them.
  No redirect is followed: a 3xx comes back to the module as it is. Wherever the sign-in's text shows up in an answer,
  Tavora replaces it with `[hidden]`.
- b) Tavora adds the sign-in to every request to the service's hosts.

Recommendation: a. It is plain to read in the module's code, and a request that doesn't need the sign-in doesn't
carry it.

**Q14. Where an API key goes.** In a header (`Authorization: Bearer <key>` or a named header) or, for APIs such as
Steam's, in a query parameter. A key in the address is also hidden in the `url` the answer reports.
Recommendation: both.

**Q15. Live connections.**
- Only `wss` to the preset's live hosts (Twitch: `eventsub.wss.twitch.tv`), standard port, public addresses only (the
  same DNS check as N4). The sign-in is never added to the socket; Twitch subscribes through a Helix request with the
  session id.
- Shared by a `key` the module picks: every panel of the module, in any workspace, that opens the same key gets the
  same connection. At most what the preset allows per account (Twitch: 3).
- Text messages in and out, each at most 1 MB, at most 100 a second passed on (more are dropped, and the module is
  told how many).
- It closes 30 seconds after the last panel stops listening. Tavora doesn't reconnect by itself: the module hears
  `closed` with a reason (`offline`, `server`, `limit`, `signed-out`) and opens it again. Twitch's reconnect address
  must be on the same host.

Recommendation: yes. What the plan left open, as PR 6 builds it (not yet confirmed by Nik): `live.open` needs no click
and works over the game (nothing opens on screen, and the user signed in already); the dropped count comes with the next
message (`info.dropped`), or with the close; an incoming message over 1 MB closes the connection with `limit`, and a
binary one with `server`; Twitch's reconnect is `connection.reconnect(url)`, which moves the connection under its key for
every panel, counted once against the limit; a key whose connection nobody listens to makes room for a new one at the
limit.

### Signing out

**Q16. Sign out and what the module kept** (Nik, 2026-12-05: Sign out deletes the history after a confirmation, it
works in the module and in Settings > Connections, and the module must learn of it, also when it isn't running).
- Both buttons open the same confirmation from Tavora (picture 3). Its text comes from Tavora plus what the module
  declared in `accounts[].keeps` ("your chat history, alerts and stream numbers"), shown as plain text, translated
  through `translations`, at most 120 characters. Without `keeps`: "Stream Suite may still keep things it saved
  for this account."
- Tavora then revokes at the service, deletes the sign-in and writes a **forget request** (service, the account's user
  id, when) to `accounts.json`.
- a) The module hears `accounts.onForget` at once if a panel is open, or right after it starts next time (the SDK
  replays open requests). It deletes and calls `accounts.forgotten(id)`. Until then Settings > Connections shows
  "Stream Suite deletes what it kept the next time it opens" (picture 1). Removing the module keeps its requests
  (Nik, 2026-12-05: Tavora keeps a removed module's data), so a module added again deletes at its next start.
- Per workspace (decided 2026-12-06, after Stream Suite's bug check): a module's documents, files, settings and browser
  storage belong to a workspace, so a request names the workspaces that held the module's data when it was written
  (`workspaces` in `accounts.json`): its folders under `module-data`, the files folder and `read-only-files`, its
  browser storage partition, and its panels in the layout, in workspaces the library has (Trash included). The live
  event and the replay reach only panels in those workspaces, and `accounts.forgotten(id)` confirms for the calling
  panel's workspace. The request goes, and leaves Settings, once each of them confirmed, was deleted or holds none of
  the module's data any more (looked at again, with a few directory listings, whenever the module's requests are read or
  one is confirmed, and when a workspace is deleted). A workspace made later never gets it. With no workspace holding
  any, or a request an older Tavora wrote (Tavora 1.0.47 reads it and leaves the field out), the first confirm from any
  panel closes it. What the module shares across workspaces (`storage.app`, `blobs.app`) it deletes on each one, which
  does no harm. `FORGET_PER_WORKSPACE_TAVORA` in the SDK.
- b) Also give modules an account storage that Tavora empties itself on sign-out, so deleting doesn't depend on the
  module.

Recommendation: a now. b only if a module shows it is needed: modules keep data in IndexedDB, files and documents,
which Tavora can't sort by account.

**Q17. Revoking when offline.** Tavora tries to revoke at once. If that fails, it keeps only that sign-in, sealed, on
a "revoke later" list and tries at each start for 30 days. The account is gone from every list at once either way.
Recommendation: yes.

**Q18. Removing the module** signs out its accounts too (revoke, delete). The remove question says so in one line.
Recommendation: yes. Changed by Nik on 2026-12-05, while PR 4 was built: Tavora keeps a removed module's data, so each
account signed out this way leaves a forget request, as a sign-out does, and the requests still open stay. Added again,
the module deletes what it kept at its next start.

**Q19. Record of use.** Settings > Connections shows each account's state and what it may do, but keeps no log of
requests.
Recommendation: yes. A log would be one more place that holds the user's data.

### Releases and safety

**Q20. Another publisher using Stream Suite's client id.** A client id is public, so a hostile module could put
wellbrained's id in its manifest. Twitch's page would then show "Stream Suite" while Tavora's dialog names the other
module.
- a) Accept it for now and write it under Known limits. Later the catalog refuses a client id another publisher
  already uses.
- b) Build the catalog check now.

Recommendation: a. Tavora's dialog always names the module and its publisher, and the damage is limited to what the
user approved for that module.

**Q21. Since-versions.** The accounts calls and `network.fetch`'s `account` share one constant,
`ACCOUNTS_TAVORA`, set to the version PR 4 merges as. Live connections get `LIVE_TAVORA` (PR 6). The manifest field
needs a `minTavora` newer than `LAST_TAVORA_WITHOUT_ACCOUNTS`. The SDK goes to 0.5.0 and the kit gets a minor.
Stream Suite sets `minTavora` to `LIVE_TAVORA`.
Recommendation: yes.

**Q22. Data migration.** None: `accounts.json` is new, `grants.json` doesn't change, and an older Tavora leaves the new
file alone. The Discord connector stays as it is; it talks to the Discord app on this PC, which is not this.
Recommendation: yes.

**Q23. German texts.** As in [Texts](#texts) and the pictures.
Recommendation: yes.

## Pictures

From the real kit and Tavora's own stylesheet (Dark theme), in English and German. Tavora wasn't started; the scenes
were drawn in a throwaway page with the kit's `Dialog`, `ModuleSettings`, `ListRow`, `NavList` and `Button`.

1. Settings > Connections, before and after: [1-connections.png](connected-accounts/1-connections.png)
2. Tavora's sign-in dialog: what the module may do, the code, and the API-key version:
   [2-sign-in.png](connected-accounts/2-sign-in.png)
3. Sign out, with what gets deleted: [3-sign-out.png](connected-accounts/3-sign-out.png)
4. Stream Suite's settings, Accounts page, signed out and signed in:
   [4-module-settings.png](connected-accounts/4-module-settings.png)
5. The question when the module is added, before and after: [5-add-module.png](connected-accounts/5-add-module.png)

![Settings > Connections](connected-accounts/1-connections.png)
![Sign-in dialog](connected-accounts/2-sign-in.png)
![Sign out](connected-accounts/3-sign-out.png)
![Module settings](connected-accounts/4-module-settings.png)
![Adding the module](connected-accounts/5-add-module.png)

## Manifest

```json
{
  "minTavora": "<newer than LAST_TAVORA_WITHOUT_ACCOUNTS>",
  "accounts": [
    {
      "id": "twitch",
      "service": "twitch",
      "clientId": "<from the Twitch developer console>",
      "scopes": ["user:read:chat", "moderator:read:followers", "channel:read:subscriptions", "bits:read",
                 "moderator:manage:chat_messages", "moderator:manage:banned_users", "user:write:chat"],
      "keeps": "Your chat history, alerts and stream numbers"
    },
    {
      "id": "faceit",
      "kind": "api-key",
      "name": "FACEIT",
      "hosts": ["open.faceit.com"],
      "key": { "header": "Authorization", "prefix": "Bearer " },
      "getKey": "https://developers.faceit.com/",
      "keeps": "Your match history"
    }
  ],
  "translations": { "de": { "accounts": { "twitch": { "keeps": "Deinen Chatverlauf, Alerts und Stream-Zahlen" } } } },
  "permissions": { "network": ["api.twitch.tv", "open.faceit.com"] }
}
```

The validator checks: `service` is a preset Tavora has; `clientId` has the preset's shape; every scope has words in
the preset; the preset's API hosts (or `hosts` for an API key) are all in `permissions.network`; at most 4 accounts;
`keeps` is plain text up to 120 characters; `getKey` is https. The JSON Schema says the same (tested together, as for
N3).

The Twitch preset: device code at `https://id.twitch.tv/oauth2/device`, tokens at `/oauth2/token`, check at
`/oauth2/validate`, revoke at `/oauth2/revoke`; API host `api.twitch.tv` with `Authorization: Bearer` and `Client-Id`;
live host `eventsub.wss.twitch.tv`, 3 per account; the permission words in [Texts](#texts).

## SDK

```ts
sdk.accounts.list(): Promise<Account[]>
// Account: { id: "twitch", service: "twitch", status: "signed-out" | "signing-in" | "signed-in" | "sign-in-again",
//            name?: "nik_streams", userId?: "141981764", scopes: string[], can: string[] /* Tavora's words */ }
sdk.accounts.signIn(id, { scopes? }): Promise<Account | null>   // after a click; null when the user cancels
sdk.accounts.signOut(id): Promise<boolean>                      // after a click; Tavora asks first
sdk.accounts.onChange(listener)
sdk.accounts.onForget(listener: (request: { id: string; account: string; userId: string; at: string }) => void)
sdk.accounts.forgotten(requestId): Promise<void>
sdk.network.fetch(url, { account: "twitch", ... })              // existing call, new option
sdk.live.open(account, url, { key }): Promise<LiveConnection>   // send(text), close(), onMessage, onClose(reason), reconnect(url)
```

`signIn` and `signOut` need a click in the panel (like `links.open`); only one Tavora dialog at a time per module.
The testing fake (`@tavora/sdk/testing`) gets accounts the test sets up, answers for `fetch` with an account, a fake
live connection the test can push messages into, and forget requests.

## Security

The public page (`apps/docs/guide/security.md`) gets a "Connected accounts" section and lines under Known limits; the
threat model (vault `Github/Tavora/docs/threat-model.md`) gets these entries, each with its tests:

| | Guarantee | How | Tests |
| --- | --- | --- | --- |
| CA1 | A sign-in goes only to its service | Tavora adds it only to a request that asks for the account, to an API host of that service that is granted in `permissions.network`; no redirect is followed; refresh and revoke go only to the preset's token addresses, which no module can reach with the sign-in | unit: `network.test.ts` (wrong host, redirect returned, header refused), `accounts.test.ts` |
| CA2 | A module never sees a sign-in | tokens, keys, device codes and the typed key stay in the main process and Tavora's dialog; the module gets status, name, user id and Tavora's words; the sign-in's text is replaced in answers and in the reported `url` | unit: no token in any view, event or answer; e2e: the module's page can't read the dialog |
| CA3 | Kept encrypted on this PC | `accounts.json` holds only safeStorage-sealed data; nothing saved on the plain-text fallback; not in backups, the cloud copy or diagnostic info | unit: `accounts-store.test.ts`; e2e: the file doesn't hold the token |
| CA4 | The user agrees to what Tavora describes | permission words come from the preset, never from the module; the module's `keeps` text is plain, capped and shown as the module's words; the dialog names the module and its publisher | unit: validator; e2e: the dialog lists the preset's words |
| CA5 | Only declared permissions | `signIn` can ask only for scopes in the manifest; more scopes need a new yes for just those | unit: `accounts.test.ts` |
| CA6 | Refresh can't lose or leak the sign-in | one refresh per account at a time; the new refresh token is saved before use; a failed save keeps it in memory and asks again | unit: one-time refresh tokens, crash between steps |
| CA7 | Nothing starts without the user | `signIn`, `signOut` need a click in the panel; one dialog at a time; the add-time question names the service | e2e: a script click does nothing |
| CA8 | Live connections stay inside their hosts | `wss` to the preset's live hosts only, public addresses only, no sign-in on the socket, at most the preset's number per account, message size and rate capped, closed when no panel listens or on sign-out | unit: `live.test.ts`; e2e: a host not in the preset is refused |
| CA9 | Sign out takes it all back | revoke at the service (or a sealed revoke-later list), delete here, close live connections, a forget request kept until the module confirms in each workspace that held its data; removing the module signs out too | unit: offline revoke, forget replay, per workspace; e2e: Settings > Connections |
| CA10 | Accounts belong to one module | kept for the module's publisher and id; another publisher's copy with the same id, or a development folder over a catalog copy, gets none | unit: `accounts.test.ts` |

Known limits to write down: a module page can draw a fake sign-in form of its own (Tavora's dialog never asks for a
password, and the security page says so); another publisher can reuse a public client id (Q20); Tavora can't check
that a module really deleted what it kept.

## Texts

| Where | English | German |
| --- | --- | --- |
| Connections row | Accounts | Konten |
| Row description | 2 accounts signed in | 2 Konten angemeldet |
| Row intro | Accounts you signed in to for a module. Tavora keeps the sign-in; the module never sees it. | Konten, bei denen du dich für ein Modul angemeldet hast. Tavora behält die Anmeldung; das Modul sieht sie nie. |
| Account line | For Stream Suite · Read chat, see followers, subscribers and Bits | Für Stream Suite · Chat lesen, Follower, Abonnenten und Bits sehen |
| Service ended it | YouTube ended this sign-in | YouTube hat diese Anmeldung beendet |
| Waiting deletion | Stream Suite deletes what it kept for an old Twitch account the next time it opens. | Stream Suite löscht beim nächsten Öffnen, was es für ein altes Twitch-Konto behalten hat. |
| Buttons | Sign out · Sign in again · Sign in | Abmelden · Neu anmelden · Anmelden |
| Dialog title | Sign in to Twitch | Bei Twitch anmelden |
| Dialog line | For Stream Suite | Für Stream Suite |
| List heading | Stream Suite can | Stream Suite kann |
| Promise | Tavora keeps the sign-in and sends it only to Twitch. Stream Suite never sees it. | Tavora behält die Anmeldung und schickt sie nur an Twitch. Stream Suite sieht sie nie. |
| Code step | Open Twitch and enter this code there. | Öffne Twitch und gib dort diesen Code ein. |
| Code buttons | Copy code · Open Twitch ↗ | Code kopieren · Twitch öffnen ↗ |
| Waiting | Waiting for you on Twitch | Wartet auf dich bei Twitch |
| Code time | The code works for 30 minutes. | Der Code gilt 30 Minuten. |
| Code ran out | The code ran out. Get a new one to try again. | Der Code ist abgelaufen. Hol dir einen neuen. |
| Key dialog | Add your FACEIT key · API key · Get a key on FACEIT ↗ · Save | FACEIT-Schlüssel eintragen · API-Schlüssel · Schlüssel bei FACEIT holen ↗ · Speichern |
| Key promise | Tavora keeps the key and sends it only to open.faceit.com. FACEIT Stats never sees it. | Tavora behält den Schlüssel und schickt ihn nur an open.faceit.com. FACEIT Stats sieht ihn nie. |
| Sign out title | Sign out of Twitch? | Von Twitch abmelden? |
| Sign out text | Stream Suite deletes what it kept for nik_streams: your chat history, alerts and stream numbers. | Stream Suite löscht, was es für nik_streams behalten hat: deinen Chatverlauf, Alerts und Stream-Zahlen. |
| Not running | Stream Suite isn't open, so it deletes them the next time it opens. | Stream Suite ist gerade nicht offen und löscht sie beim nächsten Öffnen. |
| Sign out button | Sign out and delete | Abmelden und löschen |
| Add-time line | Use your Twitch account · It asks you to sign in when you set it up. Tavora shows then what it may do. | Dein Twitch-Konto nutzen · Es bittet dich beim Einrichten, dich anzumelden. Tavora zeigt dann, was es darf. |
| Permission words | See your Twitch name · Read chat messages · See who follows you · See your subscribers · See Bits cheered in your channel · Delete chat messages · Time out and ban people · Send chat messages as you | Deinen Twitch-Namen sehen · Chatnachrichten lesen · Sehen, wer dir folgt · Deine Abonnenten sehen · Bits in deinem Kanal sehen · Chatnachrichten löschen · Leute timeouten und bannen · In deinem Namen im Chat schreiben |

## Pull requests

One series, in this order. Each code PR adds a change note (patch); none raises a version itself.

| # | What | Since | Days |
| --- | --- | --- | --- |
| 0 | This plan (docs only, no change note) | | |
| 1 | **Core in the main process**: Twitch preset, sealed `accounts.json`, device-code and API-key sign-in, refresh and validate, revoke and revoke-later, forget requests. Not reachable from modules yet. Tests against a fake Twitch. | | 1.5–2 |
| 2 | **Manifest**: `accounts`, validator and JSON Schema, `LAST_TAVORA_WITHOUT_ACCOUNTS`, manifest reference page. | manifest | 0.5–1 |
| 3 | **Host UI**: sign-in dialog, sign-out question, Settings > Connections > Accounts, the line in the add question, remove-module line, texts in English and German, `docs/state-machines.md` (the sign-in flow: `consent → code → waiting → signed-in`, or `failed`/`expired`). | | 1.5–2 |
| 4 | **SDK and bridge**: `accounts.*`, `network.fetch` with `account`, forget events and replay, testing fake, protocol reference, security page and threat model (CA1–CA7, CA9, CA10). SDK 0.5.0. | `ACCOUNTS_TAVORA` | 1.5 |
| 5 | **Kit**: `AccountRow`, Playground specimen, kit minor, every built-in module's patch version (they bundle the kit). | kit | 0.5–1 |
| 6 | **Live connections**: `live.open`, sharing by key, limits, DNS check, closing rules, fake, security page (CA8). | `LIVE_TAVORA` | 1.5–2 |
| 7 | **Privacy policy**: a Twitch section on the website (`tavora-website`), worded by Nik. | | Nik |

About 7–9.5 days for Tavora, in line with the first guess of 6–9. Stream Suite (3–5 days) can start on PR 4's branch
against the testing fake and needs PR 6 merged before its chat and alerts work in a real Tavora. One series is enough,
so no Wayfinder map.

Nik registered the Twitch app on 2026-12-05: "Tavora Stream Suite", client type Public (no secret), category
Application Integration, OAuth redirect `https://localhost` (Twitch refused `http://localhost`; the device flow uses
none, but the console asks for one). Its client id, `o05hhalgsemb4v41f1jyazh7mu1qef`, is public and goes into Stream
Suite's manifest.

## Risks

- **Twitch's agreement** (read on 2026-12-07, last changed 12/04/2024): keeping a user's data past 24 hours follows
  their consent (Schedule 1 C, "follow end user controls, consent, and permissions"), and Twitch staff said a user's own
  sign-in covers it. Deleting on revocation changed Q11. Chat logs are kept only as long as the module needs them, and
  the module lets people delete them or opt out (Schedule 1 D.2): Stream Suite's part.
- **A crash between refresh and save** loses the one-time refresh token, and the user signs in again. Rare, and CA6
  keeps the gap small.
- **No key store, no saved sign-in.** On a PC where the system's key store doesn't answer, the user signs in at every
  start.
- **Deleting is the module's job** (Q16 a). Tavora shows when a module hasn't confirmed, but can't check what it did.
- **Fake sign-in forms** in a module page and **reused client ids** (Q20) stay known limits.
- **Effort**: the device-code dialog's states and the live connections' lifetime (panels in several workspaces,
  paused panels) are where the days can grow.
- **YouTube later** needs a browser sign-in with PKCE, Google's verification and a streamed HTTP answer
  (`liveChatMessages.streamList`), a fourth piece this plan doesn't build.
