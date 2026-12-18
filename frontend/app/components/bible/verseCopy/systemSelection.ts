/**
 * THE SYSTEM'S SELECTION UNDER A FINGER OR A PENCIL. A finger's or a Pencil's hold on a verse is the app's: it chooses verses
 * and opens their menu. iPadOS starts its own long-press selection in the same moments and does not ask `user-select`
 * whether it may. What it selects is taken off here, never in a field where the person writes. Two places call it: the text
 * (`VerseHoldSurface`), for a selection begun on the text, and the verse's menu (`VerseMenu`), for one begun anywhere while
 * a finger's or a Pencil's menu is open.
 */
const EDITABLE = 'input, textarea, [contenteditable="true"]';

/** The node is in a field where the person writes: a selection there is theirs. */
export const inEditable = (node: Node | null): boolean => (node instanceof Element
  ? Boolean(node.closest(EDITABLE))
  : Boolean(node?.parentElement?.closest(EDITABLE)));

/**
 * Takes the page's selection off when it covers text outside a field; `within` keeps the rule to the part of the page whose
 * selection it is. Says whether it took one off.
 */
export function dropSystemSelection(within?: Node): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
  const anchor = selection.anchorNode;
  if (!anchor || inEditable(anchor) || (within && !within.contains(anchor))) return false;
  selection.removeAllRanges();
  return true;
}
