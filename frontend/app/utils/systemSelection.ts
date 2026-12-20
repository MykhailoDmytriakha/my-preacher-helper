import { recordDiagnostic } from '@/utils/appDiagnostics';
import { isTypingIn } from '@/utils/typingTarget';

/**
 * THE SYSTEM'S SELECTION UNDER A FINGER OR A PENCIL. A finger's or a Pencil's hold on a verse is the app's: it chooses verses
 * and opens their menu. iPadOS starts its own long-press selection in the same moments; it asks only whether what the finger
 * touched at first can be selected, and the text must be (below). What it selects is taken off here, never in a field where
 * the person writes — a few milliseconds late, so a frame of it can be painted: where that would show, the system is given
 * nothing to show (`WORD_FOR_THE_SYSTEM` under the verse's menu, `UNSELECTABLE` on a button that is held). Three places call it: the
 * Bible's text (`VerseHoldSurface`), for a selection begun on the text; the verse's menu (`VerseMenu`), for one begun anywhere
 * while a finger's or a Pencil's menu is open; and a hold that put another screen under the finger (`useLongPress`
 * `changesScreen`: the place window opens a chapter the moment its square fills), for the rest of that touch.
 *
 * WHEN THE FINGER LIFTS, iPadOS selects again and presents its edit menu («Copy · Translate · Copy Link with Highlight…») for
 * that selection a moment later. Taken off at once, the selection leaves the menu standing with nothing under it, at the
 * top of the page over the app (the owner's iPad, 2026-12-18: «матовое стекло наверху… в районе часов»). Kept until the menu
 * comes, it paints the page blue for that moment: under a finger's menu it covers the menu's full-screen backdrop. So the
 * lift's selection is exchanged at once for an invisible point off the screen — nothing to paint, and the system shows no
 * menu beside it — and the point is let go a moment later, the system's menu going with it. Simulator (iPadOS 26.1), a
 * finger held on a verse: the menu stayed in 6 of 8 holds; with this rule in none of 42 holds, second holds and grip pulls,
 * eight of them with the Mac at a load of 28–67.
 * Taken off at the lift without the point, the menu stayed in 3 of 4; a selection collapsed instead, in 4 of 4; the point
 * used while the finger is still down, in 3 of 6 — a selection made under the finger is taken off at once.
 */
const EDITABLE = 'input, textarea, [contenteditable]:not([contenteditable="false"])';
/** Marks the invisible point that holds the lift's selection. */
const POINT = 'data-system-selection-point';
/**
 * How long the point keeps the lift's selection: past the moment the system shows its menu. Let go at once the menu stayed
 * in 3 of 4 holds, after 16 ms in none; the margin is for a slower device, and nothing shows while it lasts.
 */
export const LIFT_SELECTION_HOLD_MS = 300;

/** The node is in a field where the person writes: a selection there is theirs. */
export const inEditable = (node: Node | null): boolean => {
  const element = node instanceof Element ? node : node?.parentElement ?? null;
  return Boolean(element?.closest(EDITABLE)) || isTypingIn(element);
};

const inPoint = (node: Node | null): boolean => Boolean((node instanceof Element ? node : node?.parentElement)?.closest(`[${POINT}]`));

/**
 * A button that is held and whose label is never selected: iPadOS then starts no selection on it at all. Safari up to 27.2
 * hears only the prefixed property — Tailwind's `select-none` alone does nothing there, and the CSS build adds no prefixes.
 * Not for the Bible's text: WebKit paints no custom highlight on unselectable words (bug 278455), and the Pencil's lines are
 * highlights — they went out for as long as a finger held the verse.
 */
export const UNSELECTABLE = 'select-none [-webkit-user-select:none] [-webkit-touch-callout:none]';

/**
 * THE BIBLE'S TEXT IS NOT SELECTED BY THE SYSTEM on a touch screen and while verses are chosen — in every browser but Safari
 * (`font: -apple-system-body` is understood by WebKit on Apple's systems alone). WebKit paints no custom highlight on unselectable words (bug 278455), and
 * the Pencil's lines and the lights of the words taken are highlights: with a bare `select-none` they go out on the whole text
 * from Safari 27.3, the first to hear the plain property (WebKit 627.1.12: 813 pixels of a line without it, 0 with it). In
 * Safari the surface's guard alone keeps a finger's and a Pencil's selection off, as it did up to 27.2 (`VerseHoldSurface`); a
 * mouse and Select all reach the words there while verses are chosen, as they did. Chrome and Firefox keep the lines, and the class there also holds off what no
 * event on the text announces: Select all, a pull begun outside it, Chrome's search of a tapped word. Never a bare
 * `select-none` on the text or above it.
 */
export const TEXT_UNSELECTABLE = '[@supports_not_(font:-apple-system-body)]:select-none';
export const TEXT_UNSELECTABLE_BY_TOUCH = '[@media(hover:none)]:[@supports_not_(font:-apple-system-body)]:select-none';

