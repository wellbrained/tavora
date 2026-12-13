// The card's picture as the page draws it: a path or URL as it is, or one cell of a picture sheet cut out as a picture of
// its own (a PNG data: URL, `width` × `height`), so the card's picture rules draw it like any picture, as the shared
// tooltip does.
import { cellFits, tooltipSheetCell, type TooltipContent, type TooltipSheetCell } from "@tavora/sdk"
import { ref, watch, type Ref } from "vue"

/** How many cut-out cells the page keeps, so a card shown again needs no new cut. */
const CELLS_KEPT = 64
/** Cells cut out of their sheets, by sheet and rectangle: the picture, or the cut under way. */
const cells = new Map<string, string | Promise<string | null>>()

/**
 * Cuts one cell out of its sheet: null when the sheet can't be loaded (or read back, as from another site without CORS)
 * or the cell reaches past its edge. Never throws.
 */
function cutCell(cell: TooltipSheetCell): Promise<string | null> {
  return new Promise((resolve) => {
    const sheet = new Image()
    sheet.onload = () => {
      try {
        if (!cellFits(cell, sheet.naturalWidth, sheet.naturalHeight)) return resolve(null)
        const canvas = document.createElement("canvas")
        canvas.width = cell.width
        canvas.height = cell.height
        const context = canvas.getContext("2d")
        if (!context) return resolve(null)
        context.drawImage(sheet, cell.x, cell.y, cell.width, cell.height, 0, 0, cell.width, cell.height)
        resolve(canvas.toDataURL("image/png"))
      } catch {
        resolve(null)
      }
    }
    sheet.onerror = () => resolve(null)
    sheet.src = cell.sheet
  })
}

/** A cell's key in the cache, or the picture itself for a path; undefined for no picture or a cell it can't use. */
const keyOf = (image: TooltipContent["image"]): string | undefined => {
  if (typeof image === "string") return image ? `path:${image}` : undefined
  const cell = tooltipSheetCell(image)
  return cell && `cell:${cell.x},${cell.y},${cell.width},${cell.height},${cell.sheet}`
}

/** The cell's picture: known at once when it was cut before, else once it is cut (the last 64 cut are kept). */
function cellPicture(cell: TooltipSheetCell, key: string): string | Promise<string | null> {
  const known = cells.get(key)
  if (known !== undefined) return known
  // A sheet that didn't load (the page was offline, say) is tried again next time. A cut dropped meanwhile isn't kept;
  // whoever waited for it still gets it.
  const cut = cutCell(cell).then((url) => {
    if (cells.get(key) === cut) {
      if (url) cells.set(key, url)
      else cells.delete(key)
    }
    return url
  })
  cells.set(key, cut)
  while (cells.size > CELLS_KEPT) cells.delete(cells.keys().next().value!)
  return cut
}

/**
 * The card's picture. `src` is the address its `<img>` takes: a path or URL as it is; for a picture-sheet cell its
 * cut-out picture, at once when it was cut before, else once it is cut. It is undefined while there is none (no picture,
 * a cell that can't be cut, or one still being cut). `waiting` is true while a cell is being cut, so the card can be laid
 * out as one with a picture in the meantime (its tags stay over the picture instead of showing as badges for a moment).
 */
export function useCardPicture(image: () => TooltipContent["image"]): { src: Ref<string | undefined>; waiting: Ref<boolean> } {
  const src = ref<string>()
  const waiting = ref(false)
  watch(
    () => keyOf(image()),
    (key) => {
      const current = image()
      waiting.value = false
      if (!key || typeof current === "string" || current === undefined) {
        src.value = key ? (current as string) : undefined
        return
      }
      const picture = cellPicture(tooltipSheetCell(current)!, key)
      if (!(picture instanceof Promise)) {
        src.value = picture
        return
      }
      src.value = undefined
      waiting.value = true
      void picture.then((url) => {
        if (keyOf(image()) !== key) return
        src.value = url ?? undefined
        waiting.value = false
      })
    },
    { immediate: true },
  )
  return { src, waiting }
}
