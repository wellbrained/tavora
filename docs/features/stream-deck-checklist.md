# Stream Deck: test on a real device

What the tests can't check, on a real Stream Deck with Elgato's app, before 1.1.0. Everything else is covered by unit
tests, including the built plugin against a stand-in for Elgato's app and Tavora's real pipe
(`packages/stream-deck-plugin/src/plugin.e2e.test.ts`). The decisions behind it are in the vault's
`Github/Tavora/docs/decisions.md`, "2026-12-14 — Stream Deck plugin: grilled with Nik".

Tick what works; for what doesn't, write what you did and what you saw. Items marked *(page)* need the settings page,
*(pictures)* the key pictures; both come in later pull requests.

## Set up

- Stream Deck app 7.1 or newer, on Windows.
- A development Tavora (`pnpm --filter @tavora/desktop dev`) and a development build of the plugin, which looks for
  the development Tavora's data folder:
  - `pnpm --filter @tavora/stream-deck-plugin run build -- --dev`
  - `npm i -g @elgato/cli` once, then `streamdeck link packages/stream-deck-plugin/dist/app.mytavora.tavora.sdPlugin`
  - After a new build: `streamdeck restart app.mytavora.tavora`.
- Or the installed Tavora with the plugin from the Marketplace (the last round, before the release).

## The plugin in Elgato's app

- [ ] The *Tavora* category lists *Tavora key* and *Open Tavora*, with their icons *(pictures)*. German app: *Tavora-Taste*, *Tavora öffnen*.
- [ ] A Tavora key's panel in Elgato's app says only "Set this key up in Tavora." and where (German in a German app).
- [ ] A Tavora key can't be put into a multi action; if one is there anyway, a press shows Stream Deck's alert.

## Connection

- [ ] Stream Deck off in Tavora: every Tavora key says *Turn on in Tavora* *(pictures)*; a press opens Tavora.
- [ ] Turned on *(page)*: the keys come alive within a second or two, without restarting anything.
- [ ] Quit Tavora: the keys say Tavora is closed (dimmed flame) *(pictures)*; a press starts Tavora, and the keys come alive again.
- [ ] Restart Elgato's app: the keys keep what they were set to do.
- [ ] Sleep and wake the PC: the keys come back by themselves.
- [ ] *Open Tavora* brings Tavora to the front, and starts it while it is closed.

## Keys and pages *(page)*

- [ ] Every connected Stream Deck is listed, with its real grid; an unplugged one says *Not connected*.
- [ ] Tavora keys show in the grid where they are on the device; other spots are empty outlines.
- [ ] Keys on two pages and in two profiles: *Pages with Tavora keys* lists them; the one on the device is *Shown now*.
- [ ] Move a key to another spot: it keeps its actions.
- [ ] Copy a key (Ctrl+C, Ctrl+V) on the same page, and onto another page: each copy does what the original does, and setting one up doesn't change the other. (Elgato's app has to keep a key's id while it runs; this is the check that it does.)
- [ ] Duplicate a profile with Tavora keys: the same as copying.
- [ ] Delete a key in Elgato's app, then forget it in Tavora: it goes from the page.
- [ ] Stream Deck Pedal: the pedals are listed and do their actions.
- [ ] Stream Deck Mini, Neo and XL if at hand: grid and keys as on the device.

## Actions *(page)*

- [ ] *Start or stop overlays*, *Tavora over game* and one overlay set to *On a key* work from a key, as their hotkeys do.
- [ ] A Clock & Counter counter and stopwatch, and Soundtrack's Play/Pause, from a key (Play/Pause needs a press: it works, as a hotkey does).
- [ ] A key with an action for Enshrouded and another for everywhere: in Enshrouded it does Enshrouded's; on the desktop it does the other.
- [ ] A press that can't act (a module not open in that game, overlays off) shows Stream Deck's yellow alert and says why in Tavora.
- [ ] A key with nothing set opens Tavora at that key.
- [ ] A module's *Set key* (e.g. a Clock & Counter counter's hotkey) says *Or press a key on your Stream Deck.* while the plugin is connected and a Tavora key shows (not otherwise). Pressing a Tavora key closes the dialog; the key now does that action in that game, shows it, and its hotkey is unchanged. The same from Settings › Overlays (*Start or stop overlays*: everywhere) and an overlay's *Set key*.

