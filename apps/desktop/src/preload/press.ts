// Which events in a module's page count as the user's press (see module.ts).
// Only real ones: a script cannot make an event trusted. A held key is one press, not one per auto-repeat,
// and a modifier alone (the Ctrl of Ctrl+C) is no press at all.
const MODIFIERS = new Set(["Alt", "AltGraph", "CapsLock", "Control", "Fn", "FnLock", "Hyper", "Meta", "NumLock", "OS", "ScrollLock", "Shift", "Super", "Symbol", "SymbolLock"]);

export function countsAsPress(event: Event): boolean {
  if (!event.isTrusted) return false;
  if (event.type !== "keydown") return true;
  const key = event as KeyboardEvent;
  return !key.repeat && !MODIFIERS.has(key.key);
}

/**
 * Whether a press (countsAsPress) sends the link it opens the other way than the setting says (main/module-links.ts):
 * Shift with the main mouse button, a tap or Enter. Any other press with Shift (Shift+A, Shift+Tab, a right-click)
 * still counts, and its link goes where the setting says. Read from the real event in this isolated world, where
 * nothing the page changes (prototypes, its own events) reaches.
 */
export function opensOtherWay(event: Event): boolean {
  if (!countsAsPress(event) || (event as PointerEvent | KeyboardEvent).shiftKey !== true) return false;
  if (event.type === "keydown") return (event as KeyboardEvent).key === "Enter";
  const pointer = event as PointerEvent;
  return event.type === "pointerdown" && pointer.button === 0 && pointer.isPrimary;
}
