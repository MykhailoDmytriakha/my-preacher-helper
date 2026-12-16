import { TOP_BAR_SURFACE } from '@/utils/themeColors';

/**
 * THE ELEMENT THE IPAD'S CLOCK STRIP KEEPS ITS COLOUR BY.
 *
 * In the installed app iPadOS 26 and later paint the strip with the clock from the fixed or sticky bar under it. On an iPad
 * the choice is made while the page is untouched: after the first tap or scroll WebKit only keeps the colour it has, for
 * as long as the very element it came from is on the page (`Page::updateFixedContainerEdges`, WebKit bug 305546). Pressing
 * «Preach» takes the app's bar away and puts the timer's in its place, and the page began to smear through the strip
 * (the owner's iPad, 2026-12-15).
 *
 * So the colour comes from an element of its own that no screen takes away: it lives in the root layout, above the bars.
 * IT DRAWS NOTHING. WebKit asks which element lies 4 px below the top edge and what its background colour is; a mask changes
 * neither. Drawn, even a thin line of it showed over the offline banner, dimmed windows and a page swiped back (Codex review).
 */
export default function ClockStrip() {
  return (
    <div
      aria-hidden="true"
      data-clock-strip=""
      className={`pointer-events-none fixed inset-x-0 top-0 z-[61] hidden h-3 [mask-image:linear-gradient(transparent,transparent)] [@media(display-mode:standalone)]:block ${TOP_BAR_SURFACE}`}
    />
  );
}
