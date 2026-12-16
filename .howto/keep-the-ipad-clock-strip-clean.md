when: status bar iPad · clock strip · page shows through the status bar · blur at the top edge · matte smear · glow at the top of the screen · Liquid Glass · scroll edge effect · backdrop-blur header · installed app top bar · iOS 26 status bar colour · fixedContainerEdges · матовость сверху · размытие под часами · полоска с часами · просвечивает страница · пятно у часов · строка состояния

# Keep the iPad's clock strip clean

In the app installed on an iPad, the strip with the clock stands over the page. iPadOS 26 and later paint it from the page: WebKit looks a few pixels below the top edge for a fixed or sticky bar at least 0.9 of the window wide and takes its background colour. A see-through bar, or one with `backdrop-filter`, gives it nothing to take, and the page scrolled under the strip shows through it as a blurred smear.

## How

- A bar that stands at the top edge (`sticky top-0` / `fixed top-0`) has a solid background in both themes and no `backdrop-blur`: `DashboardNav`, the preaching timer's bar (`PlanPreachingView`), the phone bar of the analysis (`AnalysisPhone`). `DashboardNav.activeState.test.tsx` keeps the first one solid.
- The landing page's glass header turns solid only in the installed app: `[@media(display-mode:standalone)]:…`.
- Windows with a blurred backdrop (`fixed inset-0 bg-black/50 backdrop-blur-sm`) are not bars; while one is open the strip may still look blurred.
- `theme-color` and `statusBarStyle` do not change this.

## Check

Safari in the iPad simulator obeys the same rule and shows it in its own toolbar: a local page with the bar, scrolled, `xcrun simctl openurl booted …`, `xcrun simctl io booted screenshot`. A solid bar lends the toolbar its colour; a blurred one does not. A bare `WKWebView` app does not show the effect (with `obscuredContentInsets` neither), and the simulator does not open a web clip by address, so the installed app itself is checked on the owner's iPad.

## Why

- 2026-12-15, the owner's iPad (27.2): the orange series chip of a sermon glowed through the strip by the clock. The bar was `bg-gray-950/95 backdrop-blur`. Source read: WebKit `LocalFrameView::fixedContainerEdges`. With the solid bar the strip is clean in the installed app: the owner checked version 9a29afb.

See also: `.howto/debug-on-ipad.md` · `.howto/lend-the-phone-header.md`
