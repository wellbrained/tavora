// A Picker or Select that sits right in a settings row's control column grows with its longest choice, up to 20rem, and
// keeps that width whatever is picked. Its label stays on one line, as everywhere: past that width it ends in "…" and the
// tooltip says it whole.
// In a SettingsSection with two or more of them, each takes the width of the widest one, so they line up: the section
// measures them (`measureChoices`) and sets `--settings-choice-width` with `data-choices-shared` on itself.
// The marks: SettingsRow's column is `data-slot="settings-control"`, the closed Picker or Select is `data-choice`.
// Written out in full: Tailwind only finds class names that appear in the source as plain strings.

/** The section's shared width, on every Picker or Select beside a row's name. */
const shared = "[[data-choices-shared]_[data-slot=settings-control]:not([data-stacked])>&]:w-(--settings-choice-width)"

/** The closed Picker button: no wider than 20rem unless the caller says so, and narrower where the row is. */
export const pickerInRow = `[[data-slot=settings-control]>&]:[--choice-max:20rem] [[data-slot=settings-control]>&]:shrink ${shared}`

/** The closed Select: capped beside the name only, so one stretched under it (`stacked`) stays as wide as the row. */
export const selectInRow = `max-w-[var(--choice-max,none)] [[data-slot=settings-control]:not([data-stacked])>&]:[--choice-max:20rem] ${shared}`

/** The Pickers and Selects beside a row's name, as the shared width reaches them. */
export const CHOICES_IN_ROWS = "[data-slot=settings-control]:not([data-stacked]) > [data-choice]"

/**
 * Gives the choices in `section`'s rows the width of the widest one. Each is first measured at its own width (the mark
 * off, in the same task, so nothing is drawn in between). One alone, or none shown, keeps its own width.
 */
export function measureChoices(section: HTMLElement) {
  const choices = [...section.querySelectorAll<HTMLElement>(CHOICES_IN_ROWS)]
    // A section inside this one measures its own.
    .filter((choice) => choice.closest("[data-slot=settings-section]") === section)
  section.removeAttribute("data-choices-shared")
  if (choices.length < 2) return
  // The laid-out width, not the box on screen: a dialog that scales in would give a smaller one.
  const widest = Math.max(0, ...choices.map((choice) => Number.parseFloat(getComputedStyle(choice).width) || 0))
  if (!widest) return
  // Rounded up: a fraction of a pixel less would cut the widest label.
  section.style.setProperty("--settings-choice-width", `${Math.ceil(widest)}px`)
  section.setAttribute("data-choices-shared", "")
}
