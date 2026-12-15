# Changelog

What changed in `@tavora/create-module`, newest first.

## 0.1.91

- New modules use `@tavora/sdk` 0.5.8: a module's own hotkey can open its panel over the game (`panel.toggleOverGame`).

## 0.1.90

- New modules use `@tavora/sdk` 0.5.7 and `@tavora/official-ui` 0.8.0.

## 0.1.89

- New modules use `@tavora/official-ui` 0.7.0.

## 0.1.88

- New modules use `@tavora/official-ui` 0.6.1.

## 0.1.87

- New modules use `@tavora/official-ui` 0.6.0.

## 0.1.86

- New modules use `@tavora/official-ui` 0.5.7.

## 0.1.85

- New modules use `@tavora/sdk` 0.5.6.

## 0.1.84

- New modules use `@tavora/official-ui` 0.5.6.

## 0.1.83

- New modules use `@tavora/pack` 0.4.3.

## 0.1.82

- New modules use `@tavora/official-ui` 0.5.5, where picker labels stay on one line.

## 0.1.81

- New modules use `@tavora/official-ui` 0.5.4, where long choices in settings rows are never cut off.

## 0.1.80

- New modules use `@tavora/official-ui` 0.5.3, where long choices in lists and menus are never cut off.

## 0.1.79

- New modules use `@tavora/official-ui` 0.5.2, where long page names in settings are never cut off.

## 0.1.78

- New modules use `@tavora/sdk` 0.5.5.

## 0.1.77

- New modules use `@tavora/official-ui` 0.5.1, where a list near the window's edge stays lined up with its button.

## 0.1.76

- New modules use `@tavora/sdk` 0.5.4.

## 0.1.75

- New modules use `@tavora/official-ui` 0.5.0, with `actions` on `Picker`.

## 0.1.74

- New modules use `@tavora/official-ui` 0.4.0, with `list-width="wide"` on `Picker` and a `label-end` slot on `SettingsRow`.

## 0.1.73

- New modules use `@tavora/sdk` 0.5.3, where a burst of `network.fetch` calls waits its turn.

## 0.1.72

- New modules use `@tavora/sdk` 0.5.2, with forget requests per workspace.

## 0.1.71

- New modules use `@tavora/sdk` 0.5.1, with live connections (`sdk.live`).

## 0.1.70

- New modules use `@tavora/official-ui` 0.3.0, with `AccountRow`.

## 0.1.69

- New modules use `@tavora/sdk` 0.5.0, with connected accounts (`sdk.accounts`), and `@tavora/official-ui` 0.2.0.

## 0.1.68

- New modules use `@tavora/official-ui` 0.1.3.

## 0.1.67

- New modules use `@tavora/official-ui` 0.1.2.
- New modules use `@tavora/sdk` 0.4.23, with `panel.ready()`.

## 0.1.66

- New modules use `@tavora/official-ui` 0.1.1, which brings its fonts itself, and `@tavora/pack` 0.4.2, which credits them in the module's notices.

## 0.1.65

- New modules use `@tavora/pack` 0.4.1.

## 0.1.64

- The Vue template is built on Tavora's UI kit, `@tavora/official-ui` 0.1.0: `connectModule`, the kit's Button, its theme and Tailwind CSS 4, so a new module looks like Tavora from the start.
- Every template has `check` (`tavora-pack check`, the module rules and the texts) and uses `@tavora/pack` 0.4.0.

## 0.1.63

- New modules use `@tavora/pack` 0.3.9.

## 0.1.62

- New projects start on SDK 0.4.22.

## 0.1.61

- New projects start on SDK 0.4.21.

## 0.1.60

- New projects start on SDK 0.4.20.

## 0.1.59

- New projects start on SDK 0.4.19.

## 0.1.58

- New projects start on SDK 0.4.18.

## 0.1.57

- New projects start on SDK 0.4.17.

## 0.1.56

- New projects start on SDK 0.4.16.

## 0.1.55

- New projects start on SDK 0.4.15 and pack 0.3.8.

## 0.1.54

- New projects start on SDK 0.4.14.

## 0.1.53

- New projects start on SDK 0.4.13 and tavora-pack 0.3.7.

## 0.1.52

- New projects start on SDK 0.4.12.

## 0.1.51

