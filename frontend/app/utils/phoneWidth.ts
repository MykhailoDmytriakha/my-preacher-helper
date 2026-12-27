/**
 * HOW MUCH WIDTH A TEXT GIVES AWAY ON A PHONE (below `sm`, 640px). One rule, kept here for every private page and window.
 *
 * The owner, 2026-12-19, on a folded phone 368px wide: «очень узко получается»; 2026-12-20: fix the whole class.
 *
 *   ONE SIDE OF A TEXT GIVES AWAY AT MOST 32px OF EMPTINESS: the 16px margin and the 16px inside one frame.
 *   The lines of the frames come on top, a pixel or two each.
 *
 * 1. The margin comes from ONE place. A page stands in the shell's 16px (`PrivateChrome`) and adds none of its own:
 *    `PAGE_SIDE`. A view that paints its own background and keeps its own margin covers the shell's: `FULL_BLEED`.
 * 2. A card, or a window's body, gives its words 16px: `CARD_SIDE`.
 * 3. Frames inside a frame shrink, because each is told by its line and not by the emptiness around it. A board of them
 *    steps 8px into the margin (`BOARD_EDGE`), the frame that holds the others keeps 4px (`OUTER_FRAME_SIDE`), the one
 *    that holds the words keeps 8px (`INNER_FRAME_SIDE`).
 * 4. In a card that has words of its own, what stands deeper steps back out to the line of those words: a list of frames
 *    by `FRAMES_IN_CARD`, one tinted or framed box by `BOX_IN_CARD`.
 *
 * 5. A level under another (a sub-point) is told by its line: 12px of indent instead of 28 (`LEVEL_INDENT`).
 *
 * A negative margin needs room: it widens a block of automatic width (with `w-full` it only shifts), and an ancestor that
 * clips or scrolls cuts it off, so there it stands on the clipping box itself (`ScratchPanel`) or is not used.
 *
 * Nothing a person uses goes: lines, labels, buttons and their touch size stay. From `sm` the established spacing stands:
 * a key below is the Tailwind step that place keeps there, so a wide window does not move by a pixel. Only the sides are
 * here; a caller keeps its own `py-*`. `sideSpace` in `test-utils/phoneWidth.ts` counts the rule on a drawn screen.
 */
export const PAGE_SIDE = { 4: 'sm:px-4', 6: 'sm:px-6', 8: 'sm:px-8' } as const;
/** A page's content drawn by a full-screen layer, outside the shell: the layer gives the margin the shell would. */
export const OUTSIDE_SHELL = 'px-4 sm:px-0';
/** Its background reaches the window's edges at every width; from `sm` its words stay where the shell's margin puts them. */
export const FULL_BLEED = '-mx-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8';
/** A bar of a colour of its own in such a view: to the edges too, its words in line with a card's (`CARD_SIDE[6]`). */
export const BAR_IN_FULL_BLEED = 'px-4 sm:-mx-6 sm:px-12 lg:-mx-8 lg:px-14';
export const CARD_SIDE = { 5: 'px-4 sm:px-5', 6: 'px-4 sm:px-6', 7: 'px-4 sm:px-7' } as const;
export const BOARD_EDGE = '-mx-2 sm:mx-0';
export const OUTER_FRAME_SIDE = { 3: 'px-1 sm:px-3', 4: 'px-1 sm:px-4', 6: 'px-1 sm:px-6' } as const;
export const INNER_FRAME_SIDE = { 3: 'px-2 sm:px-3', 4: 'px-2 sm:px-4', 5: 'px-2 sm:px-5' } as const;
/**
 * Words that stand straight in an outer frame, beside the frames it holds: a section's name, its «add» button. A margin,
 * not a padding: a button has its own, and `sm:px-0` would take it away on a wide window.
 */
export const WORDS_IN_OUTER_FRAME = 'mx-2 sm:mx-0';
export const FRAMES_IN_CARD = '-mx-3 sm:mx-0';
export const BOX_IN_CARD = { 2: '-mx-2 px-2 sm:mx-0 sm:px-2', 3: '-mx-2 px-2 sm:mx-0 sm:px-3', 4: '-mx-2 px-2 sm:mx-0 sm:px-4' } as const;
/** A box in a card that holds boxes of its own: it steps further and keeps 12px, so 4px stay between its line and theirs. */
export const BOX_OF_BOXES = { 3: '-mx-3 px-3 sm:mx-0 sm:px-3', 4: '-mx-3 px-3 sm:mx-0 sm:px-4' } as const;
/** An inner frame with a 4px coloured stripe at its left: the 8px stand after the stripe. */
export const STRIPED_FRAME_SIDE = 'pl-3 pr-2 sm:px-4';
export const LEVEL_INDENT = 'ml-1 pl-2 sm:ml-3 sm:pl-4';