## Pictures *(pictures)*

- [ ] Readable at the real size on a Stream Deck MK.2 (72 px), also German and long names ("Vorheriger Song").
- [ ] Overlays on and off, *In game* open and closed, an overlay shown and hidden: the key follows within a second, also when it changes from a hotkey or the Overlay page.
- [ ] A running stopwatch counts every second; a counter changes when counted from its panel.
- [ ] A module key shows the module's icon and the action's name.

## Ready-made profiles

The profiles are made by `packages/stream-deck-plugin/scripts/make-profiles.mjs` in the format of Elgato's own bundled
profiles; this is the check that Elgato's app takes them. If it doesn't, export the four profiles from Elgato's app
once instead (one per size, laid out as in the approved previews) and hand them over.

- [ ] Installing the plugin adds a *Tavora* profile for your device, without switching to it. MK.2, Mini, Neo and XL each get theirs, if at hand.
- [ ] Its main page: the flame (*Open Tavora*), *Overlays*, *In game*, the *Clock & Counter* folder, then keys that say *Set up*.
- [ ] *Overlays* and *In game* work at once, without setting them up; in Tavora's page they show as set to *Start or stop overlays* and *Tavora over game*.
- [ ] The folder opens with Stream Deck's Back key first, then keys that say *Set up*; Back returns to the main page.
- [ ] *Tavora profile in games* is off at first; nothing switches until you turn it on. On: starting a game switches every device with a Tavora profile to it; closing the game puts back the profile you had. Off: nothing switches.
- [ ] Plug a Stream Deck in while a game runs: it switches too. Quit Tavora while the game runs: the profile you had comes back.
- [ ] Pick another profile by hand while a game runs, or restart Tavora or the plugin: nothing switches back until the game ends and the next one starts.
- [ ] The profile on two devices of the same size: setting up a key on one doesn't change the other.

## Updates

- [ ] An older plugin with a newer Tavora: the keys say *Update plugin*; a press opens the guide. A newer plugin with an older Tavora: *Update Tavora*; a press opens Tavora. (Check by hand only if a protocol change is ever made.)

## Performance, in Enshrouded

The budget: about nothing for Tavora with no Tavora keys showing, pictures only when something changes (one per key a
second at most), and no change in the game's frame times.

1. On the desktop, Stream Deck on in Tavora, a page with Tavora keys: `pnpm --filter @tavora/desktop perf:stream-deck -NoGame`, then
   `pnpm --filter @tavora/desktop perf:stream-deck:analyze <the folder it printed>`. Tavora's share of a core in *none*
   should be about 0, and only a little more in *idle* and *live*.
2. In Enshrouded: start the game, stand somewhere quiet, then
   `pnpm --filter @tavora/desktop perf:stream-deck -PresentMon D:\Tools\PresentMon\PresentMon.exe` (one UAC prompt for
   PresentMon). The script says when to switch, as text in its window: a page without Tavora keys, the page with them,
   then a running stopwatch key. Add `-Speak` if you want the steps read aloud, so you can stay in the game. Nine
   minutes in all.
3. Analyze it the same way. Passed: *idle* and *live* FPS and 1 % low within the spread of *none* across the rounds,
   no more frames over 33 ms than in *none*.

## Safety

- [ ] Nothing of Tavora's or the plugin's shows up in the game (no window, no hook); the game is never sent keys.
- [ ] Settings › Connections › Stream Deck off: the plugin's connection ends at once and `stream-deck-link.json` is gone from Tavora's data folder.
