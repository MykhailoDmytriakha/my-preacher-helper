'use client';

import { BookOpenIcon, ChatBubbleLeftEllipsisIcon } from '@heroicons/react/24/solid';
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import "@locales/i18n";

import FeedbackModal from "@/components/navigation/FeedbackModal";
import LanguageSwitcher from "@/components/navigation/LanguageSwitcher";
import MobileMenu from "@/components/navigation/MobileMenu";
import { primaryNavItems, isNavItemActive } from "@/components/navigation/navConfig";
import UserProfileDropdown from "@/components/navigation/UserProfileDropdown";
import {
  UsageGraceController,
  UsageGraceIndicator,
  type UsageGraceViewModel,
} from '@/components/usage/UsageGraceIndicator';
import { useAuth } from "@/hooks/useAuth";
import { useFeedback } from "@/hooks/useFeedback";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { sermonIsMissing, useSermonRead } from '@/hooks/useSermonRead';
import { useShellPathname } from "@/hooks/useShellPathname";
import { recordDiagnostic } from "@/utils/appDiagnostics";
import { debugLog } from "@/utils/debugMode";
import { usePageShared } from "@/utils/pageWidth";
import { reloadPage } from "@/utils/reloadPage";
import { getNavItemTheme, TOP_BAR_SURFACE } from "@/utils/themeColors";
import { openSermonMode } from "@/utils/urlUtils";
import { isConductRoute } from '@/utils/usageGrace';
import { useTranslation } from "@locales/useTranslation";

import { AppUpdateButton } from "./AppUpdateButton";
import ModeToggle, { type SermonMode } from "./ModeToggle";
import { OfflineIndicator } from "./OfflineIndicator";
import { PhoneReloadButton, PhoneUpdateButton, usePhoneUpdate } from './PhoneUpdateButton';
import { PHONE_ROW_PADDING, PublishedRow, type PhoneRow } from './PublishedRow';
import { usePublishedShellHeader, useShellHeaderCollapse } from './shellHeader';
import { useKeyboardStays } from './useKeyboardStays';

/** The gap a word leaves behind on the bar when it is dropped. */
const BAR_GAP = 8;

/**
 * ONE ROW UNDER `lg`, whatever stands on it: the sides are equal while there is room, so the middle keeps to the window's centre;
 * where there is none, the side with more buttons takes what it needs and the middle gets the rest.
 */
const TITLE_ROW = 'grid grid-cols-[minmax(min-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center gap-2';
/** The same row with the sermon's modes in the middle: one switcher for both bars, so the row is the bar itself. */
const MODES_ROW = 'max-lg:grid max-lg:grid-cols-[minmax(min-content,1fr)_minmax(0,20rem)_minmax(max-content,1fr)] max-lg:items-center max-lg:gap-2 max-lg:py-3';

const PHONE_MENU_SIZE: Record<PhoneRow, string> = { own: 'h-12 w-12', open: 'h-12 w-12', folded: 'h-9 w-9' };

/**
 * The room a state must have TO SPARE before the bar settles into it. It exists only to
 * absorb layout rounding — hiding a word does not always hand the zone back exactly the
 * width that word measured — so it is two pixels, not eight: a generous margin here costs a
 * whole rung. Measured live at 1280px with Russian labels, the labelled list fits with six
 * pixels left, and an eight-pixel margin threw the labels away for nothing.
 */
const FIT_SLACK = 2;

/** What the bar shows: one rung of the ladder below. */
interface BarRung { compact: boolean; tight: boolean; wordmark: boolean; feedbackLabel: boolean }
const EVERY_WORD: BarRung = { compact: false, tight: false, wordmark: true, feedbackLabel: true };
const NO_APP_NAME: BarRung = { compact: false, tight: false, wordmark: false, feedbackLabel: true };
const SECTION_NAMES_ONLY: BarRung = { compact: false, tight: false, wordmark: false, feedbackLabel: false };
const SQUEEZED_ROW: BarRung = { compact: false, tight: true, wordmark: false, feedbackLabel: false };
const ICONS: BarRung = { compact: true, tight: false, wordmark: true, feedbackLabel: true };
const ICONS_NO_APP_NAME: BarRung = { compact: true, tight: false, wordmark: false, feedbackLabel: true };
const ICONS_ONLY: BarRung = { compact: true, tight: false, wordmark: false, feedbackLabel: false };

/**
 * Passes in a row that each gave a different answer from the pass before. A ladder that is right
 * changes its mind at most three times (the widest state, the squeezed row tried, icons) and then
 * repeats itself; more than this many means its answer depends on its own last answer, and it
 * will never stop.
 */
