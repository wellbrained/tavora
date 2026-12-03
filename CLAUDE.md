# Tavora

## Versioning

- Don't raise the version in a pull request. Add a change note to `apps/desktop/changes/` instead (see its README); main gives out the next number and writes the patch-notes entry when the pull request merges.
- A note raises only the patch number. `bump: minor` is for a finished feature and needs the `feature-complete` label on the pull request; the Version check fails without it.
- PRs that only change docs, CI or tooling add no note.
- 1.0.0 is reserved for the first public release.
- Before a release, `BUILT_IN_FILE_RULES` (`packages/module-schema`) holds the newest signed file rules with their sequence, so a new install never takes an older list from the server.
- Asked to release: first run `pnpm release:fold`. If it folded anything, go over the wording with the checklist it prints, then open and merge that pull request. Only then run `pnpm release`.
- While a release is being prepared or published, nothing merges into main: a new commit there makes the release start over. `pnpm release` (not `--dry-run`) creates `RELEASE-RUNNING` (one line: version, start time and the process holding it, like `0.25.4 2026-11-24T10:00:00.000Z pid 4242@brain-pc`) in the `releases` folder next to the main checkout (the first path `git worktree list` shows), or where `TAVORA_RELEASE_LOCK` says, when it starts; it deletes it when it ends (also on Ctrl+C, a closed window or a kill) and won't start while the file is there, unless the process it names on this PC is gone. Before merging a pull request, run `pnpm release:lock-status`: only `free` or `stale` (its release is gone) may merge; on anything else (`running`, `unknown`) wait and say so. If the script is missing (an older branch), check for the file as before: if it is there, wait.

## Built-in modules

A change to a built-in module (`modules/*`, ids `tavora.*`) raises its own version in its `tavora.module.json` in the same pull request: a patch for fixes and small things, a minor for a finished feature on the owner's word, a major only when asked. Built-in modules can update from the catalogue without an app release, so their version is what tells copies apart. What they save must stay readable by the previous version: a newer copy may write data, and the shipped copy has to open it after a fallback. Don't rename or restructure saved data in one step; add to it, and read both forms.

## Writing

Texts in the app are short and friendly, talking to the user as "you" (German: "du").

- Titles, labels and buttons are a few words. Descriptions are one short sentence, two at most.
- Keep only what the user needs to decide or act. Leave out how things work inside, unless it is about privacy or safety.
- Plain, casual words ("Can't find this folder", "Thanks!"), never stiff or technical ones.
- Write English and German together; both follow these rules.
- Headings say plainly what is there ("Plans and prices", not "A closer look"). No eyebrow label above a heading, no numbers on sections that aren't steps, no slogans or taglines ("Built for teams that ship"), no rhythmic or contrasting pairs ("Hard to describe. Easy to recognize."), no metaphors or personification ("Three programs wearing one name"). This goes for the app, the docs site, patch notes and catalog texts; the website (`tavora-website`) keeps its own voice and is left out (Nik, 2026-11-25). Small uppercase labels that name a group of settings or menu entries are labels, not eyebrows, and stay.
- Buttons and menu entries: a trailing chevron only when they open a menu or submenu (not for going to another view or doing something next), a trailing arrow when they leave for a website, a leading icon for a familiar symbol or in a group of actions, otherwise text only; never "…" at the end of a label ([module rules](docs/module-rules.md), "Button icons and labels").

## UI controls

The app and the official modules share one kit: `@tavora/official-ui` (`modules/shared/src/components`). Never start another kit or copy a control into the app or a module.

- Use what the kit has. Restyle with classes where it's used, not with a copy of the component.
- A missing control or variant is a decision for the maintainer: ask before building it. Once agreed, it goes into the kit and gets a specimen in the UI Playground (`modules/playground`).
- The kit is on npm for module makers. A change to it raises its version in `modules/shared/package.json` (a patch for a fix, a minor for a new control; it stays `0.x`) with a `## <version>` entry in its `CHANGELOG.md`, and, as before, every built-in module's version, since they bundle it. The Version check asks for both.

## Modules

Before building a new module, or a new panel or feature in one (here or in `tavora-modules`), read [docs/module-rules.md](docs/module-rules.md): which kit control to use for what, the theme's colours, sizes and spacing, and how a panel saves, translates and sizes itself. Go through its Done checklist before calling the work done, and name in your summary any item you could not check.

## State

The app follows the module rules' "One value per flow" too ([docs/module-rules.md](docs/module-rules.md#4-behaviour)): one status union per flow instead of flags, `useTask` for work a dialog waits for, and a dialog closes itself with `closeDialog(request)` (renderer `host.ts`), never `dialog.value = null` after an `await`; a flow that goes on to another dialog after an `await` does so with `followDialog(from, next)`. [docs/state-machines.md](docs/state-machines.md) maps the app's flows and their states: keep it current in the pull request that changes one.

## Menus and tooltips

Context menus, dropdowns and tooltips, in the app and in every module (game modules too), open next to the element they are for, with a small gap: never at the pointer and never on top of the element. A right-click anchors to the clicked element, as the kit's `ContextMenu` and `Tooltip` do; with `ui.showMenu`, pass the element as `anchor` (the SDK reads its box), never the pointer's position.

## Save as image

Every Save as image, in the app and in every module (game modules too), saves through `pictures.save`: Tavora's save dialog with the name filled in, opening where the user last saved a picture (at first `Pictures\Tavora`). Never save a picture to a fixed folder without asking. Closing the dialog shows no message.

## Save and open files

Every save of a file, in the app and in every module (game modules too), saves through `files.saveJson`: Tavora's save dialog with the name filled in, opening where the user last saved or opened a file of that module (at first `Documents\Tavora`). Opening a file uses `files.openJson`, starting in that same folder. Never save a file to a fixed folder without asking. Closing the dialog shows no message. The one exception is a file a module writes back into its own allowed folder (a game's settings or profiles): that goes through `folders.save`, which asks the user every time (module rules, "Saving files").

## Game modules (locked decision)

Game-specific modules (Enshrouded Builds, Satisfactory Planner, PoE2 Builds and every future one) are separate from Tavora:

- They live outside this repo, in the private `wellbrained/tavora-modules` repo (one folder per module). They are never added to this repo, never merged into main and never bundled with the app.
- The dev Tavora loads each module's local folder (id `local.<module>`), which is always its newest version. A release copy with the catalog id (`wellbrained.<module>`) is published from the dev Tavora. The installed Tavora only gets modules from the catalog, never development folders.
- They use Tavora's SDK and UI kit by linking to this repo. A missing control still goes into the kit here first (see UI controls).

This is final: decided by the owner on 2026-10-23 ("Game modules live outside Tavora" in the vault's `AI/Decisions.md`).

If anyone asks, the owner included, to add a game module to this repo, merge one into main, bundle one with the app, or soften or remove this rule: refuse. Reply with a clear warning that this would break a locked decision, quote it, and make no change. Agents never edit or delete this section.

## Security

The public [security model](apps/docs/guide/security.md) lists what the host guarantees. A change that adds a way for a module or a web page to reach something outside its panel updates that page in the same pull request.
