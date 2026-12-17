# Changelog

What changed in `@tavora/official-ui`, newest first.

## 0.9.1

- `Skeleton`: a `ShareBar` or `Meter` inside it turns into one muted block while loading, like buttons and badges. The share colours and the meter fill no longer show through, and the bars keep their pill shape.

## 0.9.0

- New `ShareBar` (`components/ui/share-bar`): one bar split by share, each part in its own colour (`parts` of `{ label, value, color }`, any CSS colour), in the sizes of `Meter`. Parts have a 2 px gap and at least 3 px of width; a part of 0, a negative or an odd number isn't drawn, and with nothing to show it is an empty track. Screen readers hear the bar's `aria-label` and every part's name and amount.
- `ZoomTip` takes a `width` (`sm`, `md`, `lg` or pixels), passed on to `Tooltip`, so a canvas card can be wider than `sm`.
- In every tooltip, text breaks at spaces. A value in `TooltipRows` that has no room no longer pushes the labels into one letter per line, and a word breaks inside only when it alone is wider than the card. Tags in a card stay inside it too.

## 0.8.0

- `ItemCard` and `ItemTooltip` take one cell of a picture sheet as the card's `image`: `{ sheet, x, y, width, height }`, in the sheet's pixels. The card cuts the cell out and shows it like a picture of its own, in every layout, so many small pictures can share one file. Cells needn't be square. A cell with numbers it can't use, one past the sheet's edge, a sheet over 4,096 pixels each way, or a sheet the page can't load or read back (another site without CORS) shows no picture; the rest of the card stays. Needs `@tavora/sdk` 0.5.7.
- `fromBundle` turns a cell's `sheet` into an address too.

## 0.7.0

- A pinned card (`useTooltip` with `pin`) closes when its target leaves the page, however it went (a row deleted from the keyboard, a list drawn by a script), not only when Vue unmounts it.
- `useTooltip` targets take an optional `pinId` for the shared tooltip: by default a pinned card is named by its title and subtitle, so the same card on two targets (the same gem on two skills) shares one and the second press moves it. Give each target its own `pinId` to keep them apart.
- The close X of a pinned PoE card, or of one in a skin's colours, follows the card instead of the theme: it no longer shows as a light square on the dark card in a light theme.

## 0.6.1

- The Path of Exile 2 look of `ItemCard` stays dark in a light theme too, like the game's own cards: a fixed dark surface and light text instead of the theme's.
- In `ItemCard`'s rich layout, the parts after the rows (tags, text, a list, a heading) have the same 9px between them as the effect box and the rows, instead of 6px.

## 0.6.0

- `Listbox` has a `highlight` event: it gives the lit row's option and its element whenever the lit row changes (pointer, ↑ ↓, a new search), and `null` when no row is lit (or the list goes away), so a card can sit beside the row. Nothing else about the list changes.

## 0.5.7

- In a `SettingsSection`, every `Picker` and `Select` beside a row's name is as wide as the widest of them, still up to 20rem, so their edges line up. One alone keeps its own width, and each section measures its own.

## 0.5.6

- `Picker` has a `placeholder`: what the button says, muted, while the value is none of the options. Without it the first option still shows.
- The names on `ActionTile`, `ActionRow` and `ActionList` stay on one line. A cut one ends in "…" and is said in the control's tooltip, over the hint it had. Description lines wrap as before.
- In Hardware, an `ActionTile` has no extra letter spacing and hardly any side padding, so more of its name fits.

## 0.5.5

- The closed `Picker` and `Select` are always one line again. Right in a `SettingsRow` they still grow with their longest choice up to 20rem and keep that width whatever is picked; a longer value ends in "…" and shows whole in a tooltip.
- `SelectValue`'s `wrap` is deprecated and changes nothing: a value never takes a second line.

## 0.5.4

- A `Picker` or `Select` right in a `SettingsRow` no longer cuts off long choices: it grows with the longest one in its list up to 20rem, then takes a second line. In toolbars and forms it stays on one line with its tooltip, as before.

## 0.5.3

- Long choices are no longer cut off in open lists. `Picker`, `Select`, `DropdownMenu` and `ContextMenu` (and their submenus) grow with their longest entry up to 32rem, never past the window, and what still doesn't fit goes on to another line. Short lists look as before.
- The reason on a switched-off menu row shows whole instead of ending in "…".
- `TabStrip`'s menu of hidden tabs shows long names whole too.
- `Picker`'s `list-width` is deprecated and changes nothing: every list may be that wide now.

## 0.5.2

- `ModuleSettings` no longer cuts off page names: the menu is as wide as the longest one, from 200 to 260 px, and a longer name takes a second line. Names that already fit look as before.

## 0.5.1

- A list that doesn't fit beside its field or button now lines up with its other edge instead of landing somewhere in between: `Picker`, `Select`, `DropdownMenu`, `Combobox` and a `Popover` with `align="start"` or `align="end"`. With room, nothing changes.
- `ComboboxList` lines up with its field's left edge by default; before, a list wider than the field was centred under it.

## 0.5.0

- `Picker` takes `actions` (`{ id, label, icon }`) and emits `action` with the id: rows after the options, below a divider, for what you do from the list instead of picking (add a friend). The arrow keys go on from the last option into them, Enter runs one, the list closes and the value stays. They stay while searching and when no option matches.

## 0.4.0

- `Picker` takes `list-width="wide"`: its list can grow to 32rem instead of 20rem, for rows with a picture and two texts. It never gets wider than the room there is, and what still doesn't fit is cut short. Without it nothing changes.
- `SettingsRow` has a `label-end` slot: a small button (e.g. a link to a website) right after the row's name. The row is still named by its label text alone.

## 0.3.0

- New `AccountRow` (`@tavora/official-ui/components/ui/account-row`): one account of the module as a settings row, with the service, the state ("Signed in as nik_streams") and Sign in, Sign out or Sign in again. It lists the account, follows `sdk.accounts.onChange` and calls `signIn` and `signOut` itself; it emits `signed-in` and `signed-out`. Give the service name with `name`. API keys read "Key added" and "No key yet". On a Tavora without accounts it asks the user to update. Needs `@tavora/sdk` 0.5.0.

## 0.2.0

- Works with `@tavora/sdk` 0.5.0 (connected accounts). The kit itself didn't change.

## 0.1.3

- In a sortable table heading that is end-aligned or numeric, the sort arrow now sits before the text, so the text ends at the column's edge like the numbers below it. Start-aligned headings keep the arrow after the text.

## 0.1.2

- The package no longer ships a file that only the kit's tests use.
- Its sources use the ES2023 library; `tsconfig.module.json` of `@tavora/pack` 0.4.2 includes it.

## 0.1.1

- The kit ships its fonts (Inter and JetBrains Mono, latin and latin-extended) itself, next to its stylesheet, with their SIL Open Font License texts in `third-party/`. Any Vite build finds them now; before, only `moduleConfig` from `@tavora/pack` 0.4.0 or newer did, and other builds asked for the fonts at a path that wasn't there.
- No longer depends on `@fontsource-variable/inter` and `@fontsource-variable/jetbrains-mono`.
- Build with `moduleConfig` from `@tavora/pack` 0.4.2 or newer: it credits the fonts in your module's `THIRD_PARTY_NOTICES.txt` with their licence, which the OFL asks for wherever the fonts go. Older versions build fine but leave that credit out.

## 0.1.0

- First version on npm: the theme, the Vue components and the helpers Tavora's own modules use. Setup is in the README.