const MAX_RESTLESS_PASSES = 6;

const parseSermonMode = (value: string | null | undefined): SermonMode | null => {
  if (value === 'prep' || value === 'classic' || value === 'raw') return value;
  return null;
};

const getSermonIdFromPathname = (pathname: string | null | undefined) => {
  const match = pathname?.match(/^\/sermons\/([^/]+)$/);
  return match?.[1] ?? null;
};

/**
 * `pageControls` — a place at the top of the page. While the page shares the window with the Bible beside it, the switcher of the
 * sermon's modes stands there and not on the bar, which is over both halves (the owner, 2026-12-27).
 */
export default function DashboardNav({ syncNotices, pageControls = null }: { syncNotices?: ReactNode; pageControls?: HTMLElement | null } = {}) {
  const { t } = useTranslation();
  const { user, handleLogout } = useAuth();
  const {
    showFeedbackModal,
    handleFeedbackClick,
    closeFeedbackModal,
    handleSubmitFeedback
  } = useFeedback();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const phoneUpdate = usePhoneUpdate(mobileMenuOpen);
  const header = usePublishedShellHeader();
  // An iPad's narrow window: beside the reload button the middle has no room, so «Feedback» goes into the menu, as it does under a page's own header.
  // The query answers for the page; the bar has the whole window, and a window shared with the Bible is wide enough.
  const wideRow = useMediaQuery('(min-width: 480px)');
  const pageShared = usePageShared();
  const roomForFeedback = wideRow || pageShared || !phoneUpdate.rowButton;
  const hasHeader = header !== null;
  const { rowRef: phoneRowRef, collapsed: headerCollapsed, expand: expandHeader } = useShellHeaderCollapse(hasHeader);
  const phoneRow: PhoneRow = !header ? 'own' : headerCollapsed ? 'folded' : 'open';
  const pathname = useShellPathname();
  // Any sermon-related page: there the sections are icons by the page's own rule.
  const isSermonRelated = /^\/sermons\//.test(pathname || "") || pathname === '/structure';
  const searchParams = useSearchParams();
  const navItems = useMemo(() => (
    primaryNavItems
      .map((item) => ({
        ...item,
        label: t(item.labelKey, { defaultValue: item.defaultLabel })
      }))
  ), [t]);
  const workspaceNavItems = navItems.filter((item) => item.key !== 'settings');

  /**
   * THE BAR MEASURES ITSELF INSTEAD OF GUESSING AT A BREAKPOINT.
   *
   * The labels used to appear at `xl` and the list was clipped by `overflow-hidden`, so on
   * every width where the labelled list was wider than the space left over — a long locale,
   * a wide language switcher, one more section — the LAST item (the calendar) was simply cut
   * off the right edge. Cut off, not hidden: no menu held it, and on a desktop there is no
   * hamburger, so the section was unreachable and nothing on screen said so.
   *
   * A breakpoint cannot know this, because what is scarce is not the WINDOW but the space
   * left after the logo and the right-hand controls, and the labels are as long as the
   * translation makes them. So the list reports the width it needs (`scrollWidth` counts the
   * overflow it cannot show), the zone reports the width it has, and the labels drop when
   * they do not fit. The needed width is remembered from the labelled render: dropping the
   * labels shrinks the list, and re-measuring it then would flip the decision back and
   * forth for ever.
   */
  const navZoneRef = useRef<HTMLDivElement | null>(null);
  const navListRef = useRef<HTMLUListElement | null>(null);
  const wordmarkRef = useRef<HTMLSpanElement | null>(null);
  const feedbackLabelRef = useRef<HTMLSpanElement | null>(null);
  const labelledWidthRef = useRef<number | null>(null);
  const wordmarkWidthRef = useRef(0);
  const feedbackLabelWidthRef = useRef(0);
  const [navCompact, setNavCompact] = useState(false);
  const [navTight, setNavTight] = useState(false);
  const [showWordmark, setShowWordmark] = useState(true);
  const [showFeedbackLabel, setShowFeedbackLabel] = useState(true);
  /**
   * Icons alone, no labels: either because a sermon page needs its width for the mode
   * toggle, or because the measurement below says the labels do not fit.
   */
  const iconOnlyNav = isSermonRelated || navCompact;
  /**
   * What the bar shows, AS COMMITTED — written by a layout effect below, never during render.
   * Only a list that is actually showing labels can report their width, and a render that was
   * put aside (a transition that suspended) is not on screen: the observer must not read "names
   * shown" from it while the icons are what it measures.
   */
  const navLabelsShownRef = useRef(true);
  const navTightShownRef = useRef(false);
  const wordmarkShownRef = useRef(true);
  const feedbackLabelShownRef = useRef(true);
  /** The width the labelled list needs once the row is squeezed; taken from a tight render. */
  const tightWidthRef = useRef<number | null>(null);
  /** The width the icon row needs; taken from a render that shows it. */
  const iconsWidthRef = useRef<number | null>(null);
  /** The answer of the pass before, and how many passes in a row have each given a different one. */
  const lastRungRef = useRef<BarRung | null>(null);
  const restlessPassesRef = useRef(0);
  /**
   * The ladder is stopped for never settling: the zone's width while the icon row it was stopped
   * on is shown (`'unmeasured'` until that row is laid out); `null` while the ladder is trusted.
   */
  const stoppedAtRef = useRef<number | 'unmeasured' | null>(null);

  const measureNavFit = useCallback(() => {
    const zone = navZoneRef.current;
    const list = navListRef.current;
    if (!zone || !list) return;
    if (navLabelsShownRef.current) {
      // Two widths for the same labels: the roomy row and the squeezed one. Each is taken only
      // from a render that is actually in that state, and both are remembered — so the ladder
      // below stays a pure function of the window and cannot flip between two rungs for ever.
      if (navTightShownRef.current) tightWidthRef.current = list.scrollWidth;
      else labelledWidthRef.current = list.scrollWidth;
    } else {
      iconsWidthRef.current = list.scrollWidth;
    }
    // Plus the gap each one leaves behind when it goes.
    if (wordmarkShownRef.current && wordmarkRef.current) {
      wordmarkWidthRef.current = wordmarkRef.current.offsetWidth + BAR_GAP;
    }
    if (feedbackLabelShownRef.current && feedbackLabelRef.current) {
      feedbackLabelWidthRef.current = feedbackLabelRef.current.offsetWidth + BAR_GAP;
    }
    const needed = labelledWidthRef.current;
    const available = zone.clientWidth;
    // Zero means "not laid out yet" (a test renderer, a hidden tab): keep the labels.
    if (!available || !needed) return;
    // Stopped (see the bound below): nothing the bar shows changes, so its zone changes width only
    // when something outside the ladder does — the window, an indicator coming or going. Then it is trusted again.
    if (stoppedAtRef.current !== null) {
      if (stoppedAtRef.current === 'unmeasured') stoppedAtRef.current = available;
      if (stoppedAtRef.current === available) return;
      stoppedAtRef.current = null;
      restlessPassesRef.current = 0;
      lastRungRef.current = null;
    }

    /*
      WHAT GIVES WAY FIRST IS A DECISION, NOT AN ACCIDENT.
      Two words on the bar are worth less than the section names, and they go in this order:
      the app's own name (its square icon still says what the app is, and the person reading
      it is already inside the app), then the word on the feedback button (the speech bubble
      is unmistakable). Only when neither is enough do the sections collapse into icons — and
      then the words come back, each while the icon row leaves room for it: at 1024px with an
      iPad's reload button on the bar it does not, and the calendar's icon went out of sight.

      `base` is the width the list would have if EVERY word were on the bar, so the ladder is
      a pure function of the window and cannot oscillate: giving a word back never changes
      the rung the next measurement lands on.
    */
    const wordmark = wordmarkWidthRef.current;
    const feedbackLabel = feedbackLabelWidthRef.current;
    const base =
      available -
      (wordmarkShownRef.current ? 0 : wordmark) -
      (feedbackLabelShownRef.current ? 0 : feedbackLabel);
    // A rung is only taken when it fits with a little room to spare, so the bar cannot sit
    // exactly on a boundary and flip back and forth for ever.
    const fits = (room: number) => needed + FIT_SLACK <= room;

    const bare = base + wordmark + feedbackLabel;
    /*
      THE ROW GIVES WAY BEFORE THE WORDS DO.
      One rung before the names disappear: the same labels with less air around them. On a
      tablet held sideways this is the whole difference between seven words and seven icons —
      measured, the squeeze is worth about fifty pixels, and about forty is what was missing.
      Until a tight render has been measured its width is unknown, so that rung is TRIED: the
      next pass measures it and either keeps it or falls through to icons, once and for good.
    */
    const tight = tightWidthRef.current;
    const tightFits = tight === null || tight + FIT_SLACK <= bare;

    // Not known before the icon row has been on screen: it is tried with both words, and the next pass measures it.
    const icons = iconsWidthRef.current;
    const iconsFit = (room: number) => icons === null || icons + FIT_SLACK <= room;

    let rung = ICONS_ONLY;
    if (fits(base)) rung = EVERY_WORD;
    else if (fits(base + wordmark)) rung = NO_APP_NAME;
    else if (fits(bare)) rung = SECTION_NAMES_ONLY;
    else if (tightFits) rung = SQUEEZED_ROW;
    else if (iconsFit(base)) rung = ICONS;
    else if (iconsFit(base + wordmark)) rung = ICONS_NO_APP_NAME;

    /*
      THE BAR MAY BE WRONG ABOUT ITS WIDTH; IT MAY NOT TAKE THE APP DOWN.
      Everything above converges only while hiding a word hands the zone exactly the width that
      word measured. Twice already the bar has spun instead (an effect keyed on a fresh array; a
      name counted on a page that does not draw it), and both times the price was the whole app.
      So the ladder is also bounded: when pass after pass keeps giving a different answer, it
      settles on icons — every section stays one press away — and stays there until its zone
      changes width or the remembered widths are thrown away. The report keeps a line about it.

      Counted against the answer of the pass before, not against what is on screen: the observer
      may ask for the same rung several times before React draws it, and that is not a loop.
      A loop that goes through the observer, one step a frame, is not counted here — it cannot
      end in "Maximum update depth exceeded", which is what this bound is for.
    */
    restlessPassesRef.current = lastRungRef.current !== null && lastRungRef.current !== rung ? restlessPassesRef.current + 1 : 0;
    lastRungRef.current = rung;
    if (restlessPassesRef.current > MAX_RESTLESS_PASSES) {
      rung = ICONS_ONLY;
      stoppedAtRef.current = 'unmeasured';
      recordDiagnostic('bar-fit', { result: 'gave-up', route: window.location.pathname });
    }
    setNavCompact(rung.compact);
    setNavTight(rung.tight);
    setShowWordmark(rung.wordmark);
    setShowFeedbackLabel(rung.feedbackLabel);
  }, []);

  /**
   * Forget every remembered width and go back to the widest state, so the next measuring
   * pass can take a fresh one. Needed whenever the labels themselves change size: a new
   * locale, and — the case that is easy to miss — web fonts finishing their swap. A cached
   * number taken in the fallback font is too small, and nothing else would ever re-take it.
   */
  const resetNavFit = useCallback(() => {
    labelledWidthRef.current = null;
    tightWidthRef.current = null;
    iconsWidthRef.current = null;
    wordmarkWidthRef.current = 0;
    feedbackLabelWidthRef.current = 0;
    restlessPassesRef.current = 0;
    lastRungRef.current = null;
    stoppedAtRef.current = null;
    setNavCompact(false);
    setNavTight(false);
    setShowWordmark(true);
    setShowFeedbackLabel(true);
  }, []);

  /**
   * A new locale means new label widths, so the remembered number is thrown away.
   *
   * Keyed on the LABELS THEMSELVES, never on the `navItems` array: that array is rebuilt on
   * every render (it is memoised on `t`, and i18next hands out a fresh `t` each pass), so an
   * effect keyed on its identity re-ran, reset the state, re-rendered, and ran again —
   * "Maximum update depth exceeded" on the very first paint.
   */
  const navSignature = useMemo(() => navItems.map((item) => item.label).join('|'), [navItems]);

  // What is on screen after this commit. First of the bar's layout effects on purpose: the ones below read it.
  useLayoutEffect(() => {
    navLabelsShownRef.current = !iconOnlyNav;
    navTightShownRef.current = navTight;
    wordmarkShownRef.current = showWordmark;
    feedbackLabelShownRef.current = showFeedbackLabel;
  });

  /**
   * THE SAME WHEN THE BAR CHANGES ITS KIND — onto a sermon page or off it
   * (BUG-20261208-structure-page-crashes-in-installed-ipad-app).
   *
   * A sermon page leaves the ladder nothing to decide: the sections are icons by the page's own
   * rule, and the logo, with the app's name, is not drawn at all. The ladder used to run there
   * anyway, on the widths remembered from the page before, and counted a name that was not on
   * the bar: with the name "shown" it saw that much more room than with it "hidden", so one pass
   * took the words away and the next gave them back — for ever, inside a layout effect, which
   * React ends with "Maximum update depth exceeded". The bar sits above every page's own error
   * screen, so the whole app went down. It took a width where the squeezed row falls into that
   * gap: 1200px with one more button on the bar — the owner's tablet with the app installed.
   *
   * With the widths forgotten the ladder is idle on a sermon page (an icon row never reports
   * what the names need), the icon bar keeps its own spacing and its word on the feedback
   * button, and the labelled bar is measured afresh on the way back. This effect stands before
   * the measuring one on purpose: in the commit that changes the kind it runs first.
   */
  useLayoutEffect(() => {
    resetNavFit();
  }, [navSignature, isSermonRelated, resetNavFit]);

  /**
   * MEASURED AFTER EVERY RENDER, deliberately without a dependency list.
   *
   * The decision is a pure function of widths that do not depend on the decision itself
   * (`base` normalises away whatever is currently hidden), so re-running it converges: the
   * second pass computes the same answer, `setState` sees identical values and React stops.
   * Guarding it with dependencies is what broke it — after the reset above the bar rendered
   * its labels again and nothing re-measured them, so a language change from the compact
   * state could leave a labelled list wider than its own zone.
   */
  useLayoutEffect(() => {
    measureNavFit();
  });

  // Conduct can replace this node without remounting DashboardNav itself.
  const observeNavZone = useCallback((zone: HTMLDivElement | null) => {
    navZoneRef.current = zone;
    if (!zone || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureNavFit);
    observer.observe(zone);
    return () => {
      observer.disconnect();
      navZoneRef.current = null;
    };
  }, [measureNavFit]);

  /**
   * Web fonts land after the first measurement and make every label wider. Nothing else
   * notices: the zone keeps its width, so the observer stays silent and the remembered
   * number stays too small.
   */
  useEffect(() => {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (!fonts?.ready) return;
    let cancelled = false;
    const refitForFonts = () => {
      if (cancelled) return;
      resetNavFit();
      // A reset of the full row doesn't cause a render. Other layouts first
      // need to render the widest row so its new widths can be measured.
      if (navLabelsShownRef.current && !navTightShownRef.current && wordmarkShownRef.current && feedbackLabelShownRef.current) {
        measureNavFit();
      }
    };
    fonts.addEventListener?.('loadingdone', refitForFonts);
    fonts.ready.then(refitForFonts).catch(() => { });
    return () => {
      cancelled = true;
      fonts.removeEventListener?.('loadingdone', refitForFonts);
    };
  }, [measureNavFit, resetNavFit]);

  const settingsNavItem = navItems.find((item) => item.key === 'settings');
  const SettingsIcon = settingsNavItem?.icon;
  const currentNavItem = navItems.find((item) => isNavItemActive(pathname, item.matchers));
  const settingsActive = settingsNavItem ? isNavItemActive(pathname, settingsNavItem.matchers) : false;

  // Function to close mobile menu when path changes
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

  // Mode toggle visibility and handlers (sermon detail only)
  const isSermonRoot = /^\/sermons\/[^/]+$/.test(pathname || "");
  const sermonIdForMode = getSermonIdFromPathname(pathname);
  const feedbackLabelText = (t('feedback.button') || 'Feedback') as string;
  const [savedMode, setSavedMode] = useState<SermonMode>('classic');

  // Get current mode directly from URL params for immediate response
  const modeFromUrl = parseSermonMode(searchParams?.get('mode'));
  const currentMode = modeFromUrl ?? savedMode;

  useEffect(() => {
    if (!isSermonRoot || !sermonIdForMode || typeof window === 'undefined') {
      setSavedMode('classic');
      return;
    }

    const storedMode = parseSermonMode(localStorage.getItem(`sermon-${sermonIdForMode}-mode`));
    setSavedMode(storedMode ?? 'classic');
  }, [isSermonRoot, sermonIdForMode]);

  // Never asks whether this mode is on already: the address may still be on its way to another one, and the switcher knows what it shows.
  const setMode = (mode: SermonMode) => {
    debugLog('Switching sermon mode', { from: currentMode, to: mode });
    setSavedMode(mode);
    openSermonMode(pathname, { from: currentMode, to: mode }, searchParams?.toString());
    if (sermonIdForMode) localStorage.setItem(`sermon-${sermonIdForMode}-mode`, mode);
  };

  // Handle submitting feedback with user info
  const submitFeedbackWithUser = async (text: string, type: string, images: string[], diagnostics?: Record<string, unknown>) => {
    const uid = user?.uid || 'anonymous';
    return diagnostics ? handleSubmitFeedback(text, type, images, uid, diagnostics) : handleSubmitFeedback(text, type, images, uid);
  };

  /**
   * THE MODE SWITCHER BELONGS TO A SERMON, so it disappears when there is none.
   *
   * On the "sermon not found or unavailable" screen — a deleted sermon opened from a link, a
   * stale bookmark, someone else's id — the three buttons stayed on the bar and switched
   * modes of nothing. The answer comes from the engine's copy of the sermons on this device —
   * where the page reads it — so a sermon created offline keeps its switcher.
   *
   * `''` on every other route keeps the read disabled: the hook does nothing for an empty id.
   */
  const sermonForNav = useSermonRead(isSermonRoot ? (sermonIdForMode ?? '') : '');
  const sermonMissing = isSermonRoot && sermonIsMissing(sermonForNav.sermon, sermonForNav);

  const modesInPage = pageShared && pageControls !== null;
  const modesRef = useRef<HTMLDivElement>(null);
  const keyboardStays = useKeyboardStays(modesRef, modesInPage);
  const modes = isSermonRoot && !sermonMissing ? (
    <div ref={modesRef} className="contents" {...keyboardStays}>
    <ModeToggle
      fluid={modesInPage}
      compactBreakpoint={1024}
      currentMode={currentMode}
      onSetMode={setMode}
      tSwitchToClassic={t('wizard.switchToClassic') as string}
      tSwitchToPrep={t('wizard.switchToPrep') as string}
      tSwitchToRaw={t('wizard.switchToRaw') as string}
      tPrepLabel={t('wizard.modePrep') as string}
      tClassicLabel={t('wizard.modeClassic') as string}
      tRawLabel={t('wizard.modeRaw') as string}
    />
    </div>
  ) : null;
  /** The switcher on the bar itself. */
  const modeToggle = modesInPage ? null : modes;
  const modesInRow = modeToggle !== null && phoneRow === 'own';

  const renderNavigation = (usageGrace: UsageGraceViewModel | null) => {
    // The indicators that exist, beside the menu button: never a row of their own. In an iPad's narrow window the usage dot gives way (the settings say the same):
    // with it and a lost connection the search or the sermon's modes stood under them. The reload button is one element in every state, so it keeps the focus.
    const reload = phoneUpdate.rowButton && <PhoneReloadButton kind={phoneUpdate.rowButton} sizeClass={PHONE_MENU_SIZE[phoneRow]} folded={phoneRow === 'folded'} />;
    const indicators = <>{usageGrace && roomForFeedback && <UsageGraceIndicator model={usageGrace} placement="mobile" />}<OfflineIndicator /></>;
    // A solid colour, no blur: the same the iPad's clock strip takes (`ClockStrip`), or the page smears through it.
    return (
    // Over both halves when the Bible stands beside the page: its widths are the window's (`utils/pageWidth.ts`).
    <nav className={`sticky top-0 z-40 [&:has(>[data-sync-notice-open])]:z-[60] border-b border-gray-200 shadow-sm dark:border-gray-700/70 ${TOP_BAR_SURFACE}`} data-whole-window="">
      <div className={`clear-window-controls relative w-full px-4 sm:px-6 lg:px-8 ${modeToggle ? 'lg:grid lg:h-16 lg:grid-cols-[max-content_minmax(0,1fr)_max-content] lg:items-center lg:gap-4' : ''} ${modesInRow ? MODES_ROW : ''}`}>
        {/* Desktop Layout */}
        <div className={modeToggle ? 'hidden lg:contents' : 'hidden lg:flex h-16 items-center gap-4 relative'}>
          {/*
            Left: Logo — and NOT on sermon pages.
            It is a link to the dashboard, which the very first icon of the nav
            already is, so on the one screen where width is scarce it costs room
            and gives a second way to do the same thing. The wordmark says what
            the app is; a person editing a sermon inside it already knows.
          */}
          {!isSermonRelated && (
            <Link
              href="/dashboard"
              prefetch
              className="group flex shrink-0 items-center gap-2 rounded-full pr-2 text-base font-semibold text-gray-950 transition hover:text-blue-700 dark:text-gray-100 dark:hover:text-blue-300"
              aria-label={t('navigation.dashboard') as string}
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-sm shadow-blue-950/10 transition group-hover:shadow-blue-500/20 dark:from-blue-500 dark:to-indigo-500">
                <BookOpenIcon className="h-5 w-5" aria-hidden="true" />
              </span>
              {showWordmark && (
                <span ref={wordmarkRef} className="hidden whitespace-nowrap lg:inline">
                  {t('navigation.appName', { defaultValue: 'My Preacher Helper' })}
                </span>
              )}
            </Link>
          )}

          {/*
            ONE NAVIGATION, TWO SIZES — never a different navigation.
            Sermon pages used to hide the sections behind a "Navigation" dropdown,
            so leaving a sermon cost two clicks and a guess, while every other page
            kept them one click away. What is actually scarce there is width: the
            mode toggle sits in the middle of the bar. So the labels go and the
            icons stay out in the open — the accessible name still carries the
            label, and `title` gives it back on hover.
          */}
          <div ref={observeNavZone} className={`min-w-0 flex-1 ${modeToggle ? 'lg:col-start-1 lg:row-start-1' : ''}`}>
          <ul
            ref={navListRef}
            /*
              `overflow-x-auto`, never `overflow-hidden`. The measurement above should keep
              the list inside its zone, but every measurement has a moment when it is not
              true yet — the server's first paint, a cold start where hydration is slow or
              never happens, a font that lands late. Clipping turns that moment into a
              section that does not exist: on a desktop there is no hamburger to reach it
              from. Scrolling keeps it reachable while the bar catches up. The scrollbar
              itself is hidden — when the measurement is right, there is nothing to scroll.
            */
            className={`flex w-fit max-w-full items-center ${navTight ? 'gap-0.5' : 'gap-1'} overflow-x-auto rounded-full border border-gray-200/70 bg-gray-50/85 p-1 shadow-inner shadow-white/60 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden dark:border-gray-700/60 dark:bg-gray-900/70 dark:shadow-black/20`}
            aria-label={t('navigation.primary', { defaultValue: 'Primary navigation' }) ?? 'Primary navigation'}
          >
            {workspaceNavItems.map((item) => {
              const active = isNavItemActive(pathname, item.matchers);
              const Icon = item.icon;
              const themeClasses = getNavItemTheme(item.theme);
              return (
                <li key={item.key} className="shrink-0">
                  <Link
                    href={item.href}
                    prefetch
                    aria-current={active ? 'page' : undefined}
                    aria-label={item.label}
                    title={iconOnlyNav ? item.label : undefined}
                    /*
                      ONE HEIGHT ACROSS THE WHOLE BAR: every target in the header is
                      36px, so every capsule around one measures 46px (36 + p-1 on
                      both sides + the border) and everything shares a centre line.
                      Before this the bar mixed 32, 36, 40 and 42px — near-misses
                      the eye catches without being able to name. Only the shape
                      adapts to the page: labelled pills where there is room, square
                      icons on sermon pages where there is not.
                    */
                    className={`inline-flex h-9 items-center justify-center whitespace-nowrap rounded-full border text-sm font-medium transition ${iconOnlyNav
                      ? 'w-9'
                      : navTight
                        ? 'gap-1 px-1.5'
                        : 'gap-1.5 px-2.5'
                      } ${active
                        ? themeClasses.pill
                        : `border-transparent text-gray-600 dark:text-gray-300 ${themeClasses.hover}`
                      }`}
                  >
                    <Icon className={`shrink-0 ${iconOnlyNav ? 'h-[18px] w-[18px]' : 'h-4 w-4'}`} aria-hidden="true" />
                    {!iconOnlyNav && (
                      <>
                        <span suppressHydrationWarning={true}>{item.label}</span>
                      </>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
          </div>

          {/* Right: Desktop controls */}
          <div className={`flex shrink-0 items-center gap-2 rounded-full border border-gray-200/70 bg-gray-50/85 px-2 py-1 shadow-sm dark:border-gray-700/60 dark:bg-gray-900/70 ${modeToggle ? 'lg:col-start-3 lg:row-start-1' : ''}`}>
            {usageGrace && <UsageGraceIndicator model={usageGrace} placement="desktop" />}
            <AppUpdateButton />
            <OfflineIndicator />
            {/* Feedback button for desktop */}
            <button
              onClick={handleFeedbackClick}
              className="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 px-3.5 text-sm font-semibold text-white shadow-sm shadow-blue-950/10 transition-all hover:from-blue-700 hover:to-indigo-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 dark:focus:ring-offset-gray-950"
              // The word beside the bubble is the first thing this bar gives up, so the name has
              // to live on the button itself — and in the reader's language, not in English.
              aria-label={feedbackLabelText}
              title={feedbackLabelText}
            >
              <ChatBubbleLeftEllipsisIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {showFeedbackLabel && (
                <span ref={feedbackLabelRef} className="hidden lg:inline" suppressHydrationWarning={true}>
                  {feedbackLabelText}
                </span>
              )}
            </button>
            {settingsNavItem && SettingsIcon && (
              <Link
                href={settingsNavItem.href}
                prefetch
                aria-current={settingsActive ? 'page' : undefined}
                aria-label={settingsNavItem.label}
                title={settingsNavItem.label}
                className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition ${settingsActive
                  ? 'border-blue-500 bg-blue-50 text-blue-600 shadow-sm dark:border-blue-400 dark:bg-blue-950/40 dark:text-blue-300'
                  : 'border-transparent text-gray-500 hover:border-gray-200 hover:bg-white hover:text-gray-950 dark:text-gray-300 dark:hover:border-gray-600 dark:hover:bg-gray-800 dark:hover:text-white'
                  }`}
              >
                <SettingsIcon className="h-4 w-4" aria-hidden="true" />
              </Link>
            )}
            <div className="language-container">
              <LanguageSwitcher />
            </div>
            <UserProfileDropdown
              user={user}
              onLogout={handleLogout}
            />
          </div>
        </div>

        {/* Mobile Layout */}
        <div ref={phoneRowRef} className={modesInRow ? 'contents lg:hidden' : `lg:hidden ${PHONE_ROW_PADDING[phoneRow]}`}>
          <div data-testid="mobile-navigation-controls" className={header ? 'flex min-w-0 items-center gap-1' : modesInRow ? 'contents' : TITLE_ROW}>
            {header ? <PublishedRow header={header} folded={phoneRow === 'folded'} onExpand={expandHeader} buttons={reload ? 2 : 1} /> : (
              <>
                {roomForFeedback && <button
                  type="button"
                  onClick={handleFeedbackClick}
                  className="col-start-1 row-start-1 flex h-12 w-12 flex-col items-center justify-center gap-0.5 rounded-xl text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-gray-300 dark:hover:bg-white/10 dark:hover:text-gray-100"
                  aria-label={t('feedback.button', { defaultValue: 'Feedback' })}
                >
                  <ChatBubbleLeftEllipsisIcon className="h-6 w-6 text-purple-600 dark:text-purple-400" aria-hidden="true" />
                  <span className="text-[10px] font-medium leading-tight">{t('navigation.feedbackShort', { defaultValue: 'Feedback' })}</span>
                </button>}

                {modeToggle ? null : <Link
                  href={currentNavItem?.href || "/dashboard"}
                  prefetch
                  className="col-start-2 row-start-1 min-w-0 break-words bg-gradient-to-r from-blue-600 to-purple-600 bg-clip-text text-center text-lg font-bold leading-tight text-transparent"
                >
                  <span suppressHydrationWarning={true}>
                    {currentNavItem?.label || t('navigation.dashboard')}
                  </span>
                </Link>}

              </>
            )}
            <div className={header ? 'contents' : 'col-start-3 row-start-1 flex items-center gap-1 justify-self-end'}>
            {phoneRow === 'folded' ? null : <div className={`flex shrink-0 items-center gap-1 empty:hidden ${header ? '' : '[&_button]:min-h-12 [&_button]:min-w-12'}`}>{indicators}</div>}
            {reload}
            {phoneUpdate.menuPlace ? <PhoneUpdateButton sizeClass={PHONE_MENU_SIZE[phoneRow]} folded={phoneRow === 'folded'} /> : <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label={t('navigation.openMenu', { defaultValue: 'Open menu' })}
              aria-haspopup="dialog"
              aria-expanded={mobileMenuOpen}
              className={`flex shrink-0 ${PHONE_MENU_SIZE[phoneRow]} flex-col items-center justify-center gap-0.5 rounded-xl text-gray-500 transition hover:bg-gray-100 hover:text-gray-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:text-gray-300 dark:hover:bg-white/10 dark:hover:text-gray-100`}
            >
              <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2}
                  d={mobileMenuOpen ? 'M6 18L18 6M6 6l12 12' : 'M4 6h16M4 12h16M4 18h16'} />
              </svg>
              {phoneRow === 'folded' ? null : <span className="text-[10px] font-medium leading-tight">{t('navigation.menu', { defaultValue: 'Menu' })}</span>}
            </button>}
            </div>
          </div>
        </div>
        {modesInRow && (
          <div className="col-start-2 row-start-1 flex h-12 min-w-0 items-center justify-center lg:h-auto">
            {modeToggle}
          </div>
        )}
      </div>

      {modesInPage && modes ? createPortal(modes, pageControls) : null}

      {syncNotices}

      {/* Mobile menu */}
      <MobileMenu
        isOpen={mobileMenuOpen}
        onFeedback={header || !roomForFeedback ? handleFeedbackClick : undefined}
        onUpdate={phoneUpdate.menuList ? reloadPage : undefined}
        onLogout={handleLogout}
        user={user}
        pathname={pathname || ''}
        onNavigate={() => setMobileMenuOpen(false)}
        onClose={() => setMobileMenuOpen(false)}
      />

      {/* Feedback Modal */}
      <FeedbackModal
        isOpen={showFeedbackModal}
        onClose={closeFeedbackModal}
        onSubmit={submitFeedbackWithUser}
      />
    </nav>
    );
  };

  if (isConductRoute(pathname)) return renderNavigation(null);

  return (
    <UsageGraceController user={user} devUsageParam={searchParams?.get('devUsage')}>
      {renderNavigation}
    </UsageGraceController>
  );
}

// Mode toggle extracted to separate component for testability (see ModeToggle.tsx)
