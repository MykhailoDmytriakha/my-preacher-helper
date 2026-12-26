/**
 * The grouped-form look, in one place.
 *
 * Every form that lives in a banded dialog (see `FormDialog`'s footer-shaped variant)
 * draws the same thing: labelled groups, one rounded card per group, hairline dividers
 * between its rows. These strings were copied into each form that wanted the look, which
 * is how the create and edit windows for a single sermon ended up different from each
 * other. A pure module, so Tailwind sees complete literals and nothing has to be built
 * at runtime.
 *
 * ON A PHONE THE CARD GOES. A field already has its own frame, and a card around it inside a window took a third of
 * the width and put 32px and a line between two fields: the window did not fit the screen (the owner, 2026-12-26).
 * The groups stay told apart by their titles. From `md` the card stands as before;
 * an unfolded phone (707px) is a phone too, and there the window did not fit either.
 */

/** One rounded card per group, hairline dividers between its rows. */
export const GROUP_CARD =
  'space-y-3 md:space-y-0 md:divide-y md:divide-gray-200 md:rounded-2xl md:border md:border-gray-200 md:bg-white md:dark:divide-gray-700 md:dark:border-gray-700 md:dark:bg-gray-800/60';

/** The small uppercase caption that names a group, above its card. */
export const GROUP_TITLE =
  'pb-2 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 md:px-1';

/** One field inside a card; the card's divider draws the line between rows. */
export const FIELD_ROW = 'md:p-4';

export const FIELD_LABEL = 'block text-sm font-medium text-gray-700 dark:text-gray-200';

export const FIELD_INPUT =
  'mt-1 block w-full rounded-xl border border-gray-300 bg-white p-3 text-gray-900 transition focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60 dark:border-gray-700 dark:bg-gray-700 dark:text-white';

/** The hint line under a group's card, in the caller's own words. */
export const GROUP_HINT = 'pt-2 text-xs text-gray-500 dark:text-gray-400 md:px-1';
