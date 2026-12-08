// A Picker or Select that sits right in a settings row's control column grows with its longest choice, up to 20rem, and
// then takes a second line. Anywhere else (a toolbar, a form) it stays on one line and its tooltip says it whole.
// The marks: SettingsRow's column is `data-slot="settings-control"`, the closed Picker or Select is `data-choice`.
// Written out in full: Tailwind only finds class names that appear in the source as plain strings.

/** The closed Picker button: as high as its label needs, and no wider than 20rem unless the caller says so. */
export const pickerInRow =
  "[[data-slot=settings-control]>&]:[--choice-max:20rem] [[data-slot=settings-control]>&]:h-auto [[data-slot=settings-control]>&]:min-h-(--pill-height) [[data-slot=settings-control]>&]:shrink [[data-slot=settings-control]>&]:py-1 [[data-slot=settings-control]>&]:whitespace-normal"

/** The closed Select: capped beside the name only, so one stretched under it (`stacked`) stays as wide as the row. */
export const selectInRow = "[[data-slot=settings-control]:not([data-stacked])>&]:max-w-80"

/** The picked label of either one. */
export const labelInRow =
  "[[data-slot=settings-control]>[data-choice]_&]:whitespace-normal [[data-slot=settings-control]>[data-choice]_&]:[word-break:normal] [[data-slot=settings-control]>[data-choice]_&]:[overflow-wrap:anywhere]"
