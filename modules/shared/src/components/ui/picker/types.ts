import type { Component } from "vue"

export interface PickerOption<V extends string = string> {
  value: V
  label: string
  /** One short line under the label in the open list, saying what the choice does. The button shows the label only. */
  description?: string
  /** Other words that find the option when searching, besides its label. */
  keywords?: string
  /**
   * The heading it is listed under. Options with the same group are listed together under it, the groups in the order
   * their first option comes; options without one come first, under no heading. The search doesn't look at it: put
   * the words a group should be found by in `keywords`.
   */
  group?: string
}

/** A row after the options that does something (add, manage) instead of picking: an icon and a label. */
export interface PickerAction {
  id: string
  label: string
  icon?: Component
}