/**
 * A WORD FOR THE SYSTEM TO SELECT, off the screen and invisible, inside an empty full-screen backdrop that opens under a
 * still-down finger. iPadOS's long press selects a word where the finger is; finding none in the backdrop, it selected from
 * the last words of the book up to the backdrop, and the whole page was blue for a frame before the selection was taken off
 * (the owner's iPad, 2026-12-20: choosing a verse blinks; simulator, iPadOS 26.1: 7 of 8 holds). With a word of its own in
 * the backdrop the system selects that one, and there is nothing on the screen to paint.
 */
export const WORD_FOR_THE_SYSTEM = 'pointer-events-none fixed -left-[50px] -top-[50px] h-px w-px overflow-hidden opacity-0 select-text [-webkit-user-select:text]';

/** Points whose time ran out while a selection the person made still reached them. */
const stayingPoints = new Set<HTMLElement>();

/**
 * Fingers and Pencils on the screen now, as the touch events count them, and whether the gesture's first contact has left
 * it since it pressed. A selection is the system's selection of a lift when no contact is down — however late a busy page
 * hears it: WebKit stamps `selectionchange` when its queued task runs, so no clock tells when the selection was made (live,
 * Mac under load, 18.12: a 250 ms window by event times left the menu in 3 of 8 holds) — or when the first contact has
 * lifted, another still resting on the glass (Codex review, 18.12). A second finger's tap while the first still holds is no
 * lift of the hold (Codex review, round 3). A selection made under a held finger goes at once.
 */
let contactsDown = 0;
let firstLifted = false;
let watching = false;

/**
 * Starts hearing the contacts, once per page, before any hold: a hold's first touch has to be counted. Heard on `window` in
 * capture, before any element can stop them; a Pencil's touch cancelled by the text still counts. The first contact is the
 * pointer the browser calls primary; a browser's own `pointercancel` is no lift — the finger may still be down.
 */
export function watchLifts(): void {
  if (watching || typeof window === 'undefined') return;
  watching = true;
  const listen = { capture: true, passive: true } as const;
  // A touch event always carries its list in a browser; a synthetic one without it says nothing about the count.
  const count = (event: TouchEvent) => { if (event.touches) contactsDown = event.touches.length; };
  window.addEventListener('touchstart', count, listen);
  window.addEventListener('touchend', count, listen);
  window.addEventListener('touchcancel', count, listen);
  window.addEventListener('pointerdown', (event) => { if (event.isPrimary !== false) firstLifted = false; }, listen);
  window.addEventListener('pointerup', (event) => {
    if (event.pointerType !== 'mouse' && event.isPrimary !== false) firstLifted = true;
  }, listen);
  // A point the person's own selection still reached when its time ran out goes once nothing reaches it.
  document.addEventListener('selectionchange', () => {
    const now = window.getSelection();
    for (const point of stayingPoints) {
      if (now && (point.contains(now.anchorNode) || point.contains(now.focusNode))) continue;
      point.remove();
      stayingPoints.delete(point);
    }
  }, listen);
}

/** Holds the lift's selection on an invisible point off the screen and lets it go after `LIFT_SELECTION_HOLD_MS`. */
function letGoAfterTheSystemMenu(selection: Selection): void {
  const point = document.createElement('span');
  point.setAttribute(POINT, '');
  point.setAttribute('aria-hidden', 'true');
  point.textContent = '\u200b';
  point.style.cssText = 'position:fixed;left:-50px;top:-50px;width:1px;height:1px;overflow:hidden;opacity:0;'
    + 'pointer-events:none;-webkit-user-select:text;user-select:text';
  document.body.appendChild(point);
  selection.selectAllChildren(point);
  recordDiagnostic('verse-pick', { source: 'touch', result: 'selection-let-go-at-lift' });
  window.setTimeout(() => {
    // Only while the selection is still this point's alone: one the person made since — in a field, with a mouse, or
    // stretched from the point with the keyboard — stays, and so does the point under a selection that reaches it.
    const now = window.getSelection();
    const onPoint = (node: Node | null) => Boolean(node && point.contains(node));
    if (now && onPoint(now.anchorNode) && onPoint(now.focusNode)) now.removeAllRanges();
    if (now && (onPoint(now.anchorNode) || onPoint(now.focusNode))) stayingPoints.add(point);
    else point.remove();
  }, LIFT_SELECTION_HOLD_MS);
}

/**
 * Takes the page's selection off when it covers text outside a field; `within` keeps the rule to the part of the page whose
 * selection it is. Says whether it took one off. The system's selection of a lift goes by the invisible point; one made
 * while the finger is still down goes at once. A keyboard's selection after a finger's lift, with no press since, also goes
 * by the point: gone 300 ms later instead of at once, the same to the person.
 */
export function dropSystemSelection(within?: Node): boolean {
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return false;
  const anchor = selection.anchorNode;
  if (!anchor || inPoint(anchor) || inEditable(anchor) || (within && !within.contains(anchor))) return false;
  if (watching && (contactsDown === 0 || firstLifted)) letGoAfterTheSystemMenu(selection);
  else selection.removeAllRanges();
  return true;
}
