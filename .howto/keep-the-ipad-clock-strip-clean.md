when: status bar iPad · clock strip · page shows through the status bar · blur at the top edge · matte smear · glow at the top of the screen · Liquid Glass · scroll edge effect · backdrop-blur header · installed app top bar · iOS 26 status bar colour · fixedContainerEdges · матовость сверху · размытие под часами · полоска с часами · просвечивает страница · пятно у часов · строка состояния

# Keep the iPad's clock strip clean

In the app installed on an iPad, the strip with the clock stands over the page. iPadOS 26 and later paint it from the page: WebKit looks 4 px below the middle of the top edge for a fixed or sticky bar at least 0.9 of the window wide and more than 10 px tall, and takes its background colour. A see-through bar, or one with `backdrop-filter`, gives it nothing to take, and the page scrolled under the strip shows through it as a blurred smear.

**On an iPad the choice is made once.** After the first tap or scroll on a loaded page WebKit samples no more; it keeps the colour it has for as long as the very element it came from stays on the page and is visible (`Page::updateFixedContainerEdges`, `canSampleTopFixedContainerEdge`; WebKit bug 305546, open). The app changes screens without loading a page, so a screen that swaps one bar for another loses the colour though its own bar is solid.

## How

- The colour comes from `components/navigation/ClockStrip.tsx`: one element in the root layout (`app/layout.tsx`) that no screen takes away, above the bars, present only in the installed app. It draws nothing: a transparent mask hides it from the eye and not from WebKit, which looks at the element under the point and at its background colour. `opacity` below 0.1, `visibility: hidden`, `display: none` or a `clip-path` over the point would hide it from WebKit too. Do not unmount it, give it a `key`, or move it under a layout that changes.
- Every bar that stands at the top edge has the same solid surface, `TOP_BAR_SURFACE` (`utils/themeColors.ts`), no gradient and no `backdrop-blur`: the app's bar, the preaching bar and the timer in it. Another colour would stand under the strip with a step. `ClockStrip.test.tsx` holds both rules.
- The landing page's glass header turns solid only in the installed app: `[@media(display-mode:standalone)]:…`. The phone bar of the analysis (`AnalysisPhone`) is solid.
- `theme-color` and `statusBarStyle` do not change this.
- Known limit: the theme switched by hand after the page was touched leaves the strip in the old theme's colour until the app is opened again.

## Check

Safari in the iPad simulator obeys the same rule and shows it in its own toolbar (`xcrun simctl io <device> screenshot`). Two things decide whether the check means anything: the bar must be swapped after a REAL touch (a WebDriver pointer action; `element.click()` from a script is not an interaction, and the smear does not appear), and the page must be scrolled so that something stands under the strip. The touch lands off by the page's scroll, so touch at scroll 0. The strip is off in a browser tab: switch it on with `style.display = 'block'` right after the load. A bare `WKWebView` app does not show the effect, and the simulator does not open a web clip by address, so the installed app itself is checked on the owner's iPad.

## Why

- 2026-12-15, the owner's iPad (27.2): the orange series chip of a sermon glowed through the strip by the clock. The bar was `bg-gray-950/95 backdrop-blur`. Source read: WebKit `LocalFrameView::fixedContainerEdges`. With the solid bar the strip is clean in the installed app: the owner checked version 9a29afb.
- 2026-12-15, an hour later: «когда нажимаешь проповедовать, то появляется вот эта матовость». The preaching bar was solid, and a page opened at its address was clean; the press took the app's bar away after a touch. Reproduced in the simulator on the real app, then clean with `ClockStrip`.

See also: `.howto/debug-on-ipad.md` · `.howto/lend-the-phone-header.md`
