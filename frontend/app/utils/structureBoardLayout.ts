/**
 * Keep enough room for a thought after nested section/point padding and its action rail.
 * At tablet width a viewport breakpoint can leave only 60px of text. The container chooses
 * how many 23rem tracks fit; min(100%, ...) lets one track fit a narrow phone as well.
 * auto-fit collapses unused tracks when only two or three board sections are visible.
 */
export const structureThoughtGridClass = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,23rem),1fr))]';

/** Outline points use the same container fit, with room for their shorter text and controls. */
export const outlinePointGridClass = 'grid grid-cols-[repeat(auto-fit,minmax(min(100%,16rem),1fr))]';

/**
 * The board keeps one focus column or the person's explicit vertical arrangement.
 *
 * A NARROW WINDOW HAS ONE ARRANGEMENT: THE SECTIONS STAND ONE UNDER ANOTHER (the owner, 2026-12-15, from his iPad held
 * upright). Three 23rem sections and two 1rem gaps need 1136px. Below that the tracks stood two in a row and the
 * conclusion fell under them, a whole section away from its place. From `xl` (1280px) the three fit, with room for a
 * classic scrollbar, so only there do the tracks and the choice between the two arrangements exist. The choice a
 * person kept is not touched: an iPad turned on its side shows it again. Width decides, not the device: half of a
 * split screen is narrow too.
 */
export const boardLayoutClass = (visibleCount: number, isVertical: boolean): string => {
  if (visibleCount <= 1) return 'flex flex-col';
  if (isVertical) return 'flex flex-col gap-6';
  return 'flex flex-col gap-6 xl:grid xl:grid-cols-[repeat(auto-fit,minmax(min(100%,23rem),1fr))] xl:gap-x-4';
};

/** Both a pair and all three sections may be stacked; focus has no layout toggle. */
export const showLayoutToggle = (visibleCount: number): boolean => visibleCount >= 2;
/** The toggle stands only where both arrangements exist — the same width the tracks of `boardLayoutClass` start at. */
export const layoutToggleClass = 'hidden xl:inline-flex';
export const layoutToggleDividerClass = 'hidden xl:block';

/** Nested board surfaces leave readable text on phones and keep the established wide spacing. */
export const structureBodyPaddingClass = 'p-2 sm:p-4';
export const structureThoughtPaddingClass = 'p-2 sm:p-5';
export const structureSubPointInsetClass = 'ml-0 px-0 sm:ml-3 sm:px-3';