- New projects pass Tavora's module rules (`pnpm check:modules`) as they are made: every text the page shows is in `src/texts.ts`, in English and German, with a `src/texts.test.ts` (`npm test`, with vitest) that checks both match through `catalogProblems` from `@tavora/sdk/testing`. The status line is one text with placeholders, not two glued together.
- When the page can't reach Tavora it says so in the user's language ("Can't reach Tavora. Open this module in Tavora to use it.") instead of showing the error's own words; the error goes to the console. The React starter also catches a failure after it connected, and the Vue and React starters let go of a connection made after the page was taken down.
- The page sets `<html lang>` to the language it shows.
- The steps it prints and the projects' comments name Settings > Developer > Project folders, as Tavora does; DEVELOP.md names Settings > Modules > Install zip.

## 0.1.50

- New projects start on `@tavora/pack` 0.3.6: the notices survive a dev server and odd packages.

## 0.1.49

- New projects start on `@tavora/sdk` 0.4.11: the memory host checks params as Tavora does, and `catalogProblems` checks a module's texts.

## 0.1.48

- New projects start on `@tavora/sdk` 0.4.10: `checkFocus` waits out a ring's fade.

## 0.1.47

- New projects start on `@tavora/sdk` 0.4.9: item cards can show tags over their picture (`artTags`).

## 0.1.46

- New projects start on `@tavora/sdk` 0.4.8: item-card stats can show extra value columns with headings (`more`, `columns`).

## 0.1.45

- New projects start on `@tavora/sdk` 0.4.7: the theme says how the user reaches tabs that don't fit (`theme.tabOverflow`).

## 0.1.44

- New projects start on `@tavora/sdk` 0.4.6: the memory host in `@tavora/sdk/testing` refuses the document ids Tavora refuses (`index`, `con`, `nul`, an id that differs from a saved one only by case).

## 0.1.43

- New projects start on `@tavora/sdk` 0.4.5: the shared tooltip can show a game unit as games show it (`layout: "unit"`).

## 0.1.42

- New projects start on `@tavora/sdk` 0.4.4: the theme carries the design style the user picked (`theme.style`).

## 0.1.41

- New projects start on `@tavora/sdk` 0.4.3: an overlay page with a dark colour scheme stays see-through in OBS, and gets the Browser Source's Custom CSS.

## 0.1.40

- New projects start on `@tavora/pack` 0.3.5: zip entries named like a Windows device (`NUL.txt`, `COM¹`, `CONIN$`) are refused.

## 0.1.39

- New projects start on `@tavora/sdk` 0.4.2: a panel can tell when it is over the game (`panel.isOverGame`, `panel.onOverGameChange`).

## 0.1.38

- New projects start on `@tavora/sdk` 0.4.1: the theme carries the font the user picked, as `--tavora-font-sans`.

## 0.1.37

- New projects pack with `@tavora/pack` 0.3.4. New projects start on `@tavora/sdk` 0.4.0 and set `minTavora` to 0.21.43, the oldest Tavora that SDK supports.

## 0.1.36

- New projects start on `@tavora/sdk` 0.3.20: hover cards show anywhere over a big element (`anchor` sends its box).

## 0.1.35

- New projects pack with `@tavora/pack` 0.3.3, which stops when the zip would hold a private key (such as the `--key` file next to `tavora.module.json`).

## 0.1.34

- New projects start on `@tavora/sdk` 0.3.19: item-card stats can have an icon before their label (`icon`).

## 0.1.33

- New projects start on `@tavora/sdk` 0.3.18: an item-card skin can give the effect box an edge (`colors.boxBorder`).

## 0.1.32

- New projects start on `@tavora/sdk` 0.3.17: item-card stats can show how much they grow (`per`, `perHeading`).

## 0.1.31

- New projects start on `@tavora/sdk` 0.3.16: item cards (`layout: "card"`) with an effect box, and skins of your own (`ui.tooltip.defineSkin`).

## 0.1.30

- The starter knows Bun: `bun create @tavora/module` prints `bun install` and `bun run dev`, and DEVELOP.md uses `bun run` and `bunx`.
- DEVELOP.md says `npm install` for npm projects, not `npm run install`.

## 0.1.29

- New projects start on `@tavora/sdk` 0.3.11: an item card can say it does not pin (`pinnable: false`).

## 0.1.28

- New projects start on `@tavora/sdk` 0.3.10: a panel can hear when Tavora's window goes behind the game (`lifecycle.onBehindChange`).

## 0.1.27

- New projects start on `@tavora/sdk` 0.3.9: a panel can show Tavora's Overlay page (`overlay.openPage`).

## 0.1.26

- New projects start on `@tavora/sdk` 0.3.8: a panel can set the title in the frame of its dialog (`panel.setDialogTitle`).

## 0.1.25

