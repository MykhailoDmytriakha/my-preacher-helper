import { act, render, screen, type RenderResult } from '@testing-library/react';
import React from 'react';

import '@testing-library/jest-dom';
import DashboardNav from '@/components/navigation/DashboardNav';
import { diagnosticEvents } from '@/utils/appDiagnostics';

import { TestProviders } from '../../../test-utils/test-providers';

/**
 * THE BAR MAY NOT TAKE THE APP DOWN (BUG-20261208-structure-page-crashes-in-installed-ipad-app).
 *
 * On the owner's tablet «Разложить мысли» ended in "Application error" every time. The page was
 * innocent: the bar above it kept deciding which words fit, on a sermon page where it shows icons
 * whatever the answer, with the widths it had measured on the page before. It counted the app's
 * name, which a sermon page does not draw, so one pass undid the other for ever and React stopped
 * the app with "Maximum update depth exceeded".
 *
 * The widths below are the ones measured on the stand for the walk that failed: the tablet's
 * 1200px with the app installed (one more button on the bar), Russian section names.
 */

jest.mock('@locales/i18n', () => ({}));

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

let mockPathname = '/dashboard';
jest.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useSearchParams: () => ({ get: () => undefined, toString: () => '' }),
}));

jest.mock('@/hooks/useAuth', () => ({
  useAuth: () => ({ user: { uid: 'u1', email: 'test@example.com' }, handleLogout: jest.fn() }),
}));

jest.mock('@/hooks/useFeedback', () => ({
  useFeedback: () => ({
    showFeedbackModal: false,
    handleFeedbackClick: jest.fn(),
    closeFeedbackModal: jest.fn(),
    handleSubmitFeedback: jest.fn(),
  }),
}));

jest.mock('@/hooks/useOnlineStatus', () => ({ useOnlineStatus: () => true }));

// The sermon's own page asks whether the sermon exists; here it does, so the mode switcher is on the bar.
jest.mock('@/hooks/useSermonRead', () => {
  const actual = jest.requireActual('@/hooks/useSermonRead');
  return {
    __esModule: true,
    sermonIsMissing: actual.sermonIsMissing,
    useSermonRead: () => ({ sermon: { id: 's1' }, loading: false, awaitingFirstAnswer: false }),
  };
});

jest.mock('@/components/navigation/LanguageSwitcher', () => ({
  __esModule: true,
  default: () => <div data-testid="lang-switch" />,
}));
jest.mock('@/components/navigation/UserProfileDropdown', () => ({
  __esModule: true,
  default: () => <div data-testid="user-dropdown" />,
}));
jest.mock('@/components/navigation/FeedbackModal', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/navigation/MobileMenu', () => ({
  __esModule: true,
  default: () => <div data-testid="mobile-menu" />,
}));
jest.mock('@/components/navigation/ModeToggle', () => ({
  __esModule: true,
  default: () => <div data-testid="mode-toggle" />,
}));

const APP_NAME = 'Помощник проповедника';
const FEEDBACK_WORD = 'Обратная связь';
const LIST_NAME = 'Основная навигация';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { defaultValue?: string }) => ({
      'navigation.appName': 'Помощник проповедника',
      'navigation.primary': 'Основная навигация',
      'navigation.dashboard': 'Панель управления',
      'navigation.bible': 'Библия',
      'navigation.sermons': 'Проповеди',
      'navigation.series': 'Серии',
      'navigation.studies': 'Изучения',
      'navigation.groups': 'Группы',
      'navigation.care': 'Дела сердечные',
      'navigation.calendar': 'Календарь',
      'navigation.settings': 'Настройки',
      'feedback.button': 'Обратная связь',
    } as Record<string, string>)[key] ?? options?.defaultValue ?? key,
  }),
}));

const observerCallbacks: ResizeObserverCallback[] = [];

class TestResizeObserver {
  constructor(callback: ResizeObserverCallback) {
    observerCallbacks.push(callback);
  }
  observe() { }
  unobserve() { }
  disconnect() { }
}

/** Measured on the stand, in pixels. */
const LABELLED_LIST = 964;
const TIGHT_LIST = 870;
const ICON_LIST = 324;
const WORDMARK = 202;
const FEEDBACK_LABEL = 111;
const WORD_GAP = 8;
/** The zone of a regular page with every word on the bar, and of a sermon page with the feedback word off. */
const TABLET_REGULAR_ROOM = 465;
const TABLET_SERMON_ROOM = 854;

const onBar = (text: string) => Boolean(screen.queryByText(text));
/** The sermon's own page: the mode switcher stands in the middle, the sections' column is as wide as its content. */
const onSermonRoot = () => /^\/sermons\/[^/]+$/.test(mockPathname);
const onSermonPage = () => mockPathname.startsWith('/sermons/') || mockPathname === '/structure';

interface Bar {
  /** The zone of a regular page with every word shown. */
  regularRoom: number;
  /** The zone of a sermon page once the feedback word is off; the app's name is not drawn there at all. */
  sermonRoom: number;
  /** What hiding the app's name hands the zone beyond the width the name measured: zero in an honest layout. */
  surplus?: number;
}

