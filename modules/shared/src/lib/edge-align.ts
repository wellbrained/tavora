// A list lines up with one edge of its field or button and takes the other edge when it would run past the window.
// Reka would push it back inside instead, to somewhere in between: it moves a popup before it tries to flip it. Its
// `prioritizePosition` turns that around but then lets a tall list cover its button, so the kit picks the edge itself.
import { useEventListener, useResizeObserver } from "@vueuse/core"
import { computed, inject, nextTick, onBeforeUnmount, provide, ref, shallowRef, watch, type InjectionKey, type ShallowRef } from "vue"

export type PopupAlign = "start" | "center" | "end"
// An element or Reka's stand-in for one: all that matters is where its sides are.
type Anchor = { getBoundingClientRect: () => { left: number; right: number } }
type Padding = number | Partial<Record<"left" | "right", number>>

const POPUP_ANCHOR: InjectionKey<ShallowRef<(() => Anchor | null) | null>> = Symbol("popup-anchor")

/** For a root whose popup may hang on an anchor of its own: its anchor part puts itself in here. */
export function providePopupAnchor() {
  provide(POPUP_ANCHOR, shallowRef(null))
}
/** For that anchor part: the popup lines up with it while it is there. */
export function registerPopupAnchor(anchor: () => unknown) {
  const holder = inject(POPUP_ANCHOR, null)
  if (!holder) return
  const own = () => (anchor() as Anchor | null | undefined) ?? null
  holder.value = own
  onBeforeUnmount(() => holder.value === own && (holder.value = null))
}

/** For the popup: that anchor, if its root has one. */
export function usePopupAnchor() {
  const holder = inject(POPUP_ANCHOR, null)
  return () => holder?.value?.()
}

export function useEdgeAlign(options: {
  /** What the list hangs on. */
  anchor: () => Anchor | null | undefined
  /** The edge asked for; nothing means `start`. A centred list is left alone. */
  align: () => PopupAlign | undefined
  /** The edge only matters for a list above or below its anchor. */
  side?: () => string | undefined
  /** The room kept to the window's edge: the same as Reka is given, or it would move the list before it flips. */
  padding: () => Padding | undefined
}) {
  const list = shallowRef<HTMLElement | null>(null)
  const flipped = ref(false)
  const asked = computed(() => options.align() ?? "start")
  const align = computed<PopupAlign>(() => (!flipped.value || asked.value === "center" ? asked.value : asked.value === "start" ? "end" : "start"))

  function measure() {
    const width = list.value?.offsetWidth
    const anchor = options.anchor()
    const side = options.side?.() ?? "bottom"
    if (asked.value === "center" || (side !== "bottom" && side !== "top")) {
      flipped.value = false
      return
    }
    // An anchor made of loose text has no sides to line up with.
    if (!width || typeof anchor?.getBoundingClientRect !== "function") return
    const { left, right } = anchor.getBoundingClientRect()
    const padding = options.padding() ?? 0
    const [padLeft, padRight] = typeof padding === "number" ? [padding, padding] : [padding.left ?? 0, padding.right ?? 0]
    // Half a pixel of slack for edges between pixels.
    const rightwards = left + width <= document.documentElement.clientWidth - padRight + 0.5
    const leftwards = right - width >= padLeft - 0.5
    const startIsLeft = getComputedStyle(list.value!).direction !== "rtl"
    const startFits = startIsLeft ? rightwards : leftwards
    const endFits = startIsLeft ? leftwards : rightwards
    const [askedFits, otherFits] = asked.value === "start" ? [startFits, endFits] : [endFits, startFits]
    // While both fit it stays where it is, so a list narrowed by its search doesn't jump back.
    if (askedFits !== otherFits) flipped.value = otherFits
    else if (!askedFits) flipped.value = false
  }
  useResizeObserver(list, measure)
  // The list keeps its size while the window changes around it, or it is asked to go elsewhere.
  useEventListener("resize", measure)
  watch([asked, () => options.side?.(), () => options.anchor()], measure, { flush: "post" })

  let mark: Element | null = null
  function find() {
    const found = mark?.closest("[data-reka-popper-content-wrapper]")?.firstElementChild
    const next = found instanceof HTMLElement ? found : null
    if (next === list.value) return
    flipped.value = false
    list.value = next
  }
  /** The `ref` of an empty element inside the list: finds the list as it is drawn and lets go of it as it closes. */
  function marker(element: unknown) {
    const next = element instanceof Element ? element : null
    if (next === mark) return
    mark = next
    // A function ref runs while the list is still being put together; a tick later it is in the page.
    void nextTick(find)
  }

  return { align, marker }
}
