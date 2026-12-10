// A Picker or Select that sits right in a settings row's control column grows with its longest choice, up to 20rem, and
// keeps that width whatever is picked. Its label stays on one line, as everywhere: past that width it ends in "…" and the
// tooltip says it whole.
// In a SettingsSection with two or more of them, each takes the width of the widest one, so they line up: the section
// measures them (`measureChoices`), sets `--settings-choice-width` on itself and marks each with `data-shared-width`.
// The marks: SettingsRow's column is `data-slot="settings-control"`, the closed Picker or Select is `data-choice`.
// Written out in full: Tailwind only finds class names that appear in the source as plain strings.

/** The section's shared width, on a Picker or Select it marked. */
const shared = "data-[shared-width]:w-(--settings-choice-width)"

/** The closed Picker button: no wider than 20rem unless the caller says so, and narrower where the row is. */
export const pickerInRow = `[[data-slot=settings-control]>&]:[--choice-max:20rem] [[data-slot=settings-control]>&]:shrink ${shared}`

/** The closed Select: capped beside the name only, so one stretched under it (`stacked`) stays as wide as the row. */
export const selectInRow = `max-w-[var(--choice-max,none)] [[data-slot=settings-control]:not([data-stacked])>&]:[--choice-max:20rem] ${shared}`

/**
 * The Pickers and Selects beside a row's name that size themselves by their choices. One that draws its own label
 * (a Picker's `current`, `data-own-label`; a Select's own value content, which leaves out the `data-sizer` copies) keeps
 * its own width.
 */
function sizedByChoices(choice: HTMLElement) {
  if (choice.hasAttribute("data-own-label")) return false
  return choice.getAttribute("data-slot") !== "select-trigger" || !!choice.querySelector("[data-sizer]")
}

/**
 * Gives the choices in `section`'s rows the width of the widest one. Each is first measured at its own width (the marks
 * off, in the same task, so nothing is drawn in between). A hidden one doesn't count; one alone keeps its own width.
 */
export function measureChoices(section: HTMLElement) {
  // A section inside this one measures its own.
  const own = (element: HTMLElement) => element.closest("[data-slot=settings-section]") === section
  for (const marked of section.querySelectorAll<HTMLElement>("[data-shared-width]")) if (own(marked)) marked.removeAttribute("data-shared-width")
  const measured = [...section.querySelectorAll<HTMLElement>("[data-slot=settings-control]:not([data-stacked]) > [data-choice]")]
    .filter((choice) => own(choice) && sizedByChoices(choice))
    // The laid-out width, not the box on screen: a dialog that scales in would give a smaller one.
    .map((choice) => ({ choice, width: Number.parseFloat(getComputedStyle(choice).width) || 0 }))
    .filter(({ width }) => width > 0)
  if (measured.length < 2) return
  // Rounded up: a fraction of a pixel less would cut the widest label.
  section.style.setProperty("--settings-choice-width", `${Math.ceil(Math.max(...measured.map(({ width }) => width)))}px`)
  for (const { choice } of measured) choice.setAttribute("data-shared-width", "")
}
