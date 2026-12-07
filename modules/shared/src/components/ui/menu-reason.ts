// Why a menu row is off, shown in the row where its hint sits (DropdownMenuItem, DropdownMenuRadioItem, DropdownMenuCheckboxItem, ContextMenuItem,
// ContextMenuCheckboxItem).
// Screen readers get it as the row's description, so the text itself is hidden from them. The menu widens for a long one (up
// to its 32rem), and past that it and the label take more lines, each in proportion to its length, and no word of the label breaks apart.

/**
 * The reason's text, at the row's end. A label that takes the free space itself (`flex-1`, as ActionRow's text does) could
 * be squeezed to nothing by a long reason, so beside one the reason stays under half the row.
 */
export const menuReason = "text-muted-foreground ml-auto pl-2 text-right text-xs [.flex-1~&]:max-w-[45%]"

/** On the row while it shows a reason: words stay whole (the list breaks anywhere), and its hint (a `…MenuShortcut`) gives way. */
export const menuReasonRow = "data-[reason]:[overflow-wrap:break-word] [&[data-reason]_[data-slot$=menu-shortcut]]:hidden"
