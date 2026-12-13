# @tavora/sdk

Typed client for [Tavora](https://mytavora.app) modules. A module is a web page that runs in a sandboxed panel inside Tavora Desktop; this package is how it talks to the host.

**Status:** bridge protocol v1, stable from Tavora 1.0: things are added, not taken away. Anything that has to go is deprecated first and removed only in a new major version. The [changelog](./CHANGELOG.md) says what changed and which Tavora a version needs.

Start a new module with `npm create @tavora/module` (or `pnpm create @tavora/module`), or add the SDK to your own project with `npm install @tavora/sdk`.

```ts
import { connect, TavoraError } from "@tavora/sdk";

const tavora = await connect();
const workspace = await tavora.workspace.getCurrent(); // { id: "poe2", displayName: "Path of Exile 2", kind: "game" }

// Small settings, private to this module in this workspace.
const count = (await tavora.storage.get<number>("count")) ?? 0;
await tavora.storage.set("count", count + 1);

// Documents are shared by all panels of this module in this workspace.
const plan = await tavora.documents.get<{ steps: string[] }>("plan");
try {
  await tavora.documents.put({ id: "plan", title: "Plan", data: { steps: ["Act 1"] }, ifRevision: plan?.revision ?? 0 });
} catch (error) {
  if (error instanceof TavoraError && error.code === "CONFLICT") {
    // Another panel saved first: reload instead of overwriting.
  }
}
tavora.documents.onChange(({ id }) => console.log(`${id} changed in another panel`));

// State for this one panel (open tab, scroll position). Removed when the panel closes.
await tavora.panel.setState({ tab: "gear" });

tavora.workspace.onResize(({ width, height }) => {});
tavora.ui.onThemeChange((theme) => {});
tavora.lifecycle.onSuspend(() => {}); // hidden: pause timers and animations
tavora.lifecycle.onResume(() => {});
```

`connect()` can be called any number of times and always returns the same connection. It rejects with a `TavoraError` when the page runs outside Tavora (`HOST_UNAVAILABLE`) or the host speaks another protocol version (`INCOMPATIBLE`).

Every failed call rejects with a `TavoraError`. Check `error.code`, not the message. The codes, limits and the wire format are in the [bridge protocol reference](https://docs.mytavora.app/reference/protocol); the manifest every module needs is in the [manifest reference](https://docs.mytavora.app/reference/manifest).

Values you store must be JSON. Type parameters such as `get<number>()` are not checked at runtime.

## More from the host

| API | What it does |
| --- | --- |
| `tavora.workspace.getCurrent()` | The workspace the panel is in: `{ id, displayName, kind }`, with `kind` `"game"` (a game workspace; the `id` is the game's) or `"personal"`. |
| `tavora.storage.app` | The same small settings, shared by every workspace: for choices the user expects to stay the same from workspace to workspace. |
| `tavora.ui.getLanguage()`, `onLanguageChange` | The language of Tavora's own texts (`"en"`, `"de"`). Show your module in it, or in English when you have no translation. |
| `tavora.blobs` | Pictures too big for a document: up to 50 MB each and 500 MB per module and workspace. `put` a file, show it with `url(id)`. See [Files](https://docs.mytavora.app/reference/protocol#files-blobs). |
| `tavora.clipboard.writeImage(png)` | Puts a PNG on the system clipboard. Call it from the click or key press that asked for it. See [Clipboard](https://docs.mytavora.app/reference/protocol#clipboard). |
| `tavora.clipboard.writeText(text)` | Puts plain text on the system clipboard, the same way. Tavora 0.25.23 and newer. |
| `tavora.pictures.save(png, name)` | Saves a PNG in the user's `Pictures\Tavora` folder and resolves with the file name. Call it from the click or key press that asked for it. See [Saving pictures](https://docs.mytavora.app/reference/protocol#saving-pictures). |
| `tavora.links.open(url)` | Opens a web address in the workspace's Browser panel or the user's own browser, as they chose, from a click or key press. |
| `tavora.network.fetch(url, init)` | A web request to a host listed in `permissions.network`, once the user granted it. See [Network](https://docs.mytavora.app/reference/protocol#network). |
| `tavora.network.readPage(url)` | Capture a public page in an isolated temporary browser, using the same grants. No user sign-ins or module scripts; Tavora 0.19.3+. |
| `tavora.connectors.aiUsage` | The usage of the user's Claude and Codex accounts, with the `ai-usage` connector. |
| `tavora.connectors.systemInfo` | The PC's hardware and how busy it is, with the `system-info` connector: `info()`, `watch(options)`, `onSnapshot`, `onDrivesChange`, and for the connection `connectionLog()`, `clearConnectionLog()`, `connectionSettings()`, `setConnectionSettings(settings)`, `onConnectionChange`. |
| `tavora.connectors.media` | What plays on the PC, with the `media` connector: `watch()`, `unwatch()`, `onChange`, `control(session, action)`. |
| `tavora.connectors.discord` | The Discord app on this PC through Tavora's Discord sign-in, with the `discord` connector: voice channels, mute and deafen, voice events. Paused for now: the connection to Discord doesn't start. |

What needs the user's permission (`permissions.network` and `permissions.connectors` in the [manifest](https://docs.mytavora.app/reference/manifest)) works only once the user has granted it: they are asked when they add the module and can take it back in Settings > Connections. Until then the call fails with `PERMISSION_DENIED`; `tavora.host.capabilities` lists what was granted when the module connected. See [Capabilities](https://docs.mytavora.app/reference/protocol#capabilities) and [Connectors](https://docs.mytavora.app/reference/protocol#connectors).

## Examples

The same small module built three ways: [vanilla TypeScript](https://github.com/wellbrained/tavora/tree/main/examples/vanilla-module), [React](https://github.com/wellbrained/tavora/tree/main/examples/react-module) and [Vue](https://github.com/wellbrained/tavora/tree/main/examples/vue-module).

## Testing

`@tavora/sdk/testing` stands in for Tavora in your tests. `createMemoryHost()` gives your code a complete SDK that keeps everything in memory ([Testing your module](https://docs.mytavora.app/guide/testing)). `mountPanel()` runs your real panel on it in a browser, and `checkLayout()` and `checkFocus()` find cut-off text, things sticking out and Tab-key problems ([Testing a panel in the browser](https://docs.mytavora.app/guide/testing-panels)). It needs no particular test runner or browser driver.

## Building a module

- Bundle everything. A module's page has no network access, so no CDN scripts, web fonts or remote images. To reach a web API, list its host in `permissions.network` and use `tavora.network.fetch` once the user has granted it.
- Use relative asset paths (Vite: `base: "./"`). The page is served from `tavora-module://<module-id>/`.
- Point the manifest's `entry` at the built HTML file.

### Details over neighbouring panels

Requires Tavora 0.18.18. `tavora.ui.tooltip.show` accepts `TooltipRequest`, a bounded
plain-data description, never HTML or CSS. Use a new id for each hover session,
`move` while the pointer moves, and `hide` on pointer leave. A click may call
`show` with `pinned: true`; `hide` then leaves it open. Call `close` before changing
the source data, and use `onClose` to clear your local pin state. Escape and the
host close button dismiss the current tooltip from anywhere in Tavora.

A card shows "Click to pin item details" in its footer. If your module doesn't pin on click, send
`pinnable: false`: the hint goes away and `pinned: true` is refused. It needs Tavora 0.23.91; the SDK
leaves it out on an older one (check `sdk.supports("ui.tooltip.pinnable")`), where the card still
shows, with the old hint.

Pass the element as `anchor`: the card opens beside it, and Tavora takes the hover while the pointer is anywhere over
it. With `at` (or on a Tavora without `sdk.supports("ui.tooltip.anchorBox")`) the pointer has to be within 40 px of
that point, so a card for an element wider than about 80 px is refused while the pointer is over its far side.

Tooltips are neutral (Tavora's own colours) unless `content.look` is `'poe'`, the Path of Exile 2 item look
(Tavora 0.23.53 and newer; an older Tavora rejects a tooltip with `look`, so catch the failure).

`content.layout: 'card'` shows an item card instead: the picture large on top, the title with the badges beside it,
the subtitle as its type line, an effect box (`content.effect`: a text, or runs where `accent: true` ones take the
accent colour), then the stats and sections. A stat can say how much it grows (`per: '+3'`, say per level): the card
then shows a third column in the accent colour, with `content.perHeading` ('Per level', translated) over it, and a stat
with `per` may have an empty `value`. Without any `per` the stats keep two columns. On a Tavora without
`sdk.supports("ui.tooltip.per")` the SDK puts `per` into the value ("12 · +3") and leaves the heading out. A stat can
also show extra values in columns of their own, say each level (`more: ['12', '18']`, up to 3), under
`content.columns` (`['Lv 1', 'Lv 2', 'Lv 3']`, headings over the value column and each extra one); they follow the value
and come before `per`. On a Tavora without `sdk.supports("ui.tooltip.columns")` the SDK puts them into `per` ("12 / 18",
the later headings into `perHeading`), or into the value where `per` isn't known either. An extra value of exactly
"–" means "doesn't change" and is drawn faint. Up to 3 `content.artTags` (`{ text, color?, side? }`, up to 24
characters, `color` "#rrggbb") sit over the picture's bottom corners (`side` `'left'` or `'right'`, the default);
without a picture, and in the rich layout, they follow the badges. On a Tavora without
`sdk.supports("ui.tooltip.artTags")` the SDK adds their texts to `badges`. A stat can
have a small `icon` before its label (a heart for HP, a sword for damage): a `dist/` path like `image`, up to 64 KB,
but only a PNG or WebP, drawn in the label's colour from its shape alone (a transparent background), the label's height; the labels line up
when only some stats have one. On a Tavora without `sdk.supports("ui.tooltip.propertyIcon")` the SDK leaves it out.
Many small pictures can share one file: `image` takes one cell of a picture sheet, `{ sheet, x, y, width, height }`
(`sheet` a `dist/` path like `image`, at most 4,096 pixels each way; the rest whole pixels of the sheet, cells needn't
be square), and the card shows that cell as a picture of its own. A cell with other numbers, in a larger sheet or past
the sheet's edge shows no picture. On a Tavora
without `sdk.supports("ui.tooltip.sheet")` the SDK leaves the cell out. A module can dress its cards in a skin of its own, defined once per name with
`ui.tooltip.defineSkin` and picked per card with `content.skin`: a nine-slice frame picture, colours (`#rrggbb`), a WOFF2
font for the title and the effect box only, hard pixels and a title in capitals. Tavora checks the files (only from your
own `dist/`, PNG or WebP and WOFF2 by their first bytes, up to 512 KB each) and the contrast (text, muted text, the
effect box's text and the accent in the box 4.5:1, the accent on the surface 3:1, `colors.boxBorder` on the box 3:1),
and refuses a skin that fails with `INVALID_PARAMS` and the reason. `colors.boxBorder` gives the effect box a 2 px edge;
a plain card's box has a thin line in the theme's line colour. On a Tavora without `sdk.supports("ui.tooltip.boxBorder")`
the SDK leaves `boxBorder` out of `defineSkin`, so the skin is still taken (without the edge). Every size stays Tavora's, and a skin's colours stay the same in every theme. A skin name that isn't defined shows the plain card.

`content.layout: 'unit'` shows a game unit as games show it on the board: the `image` as a small framed portrait
sticking out at the top left, a title bar with the title and `content.corner` (`{ text: '27', icon }`, the icon a
pictogram like a stat's), then the effect, the stats, `content.icons` (up to 12 small framed pictures, each with a
`label` for screen readers and an optional `count` badge) and `content.pips` (`{ filled, total, extra }`, diamonds on the
bottom edge, `extra` like '+67' under them). The stats line their values up on the right, and a stat's `suffix`
('E+12', ' (MAX)') hangs past that edge; in the other layouts the SDK puts it after the value. A skin dresses a unit
too, with `colors.bar` for its title bar (the text needs 4.5:1 on it) and its font for the whole card. On a Tavora
without `sdk.supports("ui.tooltip.unit")` the SDK shows it as a card, without the corner, icons and pips, and leaves
`colors.bar` out of `defineSkin`.
It needs a Tavora with `sdk.supports("ui.tooltip.skin")`; on an older one the SDK leaves `layout` and `skin` out and
puts the effect text into a section row (the card shows in the rich layout), and `defineSkin` does nothing. In a panel, the kit's
`ItemCard` shows the same card.

Formatting, in every layout, drawn as the kit's panel parts: a run (of the effect, a paragraph or the footer) may be
`strong` (bold) and `italic`, next to `accent`; `content.blocks` (up to 12) follow the sections: a paragraph
(`{ type: 'text', text | runs, tone?: 'muted', size?: 'small', box? }`, line breaks kept), a heading, a list
(`items`, each with an optional `meta` at the right) and tags (`tags`, each with an optional `#rrggbb` colour); and
`content.footer` is a line across the card's bottom, a text or runs (`[{ text: 'Skill points: ', strong: true },
{ text: '3' }]`). Their texts are plain: no control characters (a paragraph keeps its line breaks), no invisible or
reordering marks. On a Tavora without `sdk.supports("ui.tooltip.formatting")` the SDK leaves `strong` and `italic` out
and turns the blocks and the footer into sections of plain rows.

```ts
await tavora.ui.tooltip.defineSkin('chaos', {
  frame: { image: 'dist/assets/frame-chaos.png', slice: [6, 6, 6, 6] },
  colors: { surface: '#1e1610', text: '#f4e6c8', muted: '#c9b48e', accent: '#f0c86e', box: '#2c2016' },
  font: 'dist/assets/card-font.woff2',
  pixelArt: true,
  titleCaps: true,
});
await tavora.ui.tooltip.show({
  id: 'card:archer', anchor: element, pinnable: false,
  content: { title: 'Archer Tower', subtitle: 'Tower', layout: 'card', skin: 'chaos', image: 'dist/assets/archer.png',
    effect: [{ text: 'Shoots for ' }, { text: '12', accent: true }, { text: ' damage.' }] },
});
```

```ts
await tavora.ui.tooltip.show({
  id: 'item:42', at: { x: event.clientX, y: event.clientY },
  content: { title: 'Example spear', look: 'poe', tone: 'rare',
    sections: [{ rows: [{ text: 'Adds 10 to 22 Physical Damage', badges: ['[P5]'] }] }] },
  pinned: false,
});
```
