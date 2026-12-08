// A Picker or Select that sits right in a settings row's control column grows with its longest choice, up to 20rem, and
// keeps that width whatever is picked. Its label stays on one line, as everywhere: past that width it ends in "…" and the
// tooltip says it whole.
// The marks: SettingsRow's column is `data-slot="settings-control"`, the closed Picker or Select is `data-choice`.
// Written out in full: Tailwind only finds class names that appear in the source as plain strings.

/** The closed Picker button: no wider than 20rem unless the caller says so, and narrower where the row is. */
export const pickerInRow = "[[data-slot=settings-control]>&]:[--choice-max:20rem] [[data-slot=settings-control]>&]:shrink"

/** The closed Select: capped beside the name only, so one stretched under it (`stacked`) stays as wide as the row. */
export const selectInRow = "max-w-[var(--choice-max,none)] [[data-slot=settings-control]:not([data-stacked])>&]:[--choice-max:20rem]"
