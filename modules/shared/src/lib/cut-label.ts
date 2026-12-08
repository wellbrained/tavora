// A name a control has to cut short (CutText) shows whole in the control's tooltip.
import type { InjectionKey } from "vue"

/** A row that holds an ActionRow listens here, to show the cut name in its own tooltip: it is what gets the focus. */
export const cutLabelKey: InjectionKey<(label: string) => void> = Symbol("cut-label")

/** The control's attributes with the cut name as the tooltip's first line, and a hint it already had under it. */
export function withCutLabel(attrs: Record<string, unknown>, label: string): Record<string, unknown> {
  if (!label) return attrs
  const hint = String(attrs.title ?? "")
  if (!hint || hint === label) return { ...attrs, title: label }
  return { ...attrs, title: label, "data-tooltip-description": attrs["data-tooltip-description"] || hint }
}
