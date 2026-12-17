export { default as ShareBar } from "./ShareBar.vue"

/** One part of a share bar: its name, its amount and the colour it is drawn in (any CSS colour). */
export interface ShareBarPart {
  label: string
  value: number
  color: string
}