/**
 * The bar the way a browser lays it out: the zone is `flex-1`, so a word that leaves hands its
 * width to the zone — but only a word that was there. On a sermon page the logo is not drawn,
 * so the app's name gives the zone nothing whether the bar "shows" it or not. On the sermon's own
 * page the zone is a grid column sized by its content: two pixels wider than the list, measured.
 */
const arrange = ({ regularRoom, sermonRoom, surplus = 0 }: Bar) => {
  const list = screen.getByRole('list', { name: LIST_NAME });
  Object.defineProperty(list, 'scrollWidth', {
    configurable: true,
    get: () => {
      if (!list.querySelector('a span')) return ICON_LIST;
      return list.className.includes('gap-0.5') ? TIGHT_LIST : LABELLED_LIST;
    },
  });
  const zone = list.parentElement;
  if (!zone) throw new Error('no nav zone');
  Object.defineProperty(zone, 'clientWidth', {
    configurable: true,
    get: () => {
      const feedbackWord = onBar(FEEDBACK_WORD) ? 0 : FEEDBACK_LABEL + WORD_GAP;
      if (onSermonRoot()) return list.scrollWidth + 2;
      if (onSermonPage()) return sermonRoom - (FEEDBACK_LABEL + WORD_GAP) + feedbackWord;
      return regularRoom + (onBar(APP_NAME) ? 0 : WORDMARK + WORD_GAP + surplus) + feedbackWord;
    },
  });
};

/** The observer reports the zone, `times` in a row before React draws anything. */
const askObserver = (times = 1) => {
  act(() => {
    for (let pass = 0; pass < times; pass += 1) {
      observerCallbacks.forEach((callback) => callback([], {} as ResizeObserver));
    }
  });
};

const layOut = (bar: Bar) => {
  arrange(bar);
  askObserver();
};

const sectionLink = () => screen.getByRole('link', { name: /Календарь/ });
/** The report lives as long as the module does, so each test reads only what it added itself. */
let barFitEventsBefore = 0;
const allBarFitEvents = () => diagnosticEvents().filter((event) => event.name === 'bar-fit');
const barFitEvents = () => allBarFitEvents().slice(barFitEventsBefore);