- New projects start on `@tavora/sdk` 0.3.7: themes can set a button fill (`primary-fill`, `primary-fill-hover`, `primary-fill-foreground`), and `theme.tokens` always has the three.

## 0.1.24

- New projects start on `@tavora/sdk` 0.3.6: the shared tooltip has a neutral look by default, and `look: "poe"` for the Path of Exile 2 one.

## 0.1.23

- New projects start on `@tavora/sdk` 0.3.5: a panel can list what it shows over the game (`overlay.setSources`) and open settings from the Overlay page (`panel.onOpenSettings`).

## 0.1.22

- New projects start on `@tavora/sdk` 0.3.4: one click can open several of the module's panels (`panels.openMany`).

## 0.1.21

- New projects start on `@tavora/sdk` 0.3.3: linked files can be picked several at once, checked and shown in their folder.

## 0.1.20

- New projects pack with `@tavora/pack` 0.3.2, which refuses pre-release versions such as `1.0.0-beta.1`: module versions are plain `major.minor.patch`.

## 0.1.19

- New projects start on `@tavora/sdk` 0.3.2: the item session's `remove` during `restoreDeleted`, and a `pick` of a missing item with a strict `parse`, now work as documented.

## 0.1.18

- New projects start on `@tavora/sdk` 0.3.1, which adds `restoreDeleted(copy?)` to the item session and drops the kit's `serial` and the callback form of `connectModule`.

## 0.1.17

- New projects start on `@tavora/sdk` 0.3.0.

## 0.1.16

- New projects start on `@tavora/sdk` 0.2.21, which adds `sdk.supports` and the table of calls.

## 0.1.15

- New projects start the page with `bootstrapModule` from `@tavora/sdk/bootstrap` (in all three templates), which applies Tavora's theme and follows the language. The copied `applyTheme` function is gone.
- `vite.config.ts` is a `moduleConfig()` call from `@tavora/pack/vite` (0.3.1), and `tsconfig.json` extends `@tavora/pack/tsconfig.module.json`. The build settings no longer sit in the project.

## 0.1.14

- New projects start on `@tavora/sdk` 0.2.20, which adds the result queue and the run store.

## 0.1.13

- New projects start on `@tavora/sdk` 0.2.19, which adds the anchor form for menus and tooltips.

## 0.1.12

- New projects start on `@tavora/sdk` 0.2.18, which adds the item session.

## 0.1.11

- New projects start on `@tavora/sdk` 0.2.17, which adds leaderboards, `compareAndSet`, panel dialogs, a test host, the document store and the module bootstrap.

## 0.1.10

- New projects ask `tavora.workspace.getCurrent()` for the workspace their panel is in (`@tavora/sdk` 0.2.12): "You're in Elden Ring." in a game workspace, the workspace's name in a personal one.

## 0.1.9

- New projects have a `README.md` that is the module's description in the catalog, with the headings users expect (Features, How to use, Settings, Requirements, Known issues), and the manifest names it as `readme`. The notes for developing the module moved to `DEVELOP.md`.

## 0.1.8

- New projects have no `zip` script any more: publish from Tavora with **Settings > Development > Publish**, or save a zip there. They start on `@tavora/pack` 0.3.0, for publishing from CI.

## 0.1.7

- New projects start on `@tavora/pack` 0.2.0: Tavora keeps the publisher key and signs `npm run zip` after you allow it.

## 0.1.5

- New projects start on `@tavora/pack` 0.1.3, which can publish to the module catalog.

## 0.1.4

- New projects start with `changelog.json` for their patch notes, on `@tavora/sdk` 0.2.7 and `@tavora/pack` 0.1.2, with `minTavora` 0.18.2.

## 0.1.3

- New projects start on `@tavora/sdk` 0.2.6 and `@tavora/pack` 0.1.1, with `minTavora` 0.18.1.

## 0.1.2

- A new project's `dev`, `build` and `zip` scripts say "Run npm install first" when its packages were never installed, instead of "'tavora-pack' is not recognized".
- Asks which game the module is for: any game, or one picked from Tavora's games by typing to search. `--game poe2` (or `--game any`) skips the question. Tavora offers a module made for one game only in that game.

## 0.1.1

- Asks with arrow keys: where the project goes (the empty folder you are in, or a new folder in it) and which template.
- The next steps say to leave `npm run dev` running and which folder to add in Tavora under Settings > Development; a folder with several projects works too (Tavora 0.17.20).

## 0.1.0

- First release on npm: `npm create @tavora/module` makes a vanilla TypeScript, Vue or React module project.