describe('DashboardNav on a sermon page after the bar has measured its words', () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
  let view: RenderResult;

  const walkTo = (pathname: string) => {
    mockPathname = pathname;
    view.rerender(
      <TestProviders>
        <DashboardNav />
      </TestProviders>
    );
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    localStorage.clear();
    barFitEventsBefore = allBarFitEvents().length;
    observerCallbacks.length = 0;
    mockPathname = '/dashboard';
    globalThis.ResizeObserver = TestResizeObserver as unknown as typeof ResizeObserver;
    // A word that comes back to the bar is a new element: its width is told by its text.
    Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.textContent === APP_NAME) return WORDMARK;
        if (this.textContent === FEEDBACK_WORD) return FEEDBACK_LABEL;
        return 0;
      },
    });

    view = render(
      <TestProviders>
        <DashboardNav />
      </TestProviders>
    );
    await screen.findByRole('list', { name: LIST_NAME });
  });

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
    if (originalOffsetWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalOffsetWidth);
  });

  it('opens a sermon page at the width where the section names did not fit on the page before', () => {
    const tablet = { regularRoom: TABLET_REGULAR_ROOM, sermonRoom: TABLET_SERMON_ROOM };
    layOut(tablet);
    // The walk's start, as on the tablet: the names do not fit even squeezed, the sections are icons.
    expect(sectionLink()).toHaveTextContent('');
    expect(onBar(APP_NAME)).toBe(true);

    expect(() => walkTo('/sermons')).not.toThrow();
    expect(() => walkTo('/sermons/s1')).not.toThrow();
    expect(() => walkTo('/sermons/s1/structure')).not.toThrow();
    layOut(tablet);

    expect(sectionLink()).toHaveTextContent('');
    expect(sectionLink()).toHaveAttribute('href', '/calendar');
    expect(barFitEvents()).toEqual([]);
  });

  it('opens the old structure address the same way', () => {
    layOut({ regularRoom: TABLET_REGULAR_ROOM, sermonRoom: TABLET_SERMON_ROOM });

    expect(() => walkTo('/structure')).not.toThrow();
    layOut({ regularRoom: TABLET_REGULAR_ROOM, sermonRoom: TABLET_SERMON_ROOM });

    expect(sectionLink()).toHaveTextContent('');
    expect(onBar(FEEDBACK_WORD)).toBe(true);
    expect(barFitEvents()).toEqual([]);
  });

  it('shows a sermon page the plain icon bar, whatever was decided for the page before', () => {
    // 964 does not fit into 600 + 210 + 119, the squeezed 870 does: the squeezed row, both words given up.
    layOut({ regularRoom: 600, sermonRoom: 900 });
    expect(screen.getByRole('list', { name: LIST_NAME }).className).toContain('gap-0.5');
    expect(onBar(FEEDBACK_WORD)).toBe(false);

    walkTo('/sermons/s1/structure');
    layOut({ regularRoom: 600, sermonRoom: 900 });

    // Nothing of the labelled bar's decision is left on the icon bar: its own spacing, its own word.
    expect(sectionLink()).toHaveTextContent('');
    expect(screen.getByRole('list', { name: LIST_NAME }).className).toContain('gap-1');
    expect(screen.getByRole('list', { name: LIST_NAME }).className).not.toContain('gap-0.5');
    expect(onBar(FEEDBACK_WORD)).toBe(true);
  });

  it('shows the section names again on a regular page after a sermon page, where they fit', () => {
    layOut({ regularRoom: TABLET_REGULAR_ROOM, sermonRoom: TABLET_SERMON_ROOM });
    walkTo('/sermons/s1/structure');
    layOut({ regularRoom: TABLET_REGULAR_ROOM, sermonRoom: TABLET_SERMON_ROOM });

    // Back on a regular page, in a window that has grown meanwhile: the names fit and are shown.
    walkTo('/sermons');
    layOut({ regularRoom: 1300, sermonRoom: 1700 });
    expect(sectionLink()).toHaveTextContent('Календарь');
    expect(onBar(APP_NAME)).toBe(true);
    expect(onBar(FEEDBACK_WORD)).toBe(true);

    // And at the tablet's width again: icons, as before the walk.
    walkTo('/sermons/s1/structure');
    walkTo('/dashboard');
    layOut({ regularRoom: TABLET_REGULAR_ROOM, sermonRoom: TABLET_SERMON_ROOM });
    expect(sectionLink()).toHaveTextContent('');
  });

  /**
   * The bound itself, on a layout the ladder cannot be right about: hiding the app's name hands
   * the zone forty pixels more than the name measured, so with the name on the bar the sections
   * do not fit, and without it they fit with the name back.
   */
  it('settles on icons instead of deciding for ever, and says so in the report', () => {
    const lying = { regularRoom: 940, sermonRoom: 1300, surplus: 40 };

    expect(() => layOut(lying)).not.toThrow();

    expect(sectionLink()).toHaveTextContent('');
    expect(sectionLink()).toHaveAttribute('href', '/calendar');
    expect(barFitEvents().map((event) => event.data)).toEqual([{ result: 'gave-up', route: '/' }]);

    // Nothing outside the bar has changed: it stays on icons and does not start again.
    expect(() => layOut(lying)).not.toThrow();
    expect(sectionLink()).toHaveTextContent('');
    expect(barFitEvents()).toHaveLength(1);
  });

  it('decides again once its zone changes width — an indicator left the bar', () => {
    layOut({ regularRoom: 940, sermonRoom: 1300, surplus: 40 });
    expect(sectionLink()).toHaveTextContent('');

    // The same layout, forty-four pixels more room: now every word fits, 966 into 984.
    layOut({ regularRoom: 984, sermonRoom: 1300, surplus: 40 });

    expect(sectionLink()).toHaveTextContent('Календарь');
    expect(onBar(APP_NAME)).toBe(true);
  });

  /**
   * BUG-20261016-structure-resize-update-loop: a sermon's structure board died with React error 185 after a run of
   * window widths. The page has no width-dependent state of its own; the bar above it does. Walk every pair of
   * widths — measure the bar on a regular page at one width, open the structure page, resize to another — and
   * count the walks that end in "Maximum update depth exceeded" or in the bar giving up.
   */
  it('survives a width walk onto a sermon page across widths from 300 to 1900 px (1170 and below included)', () => {
    const room = (width: number): Bar => ({ regularRoom: Math.max(0, width - 735), sermonRoom: Math.max(0, width - 346) });
    const named = [320, 390, 768, 820, 834, 1024, 1170, 1200];
    const starts = [...new Set([...named, ...Array.from({ length: 5 }, (_unused, index) => 300 + index * 400)])];
    const ends = [...new Set([...named, ...Array.from({ length: 9 }, (_unused, index) => 300 + index * 200)])];
    const crashes: string[] = [];
    for (const from of starts) {
      for (const to of ends) {
        walkTo('/dashboard');
        layOut(room(from));
        try {
          walkTo('/sermons/s1/structure');
          layOut(room(from));
          layOut(room(to));
          walkTo('/sermons/s1');
          layOut(room(to));
        } catch (error) {
          crashes.push(`${from}->${to}: ${String(error).slice(0, 60)}`);
          view.unmount();
          view = render(<TestProviders><DashboardNav /></TestProviders>);
        }
      }
    }
    expect(crashes).toEqual([]);
    expect(barFitEvents()).toEqual([]);
  }, 120000);

  it('does not take the same answer, asked many times before it is drawn, for a loop', () => {
    layOut({ regularRoom: 1300, sermonRoom: 1700 });
    expect(onBar(APP_NAME)).toBe(true);

    // The window narrows to where only the app's name has to go (966 into 800 + 210), and the
    // observer reports it eight times in a row.
    arrange({ regularRoom: 800, sermonRoom: 1200 });
    askObserver(8);

    expect(sectionLink()).toHaveTextContent('Календарь');
    expect(onBar(APP_NAME)).toBe(false);
    expect(barFitEvents()).toEqual([]);
  });
});
